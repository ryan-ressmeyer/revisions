import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { dictionary, type Lexicon, passes, wordList } from "./dictionary";

const read = (name: string) =>
	readFileSync(new URL(`../../dict/${name}`, import.meta.url), "utf8");
const english = dictionary(
	read("en_US.aff"),
	read("en_US.dic"),
	read("scientific.dic"),
);

function expectWords(list: Lexicon, right: string[], wrong: string[]) {
	for (const word of right) expect(passes(word, list), word).toBe(true);
	for (const word of wrong) expect(passes(word, list), word).toBe(false);
}

test("the dictionary knows US English and Revisions' scientific words, and not a typo", () => {
	expectWords(
		english,
		["the", "receive", "color", "10th", "don't", "don’t", "microsaccade"],
		["teh", "recieve", "colour"],
	);
});

test("a word listed in lower case is also correct capitalised or in capitals, and in no other form", () => {
	expectWords(
		english,
		["The", "THE", "Microsaccade", "MICROSACCADE"],
		["tHe", "THe", "microSaccade"],
	);
	expectWords(wordList(["hubel"]), ["Hubel", "HUBEL"], ["hUbel", "HUbel"]);
});

test("a word listed with capitals is correct only in that form or in capitals", () => {
	for (const list of [english, wordList(["Hubel", "NASA", "iPhone"])])
		expectWords(
			list,
			["NASA", "iPhone", "IPHONE"],
			["nasa", "Nasa", "iphone", "Iphone"],
		);
	expectWords(wordList(["Hubel"]), ["Hubel", "HUBEL"], ["hubel", "hUBEL"]);
});

test("corrections put a swap of two letters first, five at most", () => {
	expect(english.suggest("recieve")[0]).toBe("receive");
	expect(english.suggest("teh").slice(0, 2)).toContain("the");
	expect(english.suggest("teh")).toHaveLength(5);
});

test("Revisions' scientific words take the endings of their model word, the case rule, and figure panel labels", () => {
	expectWords(
		english,
		[
			"microsaccades",
			"MICROSACCADES",
			"Fixational",
			"intersaccadic",
			"stixels",
			"LGN",
			"SciPy",
			"SCIPY",
			"mV",
			"2C",
			"2c",
			"S1",
		],
		["lgn", "Scipy", "10A", "obsevered"],
	);
});
