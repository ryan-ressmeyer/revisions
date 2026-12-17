// Tracked editing: what to apply instead of a user's edit while "Track
// changes" is on.
import { type Change, findChanges } from "../latex/changes";
import type { Range } from "../latex/scan";
import { applyEdits, type Edit, whyNotWrap } from "./changes";

/** What to apply instead of a user's edit, from {@link trackEdit}. */
export interface TrackedEdit {
	/** Sorted, non-overlapping edits against the text before the edit. */
	edits: Edit[];
	/**
	 * Where to put the (empty) selection, as an offset into the text after
	 * `edits` are applied.
	 */
	cursor: number;
	/**
	 * False when the edit could not be tracked safely and `edits` is the plain
	 * edit unchanged; the editor should tell the user it went in untracked.
	 */
	tracked: boolean;
}

/**
 * Maps one user edit (`from`–`to` replaced by `insert`) to the edits that
 * record it as a tracked change by `authorId`.
 *
 * - Typing inserts `\added[id=<authorId>]{…}`, with the cursor inside it,
 *   at the end. Typing within (or right after) the author's own `\added`, or
 *   within the new text of their own `\replaced`, edits that text in place;
 *   emptying an own `\added` removes it, and emptying the new text of an own
 *   `\replaced` turns it into a `\deleted` of the old text.
 * - Deleting wraps the text in `\deleted[id=<authorId>]{…}`, or grows the
 *   author's own `\deleted` when it touches it. The cursor goes before the
 *   macro, or after it when `forward` is true (the Delete key rather than
 *   Backspace). Deleting within a `\deleted` (anyone's, markup included), or
 *   within the old text of a `\replaced`, changes nothing and only moves the
 *   cursor out of it.
 * - Replacing a selection gives `\replaced[id=<authorId>]{new}{old}` with
 *   the cursor at the end of the new text.
 * - Typing in deleted text, or in the old text of a `\replaced`, goes in
 *   just outside the macro: before it at the start of the text, after it
 *   elsewhere.
 *
 * `hidden` is the markup the user cannot see (Rich mode's `changeMarkup`).
 * An edit across it is tracked one visible piece at a time, from the right,
 * with any inserted text in the first piece; the markup stays, and the
 * result is one edit with the cursor where the first piece put it.
 *
 * Edits that cannot be wrapped so that the file still compiles come back as
 * the plain edit with `tracked: false`: see `whyNotWrap` for the rules
 * (preamble, math, comment options, cut markup, paragraph breaks,
 * environments, ranges that contain other changes), plus edits whose
 * inserted text would unbalance the macro or add a paragraph break. One
 * such piece makes the whole edit plain.
 */
export function trackEdit(
	text: string,
	edit: Edit,
	authorId: string,
	forward = false,
	hidden: readonly Range[] = [],
): TrackedEdit {
	// ponytail: anything not covered above (in Source mode a range spanning
	// the author's own \added and other text, typing LaTeX markup one key at
	// a time, edits in comment text) goes in untracked.
	const plain = {
		edits: [edit],
		cursor: edit.from + edit.insert.length,
		tracked: false,
	};
	let out = text;
	let last: TrackedEdit | undefined;
	const all = pieces(edit, hidden);
	for (const piece of all.reverse()) {
		last = track(out, piece, authorId, forward);
		if (!last) return plain;
		out = applyEdits(out, last.edits);
	}
	if (!last) return plain;
	if (all.length === 1) return last;
	return { edits: diff(text, out), cursor: last.cursor, tracked: true };
}

/**
 * {@link trackEdit} for a completion chosen from the list. The partial
 * command name it replaces, which `trackEdit` let go in plainly, goes
 * without a trace, and the completion is tracked as if typed in its place.
 * Any other completion, such as a citation key, is tracked as the edit.
 */
export function trackCompletion(
	text: string,
	edit: Edit,
	authorId: string,
	forward = false,
	hidden: readonly Range[] = [],
): TrackedEdit {
	const { from, to, insert } = edit;
	const backslashes = /\\*$/.exec(text.slice(Math.max(0, from - 100), from));
	const partial =
		/^\\[A-Za-z]*$/.test(text.slice(from, to)) &&
		(backslashes?.[0].length ?? 0) % 2 === 0 &&
		!/^[{[*]/.test(text.slice(to, to + 1));
	if (!partial) return trackEdit(text, edit, authorId, forward, hidden);
	const rest = text.slice(0, from) + text.slice(to);
	const gap = to - from;
	const r = trackEdit(
		rest,
		{ from, to: from, insert },
		authorId,
		forward,
		hidden.map((h) =>
			h.from >= to ? { from: h.from - gap, to: h.to - gap } : h,
		),
	);
	return {
		edits: diff(text, applyEdits(rest, r.edits)),
		cursor: r.cursor,
		tracked: r.tracked,
	};
}

// Whether `insert` at `at` lengthens the name of the command that ends
// there, as typing a command one key at a time does: wrapped in markup, it
// would end the name instead.
function lengthensName(text: string, at: number, insert: string): boolean {
	if (!/^[A-Za-z*]/.test(insert)) return false;
	const name = /(\\+)[A-Za-z]*$/.exec(text.slice(Math.max(0, at - 100), at));
	return (name?.[1]?.length ?? 0) % 2 === 1;
}

// The parts of `edit` outside `hidden` (sorted), with the inserted text in
// the first; the edit itself when nothing in it is hidden or all of it is.
function pieces(edit: Edit, hidden: readonly Range[]): Edit[] {
	const out: Edit[] = [];
	let at = edit.from;
	for (const h of hidden) {
		if (h.from >= edit.to) break;
		if (h.to <= at) continue;
		if (h.from > at) out.push({ from: at, to: h.from, insert: "" });
		at = h.to;
	}
	if (at === edit.from) return [edit];
	if (at < edit.to) out.push({ from: at, to: edit.to, insert: "" });
	const first = out[0];
	if (!first) return [edit];
	first.insert = edit.insert;
	return out;
}

// `after` as one edit to `before`: what lies between their common start and
// common end.
function diff(before: string, after: string): Edit[] {
	if (before === after) return [];
	const max = Math.min(before.length, after.length);
	let from = 0;
	while (from < max && before[from] === after[from]) from++;
	let end = 0;
	while (
		end < max - from &&
		before[before.length - 1 - end] === after[after.length - 1 - end]
	) {
		end++;
	}
	return [
		{
			from,
			to: before.length - end,
			insert: after.slice(from, after.length - end),
		},
	];
}

function track(
	text: string,
	edit: Edit,
	me: string,
	forward: boolean,
): TrackedEdit | undefined {
	const { from, to, insert } = edit;
	if (from === to && !insert) return { edits: [], cursor: from, tracked: true };
	const changes = findChanges(text);
	// The innermost change whose new or marked text holds the whole edit.
	const host = changes.findLast((c) => c.text.from <= from && to <= c.text.to);
	if (
		host?.author === me &&
		(host.kind === "added" || host.kind === "replaced")
	) {
		return inOwn(text, host, edit, me, forward);
	}
	if (!insert) {
		const done = changes.findLast(
			(c) =>
				(c.kind === "deleted" && c.from <= from && to <= c.to) ||
				(c.kind === "replaced" &&
					c.old !== undefined &&
					c.old.from - 1 <= from &&
					to <= c.to),
		);
		if (done) {
			const cursor = forward
				? done.to
				: done.kind === "deleted"
					? done.from
					: done.text.to;
			return { edits: [], cursor, tracked: true };
		}
		return remove(text, changes, edit, me, forward);
	}
	// Text typed in struck-out text would go when the deletion is accepted.
	const struck = changes.findLast((c) => {
		const t = c.kind === "deleted" ? c.text : c.old;
		return t && t.from <= from && to <= t.to;
	});
	if (struck) {
		const at =
			struck.kind === "deleted" && from === struck.text.from
				? struck.from
				: struck.to;
		return track(text, { from: at, to: at, insert }, me, forward);
	}
	if (from === to) {
		const prev = changes.find(
			(c) => c.kind === "added" && c.author === me && c.to === from,
		);
		if (prev) {
			const at = prev.text.to;
			return inOwn(text, prev, { from: at, to: at, insert }, me, forward);
		}
	}
	if (lengthensName(text, from, insert)) return undefined;
	if (whyNotWrap(text, edit, "track")) return undefined;
	if (from === to) {
		const head = `\\added[id=${me}]{`;
		const end = from + head.length + insert.length;
		return checked(
			text,
			[{ from, to, insert: `${head}${insert}}` }],
			end,
			{ from, to: end + 1, text: from + head.length },
			me,
		);
	}
	// `old` becomes `\replaced[…]{insert}{old}`.
	const head = `\\replaced[id=${me}]{`;
	const end = from + head.length + insert.length;
	return checked(
		text,
		[
			{ from, to: from, insert: `${head}${insert}}{` },
			{ from: to, to, insert: "}" },
		],
		end,
		{
			from,
			to: to + head.length + insert.length + 3,
			text: from + head.length,
		},
		me,
	);
}

// A deletion of plain text: a new `\deleted`, or a longer own one.
function remove(
	text: string,
	changes: Change[],
	edit: Edit,
	me: string,
	forward: boolean,
): TrackedEdit | undefined {
	const { from, to } = edit;
	if (whyNotWrap(text, edit, "track")) return undefined;
	const own = (c: Change) => c.kind === "deleted" && c.author === me;
	const after = changes.find((c) => own(c) && c.from === to);
	if (after) {
		// `X\deleted[…]{Y}` becomes `\deleted[…]{XY}`.
		const head = text.slice(after.from, after.text.from);
		return checked(
			text,
			[
				{ from, to: from, insert: head },
				{ from: to, to: after.text.from, insert: "" },
			],
			forward ? after.to : from,
			{ from, to: after.to, text: from + head.length },
			me,
		);
	}
	const before = changes.find((c) => own(c) && c.to === from);
	if (before) {
		// `\deleted[…]{Y}X` becomes `\deleted[…]{YX}`.
		return checked(
			text,
			[
				{ from: before.to - 1, to: before.to, insert: "" },
				{ from: to, to, insert: "}" },
			],
			forward ? to : before.from,
			{ from: before.from, to, text: before.text.from },
			me,
		);
	}
	const head = `\\deleted[id=${me}]{`;
	const end = to + head.length + 1;
	return checked(
		text,
		[
			{ from, to: from, insert: head },
			{ from: to, to, insert: "}" },
		],
		forward ? end : from,
		{ from, to: end, text: from + head.length },
		me,
	);
}

// An edit within the new text of the author's own `\added` or `\replaced`.
function inOwn(
	text: string,
	own: Change,
	edit: Edit,
	me: string,
	forward: boolean,
): TrackedEdit | undefined {
	const delta = edit.insert.length - (edit.to - edit.from);
	if (own.text.to - own.text.from + delta > 0) {
		return checked(
			text,
			[edit],
			edit.from + edit.insert.length,
			{ from: own.from, to: own.to + delta, text: own.text.from },
			me,
		);
	}
	if (own.kind === "added") {
		return {
			edits: [{ from: own.from, to: own.to, insert: "" }],
			cursor: own.from,
			tracked: true,
		};
	}
	// `\replaced[…]{}{old}` becomes `\deleted[…]{old}`.
	const old = own.old ?? own.text;
	const options = own.options
		? text.slice(own.options.from, own.options.to)
		: "";
	const head = `\\deleted${options}`;
	const end = own.to - (old.from - 1 - own.from) + head.length;
	return {
		edits: [{ from: own.from, to: old.from - 1, insert: head }],
		cursor: forward ? end : own.from,
		tracked: true,
	};
}

// The edits, when applying them leaves a well-formed macro by `me` at
// `expect` and new text in it that can stay wrapped. (Deleted text was
// checked before wrapping.)
function checked(
	text: string,
	edits: Edit[],
	cursor: number,
	expect: { from: number; to: number; text: number },
	me: string,
): TrackedEdit | undefined {
	const out = applyEdits(text, edits);
	const made = findChanges(out).find((c) => c.from === expect.from);
	if (
		made?.author !== me ||
		made.to !== expect.to ||
		made.text.from !== expect.text ||
		(made.kind !== "deleted" && whyNotWrap(out, made.text, "track"))
	) {
		return undefined;
	}
	return { edits, cursor, tracked: true };
}
