// Completion while typing: what can be completed at the cursor, read from
// the text before it, and the items to offer, matched and ordered.
import { type BibSummary, bibSummaries } from "../bib/bib";
import { type Macro, type Macros, macroRoles, macroValue } from "./macros";
import { cites, emphasis, headingLevels, refs } from "./plan";
import { buildIndex, definedMacros, type SourceFile } from "./project";
import type { Range } from "./scan";

/** One entry of the completion list. */
export interface CompletionItem {
	/** A citation key, a label, or a command with its backslash. */
	label: string;
	/** A note after the label: authors and year, or a macro's value. */
	detail?: string | undefined;
	/** Shown while the item is selected: a title, or a macro's definition. */
	info?: string | undefined;
	/** For a command with arguments, what to insert: it and their braces. */
	insert?: string;
	/** The argument words in `insert`, in order, as offsets into it. */
	fields?: Range[];
	/** Choosing it should open the list again, for its keys or labels. */
	keys?: boolean | undefined;
}

/** The items to offer, and the range that choosing one replaces. */
export interface Completions extends Range {
	items: CompletionItem[];
}

// ponytail: the cursor's context is read from at most this many characters
// before it, so a citation whose keys run longer is not completed.
const reach = 500;
// A command, a star, up to two `[…]` notes, and the open braces of its keys.
const keyArgument = /\\([A-Za-z]+)\*?\s*(?:\[[^[\]]*\]\s*){0,2}\{([^{}\\%]*)$/;
const commandName = /\\([A-Za-z]*)$/;
const keyRest = /^[^,}\s]*/;
const listRest = /^[^{}\\%]*/;
const builtins = [
	...cites,
	...refs,
	...emphasis.keys(),
	...headingLevels.keys(),
];

/**
 * What to offer at `pos` in `open`: inside the braces of a citation or
 * reference command, the keys or labels of every file not already in the
 * command; after a backslash, the manuscript's macros and the commands the
 * inline view renders. Null anywhere else, in a `%` comment, and after an
 * escaped backslash.
 *
 * @param others The project's other `.tex` and `.bib` files.
 * @param entry The project's entry file, or "" when it has none.
 */
export function completeAt(
	open: SourceFile,
	pos: number,
	others: readonly SourceFile[],
	entry: string,
): Completions | null {
	const { text } = open;
	const start = Math.max(0, pos - reach);
	const before = text.slice(start, pos);
	const argument = keyArgument.exec(before);
	const name = argument ? null : commandName.exec(before);
	const command = argument?.[1] ?? "";
	if (argument && !cites.has(command) && !refs.has(command)) return null;
	const found = argument ?? name;
	if (!found) return null;
	const at = start + found.index;
	if (escaped(text, at) || inComment(text, at)) return null;
	const files = [...others, open];
	const bibs = files.filter((f) => f.path.endsWith(".bib"));
	// The `.bib` files come from bibliographies below, read once each.
	const index = buildIndex(files.filter((f) => !f.path.endsWith(".bib")));

	if (name) {
		const typed = name[1] ?? "";
		const macros = definedMacros(index, entry, open.path);
		const all = [...macros].map(([n, macro]) => ({
			name: n,
			search: n,
			item: macroItem(n, macro, macros),
		}));
		for (const n of builtins) {
			if (!macros.has(n))
				all.push({ name: n, search: n, item: builtinItem(n) });
		}
		// A macro without arguments, typed in full, has nothing to add.
		const candidates = all.filter((c) => c.name !== typed || c.item.insert);
		return { from: at, to: pos, items: rank(candidates, typed) };
	}

	const typed = argument?.[2] ?? "";
	const comma = typed.lastIndexOf(",");
	const query = typed.slice(comma + 1).trimStart();
	const to =
		pos + (keyRest.exec(text.slice(pos, pos + reach))?.[0].length ?? 0);
	const rest = listRest.exec(text.slice(to, to + reach))?.[0] ?? "";
	const inCommand = new Set(
		`${typed.slice(0, Math.max(comma, 0))},${rest}`
			.split(",")
			.map((k) => k.trim()),
	);
	const range = { from: pos - query.length, to };
	if (refs.has(command)) {
		const candidates = [...index.labels.keys()]
			.filter((k) => !inCommand.has(k))
			.map((k) => ({ name: k, search: k, item: { label: k } }));
		return { ...range, items: rank(candidates, query) };
	}
	// Keys from `.bib` entries, then from `\bibitem`, each once.
	const candidates = new Map<string, Candidate>();
	for (const c of [
		...bibs.flatMap(bibliography),
		...[...index.citations.keys()].map(bibitem),
	]) {
		const key = c.item.label;
		if (!candidates.has(key) && !inCommand.has(key)) candidates.set(key, c);
	}
	return { ...range, items: rank([...candidates.values()], fold(query)) };
}

// Each `.bib` file's citations, kept until its text changes: they are read
// on every keystroke in a citation, and a large file takes 100 ms to read.
const bibliographies = new Map<string, { text: string; out: Candidate[] }>();

function bibliography(file: SourceFile): Candidate[] {
	const kept = bibliographies.get(file.path);
	if (kept?.text === file.text) return kept.out;
	const out = bibSummaries(file.text).map((s) => ({
		name: fold(s.key),
		search: fold([s.key, ...s.authors, s.year, s.title].join(" ")),
		item: { label: s.key, detail: byline(s), info: s.title },
	}));
	bibliographies.set(file.path, { text: file.text, out });
	return out;
}

function bibitem(key: string): Candidate {
	return { name: fold(key), search: fold(key), item: { label: key } };
}

// Whether the backslash at `at` is the second of `\\`.
function escaped(text: string, at: number): boolean {
	let n = 0;
	while (text[at - 1 - n] === "\\") n++;
	return n % 2 === 1;
}

// Whether a `%` that is not escaped comes before `at` on its line.
function inComment(text: string, at: number): boolean {
	const line = text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
	return /(?:^|[^\\])(?:\\\\)*%/.test(line);
}

function macroItem(name: string, macro: Macro, macros: Macros): CompletionItem {
	const label = `\\${name}`;
	const first = macro.optional === undefined ? 1 : 2;
	if (macro.params < first) {
		const value = macroValue(macro);
		return value === undefined
			? { label, info: macro.body }
			: { label, detail: value };
	}
	const { uses } = macroRoles(name, macros);
	const words: string[] = [];
	for (let n = first; n <= macro.params; n++) {
		const use = uses.get(n);
		words.push(
			use?.has("graphics")
				? "file"
				: use?.has("caption")
					? "caption"
					: use?.has("label")
						? "label"
						: "",
		);
	}
	return { label, info: macro.body, ...withArguments(label, words) };
}

function builtinItem(name: string): CompletionItem {
	const label = `\\${name}`;
	return {
		label,
		...withArguments(label, [""]),
		keys: cites.has(name) || refs.has(name) || undefined,
	};
}

// `command` followed by each word in braces, and where each word lies.
function withArguments(command: string, words: readonly string[]) {
	let insert = command;
	const fields: Range[] = [];
	for (const word of words) {
		insert += "{";
		fields.push({ from: insert.length, to: insert.length + word.length });
		insert += `${word}}`;
	}
	return { insert, fields };
}

// "Rucci & Poletti 2015", "Engbert et al. 2003", or "Rolfs 2009".
function byline({ authors, year }: BibSummary): string | undefined {
	const [first, second] = authors;
	const names =
		first === undefined
			? ""
			: authors.length === 1
				? first
				: authors.length === 2 && second !== "others"
					? `${first} & ${second}`
					: `${first} et al.`;
	return [names, year].filter(Boolean).join(" ") || undefined;
}

// Lower case without accents, for matching citations.
const fold = (s: string) =>
	s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** An item with the text `rank` matches it by, normalized as the query is. */
interface Candidate {
	name: string;
	search: string;
	item: CompletionItem;
}

// The candidates whose `search` holds every word of `query`, those whose
// name begins with it first, each group in order of name.
function rank(
	candidates: readonly Candidate[],
	query: string,
): CompletionItem[] {
	const q = query.trim();
	const words = q.split(/\s+/).filter(Boolean);
	return candidates
		.filter((c) => words.every((w) => c.search.includes(w)))
		.map((c) => ({
			item: c.item,
			lead: c.name.startsWith(q) ? 0 : 1,
			lower: c.name.toLowerCase(),
			name: c.name,
		}))
		.sort(
			(a, b) =>
				a.lead - b.lead ||
				(a.lower < b.lower ? -1 : a.lower > b.lower ? 1 : 0) ||
				(a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
		)
		.map((c) => c.item);
}
