// Comments and tracked changes: the review panel, the comment popover, and
// the one-time author dialog.
import type { EditorState, Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
	type FormEvent,
	type KeyboardEvent,
	type MouseEvent,
	useEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import {
	acceptAll,
	acceptChange,
	type Edit,
	editComment,
	rejectAll,
	rejectChange,
	removeReply,
	replyToComment,
	resolveComment,
	thread,
} from "../core/changes/changes";
import { type Change, findChanges } from "../core/latex/changes";
import { Modal } from "./Git";
import { authorColours } from "./rich";

/** The latest editor state, for React components outside the editor. */
export interface EditorStore {
	get(): EditorState | null;
	set(state: EditorState): void;
	subscribe(listener: () => void): () => void;
}

export function createEditorStore(): EditorStore {
	let state: EditorState | null = null;
	const listeners = new Set<() => void>();
	return {
		get: () => state,
		set(next) {
			if (state && state.doc === next.doc && state.selection.eq(next.selection))
				return;
			state = next;
			for (const l of listeners) l();
		},
		subscribe(l) {
			listeners.add(l);
			return () => listeners.delete(l);
		},
	};
}

/** Keeps `store` up to date with the editor's document and selection. */
export function storeListener(store: EditorStore): Extension {
	return EditorView.updateListener.of((u) => store.set(u.state));
}

export function useEditorState(store: EditorStore) {
	return useSyncExternalStore(store.subscribe, store.get);
}

// Memoised per document, which is immutable.
const changesOf = new WeakMap<object, Change[]>();
export function changesIn(state: EditorState): Change[] {
	let list = changesOf.get(state.doc);
	if (!list) {
		list = findChanges(state.doc.toString());
		changesOf.set(state.doc, list);
	}
	return list;
}

const kindLabel: Record<Change["kind"], string> = {
	added: "Inserted",
	deleted: "Deleted",
	replaced: "Replaced",
	highlight: "Comment",
	comment: "Note",
};

const tracked = (c: Change) =>
	c.kind === "added" || c.kind === "deleted" || c.kind === "replaced";

function snippet(text: string): string {
	const one = text.replace(/\s+/g, " ").trim();
	return one.length > 80 ? `${one.slice(0, 77)}…` : one;
}

/** The side panel listing the open file's comments and tracked changes. */
export function ReviewPanel({
	open,
	store,
	view,
	author,
}: {
	/** `null` shows the panel only while there is something in it. */
	open: boolean | null;
	store: EditorStore;
	view: () => EditorView | null;
	/** Who replies, asking when that is not known yet; `null` on Cancel. */
	author: () => Promise<Author | null>;
}) {
	const state = useEditorState(store);
	const list = useRef<HTMLUListElement>(null);
	// The open box: the `from` of its comment, and the index of the message
	// being edited or the author ID of a new reply.
	const [editing, setEditing] = useState<{
		from: number;
		message: number | { by: string };
	} | null>(null);
	const head = state?.selection.main.head;
	// Each cursor move brings the change at the cursor into view; between
	// moves the panel scrolls freely.
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs on head moves
	useEffect(() => {
		list.current
			?.querySelector(".current")
			?.scrollIntoView({ block: "nearest" });
	}, [head]);
	if (!state || head === undefined) return null;
	const changes = changesIn(state);
	if (!(open ?? changes.length > 0)) return null;
	const doc = state.doc;
	const current = changes.findLast((c) => c.from <= head && head <= c.to);
	const anyTracked = changes.some(tracked);
	const source = doc.toString();
	const colour = authorColours(source, changes);

	// Every action is an ordinary transaction on the state it was computed
	// from, so undo works and a stale click does nothing.
	const apply = (edits: Edit[]) => {
		const v = view();
		if (!v || v.state.doc !== doc || edits.length === 0) return;
		v.dispatch({ changes: edits });
	};
	const show = (c: Change) => {
		const v = view();
		if (!v || v.state.doc !== doc) return;
		v.dispatch({
			selection: { anchor: c.text.from, head: c.text.to },
			effects: EditorView.scrollIntoView(c.text.from, { y: "center" }),
		});
		v.focus();
	};
	// The author comes first, so that Cancel in its dialog loses no text.
	const reply = async (c: Change) => {
		const by = await author();
		if (by && view()?.state.doc === doc)
			setEditing({ from: c.from, message: { by: by.id } });
	};

	return (
		<aside className="review" aria-label="Review">
			<div className="review-head">
				<h2>Comments and changes</h2>
				<div className="row">
					<button
						type="button"
						disabled={!anyTracked}
						onClick={() => apply(acceptAll(source))}
					>
						Accept all
					</button>
					<button
						type="button"
						disabled={!anyTracked}
						onClick={() => apply(rejectAll(source))}
					>
						Reject all
					</button>
				</div>
			</div>
			{changes.length === 0 ? (
				<p className="muted review-empty">
					No comments or tracked changes in this file. Select text and press
					Comment, or turn on Track changes.
				</p>
			) : (
				<ul ref={list}>
					{changes.map((c) => {
						const text = doc.sliceString(c.text.from, c.text.to);
						const old = c.old && doc.sliceString(c.old.from, c.old.to);
						const messages = thread(source, c);
						const [first] = messages;
						const asked = editing?.from === c.from ? editing.message : null;
						// A reload may have taken the message being edited away.
						const box =
							typeof asked === "number" && !messages[asked] ? null : asked;
						const close = () => setEditing(null);
						const editor = (message: number) => (
							<CommentEditor
								label="Comment"
								initial={messages[message]?.text ?? ""}
								onSave={(comment) => {
									apply(editComment(source, c, comment, message));
									close();
								}}
								onCancel={close}
								removal={
									message > 0
										? {
												author: messages[message]?.author ?? "",
												onRemove: () => {
													apply(removeReply(source, c, message));
													close();
												},
											}
										: undefined
								}
							/>
						);
						const edit = (message: number) =>
							setEditing({ from: c.from, message });
						return (
							<li
								key={`${c.from}-${c.kind}`}
								className={`review-item ${c === current ? "current" : ""}`}
								aria-current={c === current ? "true" : undefined}
							>
								<div className="review-meta">
									<span
										className={`author-dot ${colour(c.author ?? "")}`}
										aria-hidden="true"
									/>
									<b>{c.author ?? "Unknown"}</b>
									<span className="muted">
										{c.kind === "highlight" && c.comment === undefined
											? "Highlight"
											: kindLabel[c.kind]}
									</span>
									{first && box === null && (
										<button
											type="button"
											className="link"
											onClick={() => edit(0)}
										>
											Edit
										</button>
									)}
								</div>
								<button
									type="button"
									className={`link review-snippet kind-${c.kind}`}
									onClick={() => show(c)}
									title="Show in the text"
								>
									{old !== undefined ? (
										<>
											<del>{snippet(old)}</del> → <ins>{snippet(text)}</ins>
										</>
									) : c.kind === "added" ? (
										<ins>{snippet(text)}</ins>
									) : c.kind === "deleted" ? (
										<del>{snippet(text)}</del>
									) : (
										<q>
											{snippet(
												c.comment === undefined && first ? first.text : text,
											)}
										</q>
									)}
								</button>
								{box === 0
									? editor(0)
									: c.comment !== undefined && (
											<p
												className="review-comment"
												onDoubleClick={() => edit(0)}
											>
												{first?.text}
											</p>
										)}
								{messages.map(
									(m, n) =>
										n > 0 && (
											// biome-ignore lint/suspicious/noArrayIndexKey: messages keep their order
											<div key={n} className="review-reply">
												<div className="review-meta">
													<span
														className={`author-dot ${colour(m.author ?? "")}`}
														aria-hidden="true"
													/>
													<b>{m.author}</b>
													{box === null && (
														<button
															type="button"
															className="link"
															aria-label={`Edit reply by ${m.author}`}
															onClick={() => edit(n)}
														>
															Edit
														</button>
													)}
												</div>
												{box === n ? (
													editor(n)
												) : (
													<p
														className="review-comment"
														onDoubleClick={() => edit(n)}
													>
														{m.text}
													</p>
												)}
											</div>
										),
								)}
								{box !== null && typeof box === "object" && (
									<CommentEditor
										label="Reply"
										initial=""
										onSave={(text) => {
											apply(replyToComment(source, c, box.by, text));
											close();
										}}
										onCancel={close}
									/>
								)}
								{box === null && (
									<div className="row">
										{first && (
											<button type="button" onClick={() => reply(c)}>
												Reply
											</button>
										)}
										{tracked(c) ? (
											<>
												<button
													type="button"
													onClick={() => apply(acceptChange(c))}
												>
													Accept
												</button>
												<button
													type="button"
													onClick={() => apply(rejectChange(c))}
												>
													Reject
												</button>
											</>
										) : (
											<button
												type="button"
												onClick={() => apply(resolveComment(c))}
											>
												{c.comment === undefined && c.kind === "highlight"
													? "Remove"
													: "Resolve"}
											</button>
										)}
									</div>
								)}
							</li>
						);
					})}
				</ul>
			)}
		</aside>
	);
}

/**
 * One message of a comment in an editable box, in place of its text in the
 * panel, or a new reply below the others. Focus leaving the box saves it, as
 * Save does; a blank box changes nothing. With `removal`, for a reply being
 * edited, Remove asks first, and Cancel there comes back to the box as it was.
 */
function CommentEditor({
	label,
	initial,
	onSave,
	onCancel,
	removal,
}: {
	label: string;
	initial: string;
	onSave: (comment: string) => void;
	onCancel: () => void;
	removal?: { author: string; onRemove: () => void };
}) {
	const [text, setText] = useState(initial);
	const box = useRef<HTMLTextAreaElement>(null);
	const [asking, setAsking] = useState(false);
	// Saving or cancelling unmounts the box, which can fire a blur: act once.
	const done = useRef(false);
	const finish = (save: boolean) => {
		if (done.current) return;
		done.current = true;
		if (save && text.trim()) onSave(text);
		else onCancel();
	};
	// Safari, and Firefox on macOS, give a clicked button no focus, so the box
	// would lose focus to nothing and save before Cancel's click. Keep it.
	const keepFocus = (e: MouseEvent) => e.preventDefault();
	useEffect(() => {
		const b = box.current;
		b?.focus();
		b?.setSelectionRange(b.value.length, b.value.length);
	}, []);
	return (
		<>
			<form
				className="review-edit"
				onSubmit={(e) => {
					e.preventDefault();
					finish(true);
				}}
				onKeyDown={(e) => {
					if (e.key === "Escape") {
						e.preventDefault();
						finish(false);
					} else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
						e.preventDefault();
						finish(true);
					}
				}}
				onBlur={(e) => {
					// The question whether to remove the reply takes the focus too.
					if (!asking && !e.currentTarget.contains(e.relatedTarget))
						finish(true);
				}}
			>
				<textarea
					ref={box}
					aria-label={label}
					rows={3}
					value={text}
					onChange={(e) => setText(e.target.value)}
				/>
				<div className="row">
					<button
						type="submit"
						className="primary"
						disabled={!text.trim()}
						onMouseDown={keepFocus}
					>
						Save
					</button>
					<button
						type="button"
						onClick={() => finish(false)}
						onMouseDown={keepFocus}
					>
						Cancel
					</button>
					{removal && (
						<button
							type="button"
							className="danger"
							onClick={() => setAsking(true)}
							onMouseDown={keepFocus}
						>
							Remove
						</button>
					)}
				</div>
			</form>
			{removal &&
				asking &&
				createPortal(
					<Modal title="Remove this reply?" onClose={() => setAsking(false)}>
						<p>
							The reply by {removal.author} leaves the thread. The other
							messages stay. Undo brings it back.
						</p>
						<div className="row end">
							<button type="button" onClick={() => setAsking(false)}>
								Cancel
							</button>
							<button
								type="button"
								className="danger-button"
								onClick={removal.onRemove}
							>
								Remove
							</button>
						</div>
					</Modal>,
					document.body,
				)}
		</>
	);
}

/** The small form that asks for a comment's text. */
export function CommentPopover({
	at,
	error,
	onSubmit,
	onCancel,
}: {
	/** Viewport coordinates to place the popover below. */
	at: { left: number; top: number };
	error: string;
	onSubmit: (comment: string) => void;
	onCancel: () => void;
}) {
	const [text, setText] = useState("");
	const box = useRef<HTMLTextAreaElement>(null);
	useEffect(() => box.current?.focus(), []);
	const submit = (event: FormEvent) => {
		event.preventDefault();
		onSubmit(text);
	};
	const key = (event: KeyboardEvent) => {
		if (event.key === "Escape") {
			event.preventDefault();
			onCancel();
		} else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
			event.preventDefault();
			onSubmit(text);
		}
	};
	const left = Math.max(8, Math.min(at.left, window.innerWidth - 340));
	const top = Math.min(at.top + 6, window.innerHeight - 220);
	return (
		<form
			className="popover comment-popover"
			style={{ left, top }}
			onSubmit={submit}
			onKeyDown={key}
			aria-label="New comment"
		>
			<label htmlFor="comment-text">Your comment</label>
			<textarea
				id="comment-text"
				ref={box}
				rows={3}
				value={text}
				onChange={(e) => setText(e.target.value)}
			/>
			{error && (
				<p role="alert" className="popover-error">
					{error}
				</p>
			)}
			<div className="row end">
				<button type="button" onClick={onCancel}>
					Cancel
				</button>
				<button type="submit" className="primary">
					Add comment
				</button>
			</div>
		</form>
	);
}

export interface Author {
	id: string;
	name: string;
}

/** Asks once for the author ID that marks this user's comments and changes. */
export function AuthorDialog({
	initial,
	error,
	onSave,
	onCancel,
}: {
	initial: Author;
	error: string;
	onSave: (author: Author) => void;
	onCancel: () => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const [form, setForm] = useState(initial);
	useEffect(() => {
		dialog.current?.showModal();
	}, []);
	return (
		<dialog
			ref={dialog}
			aria-labelledby="author-title"
			onCancel={(e) => {
				e.preventDefault();
				onCancel();
			}}
		>
			<form
				className="settings"
				onSubmit={(e) => {
					e.preventDefault();
					onSave(form);
				}}
			>
				<h2 id="author-title">Who are you?</h2>
				<p className="muted">
					Your comments and tracked changes are marked with your initials, so
					your co-authors can see who wrote them. You can change this later in
					Settings.
				</p>
				<label>
					Author ID
					<input
						value={form.id}
						required
						pattern="[A-Za-z0-9]+"
						title="Letters and digits only"
						onChange={(e) => setForm({ ...form, id: e.target.value })}
					/>
				</label>
				<label>
					Your name
					<input
						value={form.name}
						onChange={(e) => setForm({ ...form, name: e.target.value })}
					/>
				</label>
				{error && (
					<p role="alert" className="alert">
						{error}
					</p>
				)}
				<div className="row end">
					<button type="button" onClick={onCancel}>
						Cancel
					</button>
					<button type="submit" className="primary">
						Save
					</button>
				</div>
			</form>
		</dialog>
	);
}

/** The lines of `text`, without blank ones, for showing an edit. */
const shown = (text: string) => text.split(/\r?\n/).filter(Boolean);

/**
 * Asks before Revisions puts its preamble lines in the entry file, showing
 * every line it adds and, for a block that was changed, every line it
 * replaces. Nothing is written unless the user approves.
 */
export function PreambleDialog({
	file,
	text,
	edits,
	onApprove,
	onCancel,
}: {
	/** The entry file's path. */
	file: string;
	/** The entry file's text the edits apply to. */
	text: string;
	edits: readonly Edit[];
	onApprove: () => void;
	onCancel: () => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		dialog.current?.showModal();
	}, []);
	const removed = edits.flatMap((e) => shown(text.slice(e.from, e.to)));
	const added = edits.flatMap((e) => shown(e.insert));
	const update = removed.length > 0;
	return (
		<dialog
			ref={dialog}
			className="wide"
			aria-labelledby="preamble-title"
			onCancel={(e) => {
				e.preventDefault();
				onCancel();
			}}
		>
			<h2 id="preamble-title">
				{update
					? `Update the preamble of ${file}?`
					: `Add lines to the preamble of ${file}?`}
			</h2>
			<p className="muted">
				Comments and tracked changes need these lines in {file}, so that the PDF
				builds and comments read well. Revisions changes nothing else in the
				file, and the change shows in Changes &amp; history.
			</p>
			{update && (
				<p>
					Lines Revisions added earlier were changed. They will be replaced with
					the current ones.
				</p>
			)}
			<pre className="preamble-lines">
				{removed.map((line, i) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: a fixed list
					<div key={`del${i}`} className="del">
						− {line}
					</div>
				))}
				{added.map((line, i) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: a fixed list
					<div key={`add${i}`} className="add">
						+ {line}
					</div>
				))}
			</pre>
			<div className="row end">
				<button type="button" onClick={onCancel}>
					Cancel
				</button>
				<button type="button" className="primary" onClick={onApprove}>
					{update
						? "Update the lines and continue"
						: "Add the lines and continue"}
				</button>
			</div>
		</dialog>
	);
}
