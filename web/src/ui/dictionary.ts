// Which words are correct, by Hunspell's case rule, and how to correct the
// others. nspell reads the dictionary, but accepts any word whose lower case
// it knows ("tHe") and never the capitals of a word with inner capitals
// ("IPHONE" for "iPhone"), so the case rule is applied here.
import nspell from "nspell";

/** A list of correct words. */
export interface Lexicon {
	/** Whether the word is listed exactly as written. */
	has(word: string): boolean;
	/** The capitals of listed words with inner capitals: IPHONE for iPhone. */
	capitals: ReadonlySet<string>;
}

/**
 * Whether `word` is correct by `list`: listed as written, or listed in lower
 * case and written capitalised or in capitals, or listed with capitals and
 * written in capitals.
 */
export function passes(word: string, list: Lexicon): boolean {
	const w = word.replaceAll("’", "'");
	if (list.has(w)) return true;
	const lower = w.toLowerCase();
	if (w === lower) return false;
	const capitalised = w.charAt(0) + w.slice(1).toLowerCase();
	if (w === w.toUpperCase())
		return list.has(lower) || list.has(capitalised) || list.capitals.has(w);
	return w === capitalised && list.has(lower);
}

/** A lexicon of the words in `words`, such as the project's words list. */
export function wordList(words: Iterable<string>): Lexicon {
	const set = new Set([...words].map((w) => w.replaceAll("’", "'")));
	return { has: (w) => set.has(w), capitals: capitalsOf(set) };
}

/** US English from Hunspell files, with Revisions' scientific words. */
export function dictionary(
	aff: string,
	dic: string,
	scientific: string,
): Lexicon & { suggest(word: string): string[] } {
	const spell = nspell(aff, dic).personal(scientific);
	// nspell finds a word in lower case only as written, and otherwise tries
	// other cases too, so a word with a capital must also be a key.
	const has = (w: string) =>
		spell.correct(w) && (w === w.toLowerCase() || Object.hasOwn(spell.data, w));
	return {
		has,
		// ponytail: only stems, so IPHONES for iPhones fails. Read the forms
		// from spell.data (240 000 keys, about 0.1 s) if it matters.
		capitals: capitalsOf(stems(`${dic}\n${scientific}`)),
		suggest: (word) => {
			const w = word.replaceAll("’", "'");
			return spell
				.suggest(w)
				.sort((a, b) => Number(swapped(w, b)) - Number(swapped(w, a)))
				.slice(0, 5);
		},
	};
}

// The word of each line of a Hunspell .dic or personal list that has a
// capital after its first letter, without its flags or model.
function* stems(text: string): Generator<string> {
	for (const [stem] of text.matchAll(/^[^\n*][^\n/\p{Lu}]*\p{Lu}[^\n/]*/gmu))
		yield stem;
}

function capitalsOf(words: Iterable<string>): Set<string> {
	const out = new Set<string>();
	for (const w of words) {
		const upper = w.toUpperCase();
		if (w !== upper && w.slice(1) !== w.slice(1).toLowerCase()) out.add(upper);
	}
	return out;
}

// Whether `b` is `a` with two neighbouring letters swapped, the commonest
// typo: nspell orders its corrections by little more than the alphabet, so
// "the" would come after "feh" for "teh".
function swapped(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let i = 0;
	while (i < a.length && a[i] === b[i]) i++;
	return (
		a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)
	);
}
