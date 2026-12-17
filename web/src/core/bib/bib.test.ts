import { expect, test } from "vitest";
import { fixture } from "../latex/fixture";
import { bibEntries, bibNames, bibSummaries } from "./bib";

test("the fixture bibliography lists its three entries", () => {
	const text = fixture("refs.bib");
	const entries = bibEntries(text);
	expect(entries.map((e) => [e.type, e.key])).toEqual([
		["article", "rolfs2009"],
		["article", "rucci2015"],
		["article", "engbert2003"],
	]);
	const first = entries[0];
	expect(first && text.slice(first.from, first.to)).toBe("@article{rolfs2009");
});

test("extraction tolerates odd layout and skips non-entries", () => {
	const text = [
		'@string{jvr = "Vision Research"}',
		'@preamble{ "\\newcommand{\\noop}[1]{}" }',
		"@comment{ @article{hidden, title = {x} } }",
		"% @article{commented,",
		"@Book ( paren:key ,",
		"  title = {A @misc{inner, title} },",
		")",
		"@InProceedings{ spaced-key_1 , author = {A}}",
		"stray text @ nothing",
		"@article{halftyped",
	].join("\n");
	expect(bibEntries(text).map((e) => [e.type, e.key])).toEqual([
		["book", "paren:key"],
		["inproceedings", "spaced-key_1"],
	]);
});

test("junk input yields no entries and does not throw", () => {
	expect(bibEntries("")).toEqual([]);
	expect(bibEntries("@@@{{{,,,@comment{{{")).toEqual([]);
});

test("Scenario Names from the bibliography: an author field gives each name once, without initials or and", () => {
	const text =
		"@article{hubel1962,\n  author = {Hubel, David H. and Wiesel, Torsten N.},\n  title = {Receptive fields},\n}";
	expect(bibNames(text)).toEqual(["Hubel", "David", "Wiesel", "Torsten"]);
});

test("names come from editor fields and quoted values too, with braces and accents resolved", () => {
	const text = [
		"@book{a,",
		"  title = {Cortex Words},",
		'  editor = "M{\\"u}ller, J.-P. and {World Health Organization}",',
		"  author = {Hubel, David},",
		"  shortauthor = {Shorty},",
		"}",
		"@incollection{b, AUTHOR={O'Keefe, John and Garc{\\'\\i}a, Ana and Dvo{\\v{r}}{\\'a}k, A. and Hubel, D.}}",
	].join("\n");
	expect(bibNames(text)).toEqual([
		"Müller",
		"World",
		"Health",
		"Organization",
		"Hubel",
		"David",
		"O'Keefe",
		"John",
		"García",
		"Ana",
		"Dvořák",
	]);
});

test("a field that never closes ends the names without throwing", () => {
	expect(
		bibNames(
			"@article{a, author = {Rolfs, Martin}}\n@article{b, author = {Open, Ended",
		),
	).toEqual(["Rolfs", "Martin"]);
	expect(bibNames("")).toEqual([]);
	expect(bibNames("author = author = {{{")).toEqual([]);
});

test("summaries give each fixture entry's family names, year and title", () => {
	expect(bibSummaries(fixture("refs.bib"))).toEqual([
		{
			key: "rolfs2009",
			authors: ["Rolfs"],
			year: "2009",
			title: "Microsaccades: Small steps on a long way",
		},
		{
			key: "rucci2015",
			authors: ["Rucci", "Poletti"],
			year: "2015",
			title: "Control and Functions of Fixational Eye Movements",
		},
		{
			key: "engbert2003",
			authors: ["Engbert", "Kliegl"],
			year: "2003",
			title: "Microsaccades uncover the orientation of covert attention",
		},
	]);
});

test("summaries read braces, accents, quotes, dates and editors as plain text", () => {
	const text = [
		'@article{a, author = {M{\\"u}ller, Hans and {World Health Organization}',
		"    and others},",
		"  title = {{V1} receptive",
		"           fields}, date = {2019-04-01}}",
		'@book{b, editor = "van Gogh, Vincent and Paul Gauguin", year = 1888,',
		'  title = "Letters"}',
		"@misc{c, note = {author = {Not, Me}, year = {1999}}}",
	].join("\n");
	expect(bibSummaries(text)).toEqual([
		{
			key: "a",
			authors: ["Müller", "World Health Organization", "others"],
			year: "2019",
			title: "V1 receptive fields",
		},
		{
			key: "b",
			authors: ["van Gogh", "Gauguin"],
			year: "1888",
			title: "Letters",
		},
		{ key: "c", authors: [] },
	]);
});
