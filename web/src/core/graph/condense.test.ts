import { expect, test } from "vitest";
import { condense, nearestBranch, reachable } from "./condense";
import { layoutGraph } from "./graph";

/** Builds a log from lines like `"C: B A | main origin/main"`: the sha, its
 * parents, and the branches whose tip it is. */
function history(...lines: string[]) {
	return lines.map((line) => {
		const [commit = "", branches = ""] = line.split("|");
		const [sha = "", parents = ""] = commit.split(":");
		return {
			sha: sha.trim(),
			parents: parents.split(" ").filter(Boolean),
			refs: branches
				.split(" ")
				.filter(Boolean)
				.map((b) =>
					b.startsWith("origin/") ? `refs/remotes/${b}` : `refs/heads/${b}`,
				),
		};
	});
}

/** main, with notes leaving it at M3; every branch has M1 and M2. */
const log = history(
	"N2: N1 | notes",
	"N1: M3",
	"M5: M4 | main origin/main",
	"M4: M3",
	"M3: M2",
	"M2: M1",
	"M1:",
);

const shown = (rows: ReturnType<typeof condense>) =>
	rows.map((r) => (r.run ? `${r.run.length} earlier` : r.sha));

test("Condensed graph: merging into main shows what main lacks, every tip, and the split point, and runs the rest together", () => {
	const rows = condense(log, "main", "into");
	expect(shown(rows)).toEqual([
		"N2",
		"N1",
		"M5",
		"1 earlier",
		"M3",
		"2 earlier",
	]);
	// A run stands in for its commits on the lines between rows.
	expect(rows.map((r) => r.parents)).toEqual([
		["N1"],
		["M3"],
		[rows[3]?.sha],
		["M3"],
		[rows[5]?.sha],
		[],
	]);
	expect(rows[5]?.run).toEqual(["M2", "M1"]);
});

test("Condensed graph: merging main into another shows what main has and another branch lacks", () => {
	expect(shown(condense(log, "main", "from"))).toEqual([
		"N2",
		"1 earlier",
		"M5",
		"M4",
		"M3",
		"2 earlier",
	]);
});

test("Condensed graph: every split point shows, between any two branches", () => {
	const rows = condense(
		[
			...history("D1: M2 | draft"),
			...log.filter((c) => c.sha !== "M1"),
			...history("M1:"),
		],
		"main",
		"into",
	);
	expect(shown(rows)).toEqual([
		"D1",
		"N2",
		"N1",
		"M5",
		"1 earlier",
		"M3",
		"M2",
		"1 earlier",
	]);
});

test("a condensed graph lays out with every line leading down to a parent", () => {
	for (const direction of ["into", "from"] as const) {
		const rows = condense(log, "main", direction);
		const at = new Map(rows.map((r, i) => [r.sha, i]));
		for (const [i, row] of rows.entries())
			for (const parent of row.parents)
				expect(at.get(parent) ?? -1).toBeGreaterThan(i);
		expect(layoutGraph(rows).rows).toHaveLength(rows.length);
	}
});

test("reachable is a commit and its ancestors in the log", () => {
	expect([...reachable(log, "N2")].sort()).toEqual([
		"M1",
		"M2",
		"M3",
		"N1",
		"N2",
	]);
	expect(reachable(log, "missing").size).toBe(0);
});

test("Merge up to an earlier commit: the commit is named after the branch with the fewest commits after it, by name on a tie", () => {
	const commits = history(
		"L2: L1 | long",
		"L1: N2",
		"T1: N2 | tie",
		"N2: N1 | notes",
		"N1: M3",
		"M5: M4 | main origin/main",
		"M4: M3",
		"M3: M2",
		"M2: M1",
		"M1:",
	);
	expect(nearestBranch(commits, "N1")).toBe("notes");
	expect(nearestBranch(commits, "L1")).toBe("long");
	expect(nearestBranch(history("A1: X | b", "A2: X | a", "X:"), "X")).toBe("a");
	expect(nearestBranch(commits, "missing")).toBeNull();
});

test("Merge up to an earlier commit: a branch on this computer stands for its GitHub copy, so a commit only GitHub's copy holds takes another branch's name", () => {
	const commits = history(
		"G2: G1 | origin/notes",
		"G1: N1 | other",
		"N2: N1 | notes",
		"N1:",
	);
	expect(nearestBranch(commits, "G2")).toBeNull();
	expect(nearestBranch(commits, "G1")).toBe("other");
	expect(nearestBranch(history("G1: N1 | origin/draft", "N1:"), "N1")).toBe(
		"draft",
	);
});
