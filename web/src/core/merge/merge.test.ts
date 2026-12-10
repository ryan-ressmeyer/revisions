import { expect, test } from "vitest";
import {
	asEdited,
	blockMarks,
	keepBoth,
	locate,
	type MergedFile,
	needsChoice,
	type Passage,
	passagesLeft,
	sideMarks,
	unchanged,
} from "./merge";

const overlap: Passage = {
	before: "\\section{Intro}\n\n",
	ours: "One TWO three four five six SEVEN.\n",
	theirs: "One deux three four FIVE six seven.\n",
	yours: "One TWO three four FIVE six SEVEN.\n",
	github: "One deux three four FIVE six SEVEN.\n",
	merged:
		"<<<<<<< Yours\nOne TWO three four FIVE six SEVEN.\n=======\nOne deux three four FIVE six SEVEN.\n>>>>>>> GitHub's\n",
};
const combinedText = "The eyes are seldom still during steady fixation.\n";
const combined: Passage = {
	before: "\nkept\n\n",
	ours: "The eyes are seldom still during fixation.\n",
	theirs: "The eyes are never still during steady fixation.\n",
	yours: combinedText,
	github: combinedText,
	merged: combinedText,
};
const file: MergedFile = {
	path: "main.tex",
	passages: [overlap, combined],
	after: "\nend\n",
};
const asLeft =
	overlap.before + overlap.merged + combined.before + combinedText + file.after;

/** The text of each passage found, or null. */
const found = (text: string, written: string[] = []) =>
	locate(text, file, written).map((p) => p && text.slice(p.from, p.to));

test("as Get latest left the file, every passage is found, and the overlapping one needs a choice", () => {
	expect(found(asLeft)).toEqual([overlap.merged, combinedText]);
	expect(needsChoice(overlap.merged)).toBe(true);
	expect(needsChoice(combinedText)).toBe(false);
	expect(passagesLeft(asLeft, file)).toBe(1);
});

test("after choosing GitHub's the passage is found with GitHub's side and no longer needs a choice", () => {
	const text = asLeft.replace(overlap.merged, overlap.github);
	expect(found(text)).toEqual([overlap.github, combinedText]);
	expect(passagesLeft(text, file)).toBe(0);
});

test("Both is the collaborator's side followed by GitHub's, on lines of their own", () => {
	expect(keepBoth(overlap)).toBe(overlap.yours + overlap.github);
	expect(keepBoth({ ...overlap, yours: "mine", github: "theirs" })).toBe(
		"mine\ntheirs",
	);
	const text = asLeft.replace(overlap.merged, keepBoth(overlap));
	expect(found(text)).toEqual([keepBoth(overlap), combinedText]);
});

test("text changed outside the passages: a passage is still found by the lines around it", () => {
	const text = asLeft.replace("\\section{Intro}", "\\section{Introduction}");
	expect(found(text)).toEqual([overlap.merged, combinedText]);
});

test("a passage edited by hand is not found, its blocks still count, and text the window wrote is found", () => {
	const hand = "<<<<<<< Yours\nmine\n=======\ntheirs\n>>>>>>> GitHub's\nmore\n";
	const text = asLeft.replace(overlap.merged, hand);
	expect(found(text)).toEqual([null, combinedText]);
	expect(passagesLeft(text, file)).toBe(1);
	expect(found(text, [hand])).toEqual([hand, combinedText]);
});

test("a passage differs from what Get latest wrote once it holds other text or cannot be found, but not when text around it changed", () => {
	expect(unchanged(asLeft, file)).toBe(true);
	const chosen = asLeft.replace(overlap.merged, overlap.github);
	expect(unchanged(chosen, file)).toBe(false);
	expect(unchanged(asLeft, file, [overlap.github])).toBe(true);
	const hand = asLeft.replace(overlap.merged, "by hand\n");
	expect(unchanged(hand, file)).toBe(false);
	const around = asLeft.replace("\\section{Intro}", "\\section{Introduction}");
	expect(unchanged(around, file)).toBe(true);
});

test("an empty passage among blank lines is not guessed once the text around it changed", () => {
	const deleted: Passage = {
		before: "A\n\n",
		ours: "",
		theirs: "Changed paragraph.\n",
		yours: "",
		github: "Changed paragraph.\n",
		merged: "<<<<<<< Yours\n=======\nChanged paragraph.\n>>>>>>> GitHub's\n",
	};
	const one: MergedFile = {
		path: "a.tex",
		passages: [deleted],
		after: "\nB\n\n\nC\n",
	};
	const kept = `A\n\n\nB\n\n\nC\n`;
	expect(locate(kept, one, [])).toEqual([{ from: 3, to: 3 }]);
	expect(locate(kept.replace("A", "A2"), one, [])).toEqual([null]);
});

test("a passage at the end of a file without a final line break", () => {
	const last: Passage = {
		before: "first\n",
		ours: "last any",
		theirs: "final line",
		yours: "last any",
		github: "final line",
		merged: "<<<<<<< Yours\nlast any\n=======\nfinal line\n>>>>>>> GitHub's\n",
	};
	const f: MergedFile = { path: "a.tex", passages: [last], after: "" };
	const text = `first\n${last.merged}`;
	expect(locate(text, f, [])).toEqual([{ from: 6, to: text.length }]);
	expect(locate("first\nlast any", f, [])).toEqual([{ from: 6, to: 14 }]);
});

test("line breaks become the editor's, and a byte-order mark goes", () => {
	const crlf: MergedFile = {
		path: "a.tex",
		passages: [{ ...combined, before: "\uFEFFa\r\n", merged: "x\r\ny\r\n" }],
		after: "z\r",
	};
	const edited = asEdited(crlf);
	expect(edited.passages[0]?.before).toBe("a\n");
	expect(edited.passages[0]?.merged).toBe("x\ny\n");
	expect(edited.after).toBe("z\n");
});

test("a combined passage marks the words each side changed", () => {
	const { lines, mine, theirs } = sideMarks(combined);
	const words = (marks: typeof mine) =>
		marks.map((ranges, i) =>
			ranges.map(([from, to]) => lines[i]?.slice(from, to)),
		);
	expect(words(mine)).toEqual([["seldom"]]);
	expect(words(theirs)).toEqual([["steady"]]);
});

test("a conflict block marks the words that differ between its sides", () => {
	const box = overlap.merged;
	expect(blockMarks(box).map(([from, to]) => box.slice(from, to))).toEqual([
		"TWO",
		"deux",
	]);
	expect(blockMarks("no block here\n")).toEqual([]);
});
