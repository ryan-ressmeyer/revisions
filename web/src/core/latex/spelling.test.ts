import { expect, test } from "vitest";
import { buildPlan } from "./plan";
import { buildIndex } from "./project";
import { spellingWords } from "./spelling";

function wordsOf(text: string) {
	const plan = buildPlan(text, buildIndex([{ path: "main.tex", text }]));
	return spellingWords(text, plan.prose);
}

test("each word comes with its source range", () => {
	const text = "Hello \\emph{teh} world.";
	expect(wordsOf(text)).toEqual([
		{ from: 0, to: 5, text: "Hello" },
		{ from: 12, to: 15, text: "teh" },
		{ from: 17, to: 22, text: "world" },
	]);
});

test("a soft hyphen keeps a word whole, and a hyphen splits it", () => {
	const text = "A mis\\-spelt well-known word";
	const words = wordsOf(text);
	expect(words.map((w) => w.text)).toEqual([
		"A",
		"misspelt",
		"well",
		"known",
		"word",
	]);
	const [, mis] = words;
	expect(mis && text.slice(mis.from, mis.to)).toBe("mis\\-spelt");
});

test("a possessive 's gives the word before it as its base", () => {
	expect(wordsOf("The cortex's cells, the cortex’s layers, its role")).toEqual([
		{ from: 0, to: 3, text: "The" },
		{ from: 4, to: 12, text: "cortex's", base: "cortex" },
		{ from: 13, to: 18, text: "cells" },
		{ from: 20, to: 23, text: "the" },
		{ from: 24, to: 32, text: "cortex’s", base: "cortex" },
		{ from: 33, to: 39, text: "layers" },
		{ from: 41, to: 44, text: "its" },
		{ from: 45, to: 49, text: "role" },
	]);
});

test("quotes, numbers and punctuation are not words; words with digits are", () => {
	const text = "'quoted' ``said'' 123 3.14 2pt e.g. don't";
	expect(wordsOf(text).map((w) => w.text)).toEqual([
		"quoted",
		"said",
		"2pt",
		"e",
		"g",
		"don't",
	]);
});

test("a superscript is not part of a word", () => {
	expect(wordsOf("An area of 2 arcmin² or 3 m²").map((w) => w.text)).toEqual([
		"An",
		"area",
		"of",
		"arcmin",
		"or",
		"m",
	]);
});

test("the 's after a citation belongs to the citation, not a word", () => {
	expect(wordsOf("\\citet{hubel1962}'s model").map((w) => w.text)).toEqual([
		"model",
	]);
});

test("Scenario LaTeX is not prose: only the footnote's misspelling is a word to check", () => {
	const text = [
		"Cells \\citep{hubel1962} tuned to $\\alpha$ in \\ref{fig:gain}\\vspace{2mm}",
		"% a remark with teh",
		"respond\\footnote{As teh model says.}.",
	].join("\n");
	const words = wordsOf(text);
	expect(words.map((w) => w.text)).toEqual([
		"Cells",
		"tuned",
		"to",
		"in",
		"respond",
		"As",
		"teh",
		"model",
		"says",
	]);
	const teh = words[6];
	expect(teh?.from).toBe(text.lastIndexOf("teh"));
});
