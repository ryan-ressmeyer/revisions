// The part of nspell 2.1 that Revisions uses.
declare module "nspell" {
	interface NSpell {
		correct(word: string): boolean;
		suggest(word: string): string[];
		/** Adds words, one per line, as `word` or `word/model`. */
		personal(dic: string): NSpell;
		/** Every word form nspell knows, as keys. Not in nspell's documented API. */
		data: Record<string, unknown>;
	}
	export default function nspell(aff: string, dic?: string): NSpell;
}
