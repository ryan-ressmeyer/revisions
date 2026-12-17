import { expect, test } from "vitest";
import { findChanges } from "../latex/changes";
import { fixture } from "../latex/fixture";
import { acceptAll, applyEdits, type Edit, rejectAll } from "./changes";
import { changeMarkup } from "./guard";
import { trackCompletion, trackEdit } from "./track";

const main = fixture("main.tex");

function at(text: string, needle: string): number {
	const i = text.indexOf(needle);
	if (i < 0) throw new Error(`no ${needle}`);
	return i;
}

// The text after applying `edit` with tracking, and where the cursor went.
function track(text: string, edit: Edit, forward = false) {
	const r = trackEdit(text, edit, "RR", forward);
	return { ...r, out: applyEdits(text, r.edits) };
}

// Tracked keystrokes from `cursor`; each must be tracked.
function keys(
	text: string,
	cursor: number,
	strokes: ("backspace" | "delete" | string)[],
) {
	for (const key of strokes) {
		const edit =
			key === "backspace"
				? { from: cursor - 1, to: cursor, insert: "" }
				: key === "delete"
					? { from: cursor, to: cursor + 1, insert: "" }
					: { from: cursor, to: cursor, insert: key };
		const r = track(text, edit, key === "delete");
		expect(r.tracked, `${key} at ${cursor}`).toBe(true);
		text = r.out;
		cursor = r.cursor;
	}
	return { text, cursor };
}

function expectInvariants(original: string, tracked: string, plain: string) {
	expect(applyEdits(tracked, rejectAll(tracked))).toBe(original);
	expect(applyEdits(tracked, acceptAll(tracked))).toBe(plain);
}

test("Tracked edit: replacing a word records a \\replaced with the author ID", () => {
	const from = at(main, "never still");
	const r = track(main, { from, to: from + 5, insert: "rarely" });
	expect(r.tracked).toBe(true);
	expect(r.out).toContain(
		"The eyes are \\replaced[id=RR]{rarely}{never} still.",
	);
	expect(r.cursor).toBe(at(r.out, "rarely") + "rarely".length);
});

test("typing a word one key at a time gives one \\added that holds it", () => {
	const p = at(main, "still.") + "still.".length;
	const { text, cursor } = keys(main, p, [..." Truly"]);
	expect(text).toContain("still.\\added[id=RR]{ Truly}");
	expect(findChanges(text)).toHaveLength(1);
	expect(cursor).toBe(at(text, " Truly}") + " Truly".length);
	expectInvariants(main, text, `${main.slice(0, p)} Truly${main.slice(p)}`);
});

test("Backspace and Delete over a word give one \\deleted, with the cursor outside it", () => {
	const p = at(main, "never still");
	const plain = main.slice(0, p) + main.slice(p + 5);
	const back = keys(main, p + 5, Array(5).fill("backspace"));
	expect(back.text).toContain("are \\deleted[id=RR]{never} still");
	expect(back.cursor).toBe(p);
	expectInvariants(main, back.text, plain);
	const fwd = keys(main, p, Array(5).fill("delete"));
	expect(fwd.text).toBe(back.text);
	expect(fwd.cursor).toBe(p + "\\deleted[id=RR]{never}".length);
});

test("deleting typed text removes it, and deleting all of it removes the \\added", () => {
	const p = at(main, " still.");
	const typed = keys(main, p, [..."abc", "backspace"]);
	expect(typed.text).toContain("never\\added[id=RR]{ab} still.");
	expect(keys(typed.text, typed.cursor, ["backspace", "backspace"])).toEqual({
		text: main,
		cursor: p,
	});
});

test("typing goes on after a replacement, and deleting all new text leaves a \\deleted", () => {
	const from = at(main, "never still");
	const r = track(main, { from, to: from + 5, insert: "r" });
	const typed = keys(r.out, r.cursor, [..."arely"]);
	expect(typed.text).toContain("are \\replaced[id=RR]{rarely}{never} still");
	expectInvariants(
		main,
		typed.text,
		`${main.slice(0, from)}rarely${main.slice(from + 5)}`,
	);
	const gone = keys(typed.text, typed.cursor, Array(6).fill("backspace"));
	expect(gone.text).toContain("are \\deleted[id=RR]{never} still");
	expect(gone.cursor).toBe(from);
});

test("deleting inside an existing \\deleted only moves the cursor", () => {
	const text = "\\begin{document}\nA \\deleted[id=AB]{gone} b\n\\end{document}";
	const macro = { from: at(text, "\\deleted"), to: at(text, " b\n") };
	const inside = at(text, "one");
	expect(track(text, { from: inside, to: inside + 1, insert: "" })).toEqual({
		edits: [],
		cursor: macro.from,
		tracked: true,
		out: text,
	});
	expect(
		track(text, { from: macro.to - 1, to: macro.to, insert: "" }, true).cursor,
	).toBe(macro.to);
});

test("edits that cannot be tracked safely are applied plainly, with tracked false", () => {
	const text = [
		"\\documentclass{article}",
		"\\begin{document}",
		"Words \\emph{em} and $x$ here \\highlight[id=AB, comment={note}]{marked} and \\added[id=AB]{theirs} end.",
		"",
		"Next \\begin{itemize}",
		"\\item one",
		"\\end{itemize}",
		"\\end{document}",
	].join("\n");
	const plain: Edit[] = [
		{ from: at(text, "article"), to: at(text, "article"), insert: "x" },
		{ from: at(text, "note"), to: at(text, "note"), insert: "x" },
		{ from: at(text, "\\emph"), to: at(text, "em}"), insert: "" },
		{ from: at(text, "x$"), to: at(text, "x$"), insert: "y" },
		{ from: at(text, "end."), to: at(text, "Next"), insert: "" },
		{ from: at(text, "one"), to: at(text, "\\end{itemize}") + 3, insert: "" },
		{ from: at(text, "and \\added"), to: at(text, "eirs}"), insert: "" },
		{ from: at(text, "here"), to: at(text, "here"), insert: "\n\n" },
		{ from: at(text, "here"), to: at(text, "here"), insert: "{" },
		{ from: at(text, "\\item"), to: at(text, "\\item"), insert: "x" },
	];
	for (const edit of plain) {
		expect(trackEdit(text, edit, "RR"), JSON.stringify(edit)).toEqual({
			edits: [edit],
			cursor: edit.from + edit.insert.length,
			tracked: false,
		});
	}
});

// Deterministic pseudo-random integers in [0, n).
function rng(seed: number) {
	let state = seed;
	return (n: number) => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return state % n;
	};
}

const bodyFrom = at(main, "\\begin{document}") + "\\begin{document}".length;
const bodyTo = at(main, "\\end{document}");

test("any tracked edit to the fixture rejects back to the original and accepts to the plain edit", () => {
	const pick = rng(1);
	const inserts = ["", "x", "word", " and ", "\\emph{new}", "$z$", "\n"];
	let tracked = 0;
	const n = 3000;
	for (let i = 0; i < n; i++) {
		const from = bodyFrom + pick(bodyTo - bodyFrom);
		const to = Math.min(from + pick(4) * pick(6), bodyTo);
		const insert = inserts[pick(inserts.length)] ?? "";
		if (from === to && !insert) continue;
		const edit = { from, to, insert };
		const r = track(main, edit);
		const plain = applyEdits(main, [edit]);
		expect(r.cursor).toBeGreaterThanOrEqual(0);
		expect(r.cursor).toBeLessThanOrEqual(r.out.length);
		if (!r.tracked) {
			expect(r.out).toBe(plain);
			continue;
		}
		tracked++;
		expectInvariants(main, r.out, plain);
	}
	expect(tracked).toBeGreaterThan(n / 3);
});

test("random typing and deleting runs each give one macro and keep the invariants", () => {
	const pick = rng(2);
	let runs = 0;
	for (let i = 0; i < 400; i++) {
		const p = bodyFrom + pick(bodyTo - bodyFrom);
		const k = 1 + pick(8);
		const kind = pick(3);
		const strokes =
			kind === 0
				? [..."new words".slice(0, k)]
				: Array(k).fill(kind === 1 ? "backspace" : "delete");
		const plain =
			kind === 0
				? main.slice(0, p) + "new words".slice(0, k) + main.slice(p)
				: kind === 1
					? main.slice(0, p - k) + main.slice(p)
					: main.slice(0, p) + main.slice(p + k);
		let text = main;
		let cursor = p;
		let ok = true;
		for (const key of strokes) {
			const edit =
				key === "backspace"
					? { from: cursor - 1, to: cursor, insert: "" }
					: key === "delete"
						? { from: cursor, to: cursor + 1, insert: "" }
						: { from: cursor, to: cursor, insert: key };
			const r = track(text, edit, key === "delete");
			if (!r.tracked) {
				ok = false;
				break;
			}
			text = r.out;
			cursor = r.cursor;
		}
		if (!ok) continue;
		runs++;
		expect(findChanges(text)).toHaveLength(1);
		expectInvariants(main, text, plain);
	}
	expect(runs).toBeGreaterThan(100);
});

// Tracking in Rich mode, where the markup `changeMarkup` lists is hidden.
function rich(text: string, edit: Edit, markup = true) {
	const r = trackEdit(text, edit, "RR", false, changeMarkup(text, markup));
	return { ...r, out: applyEdits(text, r.edits) };
}

const commented = [
	"\\begin{document}",
	"Each run took a minute. \\highlight[id=AB, comment={unclear}]{The rest used \\Count{} cells.} Then we rested.",
	"\\end{document}",
].join("\n");

test("Deleting a commented sentence: deleting it again with the space before it stays tracked and keeps the comment", () => {
	const sentence = "The rest used \\Count{} cells.";
	const from = at(commented, sentence);
	const first = rich(commented, {
		from,
		to: from + sentence.length,
		insert: "",
	});
	const struck = `\\highlight[id=AB, comment={unclear}]{\\deleted[id=RR]{${sentence}}}`;
	expect(first.out).toContain(`minute. ${struck} Then`);

	const again = {
		from: at(first.out, " \\highlight"),
		to: at(first.out, "cells.}") + "cells.".length,
		insert: "",
	};
	const second = rich(first.out, again);
	expect(second.tracked).toBe(true);
	expect(second.out).toContain(`minute.\\deleted[id=RR]{ }${struck} Then`);
	expect(second.cursor).toBe(again.from);
	expectInvariants(
		commented,
		second.out,
		commented.replace(
			` \\highlight[id=AB, comment={unclear}]{${sentence}}`,
			"\\highlight[id=AB, comment={unclear}]{}",
		),
	);
});

test("a selection that crosses or holds a comment deletes only its visible text, as tracked changes", () => {
	const hl = "\\highlight[id=AB, comment={unclear}]{";
	const crossing = {
		from: at(commented, "a minute"),
		to: at(commented, " used"),
		insert: "",
	};
	expect(rich(commented, crossing).out).toContain(
		`took \\deleted[id=RR]{a minute. }${hl}\\deleted[id=RR]{The rest} used`,
	);
	const holding = {
		from: at(commented, "a minute"),
		to: at(commented, " we"),
		insert: "",
	};
	const held = rich(commented, holding);
	expect(held.out).toContain(
		`took \\deleted[id=RR]{a minute. }${hl}\\deleted[id=RR]{The rest used \\Count{} cells.}}\\deleted[id=RR]{ Then} we`,
	);
	expect(held.cursor).toBe(holding.from);
	const typed = rich(commented, { ...crossing, insert: "X" });
	expect(typed.out).toContain(
		`took \\replaced[id=RR]{X}{a minute. }${hl}\\deleted[id=RR]{The rest} used`,
	);
	expect(typed.cursor).toBe(at(typed.out, "X}") + 1);
});

test("a selection across the author's own inserted text removes that text and deletes the rest", () => {
	const text =
		"\\begin{document}\nEach run \\added[id=RR]{really }took a minute.\n\\end{document}";
	const r = rich(text, {
		from: at(text, "run"),
		to: at(text, "took") + 4,
		insert: "",
	});
	expect(r.tracked).toBe(true);
	expect(r.out).toContain("Each \\deleted[id=RR]{run took} a minute.");
});

test("a selection across a comment that holds a piece that cannot be tracked goes in plainly", () => {
	const text =
		"\\begin{document}\nA\\footnote{note} b \\highlight[id=AB, comment={x}]{c d} e.\n\\end{document}";
	const edit = { from: at(text, "A"), to: at(text, " d}"), insert: "" };
	expect(rich(text, edit)).toMatchObject({ edits: [edit], tracked: false });
});

const mixed = [
	"\\begin{document}",
	"One \\added[id=RR]{two }three \\deleted[id=AB]{four }five \\highlight[id=AB, comment={note}]{six \\deleted[id=RR]{seven} eight} nine \\replaced[id=AB]{ten}{eleven} twelve \\replaced[id=RR]{new}{old} \\added[id=AB]{thirteen} end.",
	"\\end{document}",
].join("\n");

test("any tracked deletion across hidden markup rejects as the text did and accepts as deleting the visible text would", () => {
	const pick = rng(3);
	const from0 = at(mixed, "One");
	const to0 = at(mixed, "\n\\end");
	let tracked = 0;
	const n = 2000;
	for (let i = 0; i < n; i++) {
		const markup = pick(2) === 0;
		const hidden = changeMarkup(mixed, markup);
		const from = from0 + pick(to0 - from0);
		const to = Math.min(from + 1 + pick(60), to0);
		const shown = (p: number) => !hidden.some((h) => h.from <= p && p < h.to);
		let plain = mixed.slice(0, from);
		for (let p = from; p < to; p++) if (!shown(p)) plain += mixed[p];
		plain += mixed.slice(to);
		if (plain === mixed) continue;
		const r = rich(mixed, { from, to, insert: "" }, markup);
		expect(r.cursor).toBeGreaterThanOrEqual(0);
		expect(r.cursor).toBeLessThanOrEqual(r.out.length);
		if (!r.tracked) continue;
		tracked++;
		expect(
			applyEdits(r.out, rejectAll(r.out)),
			JSON.stringify({ from, to, markup }),
		).toBe(applyEdits(mixed, rejectAll(mixed)));
		expect(
			applyEdits(r.out, acceptAll(r.out)),
			JSON.stringify({ from, to, markup }),
		).toBe(applyEdits(plain, acceptAll(plain)));
	}
	expect(tracked).toBeGreaterThan(n / 2);
});

test("Typing after deleted text: typing in struck-out text goes in as \\added just outside it", () => {
	const text =
		"\\begin{document}\nA \\deleted[id=AB]{beta} b \\replaced[id=AB]{new}{old} c \\added[id=RR]{a}\\deleted[id=AB]{z} \\deleted[id=RR]{own}.\n\\end{document}";
	const type = (pos: number, to = pos) =>
		track(text, { from: pos, to, insert: "X" });
	const beta = at(text, "beta");
	const before = type(beta);
	expect(before.out).toContain("A \\added[id=RR]{X}\\deleted[id=AB]{beta} b");
	expect(before.cursor).toBe(at(before.out, "X}") + 1);
	const after = "A \\deleted[id=AB]{beta}\\added[id=RR]{X} b";
	for (const r of [type(beta + 2), type(beta + 4), type(beta + 1, beta + 3)]) {
		expect(r.tracked).toBe(true);
		expect(r.out).toContain(after);
		expect(r.cursor).toBe(at(r.out, "X}") + 1);
	}
	expect(type(at(text, "old") + 1).out).toContain(
		"\\replaced[id=AB]{new}{old}\\added[id=RR]{X} c",
	);
	expect(type(at(text, "z}")).out).toContain(
		"\\added[id=RR]{aX}\\deleted[id=AB]{z} ",
	);
	expect(type(at(text, "own}") + 3).out).toContain(
		"\\deleted[id=RR]{own}\\added[id=RR]{X}.",
	);
});

// Keystrokes from `cursor`, each tracked when it can be, as the editor does.
function typeEach(text: string, cursor: number, word: string) {
	const tracked: boolean[] = [];
	for (const key of word) {
		const r = track(text, { from: cursor, to: cursor, insert: key });
		tracked.push(r.tracked);
		text = r.out;
		cursor = r.cursor;
	}
	return { text, tracked };
}

test("Command typed by hand: letters and a star typed after a command name go in plainly, and letters after \\\\ are tracked", () => {
	const text = "\\begin{document}\nWe saw it. \n\\end{document}";
	const end = at(text, " \n") + 1;
	const emph = typeEach(text, end, "\\emph");
	expect(emph.text).toContain("We saw it. \\emph\n");
	expect(emph.tracked).toEqual([false, false, false, false, false]);
	const star = typeEach(text, end, "\\section*");
	expect(star.text).toContain("We saw it. \\section*\n");
	// `\\` ends a line; the letters after it are text.
	const broken = "\\begin{document}\nLine\\\\\n\\end{document}";
	const words = typeEach(broken, at(broken, "\\\\\n") + 2, "next");
	expect(words.text).toContain("Line\\\\\\added[id=RR]{next}\n");
	expect(words.tracked).toEqual([true, true, true, true]);
});

test("Tracked completion: the partial name goes and the command is one \\added", () => {
	// Completes the first `query` in `text`, or its first `length` characters.
	const complete = (
		text: string,
		query: string,
		insert: string,
		length = query.length,
	) => {
		const from = at(text, query);
		const r = trackCompletion(text, { from, to: from + length, insert }, "RR");
		return { ...r, out: applyEdits(text, r.edits) };
	};
	const doc = (body: string) => `\\begin{document}\n${body}\n\\end{document}`;
	const fig = "\\fig{file}{caption}{label}";

	const fresh = complete(doc("See \\fi here."), "\\fi", fig);
	expect(fresh.tracked).toBe(true);
	expect(fresh.out).toBe(doc(`See \\added[id=RR]{${fig}} here.`));
	expect(fresh.cursor).toBe(at(fresh.out, "} here."));
	// A backslash alone, as Ctrl-Space after it leaves.
	expect(complete(doc("See \\ here."), "\\ here", fig, 1).out).toBe(
		doc(`See \\added[id=RR]{${fig}} here.`),
	);
	// Within the author's own addition, the text changes in place.
	expect(
		complete(doc("See \\added[id=RR]{a \\fi} here."), "\\fi", fig).out,
	).toBe(doc(`See \\added[id=RR]{a ${fig}} here.`));
	// A key goes in as typing it would: in place in the author's addition.
	const key = complete(
		doc("See \\added[id=RR]{\\citep{ru}} here."),
		"ru",
		"rucci2015",
	);
	expect(key.tracked).toBe(true);
	expect(key.out).toBe(doc("See \\added[id=RR]{\\citep{rucci2015}} here."));
	// A command that has arguments is not a partial name to drop.
	const emph = complete(doc("See \\emph{x} here."), "\\emph", "\\emph{}");
	expect(emph.tracked).toBe(false);
	expect(emph.out).toBe(doc("See \\emph{}{x} here."));
	// Where nothing can be tracked, the completion goes in plainly.
	const math = complete(doc("See $\\al$ here."), "\\al", "\\alpha");
	expect(math.tracked).toBe(false);
	expect(math.out).toBe(doc("See $\\alpha$ here."));
});
