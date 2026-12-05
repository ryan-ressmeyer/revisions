// Citation keys and the names in author and editor fields, from BibTeX
// source, without parsing the other fields.

/** One bibliography entry. `from`/`to` cover `@type{key`. */
export interface BibEntry {
	key: string;
	/** Entry type in lower case, such as `article`. */
	type: string;
	from: number;
	to: number;
}

const head = /@\s*([A-Za-z]+)\s*([{(])\s*([^\s,{}()=]*)\s*(,?)/g;

/**
 * The entries of a `.bib` file in source order. Tolerant: it never throws,
 * skips `@comment`, `@string` and `@preamble`, skips lines commented out
 * with `%`, and ignores an entry whose key is not yet followed by a comma.
 */
export function bibEntries(text: string): BibEntry[] {
	const out: BibEntry[] = [];
	let skipBodies = true;
	head.lastIndex = 0;
	for (let m = head.exec(text); m; m = head.exec(text)) {
		const type = (m[1] ?? "").toLowerCase();
		const key = m[3] ?? "";
		const lineStart = text.lastIndexOf("\n", m.index) + 1;
		if (text.slice(lineStart, m.index).includes("%")) continue;
		const open = text.indexOf(m[2] ?? "{", m.index);
		const special =
			type === "comment" || type === "string" || type === "preamble";
		if (!special && key && m[4]) {
			const to = text.indexOf(key, open) + key.length;
			out.push({ key, type, from: m.index, to });
		}
		// Skip the body so an `@` inside a field or comment is not an entry.
		// After one body that never closes, stop looking: each further scan
		// would run to the end of the file.
		if (!skipBodies) continue;
		const close = bodyEnd(text, open);
		if (close > 0) head.lastIndex = close;
		else skipBodies = false;
	}
	return out;
}

// Offset just past the delimiter that closes the one at `open`, or -1 when
// the body is not closed yet.
function bodyEnd(text: string, open: number): number {
	const paren = text[open] === "(";
	let level = paren ? 1 : 0;
	for (let i = open; i < text.length; i++) {
		const c = text[i];
		if (c === "{") level++;
		else if (c === "}") level--;
		else if (paren && c === ")" && level === 1) level = 0;
		if (level === 0) return i + 1;
	}
	return -1;
}

const nameField = /\b(?:author|editor)\s*=\s*/gi;
// An accent command, as in `\"u`, `\"{u}`, `\'\i` or `\v{r}`, and its letter.
const accent =
	/\\(["'`^~=.]|[uvHckr](?![A-Za-z]))\s*(?:\{\s*)?\\?([A-Za-z])\s*\}?/g;
// The Unicode combining mark of each accent command.
const marks: Record<string, number> = {
	'"': 0x308,
	"'": 0x301,
	"`": 0x300,
	"^": 0x302,
	"~": 0x303,
	"=": 0x304,
	".": 0x307,
	u: 0x306,
	v: 0x30c,
	H: 0x30b,
	c: 0x327,
	k: 0x328,
	r: 0x30a,
};
const nameWord = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu;

/**
 * The words of the `author` and `editor` fields of every entry, each once,
 * in source order, for the spell checker. Braces are removed and accent
 * commands such as `{\"u}` read as the accented letter; `and`, initials and
 * punctuation are not words. A field that never closes ends the search.
 * ponytail: other commands are dropped, so `{\ss}` and `{\o}` lose their
 * letter. Map them to `ß` and `ø` when a name needs it.
 */
export function bibNames(text: string): string[] {
	const out = new Set<string>();
	nameField.lastIndex = 0;
	for (let m = nameField.exec(text); m; m = nameField.exec(text)) {
		const open = nameField.lastIndex;
		if (text[open] !== "{" && text[open] !== '"') continue;
		const close = valueEnd(text, open);
		if (close < 0) break;
		nameField.lastIndex = close;
		const value = text
			.slice(open + 1, close)
			.replace(
				accent,
				(_, a: string, letter: string) =>
					`${letter}${String.fromCodePoint(marks[a] as number)}`,
			)
			.replace(/\\[A-Za-z]+|\\.|[{}]/g, "")
			.normalize("NFC");
		for (const [word] of value.matchAll(nameWord)) {
			if (word.length > 1 && word !== "and") out.add(word);
		}
	}
	return [...out];
}

// Offset of the `}` or `"` that closes the field value opening at `open`,
// or -1 when it never closes.
function valueEnd(text: string, open: number): number {
	const quote = text[open] === '"';
	let level = 0;
	for (let i = open + 1; i < text.length; i++) {
		const c = text[i];
		if (c === "{") level++;
		else if (c === "}" && level-- === 0) return quote ? -1 : i;
		else if (c === '"' && quote && level === 0) return i;
	}
	return -1;
}
