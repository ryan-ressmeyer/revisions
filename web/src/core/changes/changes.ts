// Editing operations on `changes` package markup: comments, tracked changes,
// the author declarations they need, and accepting or rejecting them. Every
// function is pure: it takes source text and returns minimal edits to it.
import { type Change, changeOf, findChanges } from "../latex/changes";
import { type Macros, macroArgs, macroRoles } from "../latex/macros";
import {
	type Command,
	type Env,
	type Node,
	type Range,
	scan,
} from "../latex/scan";

/**
 * Replace `from`–`to` of the original text with `insert`. Offsets always
 * refer to the text the edit list was computed from, not to the text after
 * earlier edits in the same list. Edit lists are sorted and do not overlap.
 */
export interface Edit extends Range {
	insert: string;
}

/** Edits to apply, or a plain-language reason the operation was refused. */
export type Outcome =
	| { ok: true; edits: Edit[] }
	| { ok: false; reason: string };

/** `text` with a sorted, non-overlapping edit list applied. */
export function applyEdits(text: string, edits: readonly Edit[]): string {
	let out = "";
	let at = 0;
	for (const edit of edits) {
		out += text.slice(at, edit.from) + edit.insert;
		at = edit.to;
	}
	return out + text.slice(at);
}

const escapes: Record<string, string> = {
	"\\": "\\textbackslash{}",
	"^": "\\textasciicircum{}",
	"~": "\\textasciitilde{}",
	"\n": "\\newline{}",
};

/**
 * Comment text as typed by a user, made safe to place inside
 * `comment={…}`: LaTeX specials print as themselves and line breaks
 * (`\n`, `\r\n`, `\r`) become `\newline{}`. {@link unescapeComment}
 * reverses it, except that every line break comes back as `\n`.
 */
export function escapeComment(comment: string): string {
	return comment
		.replace(/\r\n?/g, "\n")
		.replace(/[\\{}%#&_$^~\n]/g, (c) => escapes[c] ?? `\\${c}`);
}

// What stands between two messages of a comment's thread: a line break, then
// the next message's author in bold. escapeComment escapes a typed backslash,
// so no text typed in Revisions holds one. The space after it may have become
// a line break in an editor that wraps lines.
const separator = String.raw`\\newline\{\}\\textbf\{([A-Za-z0-9]+):\}\s?`;

const escaped = new RegExp(
	String.raw`${separator}|\\(textbackslash|textasciicircum|textasciitilde|newline)\{\}|\\([{}%#&_$])`,
	"g",
);

/**
 * The text to show for a {@link Change}'s `comment`. Undoes
 * {@link escapeComment}, and starts each reply of a thread on a line of its
 * own as `RR: …`; any other LaTeX in a hand-written comment is shown as it is.
 */
export function unescapeComment(source: string): string {
	return source.replace(
		escaped,
		(_, author?: string, word?: string, symbol?: string) =>
			author ? `\n${author}: ` : (symbol ?? unescapes[word ?? ""] ?? ""),
	);
}

const unescapes: Record<string, string> = {
	textbackslash: "\\",
	textasciicircum: "^",
	textasciitilde: "~",
	newline: "\n",
};

/**
 * Wraps the selected text as `\highlight[id=<authorId>, comment={…}]{text}`.
 * Refused, with a reason to show the user, when the selection is empty, the
 * comment is blank, or the selection cannot be wrapped so that the file still
 * compiles: see {@link whyNotWrap}, which reads `macros`. The author must also
 * be declared in the entry file's preamble: see {@link ensurePreamble}.
 */
export function addComment(
	text: string,
	selection: Range,
	authorId: string,
	comment: string,
	macros: Macros = new Map(),
): Outcome {
	if (selection.from >= selection.to) {
		return refuse("Select the text you want to comment on first.");
	}
	if (!comment.trim()) return refuse("Write a comment first.");
	return wrapHighlight(
		text,
		selection,
		`\\highlight[id=${authorId}, comment={${escapeComment(comment)}}]{`,
		macros,
	);
}

/**
 * Wraps the selected text as `\highlight[id=<authorId>]{text}`, a highlight
 * with no comment. Refused for the same selections as {@link addComment};
 * {@link resolveComment} removes it.
 */
export function addHighlight(
	text: string,
	selection: Range,
	authorId: string,
	macros: Macros = new Map(),
): Outcome {
	if (selection.from >= selection.to) {
		return refuse("Select the text you want to highlight first.");
	}
	return wrapHighlight(text, selection, `\\highlight[id=${authorId}]{`, macros);
}

function wrapHighlight(
	text: string,
	selection: Range,
	open: string,
	macros: Macros,
): Outcome {
	const why = whyNotWrap(text, selection, "comment", macros);
	if (why) return refuse(why);
	return {
		ok: true,
		edits: [
			{ from: selection.from, to: selection.from, insert: open },
			{ from: selection.to, to: selection.to, insert: "}" },
		],
	};
}

/**
 * Edits that resolve a comment, replies included: a `\highlight` loses its
 * markup and keeps its text byte for byte; a standalone `\comment` is
 * removed entirely. Any other kind of change gives no edits.
 */
export function resolveComment(change: Change): Edit[] {
	if (change.kind === "highlight") return unwrap(change, change.text);
	if (change.kind === "comment") return [remove(change)];
	return [];
}

/** One message of a comment's thread. */
export interface Message {
	/** The ID of who wrote it: the change's own for the first message. */
	author?: string;
	/** The text to show, as {@link unescapeComment} gives it. */
	text: string;
}

/**
 * The messages of a change's comment in order: the comment, then its replies.
 * The comment is the `comment=` value, or the note of a `\comment`; a change
 * with neither has no messages.
 */
export function thread(text: string, change: Change): Message[] {
	return messages(text, change).map(({ author, from, to }) => ({
		author,
		text: unescapeComment(text.slice(from, to)),
	}));
}

/**
 * Edits that add `reply`, as typed by a user, at the end of a change's
 * comment, on a line of its own under `authorId`:
 * `comment={Why?\newline{}\textbf{RR:} Because.}`. The text already there
 * keeps every byte. The ID needs no declaration in the preamble. No edits
 * when the reply is blank or the change has no comment.
 */
export function replyToComment(
	text: string,
	change: Change,
	authorId: string,
	reply: string,
): Edit[] {
	const at = commentText(change);
	if (!at || !reply.trim()) return [];
	// A % remark in a value without braces would hide the reply.
	const remark = at.bare && /(^|[^\\])%/.test(text.slice(at.from, at.to));
	const insert = `${remark ? "\n" : ""}\\newline{}\\textbf{${authorId}:} ${escapeComment(reply)}`;
	return braced(at, { from: at.to, to: at.to, insert });
}

/**
 * Edits that put `comment`, as typed by a user, in place of one message of a
 * change's {@link thread}, by its index, written as {@link addComment} writes
 * it. The other messages keep every byte. LaTeX in a hand-written comment is
 * kept as the characters {@link unescapeComment} shows. No edits when the
 * text is what the message already shows, or when there is no such message.
 */
export function editComment(
	text: string,
	change: Change,
	comment: string,
	message = 0,
): Edit[] {
	const at = commentText(change);
	const old = messages(text, change)[message];
	if (!at || !old) return [];
	const { from, to } = old;
	if (unescapeComment(text.slice(from, to)) === comment) return [];
	return braced(at, { from, to, insert: escapeComment(comment) });
}

/**
 * Edits that remove one reply of a change's {@link thread}, by its index, with
 * what sets it apart from the message before. The other messages keep every
 * byte. No edits for the first message, whose author the macro's `id=` names:
 * {@link resolveComment} removes it with the thread.
 */
export function removeReply(
	text: string,
	change: Change,
	message: number,
): Edit[] {
	const all = messages(text, change);
	const before = all[message - 1];
	const reply = all[message];
	return before && reply ? [remove({ from: before.to, to: reply.to })] : [];
}

// Where the text of a change's comment sits, without the braces around it;
// `bare` when a `comment=` value has none.
function commentText(change: Change): (Range & { bare: boolean }) | undefined {
	const at = change.commentAt;
	if (!at) {
		return change.kind === "comment"
			? { ...change.text, bare: false }
			: undefined;
	}
	return at.to - at.from === change.comment?.length
		? { ...at, bare: true }
		: { from: at.from + 1, to: at.to - 1, bare: false };
}

// `edit`, which is inside `at`, with braces put around a bare value.
function braced(at: Range & { bare: boolean }, edit: Edit): Edit[] {
	if (!at.bare) return [edit];
	return [
		{ from: at.from, to: at.from, insert: "{" },
		edit,
		{ from: at.to, to: at.to, insert: "}" },
	];
}

// The author and place of each message. A separator inside braces is part of
// hand-written LaTeX, which an edit must not cut through.
function messages(
	text: string,
	change: Change,
): (Range & { author?: string })[] {
	const at = commentText(change);
	if (!at) return [];
	const reply = new RegExp(separator, "y");
	let last: Range & { author?: string } = {
		from: at.from,
		to: at.to,
		author: change.author,
	};
	const out = [last];
	let level = 0;
	for (let i = at.from; i < at.to; i++) {
		const c = text[i];
		if (c === "{") level++;
		else if (c === "}") level--;
		if (c !== "\\") continue;
		reply.lastIndex = i;
		const found = level === 0 && reply.exec(text);
		if (!found) {
			i++;
			continue;
		}
		last.to = i;
		const from = Math.min(reply.lastIndex, at.to);
		last = { from, to: at.to, author: found[1] };
		out.push(last);
		i = from - 1;
	}
	return out;
}

/**
 * Edits that accept one tracked change: `\added` keeps its text, `\deleted`
 * is removed with its text, `\replaced` keeps its new text. Kept text is
 * untouched, nested markup included. No edits for comments.
 */
export function acceptChange(change: Change): Edit[] {
	return settle(change, true);
}

/**
 * Edits that reject one tracked change: `\added` is removed with its text,
 * `\deleted` keeps its text, `\replaced` keeps its old text. Kept text is
 * untouched, nested markup included. No edits for comments.
 */
export function rejectChange(change: Change): Edit[] {
	return settle(change, false);
}

/**
 * Edits that accept every tracked change in `text`, nested ones included,
 * as one sorted list. Comments (`\highlight`, `\comment`) stay, though
 * tracked changes inside them are accepted.
 */
export function acceptAll(text: string): Edit[] {
	return settleAll(text, true);
}

/** Like {@link acceptAll}, but rejects every tracked change. */
export function rejectAll(text: string): Edit[] {
	return settleAll(text, false);
}

function settle(change: Change, accept: boolean): Edit[] {
	switch (change.kind) {
		case "added":
			return accept ? unwrap(change, change.text) : [remove(change)];
		case "deleted":
			return accept ? [remove(change)] : unwrap(change, change.text);
		case "replaced":
			return unwrap(change, accept ? change.text : (change.old ?? change.text));
		default:
			return [];
	}
}

// Outer changes come first, so a change inside text that an outer one
// removes is skipped; one inside kept text gets its own edits.
function settleAll(text: string, accept: boolean): Edit[] {
	const edits: Edit[] = [];
	for (const change of findChanges(text)) {
		if (edits.some((e) => e.from <= change.from && change.to <= e.to)) continue;
		edits.push(...settle(change, accept));
	}
	return edits.sort((a, b) => a.from - b.from);
}

const palette = [
	"blue",
	"red",
	"teal",
	"orange",
	"violet",
	"olive",
	"magenta",
	"brown",
];

/**
 * The preamble block that keeps comments compiling where LaTeX cannot place
 * a margin note. `changes` draws a comment as a todonotes margin note, a
 * float, which fails inside a float, a box, a table cell, a footnote or a
 * boxed abstract. The block switches todonotes to inline notes there and
 * only there: in inner (box) mode, such as `\fbox` or an `l` table cell,
 * where a 10em note keeps the box from running off the page; after
 * `\@arrayparboxrestore`, which floats, minipages, `\parbox`, p columns and
 * footnotes run inside their own group; in `abstract`; and in elsarticle's
 * `frontmatter`. Each setting is local to that place, so body text after it
 * keeps margin notes. It does nothing when todonotes is not loaded (another
 * `commentmarkup`) or LaTeX predates hooks (2020-10). The first line marks
 * it, so it is written once.
 */
const inlineNotes = [
	"% Added by Revisions: draw comments inline where LaTeX cannot place a margin note.",
	"\\ifdefined\\setuptodonotes\\ifdefined\\AddToHook",
	"\\AddToHook{cmd/todo/before}{\\ifinner\\setuptodonotes{inline, inlinewidth=10em}\\fi}% boxes, table cells",
	"\\AddToHook{cmd/@arrayparboxrestore/after}{\\setuptodonotes{inline}}% floats, footnotes",
	"\\AddToHook{env/abstract/begin}{\\setuptodonotes{inline}}% abstracts",
	"\\AddToHook{env/frontmatter/begin}{\\setuptodonotes{inline}}% elsarticle title block",
	"\\fi\\fi",
];

/**
 * The preamble block that lays comments out readably. changes draws a
 * highlight as `\colorbox`, which cannot break, so a highlight longer than
 * the room left on its line runs off the page. For the default
 * `highlightmarkup=background` the block instead typesets the text as it is,
 * between two tikzmark positions, and tikzmark's highlighting library draws
 * the band behind it on the next run, across line and page breaks. Nothing
 * reads the text word by word, so citations, units and macros inside it
 * cannot break the build, as they do with ulem. Each band's colour is fixed
 * when it is made, because the band is drawn at shipout. Without that
 * library (older TeX) or LaTeX's hooks (2020-10) highlights stay `\colorbox`.
 * The default `deletedmarkup=sout` strikes deleted text, and the old text of
 * a replacement, with ulem's `\sout`, which stops the build on natbib
 * citations, biblatex citations with options, `\SI` and `\qty`. The block
 * instead typesets that text as it is between two tikzmarks and, at each
 * shipout, draws a 0.4pt line half an ex above every baseline between them,
 * in the text's colour and over it, so that it shows on a highlight's band.
 * Between the marks the lines are spaced evenly. A band or strike that
 * leaves its page runs to the page's first or last line of main text, which
 * a hook on `\@makecol` marks at the top and the last baseline of box 255, so
 * it passes over no footnote or float; a page of floats only gets none.
 * Without those marks (a first run, or an output routine that skips
 * `\@makecol`) it runs to the text area's edges.
 * ponytail: lines between the marks are spaced evenly and the first line of a
 * page is taken to sit \topskip below the main text's top, so a tall inline
 * formula shifts a struck line by a few points. Mark each line from LuaTeX's
 * post_linebreak_filter if that shows.
 * A todonotes margin note gets the margin's width, which is often under an
 * inch; the block sets notes in `\footnotesize`, and once a run has drawn a
 * margin note (it writes a line to the .aux for the next run) it gives notes
 * a 2in column and widens the page to the right to fit it, for pdfTeX, XeTeX
 * and LuaTeX. Text, line and page breaks keep their places. With no margin
 * notes, as after the last is resolved or with `final`, the page keeps its
 * paper size. The first line marks it, so it is written once.
 * ponytail: one-sided layout assumed. The page is sized from \oddsidemargin
 * and widened on the right, so in two-sided or two-column layouts notes in
 * the left margin stay narrow, and a band's middle lines span the text width,
 * past a minipage or column. Add \evensidemargin, force notes right, and use
 * the column's edges if such manuscripts need it.
 */
const layoutBlock = [
	"% Added by Revisions: draw highlights that wrap, and widen the page to give margin notes a column.",
	"\\edef\\RevisionsHighlight{\\csname Changes@optionhighlightmarkup\\endcsname}\\def\\RevisionsBackground{background}",
	"\\IfFileExists{tikzmarklibraryhighlighting.code.tex}{\\let\\RevisionsTikzmark\\relax}{}",
	"\\def\\RevisionsColumn{\\ifdefined\\RevisionsColumns\\else\\newcount\\RevisionsColumns\\gdef\\RevisionsColumnNow{0}\\expandafter\\def\\csname page@node\\endcsname{\\RevisionsPageNode}% marks where each page's main text starts and ends",
	"\\AddToHook{cmd/@makecol/before}{\\global\\advance\\RevisionsColumns1 \\xdef\\RevisionsColumnNow{\\the\\RevisionsColumns}\\edef\\RevisionsDepth{\\the\\dp255}\\setbox255\\vbox to\\ht255{\\pgfmark{RevisionsColumnTop\\RevisionsColumnNow}\\unvbox255\\kern-\\RevisionsDepth\\pgfmark{RevisionsColumnEnd\\RevisionsColumnNow}\\nointerlineskip\\hbox{\\vrule height0pt depth\\RevisionsDepth width0pt}}}",
	"\\AddToHook{shipout/after}{\\gdef\\RevisionsColumnNow{0}}\\fi}",
	"\\def\\RevisionsAt#1#2#3{\\pgfextractx{\\dimen0}{\\pgfpointanchor{#1}{center}}\\edef#2{\\the\\dimen0}\\pgfextracty{\\dimen0}{\\pgfpointanchor{#1}{center}}\\edef#3{\\the\\dimen0}}",
	"\\def\\RevisionsPageNode{\\path(current page.north west)++(1in+\\hoffset+\\oddsidemargin,-1in-\\voffset-\\topmargin-\\headheight-\\headsep-\\topskip)coordinate(RevisionsNW)++(\\textwidth,\\topskip-\\textheight)coordinate(RevisionsSE);% the first and last baselines of the main text, or the text area",
	"\\iftikzmarkoncurrentpage{RevisionsColumnTop\\RevisionsColumnNow}\\path(pic cs:RevisionsColumnTop\\RevisionsColumnNow)coordinate(RevisionsTop)(pic cs:RevisionsColumnEnd\\RevisionsColumnNow)coordinate(RevisionsEnd)(RevisionsNW|-RevisionsTop)++(0,-\\topskip)coordinate(RevisionsNW)(RevisionsSE|-RevisionsEnd)coordinate(RevisionsSE);\\fi",
	"\\RevisionsAt{RevisionsNW}\\RevisionsLeft\\RevisionsTop\\RevisionsAt{RevisionsSE}\\RevisionsRight\\RevisionsBottom\\node[minimum width=\\RevisionsRight-\\RevisionsLeft,minimum height=\\RevisionsTop-\\RevisionsBottom,anchor=north west,line width=0mm,inner sep=0pt,outer sep=0pt](page)at(RevisionsNW){};}",
	"\\ifx\\RevisionsHighlight\\RevisionsBackground\\ifdefined\\sethighlightmarkup\\ifdefined\\AddToHook\\ifdefined\\RevisionsTikzmark",
	"\\usepackage{tikz}\\usetikzlibrary{tikzmark}\\usetikzmarklibrary{highlighting}\\RevisionsColumn\\newcount\\RevisionsHighlights",
	"\\expandafter\\let\\expandafter\\RevisionsDrawBand\\csname hl@draw\\endcsname\\def\\RevisionsMiddle{page.north westpage.south east}% no band on a page of floats",
	"\\expandafter\\def\\csname hl@draw\\endcsname#1#2#3{\\def\\RevisionsBand{#2#3}\\ifx\\RevisionsBand\\RevisionsMiddle\\ifnum\\RevisionsColumnNow=0 \\else\\RevisionsDrawBand{#1}{#2}{#3}\\fi\\else\\RevisionsDrawBand{#1}{#2}{#3}\\fi}",
	"\\tikzset{revisions highlight/.style 2 args={highlighter/initial height=#1,highlighter/final height=#1,highlighter/initial depth=#2,highlighter/final depth=#2,highlighter/initial offset=1pt,highlighter/final offset=1pt,highlighter/left margin=1pt,highlighter/right margin=1pt,rounded corners=1pt}}",
	"\\sethighlightmarkup{\\leavevmode\\global\\advance\\RevisionsHighlights1 \\xglobal\\colorlet{RevisionsHighlight\\the\\RevisionsHighlights}{authorcolor!30}\\edef\\RevisionsStart{\\noexpand\\StartHighlighting[fill=RevisionsHighlight\\the\\RevisionsHighlights,revisions highlight={\\the\\dimexpr.7\\baselineskip}{\\the\\dimexpr.3\\baselineskip}]}\\RevisionsStart#1\\StopHighlighting}",
	"\\fi\\fi\\fi\\fi",
	"\\def\\RevisionsMarks#1#2{\\tikzmark{RevisionsStrikeStart#1}#2\\tikzmark{RevisionsStrikeEnd#1}}% strike deleted text from where it starts and ends, never reading it",
	"\\def\\RevisionsStrike#1#2#3#4{\\def\\RevisionsHere{#4}\\iftikzmarkoncurrentpage{RevisionsStrikeStart#1}\\def\\RevisionsHere{1}\\fi\\def\\RevisionsDone{0}\\iftikzmarkoncurrentpage{RevisionsStrikeEnd#1}\\def\\RevisionsDone{1}\\fi\\iftikzmarkexists{RevisionsStrikeEnd#1}\\else\\def\\RevisionsDone{1}\\def\\RevisionsHere{0}\\fi",
	"\\ifnum\\RevisionsHere=1 \\RevisionsStrikePage{#1}{#2}{#3}\\fi\\ifnum\\RevisionsDone=0 \\xdef\\RevisionsPending{\\unexpanded\\expandafter{\\RevisionsPending}\\noexpand\\RevisionsStrike{#1}{#2}{#3}{\\RevisionsHere}}\\fi}% on a later page, or begun on this one",
	"\\def\\RevisionsStrikePage#1#2#3{\\begin{tikzpicture}[remember picture,overlay,line width=.4pt,color=RevisionsStrike#1]\\RevisionsPageNode\\path(RevisionsNW)coordinate(RevisionsFrom)(RevisionsSE)coordinate(RevisionsTo);",
	"\\def\\RevisionsStarts{0}\\iftikzmarkoncurrentpage{RevisionsStrikeStart#1}\\def\\RevisionsStarts{1}\\path(pic cs:RevisionsStrikeStart#1)coordinate(RevisionsFrom);\\fi",
	"\\def\\RevisionsEnds{0}\\iftikzmarkoncurrentpage{RevisionsStrikeEnd#1}\\def\\RevisionsEnds{1}\\path(pic cs:RevisionsStrikeEnd#1)coordinate(RevisionsTo);\\fi",
	"\\RevisionsAt{RevisionsFrom}\\RevisionsXs\\RevisionsYs\\RevisionsAt{RevisionsTo}\\RevisionsXe\\RevisionsYe\\edef\\RevisionsN{\\the\\numexpr\\dimexpr\\RevisionsYs-\\RevisionsYe\\relax/\\dimexpr#2\\relax\\relax}\\ifnum\\RevisionsN<0 \\def\\RevisionsN{0}\\fi",
	"\\ifnum\\RevisionsStarts\\RevisionsEnds\\RevisionsColumnNow>0 \\foreach\\RevisionsK in{0,...,\\RevisionsN}{\\edef\\RevisionsLine{{\\ifnum\\RevisionsK=0 \\RevisionsXs\\else\\RevisionsLeft\\fi}{\\ifnum\\RevisionsK=\\RevisionsN\\space\\RevisionsXe\\else\\RevisionsRight\\fi}{\\the\\dimexpr\\RevisionsYs-(\\RevisionsYs-\\RevisionsYe)*\\RevisionsK/\\ifnum\\RevisionsN=0 1\\else\\RevisionsN\\fi+#3\\relax}}\\expandafter\\RevisionsStrikeLine\\RevisionsLine}\\fi% none on a page of floats",
	"\\end{tikzpicture}}",
	"\\def\\RevisionsStrikeLine#1#2#3{\\draw(#1,#3)--(#2,#3);}% one line of struck-out text",
	"\\edef\\RevisionsDeleted{\\csname Changes@optiondeletedmarkup\\endcsname}\\def\\RevisionsSout{sout}",
	"\\ifx\\RevisionsDeleted\\RevisionsSout\\ifdefined\\setdeletedmarkup\\ifdefined\\AddToHook\\ifdefined\\RevisionsTikzmark",
	"\\usepackage{tikz}\\usetikzlibrary{tikzmark}\\RevisionsColumn\\newcount\\RevisionsStrikes\\def\\RevisionsPending{}",
	"\\AddToHook{shipout/foreground}{\\let\\RevisionsNow\\RevisionsPending\\gdef\\RevisionsPending{}\\RevisionsNow}% each page draws its strikes and keeps the rest",
	"\\setdeletedmarkup{\\leavevmode\\global\\advance\\RevisionsStrikes1 \\xglobal\\colorlet{RevisionsStrike\\the\\RevisionsStrikes}{.}\\xdef\\RevisionsPending{\\unexpanded\\expandafter{\\RevisionsPending}\\noexpand\\RevisionsStrike{\\the\\RevisionsStrikes}{\\the\\dimexpr\\ifdim\\baselineskip>0pt \\baselineskip\\else\\normalbaselineskip\\fi\\relax}{\\the\\dimexpr.5ex+.2pt\\relax}{0}}\\expandafter\\RevisionsMarks\\expandafter{\\the\\RevisionsStrikes}{#1}}",
	"\\fi\\fi\\fi\\fi",
	"\\ifdefined\\setuptodonotes\\ifdefined\\AddToHook",
	"\\setuptodonotes{size=\\footnotesize}",
	"\\AddToHook{cmd/@todonotes@drawMarginNoteWithLine/before}{\\ifdefined\\RevisionsNoteSeen\\else\\global\\let\\RevisionsNoteSeen\\relax\\immediate\\write\\csname @auxout\\endcsname{\\string\\global\\string\\let\\string\\RevisionsMarginNotes\\string\\relax}\\fi}% tells the next run",
	"\\AtBeginDocument{\\ifdefined\\RevisionsMarginNotes\\ifdim\\marginparwidth<2in \\setlength\\marginparwidth{2in}\\fi",
	"\\dimen0=\\dimexpr1.25in+\\hoffset+\\oddsidemargin+\\textwidth+\\marginparsep+\\marginparwidth\\relax",
	"\\ifdim\\paperwidth<\\dimen0 \\paperwidth=\\dimen0 \\fi\\ifdefined\\pdfpagewidth\\pdfpagewidth=\\paperwidth\\fi\\ifdefined\\pagewidth\\pagewidth=\\paperwidth\\fi\\fi}",
	"\\fi\\fi",
];

interface Preamble {
	/** Where `\begin{document}` starts. */
	body: number;
	/** The start of the line after the `\usepackage` that loads changes, at most `body`. */
	changes?: number;
	/** How many `\definechangesauthor` lines there are. */
	authors: number;
	ids: Set<string>;
}

function readPreamble(text: string): Preamble | undefined {
	const nodes = scan(text).children;
	const body = documentEnv(nodes)?.from;
	if (body === undefined) return undefined;
	const p: Preamble = { body, authors: 0, ids: new Set() };
	for (const n of nodes) {
		if (n.from >= body) break;
		const arg = n.kind === "command" ? n.args[1] : undefined;
		if (n.kind !== "command" || !arg?.closed) continue;
		const value = text.slice(arg.from + 1, arg.to - 1);
		if (n.name === "usepackage" && p.changes === undefined) {
			if (value.split(",").some((name) => name.trim() === "changes")) {
				const eol = text.indexOf("\n", n.to);
				p.changes = eol < 0 ? body : Math.min(eol + 1, body);
			}
		} else if (n.name === "definechangesauthor") {
			p.authors++;
			p.ids.add(value.trim());
		}
	}
	return p;
}

/**
 * TeX code as TeX reads it, for telling whether a block still does what
 * Revisions wrote: `%` remarks dropped, every run of white space one space,
 * and none after a command word, so indentation, line breaks and remarks are
 * not changes.
 */
function code(text: string): string {
	return text
		.replace(/(^|[^\\])((?:\\\\)*)%.*$/gm, "$1$2")
		.replace(/\s+/g, " ")
		.replace(/(\\[A-Za-z]+) /g, "$1")
		.trim();
}

const blocks = [layoutBlock, inlineNotes];

/**
 * Where a Revisions block stands in the preamble (text up to `body`):
 * missing when its marker line is not there; current when the lines after
 * the marker, up to the next block or `\begin{document}`, begin with code
 * equal to the block's; changed otherwise, running from the marker to the
 * first line whose code is `\fi\fi`, the block's last; and lost when a
 * changed block has no such line, so its end is unknown.
 * ponytail: the first `\fi\fi` line ends a changed block, which a reformat
 * that splits the layout block's `\fi\fi\fi\fi` line can fool; the dialog
 * shows what goes. Match the old block's lines if that ever bites.
 */
type Found =
	| { state: "missing" | "current" }
	| { state: "changed"; from: number; to: number }
	| { state: "lost"; line: number };

function findBlock(text: string, body: number, block: string[]): Found {
	const pre = text.slice(0, body);
	const mark = pre.indexOf(block[0] ?? "");
	if (mark < 0) return { state: "missing" };
	const bol = pre.lastIndexOf("\n", mark - 1) + 1;
	const from = pre.slice(bol, mark).trim() ? mark : bol;
	const eol = pre.indexOf("\n", mark);
	const start = eol < 0 ? body : eol + 1;
	let limit = body;
	for (const other of blocks) {
		const at = pre.indexOf(other[0] ?? "", start);
		if (at >= 0) limit = Math.min(limit, pre.lastIndexOf("\n", at - 1) + 1);
	}
	const want = code(block.slice(1).join("\n"));
	let end: number | undefined;
	for (let at = start; at < limit; ) {
		const nl = text.indexOf("\n", at);
		const to = nl < 0 || nl >= limit ? limit : nl + 1;
		if (code(text.slice(start, to)) === want) return { state: "current" };
		if (end === undefined && code(text.slice(at, to)) === "\\fi\\fi") end = to;
		at = to;
	}
	if (end === undefined) {
		return { state: "lost", line: text.slice(0, mark).split("\n").length };
	}
	return { state: "changed", from, to: end };
}

// An edit that inserts `lines` at `at` as whole lines, with the line ending
// of the line before.
function insertLines(text: string, at: number, lines: string[]): Edit {
	const nl = text.lastIndexOf("\n", at - 1);
	const eol = nl > 0 && text[nl - 1] === "\r" ? "\r\n" : "\n";
	const lead = at > 0 && text[at - 1] !== "\n" ? eol : "";
	return {
		from: at,
		to: at,
		insert: lead + lines.map((line) => line + eol).join(""),
	};
}

/**
 * Edits to the entry file's text that put in place the preamble lines
 * Revisions needs, as one set, so that `author` can write changes markup and
 * comments compile everywhere and read well: `\usepackage{changes}` when no
 * uncommented `\usepackage[…]{…}` loads the package; the {@link layoutBlock}
 * and the {@link inlineNotes} block, each when it is missing or does
 * something other than Revisions' current block (indentation, line breaks
 * and `%` remarks do not count); and, given an `author`,
 * `\definechangesauthor[name={…}, color=…]{<id>}` when that ID is not
 * declared yet. The package, missing blocks and the author go on their own
 * lines immediately before `\begin{document}`, in that order, except that
 * missing blocks go on the line after a `\usepackage` that already loads
 * changes. A changed block is replaced whole, from its marker line to its
 * closing `\fi\fi` line; refused, with a reason naming the line, when that
 * line is missing. The colour is the next one in a fixed palette of xcolor
 * names, by how many authors the preamble already declares. No edits when
 * nothing is missing or the text has no `\begin{document}`.
 *
 * The entry file is often not the file being edited: apply these edits to
 * the entry file's own text, once the user approves them, before (or
 * together with) the first comment or tracked change in any file of the
 * project. `author.id` is used verbatim and should be letters and digits;
 * `author.name` is escaped.
 */
export function ensurePreamble(
	entryText: string,
	author?: { id: string; name: string },
): Outcome {
	const p = readPreamble(entryText);
	if (!p) return { ok: true, edits: [] };
	const edits: Edit[] = [];
	const lines: string[] = [];
	const missing: string[] = [];
	for (const block of blocks) {
		const found = findBlock(entryText, p.body, block);
		if (found.state === "lost") {
			return refuse(
				`The block Revisions added at line ${found.line} was changed and no longer ends with a \\fi\\fi line, so Revisions cannot tell where it ends. Restore that line or delete the block, then try again.`,
			);
		}
		if (found.state === "missing") missing.push(...block);
		if (found.state === "changed") {
			edits.push({
				...insertLines(entryText, found.from, block),
				to: found.to,
			});
		}
	}
	if (p.changes === undefined) {
		lines.push("\\usepackage{changes}", ...missing);
	} else if (missing.length > 0) {
		edits.push(insertLines(entryText, p.changes, missing));
	}
	if (author && !p.ids.has(author.id)) {
		const color = palette[p.authors % palette.length];
		lines.push(
			`\\definechangesauthor[name={${escapeComment(author.name)}}, color=${color}]{${author.id}}`,
		);
	}
	if (lines.length > 0) edits.push(insertLines(entryText, p.body, lines));
	// An insertion goes before a replacement that starts where it does.
	edits.sort((a, b) => a.from - b.from || a.to - b.to);
	return { ok: true, edits };
}

/**
 * Whether the entry file lacks a current {@link inlineNotes} block, the one
 * that lets comments compile where LaTeX cannot place a margin note: when it
 * is missing or changed. A failed build offers {@link ensurePreamble} then.
 * False for text with no `\begin{document}`.
 */
export function needsInlineNotes(entryText: string): boolean {
	const p = readPreamble(entryText);
	return (
		p !== undefined &&
		findBlock(entryText, p.body, inlineNotes).state !== "current"
	);
}

function documentEnv(nodes: Node[]): Env | undefined {
	return nodes.find((n): n is Env => n.kind === "env" && n.name === "document");
}

function refuse(reason: string): Outcome {
	return { ok: false, reason };
}

// Edits that keep `keep`, a range inside `change`, and drop the rest.
function unwrap(change: Change, keep: Range): Edit[] {
	return [
		{ from: change.from, to: keep.from, insert: "" },
		{ from: keep.to, to: change.to, insert: "" },
	];
}

function remove(range: Range): Edit {
	return { from: range.from, to: range.to, insert: "" };
}

/** `comment`: a `\highlight` around the range; `track`: `\added`, `\deleted` or `\replaced`. */
export type WrapKind = "comment" | "track";

const textCommands = new Set(
	"emph textbf textit texttt underline textsc textsuperscript textsubscript".split(
		" ",
	),
);

// Commands that break the build when they appear inside a changes macro.
const unsafeInside = new Set(
	"footnote url href item par part chapter section subsection subsubsection paragraph subparagraph caption input include subfile".split(
		" ",
	),
);

const cut =
	"The selection cuts through LaTeX markup. Select whole words or whole commands.";

/**
 * Why `range` of `text` cannot be wrapped in a `changes` macro so that the
 * file still compiles, as a sentence to show the user, or `undefined` when
 * it can. An empty range asks whether text can be inserted there.
 *
 * The range must lie in the document body (not the preamble), stay within
 * one paragraph, sit in prose (plain text, a plain `{…}` group, the argument
 * of a text style such as `\emph`, `\footnote`, `\caption` for a comment
 * (the {@link ensurePreamble} block draws it inline), an argument that one
 * of `macros`, the manuscript's own, uses only as a whole caption, directly
 * or through others (see {@link macroRoles}), for a comment, the new text of
 * `\added` or `\replaced`, or the text of `\highlight` for tracking), and not
 * cut through a command, group, math, comment, or environment boundary, nor
 * sit in a list before its first `\item`. What
 * it covers must not include environments, displayed math, verbatim text,
 * LaTeX comments, a raw `&`, commands such as `\footnote`, `\item` or
 * `\section`, or other changes macros (for a comment: other comments). The
 * `changes` package fails to compile those combinations.
 */
export function whyNotWrap(
	text: string,
	range: Range,
	kind: WrapKind,
	macros: Macros = new Map(),
): string | undefined {
	const { from, to } = range;
	const root = scan(text);
	const body = documentEnv(root.children);
	if (body && !(from >= body.begin.to && to <= (body.end?.from ?? body.to))) {
		return "Comments and tracked changes work only in the document text, not in the preamble.";
	}
	// A line break counts with the blank space around it, so taking one line
	// break out of a blank line crosses the paragraph break too.
	let a = from;
	let b = to;
	if (text.slice(from, to).includes("\n")) {
		while (a > 0 && /\s/.test(text[a - 1] ?? "")) a--;
		while (b < text.length && /\s/.test(text[b] ?? "")) b++;
	}
	if (/\n[ \t\r]*\n/.test(text.slice(a, b))) {
		return "The selection spans a paragraph break. Select text within one paragraph.";
	}
	return within(text, root.children, range, kind, macros);
}

function within(
	text: string,
	nodes: Node[],
	range: Range,
	kind: WrapKind,
	macros: Macros,
): string | undefined {
	const { from, to } = range;
	for (const n of nodes) {
		if (n.from >= to || n.to <= from) continue;
		if (from <= n.from && n.to <= to) {
			const why = covered(text, n, kind);
			if (why) return why;
			continue;
		}
		// `n` straddles an end of the range or contains all of it.
		switch (n.kind) {
			case "text":
				continue;
			case "math":
				return "The selection is inside math. Select the whole formula instead.";
			case "comment":
				return "The selection is inside a LaTeX comment (a line part starting with %).";
			case "group":
				if (!n.bracket && n.closed && from > n.from && to < n.to) {
					return within(text, n.children, range, kind, macros);
				}
				return cut;
			case "command": {
				const arg = n.args.find(
					(a) => a && !a.bracket && a.closed && from > a.from && to < a.to,
				);
				if (!arg) return changeOf(text, n) ? inChange : cut;
				if (!prose(text, n, arg.from, kind, macros)) {
					return changeOf(text, n) ? inChange : notProse;
				}
				return within(text, arg.children, range, kind, macros);
			}
			case "env":
				if (lists.has(n.name) && !afterFirstItem(n, from)) {
					return "The selection is in a list before its first item.";
				}
				if (n.end && from >= n.begin.to && to <= n.end.from) {
					return within(text, n.children, range, kind, macros);
				}
				return "The selection crosses the start or end of a list, figure, or other environment.";
			default:
				return cut;
		}
	}
	return undefined;
}

const lists = new Set(["itemize", "enumerate", "description"]);

// Text in a list before its first `\item` does not compile.
function afterFirstItem(list: Env, at: number): boolean {
	const item = list.children.find(
		(n) => n.kind === "command" && n.name === "item",
	);
	return item !== undefined && at >= item.to;
}

const inChange =
	"The selection is inside another comment or tracked change, where a new one cannot go.";
const notProse =
	"The selection is inside a command argument that is not running text.";

// Whether the brace argument starting at `argFrom` of `cmd` is running text.
function prose(
	text: string,
	cmd: Command,
	argFrom: number,
	kind: WrapKind,
	macros: Macros,
): boolean {
	if (textCommands.has(cmd.name)) return true;
	if (cmd.name === "footnote") return true;
	if (cmd.name === "caption") return kind === "comment";
	if (macroCaption(cmd, argFrom, macros)) return kind === "comment";
	const change = changeOf(text, cmd);
	if (change?.text.from !== argFrom + 1) return false;
	if (change.kind === "added" || change.kind === "replaced") return true;
	return change.kind === "highlight" && kind === "track";
}

// Whether the brace argument starting at `argFrom` of `cmd`, one of the
// manuscript's macros, becomes only the whole text of captions, so that it
// takes a comment as `\caption` does.
function macroCaption(cmd: Command, argFrom: number, macros: Macros): boolean {
	const macro = macros.get(cmd.name);
	if (!macro) return false;
	const n = macroArgs(macro, cmd.args).args.findIndex(
		(a) => typeof a === "object" && a.from === argFrom,
	);
	const uses = macroRoles(cmd.name, macros).uses.get(n + 1);
	return uses?.size === 1 && uses.has("caption");
}

// Why a node wholly inside the range cannot be wrapped, if it cannot.
function covered(text: string, n: Node, kind: WrapKind): string | undefined {
	switch (n.kind) {
		case "text":
			return text.slice(n.from, n.to).includes("&")
				? "The selection includes a table column separator (&)."
				: undefined;
		case "comment":
			return "The selection includes a LaTeX comment (a line part starting with %).";
		case "verbatim":
			return "The selection includes verbatim text.";
		case "math":
			return n.display
				? "The selection includes a displayed equation."
				: undefined;
		case "env":
			return "The selection includes a whole list, figure, or other environment.";
		case "command": {
			if (unsafeInside.has(n.name)) {
				return `The selection includes \\${n.name}, which cannot be inside a comment or tracked change.`;
			}
			const change = changeOf(text, n);
			if (change && kind === "track") {
				return "The selection includes another tracked change or comment.";
			}
			if (
				change &&
				(change.kind === "highlight" ||
					change.kind === "comment" ||
					change.comment !== undefined)
			) {
				return "The selection includes another comment.";
			}
			break;
		}
	}
	if ("children" in n) {
		for (const child of n.children) {
			const why = covered(text, child, kind);
			if (why) return why;
		}
	}
	return undefined;
}
