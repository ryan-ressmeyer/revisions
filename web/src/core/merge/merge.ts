// The Combine changes window's text rules: where each passage of the word
// merge after Get latest is in a file now, whether it needs a choice, and
// which words to mark. See "Combining changes" in specs/git-workflow.md.
import type { DiffLine } from "../diff/diff";
import { changedWords, type Range } from "../diff/words";

/** One run of lines both sides changed, as `GET R/git/merge` sends it. */
export interface Passage {
	/** The text since the previous passage, which the line merge settled. */
	before: string;
	/** The collaborator's lines. */
	ours: string;
	/** GitHub's lines. */
	theirs: string;
	/** The word merge, with the collaborator's words where edits overlap. */
	yours: string;
	/** The word merge, with GitHub's words where edits overlap. */
	github: string;
	/** What Get latest wrote: the combined text, or the conflict block. */
	merged: string;
}

/** A conflicted text file merged again by words. */
export interface MergedFile {
	path: string;
	passages: Passage[];
	/** The text after the last passage. */
	after: string;
}

/** Where a passage is in the file: offsets `[from, to)`, or null when the
 * file was changed so that it cannot be found. */
export type Place = { from: number; to: number } | null;

/** The file with line breaks as the editor has them, and no byte-order mark. */
export function asEdited(file: MergedFile): MergedFile {
	const lf = (s: string) => s.replace(/\r\n?/g, "\n");
	const passages = file.passages.map((p) => ({
		before: lf(p.before),
		ours: lf(p.ours),
		theirs: lf(p.theirs),
		yours: lf(p.yours),
		github: lf(p.github),
		merged: lf(p.merged),
	}));
	const first = passages[0];
	if (first) first.before = first.before.replace(/^﻿/, "");
	const after = lf(file.after);
	return {
		path: file.path,
		passages,
		after: first ? after : after.replace(/^﻿/, ""),
	};
}

/** True when the word merge combined every edit in the passage. */
export const isCombined = (p: Passage) => p.yours === p.github;

/** The collaborator's side followed by GitHub's. */
export const keepBoth = (p: Passage) =>
	p.yours && !p.yours.endsWith("\n")
		? `${p.yours}\n${p.github}`
		: p.yours + p.github;

const MARKER = /^(?:<<<<<<<|>>>>>>>|=======$)/m;

/** A passage needs a choice while it holds a conflict marker line. */
export const needsChoice = (text: string) => MARKER.test(text);

const firstLine = (s: string) => {
	const end = s.indexOf("\n");
	return end < 0 ? s : s.slice(0, end + 1);
};
const lastLine = (s: string) =>
	s.slice(s.slice(0, s.endsWith("\n") ? -1 : undefined).lastIndexOf("\n") + 1);

/**
 * Where each passage of `file` is in `text`. A passage is found holding one of
 * the texts the window offers for it, or `written[i]`, the text the window
 * last wrote there. While the text before it is as Get latest left it, that
 * fixes the place; otherwise the place must be the only one with the passage's
 * neighbouring lines around it. A passage edited by hand is not found.
 */
export function locate(
	text: string,
	file: MergedFile,
	written: readonly (string | undefined)[],
): Place[] {
	const places: Place[] = [];
	let pos = 0;
	file.passages.forEach((p, i) => {
		const next = file.passages[i + 1]?.before ?? file.after;
		const fits = (from: number, form: string) => {
			const to = from + form.length;
			return (
				text.startsWith(form, from) &&
				(next === ""
					? to === text.length
					: text.startsWith(firstLine(next), to))
			);
		};
		const forms = [
			...new Set([
				written[i],
				p.merged,
				p.yours,
				p.github,
				keepBoth(p),
				p.ours,
				p.theirs,
			]),
		]
			.filter((f) => f !== undefined)
			.sort((a, b) => b.length - a.length);

		let place: Place = null;
		if (text.startsWith(p.before, pos)) {
			const from = pos + p.before.length;
			const form = forms.find((f) => fits(from, f));
			if (form !== undefined) place = { from, to: from + form.length };
		}
		if (!place) {
			const pre = lastLine(p.before);
			const found = new Set<string>();
			for (const form of forms) {
				const needle = pre + form;
				for (let k = text.indexOf(needle, pos); k >= 0; ) {
					const from = k + pre.length;
					if ((k === 0 || text[k - 1] === "\n") && fits(from, form))
						found.add(`${from} ${from + form.length}`);
					k = text.indexOf(needle, k + 1);
				}
			}
			const [only] = found;
			if (only && found.size === 1) {
				const [from = 0, to = 0] = only.split(" ").map(Number);
				place = { from, to };
			}
		}
		if (place) pos = place.to;
		places.push(place);
	});
	return places;
}

/** How many passages of `file` still need a choice in `text`: those found
 * holding a marker line, and the conflict blocks outside the found ones. */
export function passagesLeft(
	text: string,
	file: MergedFile,
	written: readonly (string | undefined)[] = [],
): number {
	const places = locate(text, file, written);
	let rest = text;
	let left = 0;
	for (const place of [...places].reverse()) {
		if (!place) continue;
		if (needsChoice(text.slice(place.from, place.to))) left++;
		rest = rest.slice(0, place.from) + rest.slice(place.to);
	}
	return left + (rest.match(/^<<<<<<</gm)?.length ?? 0);
}

/** True while every passage of `file` is found in `text` holding what Get
 * latest wrote there, so undoing the merge loses no choice. */
export const unchanged = (
	text: string,
	file: MergedFile,
	written: readonly (string | undefined)[] = [],
) =>
	locate(text, file, written).every(
		(place, i) =>
			place !== null &&
			text.slice(place.from, place.to) === file.passages[i]?.merged,
	);

/** The 1-based line at `offset` in `text`. */
export const lineAt = (text: string, offset: number) =>
	text.slice(0, offset).split("\n").length;

const linesOf = (s: string) => s.replace(/\n$/, "").split("\n");
const deleted = (text: string): DiffLine => ({
	kind: "delete",
	text,
	oldLine: 1,
	newLine: null,
});
const added = (text: string): DiffLine => ({
	kind: "add",
	text,
	oldLine: null,
	newLine: 1,
});

/** The words of the lines of `to` that `from` lacks, line by line. */
function marksFrom(from: string, to: string): Range[][] {
	const a = linesOf(from);
	return changedWords([...a.map(deleted), ...linesOf(to).map(added)]).slice(
		a.length,
	);
}

/** A combined passage's lines, with the words each side changed marked:
 * `mine` the collaborator's edits, `theirs` GitHub's. */
export function sideMarks(p: Passage): {
	lines: string[];
	mine: Range[][];
	theirs: Range[][];
} {
	return {
		lines: linesOf(p.merged),
		mine: marksFrom(p.theirs, p.merged),
		theirs: marksFrom(p.ours, p.merged),
	};
}

/** In a box holding a conflict block, the words that differ between its two
 * sides, as offsets into the box. */
export function blockMarks(box: string): Range[] {
	const lines = box.split("\n");
	const start = lines.findIndex((l) => l.startsWith("<<<<<<<"));
	const sep = lines.findIndex((l, i) => i > start && l === "=======");
	const end = lines.findIndex((l, i) => i > sep && l.startsWith(">>>>>>>"));
	if (start < 0 || sep < 0 || end < 0) return [];
	const offsets: number[] = [];
	let at = 0;
	for (const l of lines) {
		offsets.push(at);
		at += l.length + 1;
	}
	const mine = lines.slice(start + 1, sep);
	const marks = changedWords([
		...mine.map(deleted),
		...lines.slice(sep + 1, end).map(added),
	]);
	return marks.flatMap((ranges, i) => {
		const line = i < mine.length ? start + 1 + i : sep + 1 + i - mine.length;
		const from = offsets[line] ?? 0;
		return ranges.map(([a, b]): Range => [from + a, from + b]);
	});
}
