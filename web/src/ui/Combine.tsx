// The Combine changes window: one card for each passage that both sides
// changed after Get latest, to read how the word merge combined them and to
// choose where their edits overlap, and one for each file that cannot be
// merged by words. See "Combining changes" in
// specs/git-workflow.md.
import {
	type ReactNode,
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import type { RepoId } from "../api/client";
import {
	type GitStatus,
	gitMerge,
	gitMergeChoose,
	type MergeInfo,
	type SideName,
	type WholeFile,
} from "../api/git";
import { putFile } from "../api/repo";
import {
	asEdited,
	blockMarks,
	isCombined,
	keepBoth,
	lineAt,
	locate,
	type MergedFile,
	needsChoice,
	type Passage,
	type Place,
	passagesLeft,
	sideMarks,
	unchanged,
} from "../core/merge/merge";
import { AUTOSAVE_DELAY_MS, type LoadedFile } from "../core/sync/sync";
import { failure, isCode } from "./errors";
import { loadFile } from "./files";
import { LockedText, Modal, type Problem, ProblemBox, Spinner } from "./Git";
import { type Sides, WholeCard } from "./WholeFiles";

/** One file of the merge as it is on disk now. */
interface FileView {
	file: MergedFile;
	text: string;
	places: Place[];
	/** Passages that still need a choice in this file. */
	left: number;
}

/** The merge in progress, as the window and the merge banner show it. */
export interface Combine {
	merge: MergeInfo | null;
	/** Null until every file has been read. */
	view: FileView[] | null;
	/** The files of which one version is chosen. */
	whole: WholeFile[];
	/** What still needs a choice; null until known. */
	left: Left | null;
	problem: string;
	/** Reads the files again. */
	reload: () => Promise<void>;
	/** Puts `text` in place of passage `index` of `path` and saves it: at
	 * once, or while `typing`, once typing stops. */
	write: (path: string, index: number, text: string, typing?: boolean) => void;
	/** Chooses a side's version of a whole file. */
	choose: (path: string, side: SideName) => void;
	/** Saves what is waiting to be saved, and waits until it is and the merge
	 * is read. */
	settle: () => Promise<void>;
	/** True while every passage holds what Get latest wrote, as last read, and
	 * no file has a version chosen. False when the
	 * merge could not be read. */
	unchanged: () => boolean;
}

/** How many passages and whole files still need a choice. */
export interface Left {
	passages: number;
	files: number;
}

const key = (path: string, index: number) => `${index} ${path}`;
/** The text the window last wrote in each passage of `file`. */
const writesTo = (written: Map<string, string>, file: MergedFile) =>
	file.passages.map((_, i) => written.get(key(file.path, i)));

/**
 * The merge in progress. `merge` changes when a merge starts or ends, and is
 * "" while none is in progress; `hashes` are the polled hashes of the files
 * on disk, and `tree` changes with the figures there, so a change made
 * elsewhere is read again. Every write goes through the file save route with
 * the hash it read, as the editor's saves do. `onStatus` gets the status after
 * a version is chosen.
 */
export function useCombine(
	id: RepoId,
	merge: string,
	hashes: Record<string, string> | undefined,
	tree: string | undefined,
	onStatus: (status: GitStatus) => void,
): Combine {
	const [info, setInfo] = useState<MergeInfo | null>(null);
	const [texts, setTexts] = useState<Record<string, LoadedFile>>({});
	const [whole, setWholeFiles] = useState<WholeFile[]>([]);
	const [problem, setProblem] = useState("");
	const infoRef = useRef(info);
	const textsRef = useRef(texts);
	const wholeRef = useRef(whole);
	// The text the window last wrote in each passage, which locate looks for.
	const written = useRef(new Map<string, string>());
	// Choices on their way to the server, which a slower read must not undo.
	const choosing = useRef(new Map<string, SideName>());
	const queue = useRef(Promise.resolve());
	const pending = useRef(new Map<string, () => Promise<void>>());
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

	const setText = useCallback((path: string, file: LoadedFile) => {
		textsRef.current = { ...textsRef.current, [path]: file };
		setTexts(textsRef.current);
	}, []);
	const setWhole = useCallback((files: WholeFile[]) => {
		wholeRef.current = files;
		setWholeFiles(files);
	}, []);
	/** Runs `task` after every earlier read and write. */
	const enqueue = useCallback((task: () => Promise<void>) => {
		const run = queue.current.then(task);
		queue.current = run.catch(() => {});
		return run;
	}, []);

	const readTexts = useCallback(async () => {
		for (const f of infoRef.current?.files ?? [])
			setText(f.path, await loadFile(id, f.path));
	}, [id, setText]);
	// Read through the queue, so that settle waits for it.
	useEffect(() => {
		clearTimeout(timer.current);
		pending.current.clear();
		written.current.clear();
		choosing.current.clear();
		textsRef.current = {};
		setTexts({});
		infoRef.current = null;
		setInfo(null);
		setWhole([]);
		setProblem("");
		if (!merge) return;
		let live = true;
		enqueue(async () => {
			const m = await gitMerge(id);
			if (!live) return;
			infoRef.current = { ...m, files: m.files.map(asEdited) };
			setInfo(infoRef.current);
			setWhole(m.whole);
			await readTexts();
		}).catch((error) => live && setProblem(failure(error).text));
		return () => {
			live = false;
		};
	}, [id, merge, enqueue, readTexts, setWhole]);

	const readWhole = useCallback(async () => {
		if (wholeRef.current.length === 0) return;
		try {
			const { whole } = await gitMerge(id);
			setWhole(
				whole.map((f) => ({
					...f,
					chosen: choosing.current.get(f.path) ?? f.chosen,
				})),
			);
		} catch (error) {
			// The merge may have ended meanwhile, which the status will tell.
			if (!isCode(error, "not_merging")) setProblem(failure(error).text);
		}
	}, [id, setWhole]);
	// A whole file may be written during the merge, by a script that draws the
	// figure again. The poll shows that for figures and text; looking again on
	// return to the page shows it for the rest.
	const wholeKey = `${tree} ${whole.map((f) => hashes?.[f.path]).join()}`;
	// biome-ignore lint/correctness/useExhaustiveDependencies: read again when the files on disk change
	useEffect(() => {
		const read = () => enqueue(readWhole);
		read();
		window.addEventListener("focus", read);
		return () => window.removeEventListener("focus", read);
	}, [enqueue, readWhole, wholeKey]);
	const choose = useCallback(
		(path: string, side: SideName) => {
			choosing.current.set(path, side);
			setWhole(
				wholeRef.current.map((f) =>
					f.path === path ? { ...f, chosen: side } : f,
				),
			);
			enqueue(async () => {
				try {
					onStatus(await gitMergeChoose(id, path, side));
					setProblem("");
				} catch (error) {
					setProblem(failure(error).text);
				}
				if (choosing.current.get(path) === side) choosing.current.delete(path);
				await readWhole();
			});
		},
		[id, enqueue, setWhole, readWhole, onStatus],
	);

	const reload = useCallback(
		() => enqueue(readTexts).catch((error) => setProblem(failure(error).text)),
		[enqueue, readTexts],
	);
	// A file changed on disk: in the editor, or outside Revisions.
	const changed =
		info?.files.some((f) => {
			const polled = hashes?.[f.path];
			const read = texts[f.path];
			return polled !== undefined && read && polled !== read.hash;
		}) ?? false;
	useEffect(() => {
		if (changed) reload();
	}, [changed, reload]);

	const save = useCallback(
		async (path: string, index: number, text: string) => {
			const file = info?.files.find((f) => f.path === path);
			const read = textsRef.current[path];
			if (!file || !read) return;
			const place = locate(read.text, file, writesTo(written.current, file))[
				index
			];
			if (!place) {
				setProblem(
					`${path} was changed by hand where this passage was, so the choice was not saved. Edit it in the editor.`,
				);
				return;
			}
			const next =
				read.text.slice(0, place.from) + text + read.text.slice(place.to);
			try {
				const saved =
					next === read.text
						? read
						: {
								text: next,
								hash: (await putFile(id, path, read.hash, next)).hash,
							};
				written.current.set(key(path, index), text);
				setText(path, saved);
				setProblem("");
			} catch (error) {
				setProblem(failure(error).text);
				if (isCode(error, "stale")) setText(path, await loadFile(id, path));
			}
		},
		[id, info, setText],
	);
	const flush = useCallback(() => {
		clearTimeout(timer.current);
		const jobs = [...pending.current.values()];
		pending.current.clear();
		return Promise.all(jobs.map((job) => enqueue(job))).then(() => {});
	}, [enqueue]);
	const write = useCallback(
		(path: string, index: number, text: string, typing = false) => {
			pending.current.set(key(path, index), () => save(path, index, text));
			clearTimeout(timer.current);
			if (typing) timer.current = setTimeout(flush, AUTOSAVE_DELAY_MS);
			else flush();
		},
		[save, flush],
	);
	const settle = useCallback(async () => {
		await flush();
		await queue.current;
	}, [flush]);

	const view = useMemo(() => {
		if (!info || info.files.some((f) => !texts[f.path])) return null;
		return info.files.map((file) => {
			const text = texts[file.path]?.text ?? "";
			return {
				file,
				text,
				places: locate(text, file, writesTo(written.current, file)),
				left: passagesLeft(text, file, writesTo(written.current, file)),
			};
		});
	}, [info, texts]);
	const left = useMemo(
		() =>
			view && {
				passages: view.reduce((n, v) => n + v.left, 0),
				files: whole.filter((f) => !f.chosen).length,
			},
		[view, whole],
	);
	const asLeft = useCallback(
		() =>
			!!infoRef.current &&
			wholeRef.current.every((f) => !f.chosen) &&
			infoRef.current.files.every((file) => {
				const read = textsRef.current[file.path];
				return (
					!!read && unchanged(read.text, file, writesTo(written.current, file))
				);
			}),
		[],
	);
	return {
		merge: info,
		view,
		whole,
		left,
		problem,
		reload,
		write,
		choose,
		settle,
		unchanged: asLeft,
	};
}

/** True while anything needs a choice. */
export const anyLeft = (left: Left) => left.passages + left.files > 0;

/** "1 passage and 2 files need a choice", "Nothing needs a choice", … */
export function leftWord(left: Left): string {
	if (!anyLeft(left)) return "Nothing needs a choice";
	const { passages, files } = left;
	const parts = [];
	if (passages) parts.push(`${passages} passage${passages === 1 ? "" : "s"}`);
	if (files) parts.push(`${files} file${files === 1 ? "" : "s"}`);
	return `${parts.join(" and ")} ${passages + files === 1 ? "needs" : "need"} a choice`;
}

/** `text` with each range wrapped in a `<mark>` of its class. */
function marked(
	text: string,
	ranges: { from: number; to: number; className?: string }[],
): ReactNode {
	const out: ReactNode[] = [];
	let at = 0;
	for (const { from, to, className } of [...ranges].sort(
		(a, b) => a.from - b.from,
	)) {
		if (from < at) continue;
		out.push(
			text.slice(at, from),
			<mark key={from} className={className}>
				{text.slice(from, to)}
			</mark>,
		);
		at = to;
	}
	out.push(text.slice(at));
	return out;
}

export function CombineWindow({
	id,
	combine,
	local,
	busy,
	problem,
	message,
	onMessage,
	onEdit,
	onCommit,
	onAbort,
	onUseGitHub,
}: {
	id: RepoId;
	combine: Combine;
	/** A local-only project, which has no Get latest. */
	local: boolean;
	busy: boolean;
	/** What went wrong with Commit or Undo, from the panel. */
	problem: Problem | null;
	/** The merge commit's description: the commit form's. */
	message: string;
	onMessage: (message: string) => void;
	/** Goes to a line of a file in Source, leaving the merge unfinished. */
	onEdit: (path: string, line: number) => void;
	onCommit: () => void;
	/** Undoes the merge, which closing the window also does. */
	onAbort: () => void;
	onUseGitHub: () => void;
}) {
	const { merge, view, whole, left } = combine;
	const [asking, setAsking] = useState(false);
	const authors = merge?.authors.length
		? new Intl.ListFormat("en", { type: "conjunction" }).format(merge.authors)
		: "your co-authors";
	const branches = merge?.branchMerge ?? null;
	const sides: Sides = branches
		? { mine: branches.into, theirs: branches.from, branches: true }
		: { mine: "Mine", theirs: "GitHub's", branches: false };
	const ready = left !== null && !anyLeft(left);
	const below = [view?.length && "passages", whole.length && "files"]
		.filter(Boolean)
		.join(" and ");
	const meet = below ? `meet in the ${below} below` : "are being combined";
	/** Closing undoes the merge, after asking when a choice would be lost. */
	const close = async () => {
		await combine.settle();
		if (combine.unchanged()) onAbort();
		else setAsking(true);
	};
	return (
		<>
			<Modal title="Combine changes" review busy={busy} onClose={close}>
				<button
					type="button"
					className="quiet modal-close"
					onClick={close}
					disabled={busy}
					aria-label="Close and undo this merge"
					title="Close and undo this merge"
				>
					✕
				</button>
				<p className="combine-head">
					{branches
						? `The changes on ${branches.into} and those from ${branches.from} ${meet}.`
						: `Your changes and those of ${authors}, from GitHub, ${meet}.`}{" "}
					{left !== null && (
						<b>
							{ready
								? "Everything is resolved. Commit to finish combining."
								: `${leftWord(left)}.`}
						</b>
					)}
				</p>
				<LockedText label="Description" value={message} onChange={onMessage} />
				<div className="row combine-actions">
					<button
						type="button"
						// Highlighted once it is the next step.
						className={ready ? "primary" : undefined}
						onClick={onCommit}
						disabled={busy || !ready}
						title={
							ready
								? "Finish the merge (git commit)"
								: "Choose in every card that needs a choice first"
						}
					>
						{busy && <Spinner />}Commit
					</button>
					{!local && !branches && (
						<button
							type="button"
							onClick={onUseGitHub}
							disabled={busy}
							title="Keep your commits on a new branch on this computer and start again from GitHub's version"
						>
							Save mine on a new branch, use GitHub's…
						</button>
					)}
				</div>
				{combine.problem && (
					<p role="alert" className="alert">
						{combine.problem}
					</p>
				)}
				{problem && <ProblemBox problem={problem} />}
				<div className="review-body">
					{view === null ? (
						<p className="muted">
							<Spinner /> Reading the merge…
						</p>
					) : view.length + whole.length === 0 ? (
						<p className="muted">
							No file has anything to choose. Commit to finish the merge.
						</p>
					) : (
						view.map((v) => (
							<div key={v.file.path} className="combine-file">
								<h3>{v.file.path}</h3>
								{v.file.passages.map((p, i) => (
									<Card
										// biome-ignore lint/suspicious/noArrayIndexKey: passages never move
										key={i}
										path={v.file.path}
										label={`Passage ${i + 1} in ${v.file.path}`}
										passage={p}
										sides={sides}
										text={v.text}
										place={v.places[i] ?? null}
										onWrite={(text, typing) =>
											combine.write(v.file.path, i, text, typing)
										}
										onEdit={(line) => onEdit(v.file.path, line)}
									/>
								))}
							</div>
						))
					)}
					{view !== null &&
						whole.map((f) => (
							<div key={f.path} className="combine-file">
								<h3>{f.path}</h3>
								<WholeCard
									id={id}
									file={f}
									sides={sides}
									onChoose={(side) => combine.choose(f.path, side)}
								/>
							</div>
						))}
				</div>
			</Modal>
			{asking && (
				<Modal
					title="Close and undo this merge?"
					onClose={() => setAsking(false)}
				>
					<p>Your choices will be lost.</p>
					<div className="row end">
						<button type="button" onClick={() => setAsking(false)}>
							Cancel
						</button>
						<button type="button" className="danger-button" onClick={onAbort}>
							Undo this merge
						</button>
					</div>
				</Modal>
			)}
		</>
	);
}

function Card({
	path,
	label,
	passage: p,
	sides,
	text,
	place,
	onWrite,
	onEdit,
}: {
	path: string;
	label: string;
	passage: Passage;
	sides: Sides;
	/** The whole file as it is now. */
	text: string;
	place: Place;
	onWrite: (text: string, typing?: boolean) => void;
	onEdit: (line: number) => void;
}) {
	if (!place) {
		const blocks = text.match(/^<<<<<<</gm)?.length ?? 0;
		const first = text.search(/^<<<<<<</m);
		return (
			<section aria-label={label} className="combine-card">
				<p>
					This passage was edited by hand, so this window cannot show it.{" "}
					{blocks === 0
						? `No conflict block is left in ${path}.`
						: `${blocks} conflict block${blocks === 1 ? " is" : "s are"} left in ${path}.`}
				</p>
				<div className="row">
					<button
						type="button"
						onClick={() => onEdit(first < 0 ? 1 : lineAt(text, first))}
					>
						Edit in the editor
					</button>
				</div>
			</section>
		);
	}
	const current = text.slice(place.from, place.to);
	const edit = () => onEdit(lineAt(text, place.from));
	return isCombined(p) ? (
		<Combined
			label={label}
			passage={p}
			sides={sides}
			current={current}
			onWrite={onWrite}
			onEdit={edit}
		/>
	) : (
		<Choice
			label={label}
			passage={p}
			sides={sides}
			current={current}
			onWrite={onWrite}
			onEdit={edit}
		/>
	);
}

interface CardProps {
	label: string;
	passage: Passage;
	sides: Sides;
	/** The passage's text in the file now. */
	current: string;
	onWrite: (text: string, typing?: boolean) => void;
	onEdit: () => void;
}

/** A version a card offers: its name and its text. */
type Version = [name: string, text: string];

/**
 * A card's text as it shows it, its versions with Your edit last once there
 * is one, and how to choose a version or type. The card shows a choice or
 * typing before the file holds it. Your edit holds the last text typed, or
 * the passage's text when it matches none of `versions`.
 */
function useVersions(
	versions: Version[],
	current: string,
	onWrite: (text: string, typing?: boolean) => void,
) {
	const [typed, setTyped] = useState<string | null>(null);
	const shown = typed ?? current;
	useEffect(() => {
		if (typed === current) setTyped(null);
	}, [typed, current]);
	const [edit, setEdit] = useState<string | null>(null);
	const other = !versions.some(([, text]) => text === shown);
	useEffect(() => {
		if (other) setEdit(shown);
	}, [other, shown]);
	const yours = other ? shown : edit;
	const choose = (text: string, typing = false) => {
		if (typing) setEdit(text);
		setTyped(text);
		onWrite(text, typing);
	};
	const options: Version[] =
		yours === null ? versions : [...versions, ["Your edit", yours]];
	return { shown, choose, options };
}

/** A card's versions as one set of options. The first whose text is `shown`
 * is selected, and choosing one writes its text. */
function Versions({
	options,
	shown,
	onChoose,
}: {
	options: Version[];
	shown: string;
	onChoose: (text: string) => void;
}) {
	const name = useId();
	const selected = options.findIndex(([, text]) => text === shown);
	return (
		<fieldset className="segmented">
			<legend className="visually-hidden">Version of the passage</legend>
			{options.map(([label, text], i) => (
				<label
					key={label}
					className="version"
					// A long branch name is shortened, and given here in full.
					title={label.length > SHORT ? label : undefined}
				>
					<input
						type="radio"
						name={name}
						checked={i === selected}
						onChange={() => onChoose(text)}
					/>
					{label.length > SHORT ? `${label.slice(0, SHORT - 1)}…` : label}
				</label>
			))}
		</fieldset>
	);
}

/** The longest option name shown whole. */
const SHORT = 24;

/** A passage whose edits all combined. */
function Combined({
	label,
	passage: p,
	sides,
	current,
	onWrite,
	onEdit,
}: CardProps) {
	const marks = useMemo(() => {
		const { lines, mine, theirs } = sideMarks(p);
		const ranges: { from: number; to: number; className: string }[] = [];
		let at = 0;
		lines.forEach((line, i) => {
			for (const [from, to] of mine[i] ?? [])
				ranges.push({ from: at + from, to: at + to, className: "by-mine" });
			for (const [from, to] of theirs[i] ?? [])
				ranges.push({ from: at + from, to: at + to, className: "by-theirs" });
			at += line.length + 1;
		});
		return ranges;
	}, [p]);
	const { shown, choose, options } = useVersions(
		[
			["Auto-merged", p.merged],
			[sides.mine, p.ours],
			[sides.theirs, p.theirs],
		],
		current,
		onWrite,
	);
	const state =
		shown === p.merged
			? "Auto-merged"
			: shown === p.ours
				? sides.branches
					? `The version on ${sides.mine}`
					: "Your version"
				: shown === p.theirs
					? sides.branches
						? `The version on ${sides.theirs}`
						: "GitHub's version"
					: "Changed";
	return (
		<section aria-label={label} className="combine-card">
			<p className="combine-state">
				{state}
				{shown === p.merged &&
					(sides.branches
						? `: the edits on ${sides.mine} and on ${sides.theirs} touch different words, so both are kept.`
						: ": your edits and GitHub's touch different words, so both are kept.")}
			</p>
			<pre className="combine-text">
				{shown === p.merged ? marked(shown, marks) : shown}
			</pre>
			{shown === p.merged &&
				(sides.branches ? (
					<p className="help">
						Marked: edits on <span className="by-mine">{sides.mine}</span> and
						on <span className="by-theirs">{sides.theirs}</span>.
					</p>
				) : (
					<p className="help">
						Marked: <span className="by-mine">your edits</span> and{" "}
						<span className="by-theirs">GitHub's</span>.
					</p>
				))}
			<div className="row">
				<Versions options={options} shown={shown} onChoose={choose} />
				<span className="spacer" />
				<button type="button" className="quiet" onClick={onEdit}>
					Edit in the editor
				</button>
			</div>
		</section>
	);
}

/** A passage where both sides changed the same words. */
function Choice({
	label,
	passage: p,
	sides,
	current,
	onWrite,
	onEdit,
}: CardProps) {
	const {
		shown: box,
		choose,
		options,
	} = useVersions(
		[
			["Unresolved", p.merged],
			[sides.mine, p.yours],
			[sides.theirs, p.github],
			["Both", keepBoth(p)],
		],
		current,
		onWrite,
	);
	const marks = useMemo(
		() => blockMarks(box).map(([from, to]) => ({ from, to })),
		[box],
	);
	return (
		<section aria-label={label} className="combine-card">
			<p className="combine-state">
				{needsChoice(box) ? "Needs a choice" : "Resolved"}
			</p>
			<p className="help">
				{sides.branches ? (
					<>
						{sides.mine} and {sides.theirs} changed the same words here. The
						text between <code>&lt;&lt;&lt;&lt;&lt;&lt;&lt; {sides.mine}</code>{" "}
						and <code>=======</code> is the version on {sides.mine}; the text
						between <code>=======</code> and{" "}
						<code>&gt;&gt;&gt;&gt;&gt;&gt;&gt; {sides.theirs}</code> is the
						version on {sides.theirs}.
					</>
				) : (
					<>
						You and GitHub changed the same words here. The text between{" "}
						<code>&lt;&lt;&lt;&lt;&lt;&lt;&lt; Yours</code> and{" "}
						<code>=======</code> is yours; the text between <code>=======</code>{" "}
						and <code>&gt;&gt;&gt;&gt;&gt;&gt;&gt; GitHub's</code> is GitHub's.
					</>
				)}{" "}
				Each already has the other side's edits that did not overlap, and the
				words that differ are marked. Choose a version below, or edit the box to
				hold the text you want and delete the three marker lines. Every change
				is saved to the file, and Your edit keeps what you typed.
			</p>
			<div className="combine-box">
				<div className="combine-backdrop" aria-hidden="true">
					{marked(box, marks)}
					{"\n"}
				</div>
				<textarea
					aria-label="Text of the passage"
					value={box}
					spellCheck={false}
					onChange={(e) => choose(e.target.value, true)}
				/>
			</div>
			<div className="row">
				<Versions options={options} shown={box} onChoose={choose} />
				<span className="spacer" />
				<button type="button" className="quiet" onClick={onEdit}>
					Edit in the editor
				</button>
			</div>
		</section>
	);
}
