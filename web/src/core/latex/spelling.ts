// The words the spell checker reads, from the prose ranges of a plan.
import type { Range } from "./scan";

/** A word to check and where it stands in the source. */
export interface SpellingWord extends Range {
	/** The word as it reads, without any `\-` in its source. */
	text: string;
	/**
	 * The word without its possessive `'s` or `’s`, when it ends in one. The
	 * word passes when its base does.
	 */
	base?: string;
}

// A run of letters and decimal digits joined by single apostrophes; a
// superscript such as ² ends the word. U+00AD stands in
// for each character of a `\-`. A regular expression is used rather than
// `Intl.Segmenter`, which gives the same English words about 9 times slower.
const wordPattern =
	/[\p{L}\p{M}\p{Nd}\u00ad]+(?:['’][\p{L}\p{M}\p{Nd}\u00ad]+)*/gu;
const possessive = /^(.+)['’][sS]$/;

/**
 * The words of `prose` (from `buildPlan`), in source order. A word is a run
 * of letters, digits and apostrophes holding a letter; hyphens split it, and
 * a `\-` inside it does not. Quotes around a word are not part of it, and
 * an `'s` that follows no word, as after a citation, is no word.
 */
export function spellingWords(
	text: string,
	prose: readonly Range[],
): SpellingWord[] {
	const out: SpellingWord[] = [];
	let run: Range | undefined;
	for (const r of prose) {
		const joins =
			run &&
			(r.from === run.to ||
				(r.from === run.to + 2 && text.startsWith("\\-", run.to)));
		if (run && joins) {
			run.to = r.to;
			continue;
		}
		if (run) words(text, run, out);
		run = { from: r.from, to: r.to };
	}
	if (run) words(text, run, out);
	return out;
}

function words(text: string, run: Range, out: SpellingWord[]): void {
	const s = text.slice(run.from, run.to).replaceAll("\\-", "\u00ad\u00ad");
	for (const m of s.matchAll(wordPattern)) {
		const word = m[0].replaceAll("\u00ad", "");
		const at = m.index;
		if (!/\p{L}/u.test(word)) continue;
		if (word === "s" && /['’]/.test(s[at - 1] ?? "")) continue;
		const from = run.from + at;
		const w: SpellingWord = { from, to: from + m[0].length, text: word };
		const base = possessive.exec(word)?.[1];
		if (base) w.base = base;
		out.push(w);
	}
}
