// The Git and pull-request routes under R of the contract in
// specs/architecture.md. Every POST under git/ answers with the new status.
import type { MergedFile } from "../core/merge/merge";
import { type AuthProblem, json, type RepoId, send } from "./client";

const R = (id: RepoId) => `/api/repos/${id}`;

let running = 0;
/** True while this page waits on a Git operation, a fetch included. */
export const gitRunning = () => running > 0;

const reachedListeners = new Set<() => void>();
/** Calls `fn` whenever a fetch, Get latest, or push reaches GitHub. Returns
 * the unsubscribe function. */
export function onGitHubReached(fn: () => void): () => void {
	reachedListeners.add(fn);
	return () => {
		reachedListeners.delete(fn);
	};
}

async function op<T>(method: string, path: string, body?: unknown): Promise<T> {
	running++;
	try {
		const result = await json<T>(method, path, body);
		if (/\/git\/(fetch|pull|push|force-push(\/preview)?)$/.test(path))
			for (const fn of reachedListeners) fn();
		return result;
	} finally {
		running--;
	}
}

export interface FileStatus {
	path: string;
	status:
		| "modified"
		| "added"
		| "deleted"
		| "renamed"
		| "untracked"
		| "conflicted";
}

export interface GitStatus {
	/** Failed optional GitHub lookup; local status remains usable. */
	authError?: AuthProblem;
	branch: string | null;
	head: string;
	upstream: string | null;
	/** The branch tracked a GitHub branch that has since been removed. */
	upstreamGone: boolean;
	ahead: number;
	behind: number;
	/** Commits on the branch that GitHub keeps nowhere; 0 on a snapshot. */
	unsent: number;
	files: FileStatus[];
	merging: boolean;
	conflicts: string[];
	permissions: { push: boolean };
	/** The version on screen while HEAD is detached; null on a branch. */
	snapshot: Snapshot | null;
	/** Local branches removed from GitHub whose commits GitHub keeps. */
	finished: FinishedBranch[];
	/** The remote's default branch; null when unknown. */
	defaultBranch: string | null;
}

export interface FinishedBranch {
	name: string;
	/** A pull request holding the branch tip, or 0. */
	pull: number;
	/** That of the branch's deletion preview. */
	fingerprint: string;
}

export interface Snapshot {
	subject: string;
	/** Author date, ISO 8601. */
	date: string;
	/** The branch that going back switches to; null when there is none. */
	returnTo: string | null;
}

export interface Commit {
	sha: string;
	parents: string[];
	authorName: string;
	date: string;
	subject: string;
	/** `HEAD` and full ref names such as `refs/remotes/origin/main`. */
	refs: string[];
}

export interface PullRequest {
	number: number;
	title: string;
	state: "open" | "closed" | "merged";
	headSha: string;
	headRef: string;
	url: string;
}

export interface CommitDetail {
	sha: string;
	message: string;
	authorName: string;
	date: string;
	diff: string;
}

export function gitStatus(id: RepoId): Promise<GitStatus> {
	return json("GET", `${R(id)}/git/status`);
}

/** `path` is optional and taken literally. */
export async function gitDiff(id: RepoId, path?: string): Promise<string> {
	const q = path === undefined ? "" : `?${new URLSearchParams({ path })}`;
	return (await json<{ diff: string }>("GET", `${R(id)}/git/diff${q}`)).diff;
}

export function gitLog(
	id: RepoId,
	limit = 200,
): Promise<{
	commits: Commit[];
	pulls: PullRequest[];
	authError: AuthProblem | null;
}> {
	return json("GET", `${R(id)}/git/log?limit=${limit}`);
}

export function gitCommitDetail(
	id: RepoId,
	sha: string,
): Promise<CommitDetail> {
	return json("GET", `${R(id)}/git/commits/${encodeURIComponent(sha)}`);
}

/** Errors: 409 `detached`, `conflicts` with `files`, `nothing_to_commit`. */
export function gitCommit(id: RepoId, message: string): Promise<GitStatus> {
	return op("POST", `${R(id)}/git/commit`, { message });
}

export function gitFetch(id: RepoId): Promise<GitStatus> {
	return op("POST", `${R(id)}/git/fetch`);
}

/** Errors: 409 `detached`, `no_upstream`, `upstream_gone`, `dirty` with `files`. */
export function gitPull(id: RepoId): Promise<GitStatus> {
	return op("POST", `${R(id)}/git/pull`);
}

/** Error: 409 `not_merging`. */
export function gitMergeAbort(id: RepoId): Promise<GitStatus> {
	return op("POST", `${R(id)}/git/merge/abort`);
}

/** A side of a merge: the current branch, or the one it takes in. */
export type SideName = "mine" | "theirs";

/** One side's version of a {@link WholeFile}. */
export interface WholeSide {
	deleted: boolean;
	/** Names the version's content; "" when deleted. */
	blob: string;
	size: number;
	/** Who last changed or deleted it on this side, and when; "" if unknown. */
	author: string;
	date: string;
}

/** A conflicted file of which one side's version is chosen. */
export interface WholeFile {
	path: string;
	kind: "figure" | "text" | "other";
	mine: WholeSide;
	theirs: WholeSide;
	/** "" before a choice. */
	chosen: SideName | "";
	/** The file on disk is neither version, so something changed it during
	 * the merge, and Revisions leaves it alone. */
	changed: boolean;
}

/** The bytes of one side's version of a whole file. Errors: 404 `not_found`,
 * 409 `not_merging`. */
export async function gitMergeVersion(
	id: RepoId,
	path: string,
	version: SideName,
): Promise<ArrayBuffer> {
	const q = new URLSearchParams({ path, version });
	return (await send("GET", `${R(id)}/git/merge/file?${q}`)).arrayBuffer();
}

/** Chooses a side's version of a whole file. Errors: 404 `not_found`, 409
 * `not_merging`. */
export function gitMergeChoose(
	id: RepoId,
	path: string,
	version: SideName,
): Promise<GitStatus> {
	return op("POST", `${R(id)}/git/merge/choose`, { path, version });
}

/** What the merge in progress needs. */
export interface MergeInfo {
	/** The authors of the incoming commits, newest first. */
	authors: string[];
	/** A free name for the branch that Save mine on a new branch sets the commits aside on. */
	suggestedBranch: string;
	/** Each conflicted text file, merged again by words from Git's stages. */
	files: MergedFile[];
	/** Each conflicted file that cannot be merged by words. */
	whole: WholeFile[];
	/** For a merge Merge… started: the branch it takes in, the current
	 * branch, which name the sides, and its description. Null after Get latest. */
	branchMerge: { from: string; into: string; message: string } | null;
}

/** Error: 409 `not_merging`. */
export function gitMerge(id: RepoId): Promise<MergeInfo> {
	return json("GET", `${R(id)}/git/merge`);
}

/** Merge… takes another branch `into` the current one, or the current one
 * `from` here into another. */
export type MergeDirection = "into" | "from";

/** What Merge… would do, worked out without changing anything. */
export interface MergePreview {
	/** The branch merged in. */
	source: string;
	/** The branch that takes it in. */
	target: string;
	sourceHead: string;
	targetHead: string;
	outcome: "nothing" | "forward" | "merge";
	/** The source's commits that the target lacks. */
	commits: number;
	/** Commits that the target's GitHub branch has and the target lacks. */
	behind: number;
	/** Each file the merge would change on the target. */
	files: {
		path: string;
		/** Passages whose edits all combine. */
		combined: number;
		/** Passages that need a choice. */
		conflicts: number;
		/** A file that cannot be merged by words: one side's version of it
		 * is chosen after the merge starts. */
		choice: boolean;
		/** From the target's version to the merged one; "" for a choice. */
		diff: string;
	}[];
	/** Names both branches' commits; the merge is refused if either moved. */
	fingerprint: string;
}

/**
 * `commit`, only `into`, is a commit on `branch` at which the merge stops.
 * Errors: 400 `bad_request`, `bad_branch`, `bad_commit`, 404 `not_found`,
 * 409 `detached`.
 */
export function gitMergePreview(
	id: RepoId,
	branch: string,
	direction: MergeDirection,
	commit = "",
): Promise<MergePreview> {
	const q = new URLSearchParams({ branch, direction, commit });
	return json("GET", `${R(id)}/git/merge/preview?${q}`);
}

/**
 * Merges between branches as previewed, sending nothing. A merge into another
 * branch switches to it first. A conflict leaves the merge unfinished for
 * Combine changes. Errors: those of the preview, 409 `merging`, `dirty` with
 * `files`, `changed` when a branch moved after the preview,
 * `nothing_to_merge`, `no_identity`.
 */
export function gitMergeBranch(
	id: RepoId,
	branch: string,
	direction: MergeDirection,
	message: string,
	fingerprint: string,
	commit = "",
): Promise<GitStatus> {
	return op("POST", `${R(id)}/git/merge`, {
		branch,
		direction,
		commit,
		message,
		fingerprint,
	});
}

/** A step of Save mine on a new branch, as an error's `done` names it. */
export type SetAsideStep = "undone" | "branch" | "files";

/**
 * Takes GitHub's version in place of the merge from Get latest: undoes the
 * merge, keeps this branch's commits on the new branch `branch`, and moves the
 * current branch and its files to its GitHub branch. Sends nothing. Errors:
 * 400 `bad_branch`, 409 `not_merging`, `branch_exists`, `dirty` with `files`
 * that would be lost, `branch_moved`. An error after a completed step carries
 * `done`, the {@link SetAsideStep}s completed.
 */
export function gitUseGitHub(id: RepoId, branch: string): Promise<GitStatus> {
	return op("POST", `${R(id)}/git/merge/use-github`, { branch });
}

/** Errors: 403 `no_push_permission`, 409 `detached`, `rejected`. */
export function gitPush(id: RepoId): Promise<GitStatus> {
	return op("POST", `${R(id)}/git/push`);
}

/** The remote commits a force-push would erase. Error: 409 `detached`. */
export function gitForcePushPreview(
	id: RepoId,
): Promise<{ remoteSha: string; commits: Commit[] }> {
	return op("GET", `${R(id)}/git/force-push/preview`);
}

/** Errors: 403 `no_push_permission`, 409 `detached`, `rejected`. */
export function gitForcePush(
	id: RepoId,
	expectedRemoteSha: string,
): Promise<GitStatus> {
	return op("POST", `${R(id)}/git/force-push`, { expectedRemoteSha });
}

/** Errors: 400 `bad_branch`, 409 `branch_exists`. */
export function gitCreateBranch(id: RepoId, name: string): Promise<GitStatus> {
	return op("POST", `${R(id)}/git/branches`, { name });
}

/** Errors: 404 `not_found`, 409 `dirty` with `files`. */
export function gitCheckout(id: RepoId, branch: string): Promise<GitStatus> {
	return op("POST", `${R(id)}/git/checkout`, { branch });
}

/** Checks out a commit as a read-only snapshot (detached HEAD). Errors as
 * for {@link gitCheckout}. */
export function gitViewVersion(id: RepoId, commit: string): Promise<GitStatus> {
	return op("POST", `${R(id)}/git/checkout`, { commit });
}

export interface DiscardPreview {
	diff: string;
	files: FileStatus[];
	/** Names exactly this preview; the discard is refused if it changed. */
	fingerprint: string;
}

export function gitDiscardPreview(id: RepoId): Promise<DiscardPreview> {
	return json("GET", `${R(id)}/git/discard/preview`);
}

/** Error: 409 `changed` when the changes differ from the preview. */
export function gitDiscard(
	id: RepoId,
	fingerprint: string,
): Promise<GitStatus> {
	return op("POST", `${R(id)}/git/discard`, { fingerprint });
}

/** A step of the one-sweep pull request, as an error's `done` names it. */
export type PullStep = "branch" | "base" | "sent";

/**
 * Opens a pull request from the current branch in one sweep, sending it
 * first when GitHub lacks any of it. `base` defaults to the repository's
 * default branch when empty. On the base branch, `branch` names the new branch
 * that takes the commits. Errors: 400 `bad_branch`, 403 `no_push_permission`,
 * 409 `detached`, `merging`, `nothing_to_propose`, `needs_branch`,
 * `branch_exists`, `base_moved`, `rejected`, 422 `pull_rejected`. An error
 * after a completed step carries `done`, the {@link PullStep}s completed.
 */
export function createPull(
	id: RepoId,
	title: string,
	body: string,
	base = "",
	branch = "",
): Promise<PullRequest> {
	return op("POST", `${R(id)}/pulls`, { title, body, base, branch });
}

export interface DeletePreview {
	name: string;
	head: string;
	/** Commits that no other branch or pull-request reference holds. */
	commits: Commit[];
	/** Names exactly this preview; the deletion is refused if it changed. */
	fingerprint: string;
}

/** Errors: 400 `bad_branch`, 404 `not_found`, 409 `current`. */
export function gitDeletePreview(
	id: RepoId,
	name: string,
): Promise<DeletePreview> {
	return json(
		"GET",
		`${R(id)}/git/branches/delete/preview?${new URLSearchParams({ name })}`,
	);
}

/** Deletes the local branch only; GitHub is never changed. Errors as for
 * {@link gitDeletePreview}, and 409 `changed` when the preview differs. */
export function gitDeleteBranch(
	id: RepoId,
	name: string,
	fingerprint: string,
): Promise<GitStatus> {
	return op("POST", `${R(id)}/git/branches/delete`, { name, fingerprint });
}
