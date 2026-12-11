// The history graph that Merge… picks a branch on, condensed to the commits
// that the chosen direction could move. See "Merging branches" in
// specs/git-workflow.md.
import type { GraphCommit } from "./graph";
import { branchChoices } from "./refs";

/** A commit of `GET R/git/log`, with the full names of the refs at it. */
export interface RefCommit extends GraphCommit {
	refs: readonly string[];
}

/** One row of a condensed graph, which `layoutGraph` lays out. */
export interface CondensedRow extends GraphCommit {
	/** For a run of commits shown as one row, "N earlier commits", the
	 * commits it stands for, newest first; absent for a single commit. */
	run?: string[];
}

/** `tip` and every commit of `commits` it reaches; empty when the log lacks it. */
export function reachable(
	commits: readonly GraphCommit[],
	tip: string,
): Set<string> {
	const parents = new Map(commits.map((c) => [c.sha, c.parents]));
	const found = new Set<string>();
	const stack = parents.has(tip) ? [tip] : [];
	for (let sha = stack.pop(); sha !== undefined; sha = stack.pop()) {
		if (found.has(sha)) continue;
		found.add(sha);
		for (const p of parents.get(sha) ?? []) if (parents.has(p)) stack.push(p);
	}
	return found;
}

/**
 * The branch that holds `sha` with the fewest commits after it, by name on a
 * tie, or null: the name Merge… gives a merge up to an earlier commit. As
 * the server reads a branch name, the branch on this computer stands for its
 * GitHub copy.
 */
export function nearestBranch(
	commits: readonly RefCommit[],
	sha: string,
): string | null {
	const below = reachable(commits, sha);
	let best: string | null = null;
	let fewest = Number.POSITIVE_INFINITY;
	for (const b of branchChoices(commits)) {
		const ref = b.local
			? `refs/heads/${b.name}`
			: `refs/remotes/origin/${b.name}`;
		const tip = commits.find((c) => c.refs.includes(ref));
		const on = reachable(commits, tip?.sha ?? "");
		if (below.size && on.has(sha) && on.size - below.size < fewest) {
			best = b.name;
			fewest = on.size - below.size;
		}
	}
	return best;
}

/** True for the sha of a row that stands for a run of commits. */
export const isRun = (sha: string) => sha.startsWith("run:");

const BRANCH = /^refs\/(heads|remotes)\//;

/**
 * `commits`, children before parents, condensed for Merge… on the branch
 * `current`. Merging into it, a commit shows when `current` lacks it; merging
 * it into another branch (`from`), when `current` has it and another branch
 * lacks it. Branch tips and split points, the newest commit that two branches
 * share, always show. Every other run of adjacent commits becomes one row,
 * and the lines that led to its commits lead to it.
 */
export function condense(
	commits: readonly RefCommit[],
	current: string,
	direction: "into" | "from",
): CondensedRow[] {
	const tips = new Map<string, string>(); // full ref name -> its commit
	for (const c of commits)
		for (const ref of c.refs) if (BRANCH.test(ref)) tips.set(ref, c.sha);
	const own = `refs/heads/${current}`;
	const mine = reachable(commits, tips.get(own) ?? "");
	const others = [...tips]
		.filter(([ref]) => ref !== own)
		.map(([, sha]) => reachable(commits, sha));
	const always = new Set(tips.values());
	const branches = [...always].map((sha) => reachable(commits, sha));
	branches.forEach((a, i) => {
		for (const b of branches.slice(i + 1)) {
			const split = commits.find((c) => a.has(c.sha) && b.has(c.sha));
			if (split) always.add(split.sha);
		}
	});
	const shows = (sha: string) =>
		always.has(sha) ||
		(direction === "into"
			? !mine.has(sha)
			: mine.has(sha) && others.some((other) => !other.has(sha)));

	const rows: CondensedRow[] = [];
	const rowOf = new Map<string, string>();
	for (const c of commits) {
		const last = rows.at(-1);
		if (shows(c.sha)) {
			rows.push({ sha: c.sha, parents: c.parents });
		} else if (last?.run) {
			last.run.push(c.sha);
			last.parents = [...last.parents, ...c.parents];
		} else {
			rows.push({ sha: `run:${c.sha}`, parents: c.parents, run: [c.sha] });
		}
		rowOf.set(c.sha, rows.at(-1)?.sha ?? c.sha);
	}
	return rows.map((row) => ({
		...row,
		parents: [...new Set(row.parents.map((p) => rowOf.get(p) ?? p))].filter(
			(p) => p !== row.sha,
		),
	}));
}
