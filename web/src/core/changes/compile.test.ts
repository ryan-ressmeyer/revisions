// Builds the fixture manuscript with every kind of markup this module writes,
// with the real `changes` package. Skipped when TeX is not installed.
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { findChanges } from "../latex/changes";
import { buildIndex, definedMacros } from "../latex/project";
import {
	addComment,
	addHighlight,
	applyEdits,
	type Edit,
	ensurePreamble,
	replyToComment,
} from "./changes";
import { trackEdit } from "./track";

/** ensurePreamble's edits, failing the test if it refuses. */
function prepared(text: string, author?: { id: string; name: string }): Edit[] {
	const outcome = ensurePreamble(text, author);
	if (!outcome.ok) throw new Error(outcome.reason);
	return outcome.edits;
}

const hasLatexmk = spawnSync("latexmk", ["-v"]).status === 0;
const title = `the fixture with comments, tracked changes and new authors compiles${hasLatexmk ? "" : " (skipped: latexmk is not on PATH)"}`;

class Doc {
	constructor(public text: string) {}

	at(needle: string): number {
		const i = this.text.indexOf(needle);
		if (i < 0) throw new Error(`no ${needle}`);
		return i;
	}

	apply(edits: Edit[]): void {
		this.text = applyEdits(this.text, edits);
	}

	/** Adds a comment as the editor does, with the document's own macros. */
	comment(needle: string, author: string, note: string): void {
		const from = this.at(needle);
		const index = buildIndex([{ path: "main.tex", text: this.text }]);
		const r = addComment(
			this.text,
			{ from, to: from + needle.length },
			author,
			note,
			definedMacros(index, "main.tex", "main.tex"),
		);
		if (!r.ok) throw new Error(`${needle}: ${r.reason}`);
		this.apply(r.edits);
	}

	/** Replies to every comment in the document. */
	reply(author: string, reply: string): void {
		this.apply(
			findChanges(this.text).flatMap((c) =>
				replyToComment(this.text, c, author, reply),
			),
		);
	}

	highlight(needle: string, author: string): void {
		const from = this.at(needle);
		const r = addHighlight(
			this.text,
			{ from, to: from + needle.length },
			author,
		);
		if (!r.ok) throw new Error(`${needle}: ${r.reason}`);
		this.apply(r.edits);
	}

	// Tracked keystrokes from `cursor`: text, "backspace" or "delete".
	keys(cursor: number, strokes: string[], author = "RR"): number {
		for (const key of strokes) {
			const edit =
				key === "backspace"
					? { from: cursor - 1, to: cursor, insert: "" }
					: key === "delete"
						? { from: cursor, to: cursor + 1, insert: "" }
						: { from: cursor, to: cursor, insert: key };
			cursor = this.edit(edit, author, key === "delete");
		}
		return cursor;
	}

	// A tracked edit; returns the cursor.
	edit(edit: Edit, author = "RR", forward = false): number {
		const r = trackEdit(this.text, edit, author, forward);
		if (!r.tracked) throw new Error(`untracked: ${JSON.stringify(edit)}`);
		this.apply(r.edits);
		return r.cursor;
	}

	replace(needle: string, insert: string, author = "RR"): number {
		const from = this.at(needle);
		return this.edit({ from, to: from + needle.length, insert }, author);
	}

	// Has the build log the number of lines of the paragraph from `start` to
	// `end` (Built.lines). A page break and \typeout both reset \prevgraf, so
	// the same paragraph is set first in a box that is never shipped out, and
	// the count is kept with \xdef before it is printed.
	countLines(start: string, end: string): void {
		const para = this.text.slice(this.at(start), this.at(end) + end.length);
		this.text = this.text.replace(
			para,
			() =>
				`\\setbox0\\vbox{${para}\\par\\xdef\\Lines{\\the\\prevgraf}}\\typeout{PROBE lines \\Lines}\n${para}`,
		);
	}
}

test.skipIf(!hasLatexmk)(
	title,
	() => {
		const dir = mkdtempSync(join(tmpdir(), "revisions-changes-"));
		cpSync(new URL("../../../../testdata/manuscript", import.meta.url), dir, {
			recursive: true,
		});
		const main = new Doc(readFileSync(join(dir, "main.tex"), "utf8"));
		main.apply(prepared(main.text, { id: "RR", name: "Ryan_R & {co} 100%" }));
		main.apply(prepared(main.text, { id: "AB", name: "Ada" }));

		main.comment(
			"$g = R_{\\text{post}} / R_{\\text{pre}}$ summarizes",
			"RR",
			"100% of {this} & that_#1 \\ ~^$\nsecond line",
		);
		main.comment("\\textcite{rucci2015} argue", "AB", "Is this fair?");
		// Typing inside commented text nests an \added in the \highlight.
		main.keys(main.at(" argue}") + " argue".length, [..." strongly"]);
		main.replace(
			"small, rapid jumps called \\emph{microsaccades} \\parencite{rolfs2009}",
			"",
		);
		main.replace("of contrast $c$", "");
		const typed = main.replace("drift", "w");
		main.keys(typed, [..."ander"]);
		main.keys(main.at("never still") + 5, Array(5).fill("backspace"));
		main.keys(main.at("not written yet") + 4, Array(8).fill("delete"));
		main.keys(main.at("still.") + 6, [
			..." Truly so, $x^2$ ",
			"\\cite{rolfs2009}",
			".",
		]);
		main.replace("larger", "bigger", "AB");
		main.highlight("steady fixation", "AB");
		main.replace("Low", "");
		writeFileSync(join(dir, "main.tex"), main.text);

		const methodsPath = join(dir, "sections", "methods.tex");
		const methods = new Doc(readFileSync(methodsPath, "utf8"));
		methods.replace("velocity threshold", "speed criterion", "AB");
		methods.comment("below \\vdeg{1}", "AB", "Why 1 degree?");
		writeFileSync(methodsPath, methods.text);

		const out = join(dir, "out");
		const run = spawnSync(
			"latexmk",
			[
				"-norc",
				"-pdf",
				"-interaction=nonstopmode",
				"-halt-on-error",
				"-no-shell-escape",
				`-outdir=${out}`,
				"main.tex",
			],
			{ cwd: dir, encoding: "utf8" },
		);
		const log = run.status === 0 ? "" : readLog(join(out, "main.log"));
		expect(run.status, `${main.text}\n${log}`).toBe(0);
	},
	120_000,
);

function readLog(path: string): string {
	try {
		return readFileSync(path, "utf8").split("\n").slice(-40).join("\n");
	} catch {
		return `no log at ${path}`;
	}
}

// Comments where LaTeX cannot place a margin note. The changes package draws
// a comment as a todonotes margin note, which fails inside floats, boxes,
// table cells, footnotes and boxed abstracts unless the preamble block that
// ensurePreamble writes draws it inline there.

const engines = ["pdflatex", "xelatex", "lualatex"].filter(
	(e) => spawnSync(e, ["--version"]).status === 0,
);
const hasFile = (name: string) =>
	spawnSync("kpsewhich", [name], { encoding: "utf8" }).stdout.trim() !== "";
const hasClass = (cls: string) => hasFile(`${cls}.cls`);
const hasPackage = (pkg: string) => hasFile(`${pkg}.sty`);
const hasBiber = spawnSync("biber", ["--version"]).status === 0;

// Test-only hooks on todonotes' two ways of drawing a note print each
// comment's text to the log, so a test can tell an inline note from a margin
// note. They rely on internal names of todonotes and changes. At the end, the
// PDF page width (LuaTeX's \pagewidth, or \pdfpagewidth) and the note width.
const probes = String.raw`\makeatletter
\AddToHook{cmd/@todonotes@drawInlineNote/before}{\typeout{PROBE inline: \Changes@highlight@comment}}
\AddToHook{cmd/@todonotes@drawMarginNoteWithLine/before}{\typeout{PROBE margin: \Changes@highlight@comment}}
\AtEndDocument{\typeout{PROBE page \the\ifdefined\pagewidth\pagewidth\else\pdfpagewidth\fi\space notes \the\marginparwidth}}
\AddToHook{cmd/RevisionsDrawBand/before}{\typeout{PROBE highlight drawn on page \thepage}}
\AddToHook{cmd/RevisionsStrikeLine/before}{\typeout{PROBE strike drawn on page \thepage}}
\def\ProbeY#1#2{\def#2{none}\iftikzmarkoncurrentpage{#1}\path(pic cs:#1)coordinate(probe mark);\pgfpointanchor{probe mark}{center}\edef#2{\the\pgf@y}\fi}
\AddToHook{cmd/RevisionsPageNode/after}{\pgfpointanchor{page}{north}\edef\ProbeNorth{\the\pgf@y}\pgfpointanchor{page}{south}\edef\ProbeSouth{\the\pgf@y}\ProbeY{probe footnote}\ProbeFootnote\ProbeY{probe caption}\ProbeCaption\typeout{PROBE text on page \thepage: \ProbeNorth\space to \ProbeSouth, footnote \ProbeFootnote, caption \ProbeCaption}}
\makeatother
`;

interface Built {
	status: number | null;
	log: string;
	/** How each comment was drawn, by its text: "inline", "margin" or both. */
	notes: Map<string, Set<string>>;
	/** Width of the PDF page and of margin notes, in TeX points. */
	page: number;
	noteWidth: number;
	/** The page of each highlight band tikzmark drew, in order. */
	highlightPages: number[];
	/** The page of each line of struck-out text drawn, in order. */
	strikePages: number[];
	/**
	 * The text a highlight band or strike may cover on its page, from the
	 * first baseline down to the last, in points from the picture's origin,
	 * with the probe footnote and caption marks on that page.
	 */
	textAreas: {
		page: number;
		north: number;
		south: number;
		footnote?: number;
		caption?: number;
	}[];
	/** Pages that hold only floats, from a \write in each float. */
	floatPages: number[];
	/** The lines of the paragraph Doc.countLines marked. */
	lines: number;
}

const letterWidth = 614.295; // 8.5in in TeX points

/** Runs `engine` `passes` times in `dir`; the log is the last pass's. */
function build(
	engine: string,
	text: string,
	dir = mkdtempSync(join(tmpdir(), "revisions-notes-")),
	passes = 1,
): Built {
	writeFileSync(
		join(dir, "main.tex"),
		text.replace("\\begin{document}", `${probes}\\begin{document}`),
	);
	let status: number | null = null;
	for (let i = 0; i < passes; i++) {
		status = spawnSync(
			engine,
			[
				"-interaction=nonstopmode",
				"-halt-on-error",
				"-no-shell-escape",
				"main.tex",
			],
			{
				cwd: dir,
				encoding: "utf8",
				env: { ...process.env, max_print_line: "10000" },
			},
		).status;
		if (status !== 0) break;
	}
	let log = "";
	try {
		log = readFileSync(join(dir, "main.log"), "utf8");
	} catch {}
	const notes = new Map<string, Set<string>>();
	for (const [, how, comment] of log.matchAll(
		/^PROBE (inline|margin): (.*)$/gm,
	)) {
		const key = comment?.trim() ?? "";
		notes.set(key, (notes.get(key) ?? new Set()).add(how ?? ""));
	}
	const size = log.match(/^PROBE page ([\d.]+)pt notes ([\d.]+)pt$/m);
	return {
		status,
		log,
		notes,
		page: Number(size?.[1] ?? Number.NaN),
		noteWidth: Number(size?.[2] ?? Number.NaN),
		highlightPages: [
			...log.matchAll(/^PROBE highlight drawn on page (\d+)$/gm),
		].map((m) => Number(m[1])),
		strikePages: [...log.matchAll(/^PROBE strike drawn on page (\d+)$/gm)].map(
			(m) => Number(m[1]),
		),
		textAreas: [
			...log.matchAll(
				/^PROBE text on page (\d+): (-?[\d.]+)pt to (-?[\d.]+)pt, footnote (?:none|(-?[\d.]+)pt), caption (?:none|(-?[\d.]+)pt)$/gm,
			),
		].map(([, page, north, south, footnote, caption]) => ({
			page: Number(page),
			north: Number(north),
			south: Number(south),
			footnote: footnote ? Number(footnote) : undefined,
			caption: caption ? Number(caption) : undefined,
		})),
		floatPages: [
			...new Set(
				[...log.matchAll(/^PROBE float page (\d+)$/gm)].map((m) =>
					Number(m[1]),
				),
			),
		],
		lines: Number(log.match(/^PROBE lines (\d+)$/m)?.[1]),
	};
}

const gale = { id: "GH", name: "Gale Harper" };

/**
 * A document with a comment in each place and, after each, a comment in
 * body text. `rich` places get their comment through addComment, as the
 * editor adds it; the others (box arguments, which the editor refuses as not
 * running text) are written by hand, as in the source view.
 */
function placesDoc(
	cls: string,
	packages: string,
	places: { name: string; tex: string; rich: boolean }[],
): Doc {
	const doc = new Doc(
		[
			`\\documentclass{${cls}}`,
			packages,
			"\\begin{document}",
			...places.flatMap((p) => [
				p.tex.replace("WORDS", `in ${p.name} words`),
				"",
				`Body text after-${p.name} words.`,
				"",
			]),
			"\\end{document}",
			"",
		].join("\n"),
	);
	doc.apply(prepared(doc.text, gale));
	for (const p of places) {
		if (p.rich) doc.comment(`in ${p.name} words`, "GH", p.name);
		else
			doc.text = doc.text.replace(
				`in ${p.name} words`,
				`\\highlight[id=GH, comment={${p.name}}]{in ${p.name} words}`,
			);
		doc.comment(`after-${p.name} words`, "GH", `after ${p.name}`);
	}
	return doc;
}

function expectInlineThenMargin(built: Built, names: string[], text: string) {
	expect(
		built.status,
		`${text}\n${built.log.split("\n").slice(-40).join("\n")}`,
	).toBe(0);
	for (const name of names) {
		expect(built.notes.get(name), name).toEqual(new Set(["inline"]));
		expect(built.notes.get(`after ${name}`), `after ${name}`).toEqual(
			new Set(["margin"]),
		);
	}
}

// Figure macros shaped like a manuscript's: the caption is measured in a box
// before the float places it, and a second macro passes its caption on to
// the first and adds a continued caption on the next float page.
const figureMacros = [
	"\\newsavebox{\\capbox}",
	"\\newcommand{\\fig}[3]{%",
	"\\begin{figure}[p]",
	"\\setbox\\capbox=\\vbox{\\hsize=\\textwidth\\caption{#2}\\label{#3}}%",
	"\\vbox{%",
	"\\hbox to \\textwidth{\\hfil",
	"% A rule stands in for the graphic.",
	"\\rule{#1}{1in}\\hfil}%",
	"\\nointerlineskip\\box\\capbox}%",
	"\\end{figure}%",
	"}",
	"\\newcommand{\\figsplit}[4]{%",
	"\\fig{#1}{#2}{#3}%",
	"\\begin{figure}[p]",
	"\\addtocounter{figure}{-1}%",
	"\\let\\continuedfigure\\thefigure",
	"\\renewcommand{\\thefigure}{\\continuedfigure{} (continued)}%",
	"\\caption{#4}%",
	"\\end{figure}%",
	"}",
].join("\n");

const articlePlaces = [
	{ name: "figure", tex: "\\begin{figure}WORDS.\\end{figure}", rich: true },
	{ name: "figure*", tex: "\\begin{figure*}WORDS.\\end{figure*}", rich: true },
	{ name: "table", tex: "\\begin{table}WORDS.\\end{table}", rich: true },
	{ name: "table*", tex: "\\begin{table*}WORDS.\\end{table*}", rich: true },
	{
		name: "caption",
		tex: "\\begin{figure}\\centering X\\caption{WORDS.}\\end{figure}",
		rich: true,
	},
	{
		name: "macro caption",
		tex: "\\figsplit{2in}{WORDS.}{fig:macro}{Continued.}",
		rich: true,
	},
	{
		name: "continued caption",
		tex: "\\figsplit{2in}{First.}{fig:continued}{WORDS.}",
		rich: true,
	},
	{
		name: "tabular",
		tex: "\\begin{tabular}{ll}a & WORDS\\\\\n\\end{tabular}",
		rich: true,
	},
	{
		name: "p column",
		tex: "\\begin{tabular}{p{4cm}l}WORDS & b\\\\\n\\end{tabular}",
		rich: true,
	},
	{
		name: "tabular*",
		tex: "\\begin{tabular*}{\\linewidth}{ll}a & WORDS\\\\\n\\end{tabular*}",
		rich: true,
	},
	{
		name: "tabularx",
		tex: "\\begin{tabularx}{\\linewidth}{lX}a & WORDS\\\\\n\\end{tabularx}",
		rich: true,
	},
	{
		name: "longtable",
		tex: "\\begin{longtable}{ll}a & WORDS\\\\\n\\end{longtable}",
		rich: true,
	},
	{
		name: "minipage",
		tex: "\\begin{minipage}{5cm}WORDS.\\end{minipage}",
		rich: true,
	},
	{ name: "footnote", tex: "Text\\footnote{WORDS.} more.", rich: true },
	{
		name: "minipage footnote",
		tex: "\\begin{minipage}{5cm}Text\\footnote{WORDS.}\\end{minipage}",
		rich: true,
	},
	{
		name: "abstract",
		tex: "\\begin{abstract}WORDS.\\end{abstract}",
		rich: true,
	},
	{ name: "parbox", tex: "\\parbox{5cm}{WORDS.}", rich: false },
	{ name: "fbox", tex: "\\fbox{WORDS.}", rich: false },
	{ name: "mbox", tex: "\\mbox{WORDS.}", rich: false },
	{ name: "colorbox", tex: "\\colorbox{yellow}{WORDS.}", rich: false },
];

describe.each(engines)("with %s", (engine) => {
	test("a comment in each place that cannot hold a margin note compiles inline, and body comments after it stay in the margin", () => {
		const doc = placesDoc(
			"article",
			`\\usepackage{tabularx,longtable}\n${figureMacros}`,
			articlePlaces,
		);
		expectInlineThenMargin(
			build(engine, doc.text),
			articlePlaces.map((p) => p.name),
			doc.text,
		);
	}, 120_000);

	// verbatim and comment redefine \\comment, so a reply must not use it.
	test.each(["verbatim", "comment"].filter(hasPackage))(
		"a thread in each place, and on a tracked change, compiles with %s loaded after changes, and all of it is drawn",
		(pkg) => {
			const doc = placesDoc(
				"article",
				`\\usepackage{changes}\n\\usepackage{${pkg},tabularx,longtable}\n${figureMacros}`,
				articlePlaces,
			);
			doc.text = doc.text.replace(
				"\\end{document}",
				"\\added[id=GH, comment={added}]{New words}.\\typeout{PROBE last words}\n$&",
			);
			doc.reply("RR", "Yes, 50% of {cells}\nor so.");
			doc.reply("GH", "Thanks.");
			const built = build(engine, doc.text);
			// The whole thread as the log prints it, in one note.
			const replies =
				"\\newline {}\\textbf {RR:} Yes, 50\\% of \\{cells\\}\\newline {}or so.\\newline {}\\textbf {GH:} Thanks.";
			expectInlineThenMargin(
				built,
				articlePlaces.map((p) => p.name + replies),
				doc.text,
			);
			// Nothing after a thread is lost.
			expect(built.log).toMatch(/^PROBE last words$/m);
		},
		120_000,
	);

	test.skipIf(!hasClass("elsarticle"))(
		"elsarticle: comments in the abstract and keywords in frontmatter compile inline",
		() => {
			const doc = placesDoc("elsarticle", "", [
				{
					name: "abstract",
					tex: "\\begin{frontmatter}\\title{T}\\begin{abstract}WORDS.\\end{abstract}\\begin{keyword}in keywords words\\end{keyword}\\end{frontmatter}",
					rich: true,
				},
			]);
			doc.comment("in keywords words", "GH", "keywords");
			const built = build(engine, doc.text);
			expectInlineThenMargin(built, ["abstract"], doc.text);
			expect(built.notes.get("keywords")).toEqual(new Set(["inline"]));
		},
		120_000,
	);

	test.skipIf(!hasClass("amsart"))(
		"amsart: a comment in the abstract compiles inline",
		() => {
			const places = [
				{
					name: "abstract",
					tex: "\\title{T}\\begin{abstract}WORDS.\\end{abstract}\\maketitle",
					rich: true,
				},
			];
			const doc = placesDoc("amsart", "", places);
			expectInlineThenMargin(build(engine, doc.text), ["abstract"], doc.text);
		},
		120_000,
	);

	test("a highlight wraps with its text, across a page break, whatever citations and units it holds", () => {
		// Commands that break highlighters which split text into words.
		const units = hasPackage("siunitx");
		const long = `a commented passage citing \\citep[see also][p.~3]{k} and \\cite{a,b}${units ? ", lasting \\SI{3}{\\milli\\second}" : ""}, ${"and running on ".repeat(500)}to its end`;
		const doc = new Doc(
			[
				"\\documentclass{article}",
				"\\usepackage[margin=0.75in]{geometry}",
				"\\usepackage{natbib}",
				...(units ? ["\\usepackage{siunitx}"] : []),
				"\\usepackage{hyperref}",
				"\\begin{document}",
				`Before ${long}.`,
				"\\end{document}",
				"",
			].join("\n"),
		);
		doc.apply(prepared(doc.text, gale));
		doc.comment(long, "GH", "long");
		const built = build(engine, doc.text, undefined, 2);
		expect(built.status, `${doc.text}\n${built.log}`).toBe(0);
		expect(built.log).toMatch(/\(2 pages/);
		expect(built.log).not.toMatch(/Overfull \\hbox/);
		expect(built.highlightPages).toEqual([1, 2]);
		expect(built.notes.get("long")).toEqual(new Set(["margin"]));
	}, 120_000);

	// Commands that break ulem's \sout, the default deleted markup of changes,
	// natbib's once its citations resolve.
	const units = hasPackage("siunitx");
	const fragile = `\\citep{k}, \\citet[p.~3]{k} and \\citep[see][p.~3]{k}${units ? ", lasting \\SI{3}{\\milli\\second} or \\qty{4}{\\milli\\second}" : ""}`;
	const natbibDoc = (body: string[]) =>
		new Doc(
			[
				"\\documentclass{article}",
				"\\usepackage[margin=0.75in]{geometry}",
				"\\usepackage{natbib}",
				...(units ? ["\\usepackage{siunitx}"] : []),
				"\\usepackage{hyperref}",
				"\\begin{document}",
				...body,
				"\\begin{thebibliography}{1}\\bibitem[Rolfs(2009)]{k} M. Rolfs. Microsaccades. 2009.\\end{thebibliography}",
				"\\end{document}",
				"",
			].join("\n"),
		);

	test("a tracked deletion is struck on each of its lines, across a page break, whatever citations and units it holds", () => {
		const long = `a deleted passage citing ${fragile}, ${"and running on ".repeat(500)}to its end`;
		const doc = natbibDoc([`Before ${long} after.`]);
		doc.apply(prepared(doc.text, gale));
		doc.replace(long, "", "GH");
		doc.countLines("Before ", " after.");
		const built = build(engine, doc.text, undefined, 2);
		expect(built.status, `${doc.text}\n${built.log}`).toBe(0);
		expect(built.strikePages).toHaveLength(built.lines);
		expect(new Set(built.strikePages)).toEqual(new Set([1, 2]));
	}, 120_000);

	test("text deleted inside a comment and the old text of a replacement are struck, and the comment keeps its highlight", () => {
		const deleted = `deleted words${units ? " \\SI{3}{\\metre}" : ""}`;
		const doc = natbibDoc([
			`A replaced citation ${fragile} here.`,
			"",
			`Some ${deleted} in highlighted text.`,
		]);
		doc.apply(prepared(doc.text, gale));
		doc.comment(`Some ${deleted} in highlighted text`, "GH", "c");
		doc.replace(deleted, "", "GH");
		doc.replace(fragile, "a newer study", "GH");
		const built = build(engine, doc.text, undefined, 2);
		expect(built.status, `${doc.text}\n${built.log}`).toBe(0);
		expect(built.strikePages).toEqual([1, 1]);
		expect(built.highlightPages).toEqual([1]);
	}, 120_000);

	test.skipIf(!hasPackage("biblatex") || !hasBiber)(
		"a tracked deletion holding biblatex citations with options compiles and is struck",
		() => {
			const dir = mkdtempSync(join(tmpdir(), "revisions-biblatex-"));
			writeFileSync(
				join(dir, "refs.bib"),
				"@article{k, author={Rolfs, Martin}, title={Microsaccades}, journal={Vision Research}, year={2009}}\n",
			);
			const doc = new Doc(
				[
					"\\documentclass{article}",
					"\\usepackage[backend=biber]{biblatex}",
					"\\addbibresource{refs.bib}",
					"\\usepackage{hyperref}",
					"\\begin{document}",
					"As shown \\parencite[p.~3]{k}, \\parencite[see][p.~3]{k} and \\cite[p.~3]{k} before.",
					"\\printbibliography",
					"\\end{document}",
					"",
				].join("\n"),
			);
			doc.apply(prepared(doc.text, gale));
			doc.replace(
				"\\parencite[p.~3]{k}, \\parencite[see][p.~3]{k} and \\cite[p.~3]{k}",
				"",
				"GH",
			);
			expect(build(engine, doc.text, dir).status).toBe(0);
			expect(spawnSync("biber", ["main"], { cwd: dir }).status).toBe(0);
			const built = build(engine, doc.text, dir, 2);
			expect(built.status, `${doc.text}\n${built.log}`).toBe(0);
			expect(built.strikePages).toEqual([1]);
		},
		120_000,
	);

	test("a deletion and a highlight across pages mark only their own lines, not a footnote, a top figure or a page of floats", () => {
		const run = "and running on ".repeat(1000);
		const deleted = `a deleted passage ${run}to its end`;
		const highlighted = `a highlighted passage ${run}to its end`;
		const floatPage = (caption: string) =>
			`\\begin{figure}[p]\\centering\\rule{3in}{6in}\\write-1{PROBE float page \\thepage}\\caption{${caption}}\\end{figure}`;
		const doc = new Doc(
			[
				"\\documentclass{article}",
				"\\usepackage[margin=0.75in]{geometry}",
				"\\begin{document}",
				"A footnote\\footnote{\\tikzmark{probe footnote}A footnote that is not deleted.} here.",
				"",
				"\\begin{figure}[t]\\centering\\rule{3in}{1in}\\caption{\\protect\\tikzmark{probe caption}A top figure.}\\end{figure}",
				floatPage("A page of floats."),
				`Deleted: ${deleted} done.`,
				"",
				floatPage("Another page of floats."),
				`Highlighted: ${highlighted} done.`,
				"\\end{document}",
				"",
			].join("\n"),
		);
		doc.apply(prepared(doc.text, gale));
		doc.replace(deleted, "", "GH");
		doc.highlight(highlighted, "GH");
		doc.countLines("Deleted: ", " done.");
		const built = build(engine, doc.text, undefined, 3);
		expect(built.status, `${doc.text}\n${built.log}`).toBe(0);
		expect(built.floatPages).toHaveLength(2);
		expect(built.strikePages).toHaveLength(built.lines);
		expect(built.highlightPages).not.toHaveLength(0);
		for (const page of built.floatPages) {
			expect(built.strikePages).not.toContain(page);
			expect(built.highlightPages).not.toContain(page);
		}
		const besideFootnote = built.textAreas.filter((a) => a.footnote);
		const belowCaption = built.textAreas.filter((a) => a.caption);
		expect(besideFootnote).not.toHaveLength(0);
		expect(belowCaption).not.toHaveLength(0);
		for (const area of besideFootnote) {
			expect(area.south).toBeGreaterThan(area.footnote ?? 0);
		}
		for (const area of belowCaption) {
			expect(area.north).toBeLessThan(area.caption ?? 0);
		}
	}, 180_000);

	test("a margin note widens the page to give notes a 2in column, and resolving the last one brings back the paper width", () => {
		const doc = new Doc(
			[
				"\\documentclass{article}",
				"\\usepackage[margin=0.75in]{geometry}",
				"\\begin{document}",
				"Some body text.",
				"\\newpage",
				"A second page.",
				"\\end{document}",
				"",
			].join("\n"),
		);
		doc.apply(prepared(doc.text, gale));
		doc.comment("body text", "GH", "body");
		const dir = mkdtempSync(join(tmpdir(), "revisions-column-"));
		const wide = build(engine, doc.text, dir, 2);
		expect(wide.status, wide.log).toBe(0);
		expect(wide.noteWidth).toBeGreaterThanOrEqual(144.54); // 2in
		expect(wide.page).toBeGreaterThan(letterWidth);
		expect(wide.log).not.toMatch(/Overfull \\hbox/);

		const resolved = doc.text.replace(
			"\\highlight[id=GH, comment={body}]{body text}",
			"body text",
		);
		expect(resolved).not.toContain("\\highlight");
		const plain = build(engine, resolved, dir, 2);
		expect(plain.status, plain.log).toBe(0);
		expect(plain.page).toBe(letterWidth);
	}, 120_000);
});

const owner = [
	"\\documentclass{article}",
	"\\usepackage{changes}",
	"\\definechangesauthor[name={Gale Harper}, color=blue]{GH}",
	"\\begin{document}",
	"\\begin{figure}\\highlight[id=GH, comment={figure}]{Trace}.\\end{figure}",
	"Body \\highlight[id=GH, comment={body}]{text}.",
	"\\end{document}",
	"",
].join("\n");

test.skipIf(!engines.includes("pdflatex"))(
	"without the block a comment in a figure stops the build with Float(s) lost, and adding the blocks fixes it",
	() => {
		const broken = build("pdflatex", owner);
		expect(broken.status).not.toBe(0);
		expect(broken.log).toContain("Float(s) lost");
		const fixed = applyEdits(owner, prepared(owner));
		const built = build("pdflatex", fixed);
		expect(built.status, built.log).toBe(0);
		expect(built.notes.get("figure")).toEqual(new Set(["inline"]));
		expect(built.notes.get("body")).toEqual(new Set(["margin"]));
	},
	60_000,
);

test.skipIf(!engines.includes("pdflatex"))(
	"the blocks do nothing without todonotes or the hook system, or in final mode, and break nothing",
	() => {
		// A figure and an abstract with no comment run the blocks' hooks; the
		// body comment would widen the page if margin notes were drawn.
		const body = owner.replace(
			/\\begin\{figure\}.*\n/,
			"\\begin{abstract}An abstract.\\end{abstract}\n\\begin{figure}A figure.\\end{figure}\n",
		);
		const withBlocks = applyEdits(body, prepared(body, gale));
		const lastFi = withBlocks.lastIndexOf("\\fi\\fi\n") + "\\fi\\fi\n".length;
		const variants = {
			"commentmarkup=margin": withBlocks.replace(
				"\\usepackage{changes}",
				"\\usepackage[commentmarkup=margin]{changes}",
			),
			final: withBlocks.replace(
				"\\usepackage{changes}",
				"\\usepackage[final]{changes}",
			),
			// Hides \AddToHook from the blocks only; the test's probes need it.
			"LaTeX before 2020-10":
				`${withBlocks.slice(0, lastFi)}\\let\\AddToHook\\HiddenAddToHook\n${withBlocks.slice(lastFi)}`.replace(
					"% Added by Revisions",
					"\\let\\HiddenAddToHook\\AddToHook\\let\\AddToHook\\undefined\n% Added by Revisions",
				),
		};
		for (const [label, text] of Object.entries(variants)) {
			const built = build("pdflatex", text, undefined, 2);
			expect(built.status, `${label}\n${built.log}`).toBe(0);
			expect(built.page, label).toBe(letterWidth);
		}
	},
	60_000,
);
