// The Merge window: choose the direction, pick the other branch on the history
// graph condensed to the commits that could move, read what the merge would
// do, and merge. See "Merging branches" in specs/git-workflow.md.
import {
	type CSSProperties,
	useCallback,
	useEffect,
	useId,
	useMemo,
	useState,
} from "react";
import { ApiError, type RepoId } from "../api/client";
import {
	type Commit,
	type GitStatus,
	gitMergeBranch,
	gitMergePreview,
	type MergeDirection,
	type MergePreview,
} from "../api/git";
import { condense, nearestBranch, reachable } from "../core/graph/condense";
import { layoutGraph } from "../core/graph/graph";
import { branchChoices, refChips, tipBranches } from "../core/graph/refs";
import { DiffView } from "./Diff";
import { isCode } from "./errors";
import {
	Cloud,
	chipTitle,
	GraphLines,
	graphWidth,
	Modal,
	type Move,
	type Problem,
	ProblemBox,
	problemOf,
	runMove,
	Spinner,
	UNSAVED,
	Unclean,
	When,
} from "./Git";

const CHANGED =
	"A branch changed after the preview, so nothing was merged. Review the preview again.";

const plural = (n: number, one: string, many: string) =>
	`${n} ${n === 1 ? one : many}`;

/** A branch picked on the graph, or, merging into the current branch, an
 * earlier commit on it that the merge stops at. */
interface Picked {
	branch: string;
	commit?: string;
}

/** The preview's one line on what the merge does. */
function outcome(p: MergePreview): string {
	if (p.outcome === "nothing")
		return `${p.target} already has everything on ${p.source}. Nothing to merge.`;
	if (p.outcome === "forward")
		return `${p.target} moves forward to include ${plural(p.commits, "commit", "commits")}. No merge commit.`;
	const combined = p.files.reduce((n, f) => n + f.combined, 0);
	const conflicts = p.files.reduce((n, f) => n + f.conflicts, 0);
	const choices = p.files.filter((f) => f.choice).length;
	const said = [];
	if (combined)
		said.push(
			`${plural(combined, "passage combines", "passages combine")} automatically`,
		);
	if (conflicts)
		said.push(
			combined
				? `${conflicts} ${conflicts === 1 ? "needs" : "need"} a choice`
				: `${plural(conflicts, "passage needs", "passages need")} a choice`,
		);
	if (choices)
		said.push(`${plural(choices, "file needs", "files need")} a choice`);
	const files = `${plural(p.files.length, "file changes", "files change")}.`;
	const last = said.pop();
	if (!last) return files;
	return `${files} ${said.length ? `${said.join(", ")}, and ${last}` : last}.`;
}

/** What the merge does to one file. */
function result(f: MergePreview["files"][number]): string {
	if (f.choice) return "needs a choice";
	const said = [];
	if (f.combined)
		said.push(plural(f.combined, "passage combines", "passages combine"));
	if (f.conflicts)
		said.push(
			f.combined
				? `${f.conflicts} ${f.conflicts === 1 ? "needs" : "need"} a choice`
				: plural(
						f.conflicts,
						"passage needs a choice",
						"passages need a choice",
					),
		);
	return said.join(", ") || "changes cleanly";
}

export function MergeDialog({
	id,
	branch,
	commits,
	local,
	flush,
	onAuthLost,
	onMerged,
	onUnclean,
	onClose,
}: {
	id: RepoId;
	/** The current branch. */
	branch: string;
	commits: Commit[];
	/** A local-only project, where origin stands in for GitHub. */
	local: boolean;
	flush: () => Promise<boolean>;
	onAuthLost: () => void;
	/** The merge is done, or waits in Combine changes; returns what to say. */
	onMerged: (
		status: GitStatus,
		preview: MergePreview,
		message: string,
	) => string;
	/** Uncommitted changes: the panel shows the move prompt. */
	onUnclean: (unclean: Unclean) => void;
	onClose: (message?: string) => void;
}) {
	const [direction, setDirection] = useState<MergeDirection>("into");
	const [picked, setPicked] = useState<Picked | null>(null);
	const [preview, setPreview] = useState<MergePreview | null>(null);
	/** Counts up to work the preview out again. */
	const [version, setVersion] = useState(0);
	const [file, setFile] = useState<string | null>(null);
	const [problem, setProblem] = useState<Problem | null>(null);
	const [busy, setBusy] = useState(false);
	const name = useId();
	const pickedBranch = picked?.branch ?? null;
	const pickedCommit = picked?.commit ?? "";

	const fail = useCallback(
		(error: unknown) => {
			if (isCode(error, "auth_required")) onAuthLost();
			setProblem(problemOf(error));
		},
		[onAuthLost],
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new pick starts afresh
	useEffect(() => {
		setFile(null);
		setProblem(null);
	}, [pickedBranch, pickedCommit, direction]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: version asks for the preview again
	useEffect(() => {
		setPreview(null);
		if (pickedBranch === null) return;
		let live = true;
		gitMergePreview(id, pickedBranch, direction, pickedCommit).then(
			(p) => live && setPreview(p),
			(error) => live && fail(error),
		);
		return () => {
			live = false;
		};
	}, [id, pickedBranch, pickedCommit, direction, version, fail]);

	const rows = useMemo(
		() => condense(commits, branch, direction),
		[commits, branch, direction],
	);
	const layout = useMemo(() => layoutGraph(rows), [rows]);
	const bySha = useMemo(
		() => new Map(commits.map((c) => [c.sha, c])),
		[commits],
	);
	const here = new Set(
		branchChoices(commits)
			.filter((b) => b.local)
			.map((b) => b.name),
	);
	// The two branches' commits, from the log: the picked branch is the one on
	// this computer, else GitHub's.
	const tip = (name: string, remote: boolean) =>
		commits.find((c) =>
			c.refs.includes(
				remote ? `refs/remotes/origin/${name}` : `refs/heads/${name}`,
			),
		)?.sha ?? "";
	const ours = tip(branch, false);
	const theirs =
		pickedBranch === null
			? ""
			: pickedCommit || tip(pickedBranch, !here.has(pickedBranch));
	const [source, target] =
		direction === "into" ? [theirs, ours] : [ours, theirs];
	/** What each row picks: the first branch whose tip it is, or merging into
	 * the current branch, a commit that branch lacks. */
	const picks = useMemo(() => {
		const mine = reachable(commits, ours);
		return rows.map((row): Picked | null => {
			if (row.run) return null;
			const [first] = tipBranches(commits, row.sha, branch);
			if (first) return { branch: first };
			if (direction === "from" || mine.has(row.sha)) return null;
			const nearest = nearestBranch(commits, row.sha);
			return nearest ? { branch: nearest, commit: row.sha } : null;
		});
	}, [commits, ours, rows, branch, direction]);
	const other =
		picked === null
			? ""
			: picked.commit
				? `${picked.branch} up to ${picked.commit.slice(0, 7)}`
				: picked.branch;
	const [sourceName, targetName] =
		direction === "into" ? [other, branch] : [branch, other];
	const description = `Merge ${sourceName} into ${targetName}`;
	const named = preview && { ...preview, source: sourceName };
	const lit = useMemo(() => {
		if (!picked) return undefined;
		const onSource = reachable(commits, source);
		const onTarget = reachable(commits, target);
		const rowsLit = new Set<number>();
		const moving = new Set<number>();
		rows.forEach((row, i) => {
			const shas = row.run ?? [row.sha];
			if (shas.some((s) => onSource.has(s) || onTarget.has(s))) rowsLit.add(i);
			if (shas.some((s) => onSource.has(s) && !onTarget.has(s))) moving.add(i);
		});
		const colors = new Set(
			layout.rows
				.filter((r) => r.sha === source || r.sha === target)
				.map((r) => r.color),
		);
		return { rows: rowsLit, colors, moving };
	}, [picked, commits, rows, layout, source, target]);

	const merge = async () => {
		if (!preview || !named || picked === null) return;
		setProblem(null);
		if (!(await flush())) {
			setProblem({ text: UNSAVED });
			return;
		}
		const first = preview;
		const { branch: theirBranch, commit = "" } = picked;
		// The branch that is not the current one, which a commit in the move
		// prompt cannot move.
		const moved = direction === "into" ? "sourceHead" : "targetHead";
		let fingerprint = first.fingerprint;
		let again = false;
		const move: Move<GitStatus> = {
			label: description,
			run: async () => {
				if (again) {
					// After the move prompt's commit or discard.
					const now = await gitMergePreview(id, theirBranch, direction, commit);
					if (now[moved] !== first[moved])
						throw new ApiError(409, "changed", CHANGED, {});
					fingerprint = now.fingerprint;
				}
				again = true;
				return gitMergeBranch(
					id,
					theirBranch,
					direction,
					description,
					fingerprint,
					commit,
				);
			},
			done: (s) => onMerged(s, named, description),
		};
		setBusy(true);
		try {
			const s = await runMove(id, move);
			onClose(move.done?.(s));
		} catch (error) {
			setBusy(false);
			if (error instanceof Unclean) onUnclean(error);
			else if (isCode(error, "changed")) {
				setProblem({
					text: "A branch changed after the preview, so nothing was merged. The preview below is up to date: check it again.",
				});
				setVersion((v) => v + 1);
			} else fail(error);
		}
	};

	const shown = preview?.files.find((f) => f.path === file);
	const host = local ? "origin" : "GitHub";
	return (
		<Modal title="Merge branches" review busy={busy} onClose={() => onClose()}>
			<button
				type="button"
				className="quiet modal-close"
				onClick={() => onClose()}
				disabled={busy}
				aria-label="Close"
				title="Close"
			>
				✕
			</button>
			<div className="review-body merge-body">
				<fieldset className="segmented merge-direction">
					<legend className="visually-hidden">Direction</legend>
					{(["into", "from"] as const).map((d) => (
						<label key={d} className="version">
							<input
								type="radio"
								name={name}
								checked={direction === d}
								onChange={() => {
									setDirection(d);
									// Only a merge into the current branch stops at a commit.
									setPicked((p) => (p?.commit ? null : p));
								}}
							/>
							{d === "into"
								? `Merge another branch into ${branch}`
								: `Merge ${branch} into another branch`}
						</label>
					))}
				</fieldset>
				<p className="help">
					{picked === null
						? direction === "into"
							? `Pick the branch to merge into ${branch} by its row below, or an earlier commit to merge it only up to there.`
							: `Pick the branch to merge ${branch} into by its row below.`
						: "The commits that would move are marked."}
				</p>
				<div className="graph-scroll merge-graph">
					<div
						className="graph"
						style={
							{ "--graph-width": `${graphWidth(layout)}px` } as CSSProperties
						}
					>
						<GraphLines layout={layout} lit={lit} />
						<ol aria-label="History">
							{rows.map((row, i) => {
								const dim = lit && !lit.rows.has(i) ? " dim" : "";
								const moving = lit?.moving.has(i) ? " moving" : "";
								if (row.run)
									return (
										<li
											key={row.sha}
											className={`graph-row run${dim}${moving}`}
										>
											<span className="graph-subject">
												{plural(
													row.run.length,
													"earlier commit",
													"earlier commits",
												)}
											</span>
										</li>
									);
								const commit = bySha.get(row.sha);
								if (!commit) return null;
								const { chips } = refChips(commit.refs, branch);
								// The branch on this computer stands for its GitHub copy.
								const pickable = tipBranches(commits, row.sha, branch);
								const rowPick = picks[i];
								const arrow = (
									<span className="merge-arrow">
										{direction === "into" ? `→ ${branch}` : `← ${branch}`}
									</span>
								);
								const text = (
									<>
										<span className="graph-subject">{commit.subject}</span>
										<span className="graph-meta">
											{commit.authorName} · <When iso={commit.date} />
										</span>
									</>
								);
								return (
									<li key={row.sha} className={`graph-row${dim}${moving}`}>
										{chips.map((chip) => {
											const label = (
												<>
													{chip.where !== "local" && <Cloud />}
													{chip.name}
												</>
											);
											const key = `${chip.where}:${chip.name}`;
											const isPicked =
												!pickedCommit && chip.name === pickedBranch;
											return pickable.includes(chip.name) ? (
												<span key={key} className="merge-pick">
													<button
														type="button"
														className={`chip ${chip.where}`}
														aria-pressed={isPicked}
														onClick={() => setPicked({ branch: chip.name })}
														title={`${chipTitle(chip, host)} Click to merge ${direction === "into" ? `it into ${branch}` : `${branch} into it`}.`}
													>
														{label}
													</button>
													{isPicked && arrow}
												</span>
											) : (
												<span
													key={key}
													className={`chip ${chip.where} ${chip.current ? "current" : ""}`}
													title={chipTitle(chip, host)}
												>
													{label}
												</span>
											);
										})}
										{rowPick ? (
											<button
												type="button"
												className="graph-select"
												aria-pressed={
													rowPick.commit
														? rowPick.commit === pickedCommit
														: undefined
												}
												onClick={() => setPicked(rowPick)}
												title={
													rowPick.commit
														? `Click to merge ${rowPick.branch} only up to this commit into ${branch}.`
														: `Click to merge ${direction === "into" ? `${rowPick.branch} into ${branch}` : `${branch} into ${rowPick.branch}`}.`
												}
											>
												{rowPick.commit && rowPick.commit === pickedCommit && (
													<span className="merge-pick">
														{other} {arrow}
													</span>
												)}
												{text}
											</button>
										) : (
											text
										)}
									</li>
								);
							})}
						</ol>
					</div>
				</div>
				{picked !== null && (
					<section className="merge-preview" aria-label="Preview">
						{!preview ? (
							!problem && (
								<p className="muted">
									<Spinner /> Working out the merge…
								</p>
							)
						) : (
							<>
								<p>
									<b>{named && outcome(named)}</b>
								</p>
								{preview.files.length > 0 && (
									<ul
										className="file-list"
										aria-label="Files the merge changes"
									>
										{preview.files.map((f) => (
											<li key={f.path}>
												<button
													type="button"
													className="link file-path"
													aria-pressed={f.path === file}
													onClick={() =>
														setFile(f.path === file ? null : f.path)
													}
												>
													{f.path}
												</button>
												<span className="muted">{result(f)}</span>
											</li>
										))}
									</ul>
								)}
								{direction === "from" && (
									<p>You'll be switched to {preview.target}.</p>
								)}
								{preview.behind > 0 && (
									<p className="help">
										{local
											? `origin has ${plural(preview.behind, "commit", "commits")} on ${preview.target} that this computer lacks. Pull them with Git before pushing.`
											: `GitHub has ${plural(preview.behind, "commit", "commits")} on ${preview.target} that this computer lacks. Use Get latest on ${preview.target} before sending.`}
									</p>
								)}
								{shown?.choice ? (
									<p className="help">
										This file can't be combined. After Merge, you choose which
										version to keep, or whether to keep it at all when one side
										deleted it.
									</p>
								) : (
									shown && <DiffView diff={shown.diff} />
								)}
							</>
						)}
					</section>
				)}
			</div>
			{problem && <ProblemBox problem={problem} />}
			<div className="row end">
				<button type="button" onClick={() => onClose()} disabled={busy}>
					Cancel
				</button>
				<button
					type="button"
					className="primary"
					onClick={merge}
					disabled={busy || !preview || preview.outcome === "nothing"}
					title="Merge on this computer; nothing is sent (git merge)"
				>
					{busy && <Spinner />}Merge
				</button>
			</div>
		</Modal>
	);
}
