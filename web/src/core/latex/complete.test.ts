import { expect, test } from "vitest";
import { completeAt } from "./complete";
import { fixtureFiles } from "./fixture";
import type { SourceFile } from "./project";

const fixtureOthers = fixtureFiles.filter((f) => f.path !== "main.tex");

/** Completions at the `|` in `marked`, the open file main.tex, beside `others`. */
function at(marked: string, others: readonly SourceFile[] = fixtureOthers) {
	const pos = marked.indexOf("|");
	const text = marked.slice(0, pos) + marked.slice(pos + 1);
	return completeAt({ path: "main.tex", text }, pos, others, "main.tex");
}
const labels = (marked: string, others?: readonly SourceFile[]) =>
	at(marked, others)?.items.map((i) => i.label);

test("inside a citation's braces, offers every bibliography key with its authors, year and title", () => {
	expect(at("See \\citep{|}.")).toEqual({
		from: 11,
		to: 11,
		items: [
			{
				label: "engbert2003",
				detail: "Engbert & Kliegl 2003",
				info: "Microsaccades uncover the orientation of covert attention",
			},
			{
				label: "rolfs2009",
				detail: "Rolfs 2009",
				info: "Microsaccades: Small steps on a long way",
			},
			{
				label: "rucci2015",
				detail: "Rucci & Poletti 2015",
				info: "Control and Functions of Fixational Eye Movements",
			},
		],
	});
});

test("three or more authors, or others, read as et al.", () => {
	const bib = {
		path: "x.bib",
		text: [
			"@article{three, author = {A, B and C, D and E, F}, year = {2001}}",
			"@article{more, author = {Smith, J. and others}}",
		].join("\n"),
	};
	expect(at("\\cite{|}", [bib])?.items.map((i) => i.detail)).toEqual([
		"Smith et al.",
		"A et al. 2001",
	]);
});

test("words match a key, family name, year or title in any order, ignoring case and accents", () => {
	expect(labels("\\citep{2015 Poletti|}")).toEqual(["rucci2015"]);
	expect(labels("\\citep{microsaccades|}")).toEqual([
		"engbert2003",
		"rolfs2009",
	]);
	expect(labels("\\citep{nothing like it|}")).toEqual([]);
	const bib = {
		path: "x.bib",
		text: '@article{m1, author = {M{\\"u}ller, Hans}, year = {2020}}',
	};
	expect(labels("\\cite{muller|}", [bib])).toEqual(["m1"]);
	expect(labels("\\cite{Müller|}", [bib])).toEqual(["m1"]);
});

test("keys that begin with the text typed come first", () => {
	// engbert2003 matches through the r of its title.
	expect(labels("\\cite{r|}")).toEqual([
		"rolfs2009",
		"rucci2015",
		"engbert2003",
	]);
});

test("after a comma, replaces only the key being typed and leaves out keys already in the command", () => {
	const marked = "\\cite{rucci2015, ro|lfs}";
	const found = at(marked);
	// engbert2003 matches through the ro of Microsaccades in its title.
	expect(found?.items.map((i) => i.label)).toEqual([
		"rolfs2009",
		"engbert2003",
	]);
	expect(found && marked.replace("|", "").slice(found.from, found.to)).toBe(
		"rolfs",
	);
	expect(labels("\\citep{rucci2015,\n  |}")).toEqual([
		"engbert2003",
		"rolfs2009",
	]);
	// The key the cursor is in is not one already cited.
	expect(labels("\\cite{rolfs20|09}")).toEqual(["rolfs2009"]);
});

test("a citation with notes before its braces still completes", () => {
	expect(labels("\\parencite[see][p.~3]{rolf|}")).toEqual(["rolfs2009"]);
	expect(labels("\\citep*{rolf|}")).toEqual(["rolfs2009"]);
});

test("inside a reference's braces, offers the labels of every file", () => {
	expect(labels("\\label{fig:own} See \\cref{|}")).toEqual([
		"fig:own",
		"sec:methods",
	]);
	expect(labels("\\label{fig:own} See \\ref{meth|}")).toEqual(["sec:methods"]);
});

const preamble = [
	"\\newcommand{\\fig}[3]{\\includegraphics{figures/#1}\\caption{#2}\\label{#3}}",
	"\\newcommand{\\nsubj}{12}",
	"\\newcommand{\\opt}[2][x]{#1 and #2}",
	"",
].join("\n");

test("after a backslash, offers the manuscript's macros with braces for their arguments, named by what the macro does with them", () => {
	const marked = `${preamble}Figure \\fi|`;
	const found = at(marked);
	expect(found?.from).toBe(marked.indexOf("\\fi|"));
	expect(found?.to).toBe(marked.indexOf("|"));
	const [fig] = found?.items ?? [];
	expect(fig).toEqual({
		label: "\\fig",
		info: "\\includegraphics{figures/#1}\\caption{#2}\\label{#3}",
		insert: "\\fig{file}{caption}{label}",
		fields: [
			{ from: 5, to: 9 },
			{ from: 11, to: 18 },
			{ from: 20, to: 25 },
		],
	});
	// An optional first argument is left out; the others are unnamed.
	expect(at(`${preamble}\\op|`)?.items[0]).toMatchObject({
		label: "\\opt",
		insert: "\\opt{}",
		fields: [{ from: 5, to: 5 }],
	});
});

test("a macro that stands for a value shows it, and is left out once its whole name is typed", () => {
	expect(at(`${preamble}\\nsu|`)?.items).toEqual([
		{ label: "\\nsubj", detail: "12" },
	]);
	expect(labels(`${preamble}\\nsubj|`)).toEqual([]);
});

test("offers the commands the inline view renders, and a citation command opens its keys", () => {
	const found = at("See \\parenc|");
	expect(found?.items).toEqual([
		{
			label: "\\parencite",
			insert: "\\parencite{}",
			fields: [{ from: 11, to: 11 }],
			keys: true,
		},
	]);
	expect(labels("\\cre|")).toEqual(["\\cref"]);
	expect(labels("\\textb|")).toEqual(["\\textbf"]);
	expect(labels("\\subsec|")).toEqual(["\\subsection", "\\subsubsection"]);
	expect(at("\\eqre|")?.items[0]?.keys).toBe(true);
	expect(at("\\emp|")?.items[0]?.keys).toBeUndefined();
});

test("no completions in a comment, after an escaped backslash, or in other braces", () => {
	expect(at("% \\cite{|")).toBeNull();
	expect(at("text % note \\fi|")).toBeNull();
	expect(at("line \\\\ci|")).toBeNull();
	expect(at("\\textbf{bo|}")).toBeNull();
	expect(at("\\begin{fig|")).toBeNull();
	expect(at("plain te|xt")).toBeNull();
	// An escaped percent sign starts no comment.
	expect(labels("50\\% of \\cite{rolf|}")).toEqual(["rolfs2009"]);
});
