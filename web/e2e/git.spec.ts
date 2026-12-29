import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import {
	test as base,
	editorText,
	expect,
	type Fake,
	onePagePdf,
	openFileName,
	openFromTree,
	PAPER,
	type Server,
	startFake,
	startServer,
} from "./fixtures";

// Every test here changes the "GitHub" repository, so each gets its own
// fake rather than the worker's shared one.
const test = base.extend<{
	fakeArgs: string[];
	github: Fake & { stop(): Promise<void> };
}>({
	fakeArgs: [[], { option: true }],
	github: async ({ fakeArgs }, use) => {
		const fake = await startFake(fakeArgs);
		await use(fake);
		await fake.stop();
	},
	server: async ({ github, serverEnv }, use) => {
		const server = await startServer(github, serverEnv);
		try {
			await use(server);
		} finally {
			await server.stop();
		}
	},
});

const identity = {
	GIT_AUTHOR_NAME: "Ada Example",
	GIT_AUTHOR_EMAIL: "ada@example.com",
	GIT_COMMITTER_NAME: "Ada Example",
	GIT_COMMITTER_EMAIL: "ada@example.com",
};

function git(dir: string, ...args: string[]): string {
	return execFileSync("git", ["-C", dir, ...args], {
		encoding: "utf8",
		env: { ...process.env, ...identity },
	}).trim();
}

const bare = (fake: Fake) => join(fake.remotes, "ada/paper.git");

/** A co-author's clone of the "GitHub" repository, to make remote commits. */
function coauthor(fake: Fake) {
	const dir = mkdtempSync(join(tmpdir(), "revisions-coauthor-"));
	git(dir, "clone", "--quiet", bare(fake), ".");
	return {
		git: (...args: string[]) => git(dir, ...args),
		/** Replaces `from` with `to` in a file, commits, and pushes. */
		push(subject: string, from: string, to: string, path = "main.tex") {
			const file = join(dir, path);
			writeFileSync(file, readFileSync(file, "utf8").replace(from, to));
			git(dir, "commit", "--quiet", "-am", subject);
			git(dir, "push", "--quiet", "origin", "HEAD");
			return git(dir, "rev-parse", "HEAD");
		},
		/** Writes `text` as the whole of `path`, commits, and pushes. */
		put(subject: string, path: string, text: string) {
			writeFileSync(join(dir, path), text);
			git(dir, "add", path);
			git(dir, "commit", "--quiet", "-m", subject);
			git(dir, "push", "--quiet", "origin", "HEAD");
		},
		/** {@link commitFiles}, and pushes. */
		commit(subject: string, files: Record<string, string | Uint8Array | null>) {
			commitFiles(dir, subject, files);
			git(dir, "push", "--quiet", "origin", "HEAD");
		},
		remove: () => rmSync(dir, { recursive: true, force: true }),
	};
}

const TITLE = "\\title{Fixational Eye Movements Shape Early Visual Responses}";

const topbar = (page: Page) => page.getByRole("banner");
const editor = (page: Page) => page.getByRole("textbox", { name: "Source" });
const saveStatus = (page: Page) =>
	page.getByRole("region", { name: "Editor" }).getByRole("status");
const panel = (page: Page) =>
	page.getByRole("region", { name: "Changes & history" });
const history = (page: Page) =>
	panel(page).getByRole("list", { name: "History" });
const onDisk = (server: Server, path = "main.tex") =>
	readFileSync(join(server.paper, path), "utf8");

async function open(page: Page, url = PAPER.url) {
	await page.goto("/");
	await page.getByLabel("GitHub link").fill(url);
	await page.getByRole("button", { name: "Open" }).click();
	await expect(editor(page)).toBeVisible({ timeout: 15_000 });
}

async function openPanel(page: Page): Promise<Locator> {
	await page.getByRole("button", { name: /Changes & history/ }).click();
	await expect(history(page)).toBeVisible();
	return panel(page);
}

/** Types `text` at the start of the open file and waits for the save. */
async function typeAtStart(page: Page, text: string) {
	await editor(page).click();
	await page.keyboard.press("Control+Home");
	await page.keyboard.type(text);
	await expect(saveStatus(page)).toHaveText("Saved");
}

/** Replaces `from` with `to` in the open file and waits for the save. */
async function replaceText(page: Page, from: string, to: string) {
	const text = (await editorText(page)).replace(from, to);
	await editor(page).click();
	await page.keyboard.press("Control+a");
	await page.keyboard.insertText(text);
	await expect(saveStatus(page)).toHaveText("Saved");
}

/** Replaces the title line of main.tex in the editor. */
const retitle = (page: Page, title: string) =>
	replaceText(page, TITLE, `\\title{${title}}`);

async function commit(page: Page, message: string) {
	const p = panel(page);
	await p.getByRole("button", { name: /Uncommitted changes/ }).click();
	await p.getByLabel("Describe your changes").fill(message);
	await p.getByRole("button", { name: "Commit", exact: true }).click();
	await expect(history(page).getByRole("listitem").first()).toContainText(
		message,
	);
}

/** The top bar's note on uncommitted and unsent work, beside its button. */
const chip = (page: Page) => topbar(page).locator(".work-chip");
const changesButton = (page: Page) =>
	topbar(page).getByRole("button", { name: /^Changes & history/ });

test("Uncommitted changes: once an edit is saved, the top bar reads Not committed", async ({
	page,
}) => {
	await open(page);
	await expect(changesButton(page)).toHaveAccessibleName("Changes & history");
	await expect(chip(page)).toHaveCount(0);
	await typeAtStart(page, "% not yet committed\n");
	await expect(chip(page)).toHaveText("Not committed");
	await expect(changesButton(page)).toHaveAccessibleName(
		"Changes & history: Not committed",
	);
});

test("Unsent commits: a commit on a branch never sent shows ↑1 in the top bar and on Send, and the signal clears after Send", async ({
	page,
	github,
}) => {
	await open(page);
	const p = await openPanel(page);
	await p.getByRole("button", { name: "Branch…" }).click();
	const branches = page.getByRole("dialog", { name: "Branches" });
	await branches.getByLabel("New branch name").fill("unsent");
	await branches.getByRole("button", { name: "Create and switch" }).click();
	await expect(topbar(page).getByText("on branch unsent")).toBeVisible();

	await typeAtStart(page, "% unsent\n");
	await commit(page, "Not sent yet");
	await expect(p.getByRole("status")).toContainText(
		"Send it when you want your co-authors to see it.",
	);
	await expect(chip(page)).toHaveText("↑1");
	await expect(changesButton(page)).toHaveAccessibleName(
		"Changes & history: 1 commit not sent",
	);
	const send = p.getByRole("button", { name: "Send", exact: true });
	await expect(send.locator(".count")).toHaveText("1");

	await send.click();
	await expect(p.getByRole("status")).toContainText("Sent");
	expect(git(bare(github), "log", "-1", "--format=%s", "unsent")).toBe(
		"Not sent yet",
	);
	await expect(chip(page)).toHaveCount(0);
	await expect(send.locator(".count")).toHaveCount(0);
	await expect(changesButton(page)).toHaveAccessibleName("Changes & history");
});

test("Commits waiting on GitHub: a co-author's push shows ↓1 in the top bar without opening the panel, and it clears after Get latest", async ({
	page,
	github,
}) => {
	await page.clock.install();
	await open(page);
	await expect(chip(page)).toHaveCount(0);
	const other = coauthor(github);
	other.push("Retitle", TITLE, "\\title{Their New Title}");
	other.remove();

	await page.clock.fastForward("05:00");
	await expect(chip(page)).toHaveText("↓1");
	await expect(changesButton(page)).toHaveAccessibleName(
		"Changes & history: 1 commit waiting on GitHub",
	);

	const p = await openPanel(page);
	await p.getByRole("button", { name: /Get latest/ }).click();
	await expect(p.getByRole("status")).toContainText("up to date");
	await expect(chip(page)).toHaveCount(0);
});

test("GitHub unreachable on the top bar: a crossed-out cloud says when GitHub was last reached, and clears once a check reaches it", async ({
	page,
	github,
}) => {
	await page.clock.install();
	await open(page);
	await expect(chip(page)).toHaveCount(0);

	renameSync(bare(github), `${bare(github)}.away`);
	await page.clock.fastForward("05:00");
	await expect(chip(page).locator(".offline")).toBeVisible();
	await expect(chip(page)).toHaveAttribute(
		"title",
		/^GitHub could not be reached since \d/,
	);
	await expect(changesButton(page)).toHaveAccessibleName(
		/^Changes & history: GitHub could not be reached since \d/,
	);

	renameSync(`${bare(github)}.away`, bare(github));
	await page.clock.fastForward("05:00");
	await expect(chip(page)).toHaveCount(0);
});

test("Offline notice: with GitHub unreachable, the notice offers Dismiss instead of Reconnect GitHub, and stays dismissed while the chip keeps the cloud", async ({
	page,
	github,
}) => {
	const dir = join(mkdtempSync(join(tmpdir(), "revisions-offline-")), "paper");
	execFileSync("git", [
		"clone",
		"--quiet",
		`${github.webUrl}/ada/paper.git`,
		dir,
	]);
	// Neither GitHub's API nor its Git answers from here on.
	await github.stop();

	await page.goto("/");
	await page.getByLabel("Folder on this computer").fill(dir);
	await page.getByRole("button", { name: "Link" }).click();
	await expect(editor(page)).toBeVisible({ timeout: 15_000 });
	await expect(chip(page).locator(".offline")).toBeVisible();

	const notice = page.getByRole("complementary", { name: "GitHub connection" });
	await expect(notice).toContainText("Could not reach GitHub");
	await expect(
		notice.getByRole("button", { name: "Reconnect GitHub" }),
	).toHaveCount(0);
	await notice.getByRole("button", { name: "Dismiss" }).click();
	await expect(notice).toHaveCount(0);

	// The panel and each save ask for status again, and GitHub still fails.
	await openPanel(page);
	await typeAtStart(page, "% written offline\n");
	await expect(notice).toHaveCount(0);
	await expect(chip(page).locator(".offline")).toBeVisible();
});

test("Commit: every change is in the commit, which becomes the newest in the graph, and the top bar signals an unsent commit", async ({
	page,
	server,
}) => {
	await open(page);
	await typeAtStart(page, "% a note for the panel\n");
	writeFileSync(join(server.paper, "notes.txt"), "a new file\n");
	await expect(chip(page)).toHaveText("Not committed");

	const p = await openPanel(page);
	await p.getByRole("button", { name: /Uncommitted changes/ }).click();
	await expect(
		p.getByRole("listitem").filter({ hasText: "main.tex" }).first(),
	).toContainText("changed");
	await expect(
		p.locator(".diff-add").filter({ hasText: "% a note for the panel" }),
	).toBeVisible();

	// Ctrl+Enter in the description commits, and does not build.
	await p.getByLabel("Describe your changes").fill("Add a note");
	await p.getByLabel("Describe your changes").press("Control+Enter");
	await expect(history(page).getByRole("listitem").first()).toContainText(
		"Add a note",
	);
	expect(git(server.paper, "log", "-1", "--format=%s")).toBe("Add a note");
	expect(git(server.paper, "status", "--porcelain")).toBe("");
	expect(
		git(server.paper, "show", "--name-only", "--format=", "HEAD")
			.split("\n")
			.sort(),
	).toEqual(["main.tex", "notes.txt"]);
	await expect(chip(page)).toHaveText("↑1");
	await expect(
		history(page).getByRole("listitem").first().getByText("main", {
			exact: true,
		}),
	).toBeVisible();

	// Selecting a commit shows its message and diff.
	await history(page)
		.getByRole("button", { name: /Initial manuscript/ })
		.click();
	await expect(
		p.getByRole("heading", { name: "Initial manuscript" }),
	).toBeVisible();
	await expect(p.locator(".diff-add").first()).toBeVisible();
});

const review = (page: Page) =>
	page.getByRole("dialog", { name: "Review your changes" });

test("Commit opens the review: Commit… shows the changed files, the diff, and the description, and committing from it commits every change and closes the window", async ({
	page,
	server,
}) => {
	await open(page);
	await typeAtStart(page, "% reviewed before committing\n");
	const p = await openPanel(page);
	await p.getByRole("button", { name: "Commit…" }).click();
	const w = review(page);
	const files = w.getByRole("list", { name: "Changed files" });
	await expect(files).toContainText("main.tex");
	// Each file fills its row, up to the list's thin border.
	const width = async (l: Locator) => (await l.boundingBox())?.width ?? 0;
	expect(
		(await width(files)) - (await width(files.getByRole("listitem"))),
	).toBeLessThanOrEqual(2);
	await expect(
		w.locator(".diff-add").filter({ hasText: "% reviewed before committing" }),
	).toBeVisible();

	await w.getByLabel("Describe your changes").fill("Reviewed note");
	await w.getByRole("button", { name: "Commit", exact: true }).click();
	await expect(w).toHaveCount(0);
	expect(git(server.paper, "log", "-1", "--format=%s")).toBe("Reviewed note");
	expect(git(server.paper, "status", "--porcelain")).toBe("");
	await expect(p.getByRole("status")).toContainText(
		"Committed on this computer",
	);
});

test("Jump to a changed line: choosing a line in the review closes it and puts the cursor there, and Commit… brings the description back", async ({
	page,
}) => {
	await open(page);
	await retitle(page, "A Reviewed Title");
	const p = await openPanel(page);
	await p.getByRole("button", { name: "Commit…" }).click();
	const w = review(page);
	await w.getByLabel("Describe your changes").fill("Retitle");

	await w.locator(".diff-add").filter({ hasText: "A Reviewed Title" }).click();
	await expect(w).toHaveCount(0);
	await expect(editor(page)).toBeFocused();
	await expect(page.locator(".cm-activeLine")).toContainText(
		"A Reviewed Title",
	);

	await p.getByRole("button", { name: "Commit…" }).click();
	await expect(review(page).getByLabel("Describe your changes")).toHaveValue(
		"Retitle",
	);
});

test("An earlier commit's changes: the larger window shows that commit's diff, read-only, with no description and no jump", async ({
	page,
}) => {
	await open(page);
	const p = await openPanel(page);
	await history(page)
		.getByRole("button", { name: /Initial manuscript/ })
		.click();
	await p.getByRole("button", { name: "Open in a larger window" }).click();
	const w = page.getByRole("dialog", { name: "Changes in this commit" });
	await expect(w.locator(".diff-file").first()).toBeVisible();
	await expect(w.getByLabel("Describe your changes")).toHaveCount(0);
	await expect(w.getByRole("button", { name: /^Line \d/ })).toHaveCount(0);
});

test("Nothing to commit: Commit… is disabled", async ({ page }) => {
	await open(page);
	const p = await openPanel(page);
	await expect(p.getByRole("button", { name: "Commit…" })).toBeDisabled();
});

test("A one-word edit: the diff marks only the old word on the removed line and the new word on the added line", async ({
	page,
}) => {
	await open(page);
	await retitle(page, "Fixational Eye Movements Shape Late Visual Responses");
	const p = await openPanel(page);
	await p.getByRole("button", { name: "Commit…" }).click();
	const w = review(page);
	await expect(w.locator(".diff-delete mark")).toHaveText(["Early"]);
	await expect(w.locator(".diff-add mark")).toHaveText(["Late"]);
});

test("Send: a commit reaches GitHub and the branch shows as in sync", async ({
	page,
	github,
}) => {
	await open(page);
	await typeAtStart(page, "% sent\n");
	await openPanel(page);
	await commit(page, "Send this");
	await panel(page).getByRole("button", { name: "Send", exact: true }).click();
	await expect(panel(page).getByRole("status")).toContainText("Sent");
	expect(git(bare(github), "log", "-1", "--format=%s", "main")).toBe(
		"Send this",
	);
	await expect(
		history(page)
			.getByRole("listitem")
			.first()
			.getByTitle(/in sync with GitHub/),
	).toBeVisible();
});

test("Open a pull request: a branch never sent is sent, and its pull request shows in the graph", async ({
	page,
	github,
	server,
}) => {
	await open(page);
	const p = await openPanel(page);
	await p.getByRole("button", { name: "Branch…" }).click();
	const branches = page.getByRole("dialog", { name: "Branches" });
	await branches.getByLabel("New branch name").fill("fix-title");
	await branches.getByRole("button", { name: "Create and switch" }).click();
	await expect(branches).toBeHidden();
	await expect(topbar(page).getByText("on branch fix-title")).toBeVisible();

	await retitle(page, "A Better Title");
	await commit(page, "Improve the title");

	// Not sent yet: one click sends the branch and opens the pull request.
	await p.getByRole("button", { name: "Pull request…" }).click();
	const dialog = page.getByRole("dialog", { name: "Open a pull request" });
	await expect(dialog.getByLabel("New branch name")).toHaveCount(0);
	await dialog.getByLabel("Title").fill("A better title");
	await dialog.getByLabel("Description").fill("Shorter and clearer.");
	await dialog.getByRole("button", { name: "Open pull request" }).click();

	const link = dialog.getByRole("link", { name: /#1/ });
	await expect(link).toHaveAttribute(
		"href",
		"https://github.com/ada/paper/pull/1",
	);
	await dialog.getByRole("button", { name: "Close" }).click();
	const badge = history(page)
		.getByRole("listitem")
		.first()
		.getByRole("link", { name: /Pull request #1/ });
	await expect(badge).toHaveAttribute("target", "_blank");
	expect(git(bare(github), "rev-parse", "fix-title")).toBe(
		git(server.paper, "rev-parse", "HEAD"),
	);
});

/** Opens Pull request… and fills it in; `branch` is the new branch name. */
async function proposeFromMain(page: Page, title: string, branch: string) {
	await panel(page).getByRole("button", { name: "Pull request…" }).click();
	const dialog = page.getByRole("dialog", { name: "Open a pull request" });
	await expect(dialog).toContainText(
		"Uncommitted changes come along to the new branch but are not part of the pull request.",
	);
	await dialog.getByLabel("Title").fill(title);
	await dialog.getByLabel("New branch name").fill(branch);
	await dialog.getByRole("button", { name: "Open pull request" }).click();
	return dialog;
}

test("Pull request from the shared branch: the unsent commits move to a new branch, main matches GitHub again, and the pull request opens", async ({
	page,
	github,
	server,
}) => {
	await open(page);
	await typeAtStart(page, "% revised on main\n");
	await openPanel(page);
	await commit(page, "Revise on main");
	const revised = git(server.paper, "rev-parse", "HEAD");
	await typeAtStart(page, "% not proposed\n");

	const dialog = await proposeFromMain(page, "Revise on main", "ada-revisions");
	await expect(dialog.getByRole("link", { name: /#1/ })).toBeVisible();
	await expect(topbar(page).getByText("on branch ada-revisions")).toBeVisible();
	expect(git(bare(github), "rev-parse", "ada-revisions")).toBe(revised);
	const sent = git(bare(github), "rev-parse", "main");
	expect(git(server.paper, "rev-parse", "main")).toBe(sent);
	expect(git(server.paper, "rev-parse", "origin/main")).toBe(sent);
	// The uncommitted change came along, still uncommitted.
	expect(onDisk(server)).toMatch(/^% not proposed\n% revised on main\n/);
	expect(git(server.paper, "status", "--porcelain")).toBe("M main.tex");
});

test("Nothing to propose: GitHub already has every commit, so nothing changes and the page says so", async ({
	page,
	github,
	server,
}) => {
	await open(page);
	await openPanel(page);
	const refs = () =>
		[
			git(server.paper, "for-each-ref"),
			git(server.paper, "rev-parse", "--symbolic-full-name", "HEAD"),
			git(bare(github), "for-each-ref"),
		].join("\n");
	const before = refs();
	const dialog = await proposeFromMain(page, "Nothing new", "ada-nothing");
	await expect(dialog.getByRole("alert")).toContainText(
		"nothing to propose yet",
	);
	expect(refs()).toBe(before);
});

test("Pull request step fails: the page says the branch was made and main moved, nothing was sent, and why, with no retry", async ({
	page,
	github,
	server,
}) => {
	writeFileSync(
		join(bare(github), "hooks", "pre-receive"),
		"#!/bin/sh\necho 'closed for the test' >&2\nexit 1\n",
		{ mode: 0o755 },
	);
	await open(page);
	await typeAtStart(page, "% revised\n");
	await openPanel(page);
	await commit(page, "Revise");
	let pulls = 0;
	let pushes = 0;
	page.on("request", (r) => {
		if (r.method() !== "POST") return;
		if (r.url().endsWith("/pulls")) pulls++;
		if (r.url().includes("/git/push")) pushes++;
	});

	const dialog = await proposeFromMain(page, "Revise", "ada-fails");
	const alert = dialog.getByRole("alert");
	await expect(alert).toContainText("Branch ada-fails was created");
	await expect(alert).toContainText(
		"Branch main was moved back to match GitHub",
	);
	await expect(alert).toContainText("Nothing was sent to GitHub");
	await expect(alert).toContainText("pre-receive hook declined");
	await expect(topbar(page).getByText("on branch ada-fails")).toBeVisible();
	expect(git(server.paper, "rev-parse", "main")).toBe(
		git(server.paper, "rev-parse", "origin/main"),
	);
	expect(git(bare(github), "branch", "--list", "ada-fails")).toBe("");
	expect([pulls, pushes]).toEqual([1, 0]);
});

test.describe("read-only account", () => {
	test.use({ fakeArgs: ["-push=false"] });

	test("No write access: opening the project says sharing needs write access, the commit box repeats it, and Send, Force-push, and pull requests are not offered", async ({
		page,
	}) => {
		await open(page);
		await expect(
			page
				.getByRole("status")
				.filter({ hasText: "Sharing needs write access" }),
		).toContainText("the author grants on GitHub");
		await typeAtStart(page, "% local only\n");
		const p = await openPanel(page);
		await expect(p).toContainText("can read this manuscript but not change it");
		await expect(p.getByRole("button", { name: "Get latest" })).toBeVisible();
		await expect(p.getByRole("button", { name: "Send" })).toHaveCount(0);
		await expect(p.getByRole("button", { name: /Force-push/ })).toHaveCount(0);
		await expect(p.getByRole("button", { name: /pull request/i })).toHaveCount(
			0,
		);
		await p.getByRole("button", { name: /Uncommitted changes/ }).click();
		await expect(p.locator(".commit-form")).toContainText(
			"Sharing needs write access, which the author grants on GitHub.",
		);
		await commit(page, "Kept on this computer");
	});
});

test("Force-push: lists the remote commits to erase and pushes only after the confirm", async ({
	page,
	github,
}) => {
	await open(page);
	const other = coauthor(github);
	other.push("Theirs one", "% Visual angle", "% One");
	const theirs = other.push("Theirs two", "% One", "% Two");
	other.remove();

	await typeAtStart(page, "% mine\n");
	const p = await openPanel(page);
	await commit(page, "Mine");
	await p.getByRole("button", { name: "Force-push…" }).click();
	const dialog = page.getByRole("dialog", { name: /Force-push/ });
	await expect(dialog.getByRole("listitem")).toHaveCount(2);
	await expect(dialog.getByRole("listitem")).toContainText([
		"Theirs two",
		"Theirs one",
	]);
	await expect(dialog.getByRole("listitem").first()).toContainText(
		"Ada Example",
	);
	expect(git(bare(github), "rev-parse", "main")).toBe(theirs);

	await dialog
		.getByRole("button", { name: "Erase these 2 commits and send mine" })
		.click();
	await expect(dialog).toBeHidden();
	expect(git(bare(github), "log", "-1", "--format=%s", "main")).toBe("Mine");
});

test("Force-push: when GitHub moves after the preview, nothing is pushed and the list is refreshed", async ({
	page,
	github,
}) => {
	await open(page);
	const other = coauthor(github);
	other.push("Theirs one", "% Visual angle", "% One");

	await typeAtStart(page, "% mine\n");
	const p = await openPanel(page);
	await commit(page, "Mine");
	await p.getByRole("button", { name: "Force-push…" }).click();
	const dialog = page.getByRole("dialog", { name: /Force-push/ });
	await expect(dialog.getByRole("listitem")).toHaveCount(1);

	const moved = other.push("Theirs late", "% One", "% Late");
	other.remove();
	await dialog
		.getByRole("button", { name: "Erase this commit and send mine" })
		.click();
	await expect(dialog.getByRole("alert")).toContainText("changed");
	await expect(dialog.getByRole("listitem")).toHaveCount(2);
	await expect(
		dialog.getByRole("button", { name: "Erase these 2 commits and send mine" }),
	).toBeVisible();
	expect(git(bare(github), "rev-parse", "main")).toBe(moved);
});

test("Discard: shows the diff and restores the file only after the confirm", async ({
	page,
	server,
}) => {
	await open(page);
	const original = onDisk(server);
	await typeAtStart(page, "% throw this away\n");
	const p = await openPanel(page);
	await p.getByRole("button", { name: /Uncommitted changes/ }).click();
	await p.getByRole("button", { name: "Discard changes…" }).click();
	const dialog = page.getByRole("dialog", { name: /Discard/ });
	await expect(dialog.getByText("main.tex").first()).toBeVisible();
	await expect(dialog.locator(".diff-add")).toContainText("% throw this away");
	expect(onDisk(server)).toBe(`% throw this away\n${original}`);

	await dialog.getByRole("button", { name: "Discard these changes" }).click();
	await expect(dialog).toBeHidden();
	expect(onDisk(server)).toBe(original);
	await expect(editor(page)).not.toContainText("% throw this away");
});

test("Discard: a change made after the preview is not discarded, and the preview is refreshed", async ({
	page,
	server,
}) => {
	await open(page);
	await typeAtStart(page, "% throw this away\n");
	const p = await openPanel(page);
	await p.getByRole("button", { name: /Uncommitted changes/ }).click();
	await p.getByRole("button", { name: "Discard changes…" }).click();
	const dialog = page.getByRole("dialog", { name: /Discard/ });
	await expect(dialog.locator(".diff-add")).toContainText("% throw this away");

	writeFileSync(join(server.paper, "late.tex"), "written after the preview\n");
	await dialog.getByRole("button", { name: "Discard these changes" }).click();
	await expect(dialog.getByRole("alert")).toContainText(
		"nothing was discarded",
	);
	await expect(dialog.getByText("late.tex").first()).toBeVisible();
	expect(onDisk(server, "late.tex")).toBe("written after the preview\n");
	expect(onDisk(server)).toContain("% throw this away");
});

test("Get latest: a fast-forward brings the co-author's text into the editor", async ({
	page,
	github,
	server,
}) => {
	await open(page);
	const other = coauthor(github);
	const theirs = other.push("Retitle", TITLE, "\\title{Their New Title}");
	other.remove();

	const p = await openPanel(page);
	await p.getByRole("button", { name: "Get latest" }).click();
	await expect(p.getByRole("status")).toContainText("up to date");
	expect(git(server.paper, "rev-parse", "HEAD")).toBe(theirs);
	expect(await editorText(page)).toContain("\\title{Their New Title}");
});

test("A co-author's words: Get latest brings a .revisions.toml whose words list holds a word underlined on screen, and the word is no longer underlined, without a reload", async ({
	page,
	github,
	server,
}) => {
	await open(page);
	const other = coauthor(github);
	other.push(
		"Mention the eyetracker",
		"The eyes are never still.",
		"The eyes are never still. The eyetracker saw it.",
	);
	other.put(
		"Add a word",
		".revisions.toml",
		'words = [\n  "anticorrelated",\n]\n',
	);
	const p = await openPanel(page);
	await p.getByRole("button", { name: "Get latest" }).click();
	await expect(p.getByRole("status")).toContainText("up to date");
	const word = editor(page)
		.locator('[aria-invalid="spelling"]')
		.filter({ hasText: "eyetracker" });
	await expect(word).toBeVisible();
	await page.evaluate(() => {
		(window as { kept?: boolean }).kept = true;
	});

	other.put(
		"Accept eyetracker",
		".revisions.toml",
		'words = [\n  "anticorrelated",\n  "eyetracker",\n]\n',
	);
	other.remove();
	await p.getByRole("button", { name: "Get latest" }).click();
	await expect(word).toHaveCount(0);

	// An edit on disk, which only the file's hash in R/state reports.
	writeFileSync(
		join(server.paper, ".revisions.toml"),
		'words = [\n  "anticorrelated",\n]\n',
	);
	await expect(word).toBeVisible();
	expect(await page.evaluate(() => (window as { kept?: boolean }).kept)).toBe(
		true,
	);
});

const combineWindow = (page: Page) =>
	page.getByRole("dialog", { name: "Combine changes" });
const mergeBanner = (page: Page) =>
	panel(page)
		.getByRole("alert")
		.filter({ has: page.getByRole("button", { name: "Combine changes…" }) });
const passage = (w: Locator, n: number, path = "main.tex") =>
	w.getByRole("region", { name: `Passage ${n} in ${path}` });

/** Commits a title here and a different one on GitHub, then gets the latest,
 * which stops on the conflict and opens Combine changes. */
async function conflict(
	page: Page,
	github: Fake,
	mine = "My Title",
	theirs = "Their Title",
) {
	await open(page);
	const other = coauthor(github);
	other.push("Their title", TITLE, `\\title{${theirs}}`);
	other.remove();
	const p = await openPanel(page);
	await retitle(page, mine);
	await commit(page, "My title");
	await p.getByRole("button", { name: "Get latest" }).click();
	const w = combineWindow(page);
	await expect(w).toBeVisible();
	return w;
}

/** {@link conflict}, with the window left by Edit in the editor: the merge
 * banner. */
async function conflictBanner(page: Page, github: Fake) {
	const w = await conflict(page, github);
	await passage(w, 1)
		.getByRole("button", { name: "Edit in the editor" })
		.click();
	await expect(w).toBeHidden();
	return mergeBanner(page);
}

/** Holds back what the server says of a merge until the function returned is
 * called. */
async function holdMerge(page: Page) {
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route("**/git/merge", async (route) => {
		await held;
		await route.continue();
	});
	return release;
}

const SAVE_MINE = "Save mine on a new branch, use GitHub's…";
const RESOLVED = "Everything is resolved. Commit to finish combining.";
/** The merge commit's description at the top of a window, while locked. */
const description = (w: Locator) => w.locator(".locked-text p");

test("Conflict, Choose GitHub's, Back to unresolved, Choose both, Resolve in the card, Back to your edit, Finish in the window: each version is one option saved to the file, Your edit brings back the typing, and Commit at the top waits until no conflict block is left", async ({
	page,
	github,
	server,
}) => {
	const w = await conflict(
		page,
		github,
		"Tiny Eye Movements Shape Early Visual Activity",
		"Fixational Eye Movements Shape Early Visual Signals",
	);
	await expect(w).toContainText("Ada Example");
	await expect(w).toContainText("1 passage needs a choice");
	const card = passage(w, 1);
	const box = card.getByRole("textbox");
	const version = (name: string) =>
		card.getByRole("radio", { name, exact: true });
	const block =
		"<<<<<<< Yours\n\\title{Tiny Eye Movements Shape Early Visual Activity}\n=======\n\\title{Tiny Eye Movements Shape Early Visual Signals}\n>>>>>>> GitHub's\n";
	await expect(box).toHaveValue(block);
	await expect(card.locator("mark")).toHaveText(["Activity", "Signals"]);
	await expect(card.locator("label")).toHaveText([
		"Unresolved",
		"Mine",
		"GitHub's",
		"Both",
	]);
	await expect(version("Unresolved")).toBeChecked();
	const commitButton = w.getByRole("button", { name: "Commit", exact: true });
	await expect(commitButton).toBeDisabled();
	await expect(commitButton).not.toHaveClass(/primary/);
	// Every way to finish is in view above the cards, under the description;
	// ✕ is the only way to undo the merge here.
	const top = async (name: string) =>
		(await w.getByRole("button", { name, exact: true }).boundingBox())?.y ??
		Number.POSITIVE_INFINITY;
	const cardTop = (await card.boundingBox())?.y ?? 0;
	for (const name of ["Edit", "Commit", SAVE_MINE])
		expect(await top(name)).toBeLessThan(cardTop);
	await expect(description(w)).toHaveText(
		"Combine local changes with GitHub latest",
	);
	await expect(
		w.getByRole("button", { name: "Undo this merge", exact: true }),
	).toHaveCount(0);
	await expect(
		w.getByRole("button", { name: "Close and undo this merge" }),
	).toHaveAttribute("title", "Close and undo this merge");

	// GitHub's side keeps my edit that did not overlap.
	await version("GitHub's").check();
	const theirs = "\\title{Tiny Eye Movements Shape Early Visual Signals}\n";
	await expect(box).toHaveValue(theirs);
	await expect(version("GitHub's")).toBeChecked();
	await expect.poll(() => onDisk(server)).toContain(`${theirs}\\author`);
	await expect(w).toContainText(RESOLVED);
	await expect(commitButton).toBeEnabled();
	await expect(commitButton).toHaveClass(/primary/);

	const mine = "\\title{Tiny Eye Movements Shape Early Visual Activity}\n";
	await version("Mine").check();
	await expect.poll(() => onDisk(server)).toContain(`${mine}\\author`);
	await version("Unresolved").check();
	await expect(box).toHaveValue(block);
	await expect.poll(() => onDisk(server)).toContain(block);
	await expect(w).toContainText("1 passage needs a choice");
	await expect(commitButton).toBeDisabled();

	await version("Both").check();
	await expect(box).toHaveValue(mine + theirs);
	await expect.poll(() => onDisk(server)).toContain(`${mine}${theirs}\\author`);

	const ours = "\\title{Our Title}\n";
	await expect(version("Your edit")).toHaveCount(0);
	await box.fill(ours);
	await expect(version("Your edit")).toBeChecked();
	await expect.poll(() => onDisk(server)).toContain(`${ours}\\author`);
	await expect(w).toContainText(RESOLVED);
	await expect(card).toContainText("Resolved");

	await version("GitHub's").check();
	await expect(box).toHaveValue(theirs);
	await expect.poll(() => onDisk(server)).toContain(`${theirs}\\author`);
	await version("Your edit").check();
	await expect(box).toHaveValue(ours);
	await expect.poll(() => onDisk(server)).toContain(`${ours}\\author`);

	await commitButton.click();
	await expect(w).toBeHidden();
	await expect(mergeBanner(page)).toBeHidden();
	await expect(history(page).getByRole("listitem").first()).toContainText(
		"Combine local changes with GitHub latest",
	);
	expect(
		git(server.paper, "rev-list", "--parents", "-1", "HEAD").split(" "),
	).toHaveLength(3);
	expect(onDisk(server)).toContain("\\title{Our Title}");
});

test("Edit in the editor: the window closes and leaves the merge unfinished with the cursor on the passage in Source, the banner counts it and reopens the window, and a commit after editing the markers out finishes the merge", async ({
	page,
	github,
	server,
}) => {
	const w = await conflict(page, github);
	await passage(w, 1)
		.getByRole("button", { name: "Edit in the editor" })
		.click();
	await expect(w).toBeHidden();
	await expect(openFileName(page)).toHaveText("main.tex");
	await expect(
		page.getByRole("button", { name: "Source", exact: true }),
	).toHaveAttribute("aria-pressed", "true");
	await expect(page.locator(".cm-activeLine")).toContainText("<<<<<<< Yours");
	const banner = mergeBanner(page);
	await expect(banner).toContainText("1 passage needs a choice");
	git(server.paper, "rev-parse", "--verify", "MERGE_HEAD");
	await banner.getByRole("button", { name: "Combine changes…" }).click();
	await expect(passage(w, 1).getByRole("textbox")).toHaveValue(/<<<<<<< Yours/);
	await passage(w, 1)
		.getByRole("button", { name: "Edit in the editor" })
		.click();
	await expect(w).toBeHidden();

	// Committing with the markers still in is refused, with a reason.
	const p = panel(page);
	await p.getByRole("button", { name: /Uncommitted changes/ }).click();
	await p.getByRole("button", { name: "Commit", exact: true }).click();
	await expect(
		p.getByRole("alert").filter({ hasText: "still need a choice" }),
	).toBeVisible();

	const text = await editorText(page);
	const resolved = text.replace(
		/<<<<<<<[^\n]*\n[^\n]*\n=======\n[^\n]*\n>>>>>>>[^\n]*\n/,
		"\\title{Our Title}\n",
	);
	expect(resolved).not.toContain("<<<<<<<");
	await editor(page).click();
	await page.keyboard.press("Control+a");
	await page.keyboard.insertText(resolved);
	await expect(saveStatus(page)).toHaveText("Saved");
	await expect(banner).toContainText("Nothing needs a choice");
	await banner.getByRole("button", { name: "Combine changes…" }).click();
	await expect(passage(w, 1)).toContainText("edited by hand");
	await expect(passage(w, 1)).toContainText("No conflict block is left");
	await passage(w, 1)
		.getByRole("button", { name: "Edit in the editor" })
		.click();
	await expect(w).toBeHidden();

	await p.getByRole("button", { name: "Commit", exact: true }).click();
	await expect(banner).toBeHidden();
	expect(
		git(server.paper, "rev-list", "--parents", "-1", "HEAD").split(" "),
	).toHaveLength(3);
	expect(onDisk(server)).toContain("\\title{Our Title}");
});

test("Edits to different words combine, Change an auto-merged passage, Edit the description: Get latest writes a co-author's word and mine in one line, Combine changes shows it auto-merged with both words marked, choosing Mine and then Auto-merged changes the file, and the description edited at the top is the merge commit's", async ({
	page,
	github,
	server,
}) => {
	await open(page);
	const other = coauthor(github);
	other.push("Wander", "they drift and make", "they wander and make");
	other.remove();
	const p = await openPanel(page);
	await replaceText(page, "never still", "seldom still");
	await commit(page, "Seldom");
	await p.getByRole("button", { name: "Get latest" }).click();
	const w = combineWindow(page);
	await expect(w).toContainText(RESOLVED);
	const combined =
		"The eyes are seldom still. Even during steady fixation they wander and make";
	expect(onDisk(server)).toContain(combined);
	expect(onDisk(server)).not.toContain("<<<<<<<");
	git(server.paper, "rev-parse", "--verify", "MERGE_HEAD");
	const card = passage(w, 1);
	const version = (name: string) =>
		card.getByRole("radio", { name, exact: true });
	await expect(card).toContainText(
		"Auto-merged: your edits and GitHub's touch different words",
	);
	await expect(card.locator("mark.by-mine")).toHaveText(["seldom"]);
	await expect(card.locator("mark.by-theirs")).toHaveText(["wander"]);
	await expect(card.locator("label")).toHaveText([
		"Auto-merged",
		"Mine",
		"GitHub's",
	]);
	await expect(version("Auto-merged")).toBeChecked();

	await version("Mine").check();
	await expect
		.poll(() => onDisk(server))
		.toContain(
			"The eyes are seldom still. Even during steady fixation they drift and make",
		);
	await expect(version("Mine")).toBeChecked();
	await version("Auto-merged").check();
	await expect.poll(() => onDisk(server)).toContain(combined);
	await expect(version("Auto-merged")).toBeChecked();

	await w.getByRole("button", { name: "Edit", exact: true }).click();
	const field = w.getByRole("textbox", { name: "Description" });
	await expect(field).toHaveValue("Combine local changes with GitHub latest");
	await field.fill("Take Ada's wander with my seldom");
	await w.getByRole("button", { name: "Save", exact: true }).click();
	await expect(field).toHaveCount(0);
	await expect(description(w)).toHaveText("Take Ada's wander with my seldom");
	await w.getByRole("button", { name: "Commit", exact: true }).click();
	await expect(w).toBeHidden();
	expect(git(server.paper, "log", "-1", "--format=%s")).toBe(
		"Take Ada's wander with my seldom",
	);
});

test("Close the window, Close after a choice: closing undoes the merge at once when nothing was chosen, and after a choice asks first, Cancel keeping the window and the choice", async ({
	page,
	github,
	server,
}) => {
	// Closed while it still reads the merge, it waits to know that nothing was
	// chosen rather than ask.
	const read = await holdMerge(page);
	const w = await conflict(page, github);
	await expect(w).toContainText("Reading the merge…");
	await w.getByRole("button", { name: "Close" }).click();
	read();
	await expect(w).toBeHidden();
	await expect(mergeBanner(page)).toBeHidden();
	await expect(page.getByRole("dialog")).toHaveCount(0);
	expect(onDisk(server)).toContain("\\title{My Title}");
	expect(git(server.paper, "status", "--porcelain")).toBe("");

	await panel(page).getByRole("button", { name: "Get latest" }).click();
	const card = passage(w, 1);
	const theirs = card.getByRole("radio", { name: "GitHub's", exact: true });
	await theirs.check();
	await expect.poll(() => onDisk(server)).toContain("\\title{Their Title}");
	await w.getByRole("button", { name: "Close" }).click();
	const ask = page.getByRole("dialog", { name: "Close and undo this merge?" });
	await expect(ask).toContainText("Your choices will be lost.");
	await ask.getByRole("button", { name: "Cancel" }).click();
	await expect(ask).toBeHidden();
	await expect(w).toBeVisible();
	await expect(theirs).toBeChecked();
	git(server.paper, "rev-parse", "--verify", "MERGE_HEAD");
	expect(onDisk(server)).toContain("\\title{Their Title}");

	await page.keyboard.press("Escape");
	await ask.getByRole("button", { name: "Undo this merge" }).click();
	await expect(w).toBeHidden();
	await expect(mergeBanner(page)).toBeHidden();
	expect(onDisk(server)).toContain("\\title{My Title}");
	expect(git(server.paper, "status", "--porcelain")).toBe("");
});

test("Get latest: Undo this merge puts the copy back as it was", async ({
	page,
	github,
	server,
}) => {
	const banner = await conflictBanner(page, github);
	await banner.getByRole("button", { name: "Undo this merge" }).click();
	await expect(banner).toBeHidden();
	expect(onDisk(server)).toContain("\\title{My Title}");
	expect(git(server.paper, "status", "--porcelain")).toBe("");
	expect(await editorText(page)).toContain("\\title{My Title}");
});

test("Send during a merge: nothing is sent, the page says to finish or undo the merge, and offers neither Get latest nor Force-push", async ({
	page,
	github,
}) => {
	await conflictBanner(page, github);
	const before = git(bare(github), "rev-parse", "main");
	const p = panel(page);
	await p.getByRole("button", { name: "Send", exact: true }).click();
	const problem = p
		.getByRole("alert")
		.filter({ hasText: "A merge is not finished" });
	await expect(problem).toBeVisible();
	await expect(problem.getByRole("button")).toHaveCount(0);
	expect(git(bare(github), "rev-parse", "main")).toBe(before);
});

test("Save mine on a new branch, Suggested name taken: offered in the banner and at the top of the window, the dialog suggests my-changes-<today>-2, then the copy matches GitHub, my commit is on that branch, and GitHub is unchanged", async ({
	page,
	github,
	server,
}) => {
	const banner = await conflictBanner(page, github);
	const mine = git(server.paper, "rev-parse", "HEAD");
	const now = new Date();
	const today = [
		now.getFullYear(),
		String(now.getMonth() + 1).padStart(2, "0"),
		String(now.getDate()).padStart(2, "0"),
	].join("-");
	git(server.paper, "branch", `my-changes-${today}`);
	const onGitHub = git(bare(github), "for-each-ref");

	await banner.getByRole("button", { name: SAVE_MINE }).click();
	const dialog = page.getByRole("dialog", {
		name: "Save mine on a new branch",
	});
	await expect(dialog).toContainText("Nothing is sent to GitHub");
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect(dialog).toBeHidden();
	await banner.getByRole("button", { name: "Combine changes…" }).click();
	const w = combineWindow(page);
	await w.getByRole("button", { name: SAVE_MINE }).click();
	await expect(w).toBeHidden();
	await expect(dialog.getByLabel("Name of the branch")).toHaveValue(
		`my-changes-${today}-2`,
	);
	await dialog
		.getByRole("button", { name: "Save mine and use GitHub's" })
		.click();
	await expect(dialog).toBeHidden();
	await expect(banner).toBeHidden();
	await expect(panel(page).getByRole("status")).toContainText(
		`Your commits are on branch my-changes-${today}-2`,
	);
	expect(git(server.paper, "branch", "--show-current")).toBe("main");
	expect(git(server.paper, "rev-parse", "HEAD")).toBe(
		git(bare(github), "rev-parse", "main"),
	);
	expect(git(server.paper, "rev-parse", `my-changes-${today}-2`)).toBe(mine);
	expect(git(server.paper, "status", "--porcelain")).toBe("");
	expect(onDisk(server)).toContain("\\title{Their Title}");
	await expect.poll(() => editorText(page)).toContain("\\title{Their Title}");
	expect(git(bare(github), "for-each-ref")).toBe(onGitHub);
});

const mergeWindow = (page: Page) =>
	page.getByRole("dialog", { name: "Merge branches" });
/** A branch's chip on the Merge window's graph, which picks it. */
const pick = (w: Locator, name: string) =>
	w.getByRole("list", { name: "History" }).getByRole("button", {
		name,
		exact: true,
	});

/** Writes `text` as `path` in the copy at `dir` and commits it on the
 * current branch. */
function commitFile(dir: string, subject: string, path: string, text: string) {
	writeFileSync(join(dir, path), text);
	git(dir, "add", path);
	git(dir, "commit", "--quiet", "-m", subject);
	return git(dir, "rev-parse", "HEAD");
}

test("Merge a branch into this one, Condensed graph: Merge… sits after Branch…, the graph runs the commits every branch has into one row, picking notes previews the file it adds as changing cleanly with its diff, and the merge commit on main is Merge notes into main, with nothing sent", async ({
	page,
	github,
	server,
}) => {
	await open(page);
	const dir = server.paper;
	commitFile(dir, "Earlier one", "one.tex", "% one\n");
	commitFile(dir, "Earlier two", "two.tex", "% two\n");
	git(dir, "switch", "--quiet", "-c", "notes");
	const notes = commitFile(dir, "My notes", "notes.tex", "% my notes\n");
	git(dir, "switch", "--quiet", "main");
	const main = commitFile(dir, "Main edit", "two.tex", "% two, edited\n");
	const sent = git(bare(github), "for-each-ref");
	const p = await openPanel(page);
	await expect(history(page)).toContainText("Main edit");
	const actions = await p.locator(".git-actions > button").allTextContents();
	expect(actions.indexOf("Merge…")).toBe(actions.indexOf("Branch…") + 1);
	expect(actions.indexOf("Pull request…")).toBe(actions.indexOf("Merge…") + 1);

	await p.getByRole("button", { name: "Merge…" }).click();
	const w = mergeWindow(page);
	await expect(
		w.getByRole("radio", { name: "Merge another branch into main" }),
	).toBeChecked();
	await expect(
		w.getByRole("radio", { name: "Merge main into another branch" }),
	).not.toBeChecked();
	const rows = w.getByRole("list", { name: "History" }).getByRole("listitem");
	for (const shown of [
		"My notes", // only on notes
		"Main edit", // main's tip
		"Earlier two", // where notes leaves main
		"1 earlier commit", // Earlier one, which every branch has
		"Initial manuscript", // GitHub's main
	])
		await expect(rows.filter({ hasText: shown })).toHaveCount(1);
	await expect(rows.filter({ hasText: "Earlier one" })).toHaveCount(0);
	await expect(pick(w, "main")).toHaveCount(0);

	await pick(w, "notes").click();
	await expect(pick(w, "notes")).toHaveAttribute("aria-pressed", "true");
	await expect(w).toContainText("1 file changes.");
	const files = w.getByRole("list", { name: "Files the merge changes" });
	await expect(files.getByRole("listitem")).toHaveText([
		/notes\.tex.*changes cleanly/,
	]);
	await files.getByRole("button", { name: "notes.tex" }).click();
	await expect(w.locator(".diff-add")).toContainText("% my notes");
	await expect(w).not.toContainText("You'll be switched");
	expect(git(dir, "rev-parse", "HEAD")).toBe(main);

	await w.getByRole("button", { name: "Merge", exact: true }).click();
	await expect(w).toBeHidden();
	await expect(p.getByRole("status")).toContainText(
		"notes was merged into main. Nothing was sent.",
	);
	expect(git(dir, "log", "-1", "--format=%P %s")).toBe(
		`${main} ${notes} Merge notes into main`,
	);
	expect(git(dir, "branch", "--show-current")).toBe("main");
	expect(git(bare(github), "for-each-ref")).toBe(sent);
});

test("Merge this branch into another, Preview a conflict, Merge with a conflict, Undo a merge into another branch, Target behind GitHub: from notes into main the preview counts a passage that combines and one that needs a choice, shows the diff, says I'll be switched and to get the latest first, and changes nothing; Combine changes then names both sides by branch, and closing it undoes the merge on main", async ({
	page,
	github,
	server,
}) => {
	await open(page);
	const dir = server.paper;
	const other = coauthor(github);
	other.put("Ada's appendix", "appendix.tex", "% appendix\n");
	other.remove();
	const edit = (subject: string, title: string, from: string, to: string) =>
		commitFile(
			dir,
			subject,
			"main.tex",
			readFileSync(join(dir, "main.tex"), "utf8")
				.replace(TITLE, `\\title{${title}}`)
				.replace(from, to),
		);
	git(dir, "switch", "--quiet", "-c", "notes");
	edit("My notes", "My Title", "they drift and make", "they wander and make");
	git(dir, "switch", "--quiet", "main");
	const main = edit("Main edit", "Main Title", "never still", "seldom still");
	git(dir, "switch", "--quiet", "notes");
	await expect(topbar(page).getByText("on branch notes")).toBeVisible();
	const p = await openPanel(page);
	await expect(p).toContainText("Checked GitHub");

	await p.getByRole("button", { name: "Merge…" }).click();
	const w = mergeWindow(page);
	await w
		.getByRole("radio", { name: "Merge notes into another branch" })
		.check();
	await pick(w, "main").click();
	await expect(w).toContainText(
		"1 file changes. 1 passage combines automatically, and 1 needs a choice.",
	);
	const files = w.getByRole("list", { name: "Files the merge changes" });
	await expect(files).toContainText("1 passage combines, 1 needs a choice");
	await files.getByRole("button", { name: "main.tex" }).click();
	await expect(w.locator(".diff-add")).toContainText([
		"<<<<<<< main",
		"\\title{My Title}",
		">>>>>>> notes",
		"The eyes are seldom still. Even during steady fixation they wander and make",
	]);
	await expect(w).toContainText("You'll be switched to main.");
	await expect(w).toContainText(
		"GitHub has 1 commit on main that this computer lacks. Use Get latest on main before sending.",
	);
	expect(git(dir, "branch", "--show-current")).toBe("notes");
	expect(git(dir, "status", "--porcelain")).toBe("");

	await w.getByRole("button", { name: "Merge", exact: true }).click();
	const c = combineWindow(page);
	await expect(c).toContainText("from notes");
	await expect(c).not.toContainText("GitHub");
	await expect(description(c)).toHaveText("Merge notes into main");
	const card = passage(c, 1);
	await expect(card.getByRole("textbox")).toHaveValue(
		"<<<<<<< main\n\\title{Main Title}\n=======\n\\title{My Title}\n>>>>>>> notes\n",
	);
	await expect(card.locator("label")).toHaveText([
		"Unresolved",
		"main",
		"notes",
		"Both",
	]);
	await expect(passage(c, 2).locator("label")).toHaveText([
		"Auto-merged",
		"main",
		"notes",
	]);
	await expect(c.getByRole("button", { name: SAVE_MINE })).toHaveCount(0);
	expect(git(dir, "branch", "--show-current")).toBe("main");

	// The banner names the branches too, and Merge… waits for this merge.
	await card.getByRole("button", { name: "Edit in the editor" }).click();
	await expect(c).toBeHidden();
	const banner = mergeBanner(page);
	await expect(banner).toContainText("main and notes change the same words");
	await expect(banner).not.toContainText("GitHub");
	await expect(banner.getByRole("button", { name: SAVE_MINE })).toHaveCount(0);
	await expect(p.getByRole("button", { name: "Merge…" })).toBeDisabled();
	await banner.getByRole("button", { name: "Combine changes…" }).click();
	await c.getByRole("button", { name: "Close and undo this merge" }).click();
	await expect(c).toBeHidden();
	await expect(banner).toBeHidden();
	expect(git(dir, "branch", "--show-current")).toBe("main");
	expect(git(dir, "rev-parse", "HEAD")).toBe(main);
	expect(git(dir, "status", "--porcelain")).toBe("");
});

/** Commits `files` on the current branch of the copy at `dir`; one that is
 * null is deleted. */
function commitFiles(
	dir: string,
	subject: string,
	files: Record<string, string | Uint8Array | null>,
) {
	for (const [path, data] of Object.entries(files)) {
		if (data === null) rmSync(join(dir, path), { force: true });
		else {
			mkdirSync(dirname(join(dir, path)), { recursive: true });
			writeFileSync(join(dir, path), data);
		}
	}
	git(dir, "add", "-A");
	git(dir, "commit", "--quiet", "-m", subject);
}

test("Preview a file that needs a choice: a figure both branches changed and one that a branch deleted are listed as needing a choice, beside a file that changes cleanly, with no diff", async ({
	page,
	server,
}) => {
	await open(page);
	const dir = server.paper;
	commitFiles(dir, "Figures", { "a.png": "\0base", "b.png": "\0base" });
	git(dir, "switch", "--quiet", "-c", "notes");
	commitFiles(dir, "Redraw", {
		"a.png": "\0theirs",
		"b.png": "\0theirs",
		"notes.tex": "% my notes\n",
	});
	git(dir, "switch", "--quiet", "main");
	commitFiles(dir, "Main redraw", { "a.png": "\0mine", "b.png": null });
	const p = await openPanel(page);
	await expect(history(page)).toContainText("Main redraw");
	await p.getByRole("button", { name: "Merge…" }).click();
	const w = mergeWindow(page);
	await pick(w, "notes").click();
	await expect(w).toContainText("3 files change. 2 files need a choice.");
	const files = w.getByRole("list", { name: "Files the merge changes" });
	await expect(files.getByRole("listitem")).toHaveText([
		/a\.png.*needs a choice/,
		/b\.png.*needs a choice/,
		/notes\.tex.*changes cleanly/,
	]);
	await files.getByRole("button", { name: "a.png" }).click();
	await expect(w).toContainText(
		"This file can't be combined. After Merge, you choose which version to keep",
	);
});

const svg = (color: string) =>
	`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="${color}"/></svg>\n`;
/** The card of a file that cannot be merged by words. */
const wholeFile = (w: Locator, path: string) =>
	w.getByRole("region", { name: `Versions of ${path}` });
const pickFile = (card: Locator, name: string) =>
	card.getByRole("radio", { name, exact: true });

test("Both sides changed a figure, Choose by clicking a version, One side deleted a file, Choices after a reload: beside a text conflict, each file has a card with both versions and nothing chosen, clicking a picture chooses it and its magnifying glass enlarges it, the choices are kept through a reload, and the commit holds the versions chosen", async ({
	page,
	github,
	server,
}) => {
	const other = coauthor(github);
	other.commit("Figures", {
		"figures/fig.svg": svg("gray"),
		"figures/cut.pdf": onePagePdf(),
	});
	await open(page);
	const dir = server.paper;
	const redrawn = onePagePdf().replace("0 0 1 rg", "1 0 0 rg");
	other.commit("Ada redraws", {
		"figures/fig.svg": svg("teal"),
		"figures/cut.pdf": redrawn,
	});
	other.push("Their title", TITLE, "\\title{Their Title}");
	other.remove();
	commitFiles(dir, "Mine", {
		"figures/fig.svg": svg("orange"),
		"figures/cut.pdf": null,
		"main.tex": onDisk(server).replace(TITLE, "\\title{My Title}"),
	});
	let p = await openPanel(page);
	await expect(history(page)).toContainText("Mine");
	await p.getByRole("button", { name: "Get latest" }).click();
	const w = combineWindow(page);
	await expect(w).toContainText("1 passage and 2 files need a choice.");
	const commitButton = w.getByRole("button", { name: "Commit", exact: true });
	await expect(commitButton).toBeDisabled();

	// The figure: both versions, who made them, and nothing chosen.
	const fig = wholeFile(w, "figures/fig.svg");
	await expect(fig).toContainText("Needs a choice");
	await expect(fig.locator("label")).toHaveCount(2);
	await expect(fig.locator("label").nth(0)).toContainText("Mine");
	await expect(fig.locator("label").nth(1)).toContainText("GitHub's");
	await expect(fig.locator("label").nth(1)).toContainText("Ada Example");
	const source = async (n: number) =>
		decodeURIComponent(
			atob(
				((await fig.getByRole("img").nth(n).getAttribute("src")) ?? "").replace(
					"data:image/svg+xml;base64,", // never a blob: URL
					"",
				),
			),
		);
	await expect(fig.getByRole("img")).toHaveCount(2);
	expect(await source(0)).toBe(svg("orange"));
	expect(await source(1)).toBe(svg("teal"));
	await expect(fig.getByRole("radio", { checked: true })).toHaveCount(0);
	await expect(fig.getByRole("radio").nth(0)).toHaveAccessibleName("Mine");
	await expect(fig.getByRole("radio").nth(1)).toHaveAccessibleName("GitHub's");
	// The magnifying glass shows over a picture under the pointer, and enlarges
	// it without choosing it.
	const glass = fig.getByRole("button", {
		name: "Enlarge GitHub's version of figures/fig.svg",
	});
	const zoom = page.getByRole("dialog", { name: "figures/fig.svg" });
	await expect(glass).toHaveCSS("opacity", "0");
	await fig.getByRole("img").nth(1).hover();
	await expect(glass).toHaveCSS("opacity", "1");
	await glass.click();
	await expect(zoom.getByRole("img")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(zoom).toBeHidden();
	await expect(w).toBeVisible();
	await expect(fig.getByRole("radio", { checked: true })).toHaveCount(0);

	// A click anywhere else on a version, its picture included, chooses it.
	await fig.getByRole("img").nth(1).click();
	await expect(pickFile(fig, "GitHub's")).toBeChecked();
	await expect(zoom).toBeHidden();
	await expect(fig).toContainText("Resolved");
	await expect.poll(() => onDisk(server, "figures/fig.svg")).toBe(svg("teal"));
	await expect(w).toContainText("1 passage and 1 file need a choice.");

	// The deletion: who did what, and the changed version kept until a choice.
	const cut = wholeFile(w, "figures/cut.pdf");
	await expect(cut).toContainText(
		"You deleted this file, and Ada Example changed it.",
	);
	await expect(cut.locator("label").nth(0)).toContainText("Deleted");
	await expect(cut.getByRole("img")).toHaveCount(1);
	await expect(cut.locator("label").nth(0)).toContainText("Delete the file");
	await expect(cut.locator("label").nth(1)).toContainText("Keep the file");
	await expect(cut.locator("label").nth(1)).toContainText("GitHub's");
	await expect(cut.getByRole("radio", { checked: true })).toHaveCount(0);
	expect(onDisk(server, "figures/cut.pdf")).toBe(redrawn);
	const cutOnDisk = () => existsSync(join(dir, "figures/cut.pdf"));
	await cut.getByText("Deleted", { exact: true }).click();
	await expect(pickFile(cut, "Delete the file")).toBeChecked();
	await expect.poll(cutOnDisk).toBe(false);
	await pickFile(cut, "Keep the file").check();
	await expect.poll(cutOnDisk).toBe(true);
	await pickFile(cut, "Delete the file").check();
	await expect.poll(cutOnDisk).toBe(false);
	await expect(w).toContainText("1 passage needs a choice.");

	await page.reload();
	await expect(editor(page)).toBeVisible({ timeout: 15_000 });
	p = await openPanel(page);
	await expect(mergeBanner(page)).toContainText("1 passage needs a choice");
	await mergeBanner(page)
		.getByRole("button", { name: "Combine changes…" })
		.click();
	await expect(pickFile(fig, "GitHub's")).toBeChecked();
	await expect(pickFile(cut, "Delete the file")).toBeChecked();
	await expect(commitButton).toBeDisabled();
	await passage(w, 1).getByRole("radio", { name: "Mine", exact: true }).check();
	await expect(w).toContainText(RESOLVED);
	await commitButton.click();
	await expect(w).toBeHidden();
	expect(git(dir, "show", "HEAD:figures/fig.svg")).toBe(svg("teal").trim());
	expect(git(dir, "ls-tree", "--name-only", "HEAD", "figures/")).not.toContain(
		"cut.pdf",
	);
	expect(
		git(dir, "rev-list", "--parents", "-1", "HEAD").split(" "),
	).toHaveLength(3);
	expect(git(dir, "status", "--porcelain")).toBe("");
});

test("Commit without a choice, Close after choosing a file: the commit form is refused and points to Combine changes, and closing the window after a choice asks first, then undoes the merge", async ({
	page,
	github,
	server,
}) => {
	const other = coauthor(github);
	other.commit("Figure", { "fig.svg": svg("gray") });
	await open(page);
	other.commit("Ada redraws", { "fig.svg": svg("teal") });
	other.remove();
	commitFiles(server.paper, "Mine", { "fig.svg": svg("orange") });
	const mine = git(server.paper, "rev-parse", "HEAD");
	let p = await openPanel(page);
	await expect(history(page)).toContainText("Mine");
	await p.getByRole("button", { name: "Get latest" }).click();
	const w = combineWindow(page);
	await expect(w).toContainText("1 file needs a choice.");
	await expect(w).toContainText("meet in the files below");

	// A reload leaves the merge unfinished with the window closed.
	await page.reload();
	await expect(editor(page)).toBeVisible({ timeout: 15_000 });
	p = await openPanel(page);
	await expect(mergeBanner(page)).toContainText("1 file needs a choice");
	await p.getByRole("button", { name: /Uncommitted changes/ }).click();
	await p.getByRole("button", { name: "Commit", exact: true }).click();
	await expect(
		p.getByRole("alert").filter({ hasText: "still need a choice" }),
	).toContainText("Combine changes");
	expect(git(server.paper, "rev-parse", "HEAD")).toBe(mine);

	await mergeBanner(page)
		.getByRole("button", { name: "Combine changes…" })
		.click();
	await pickFile(wholeFile(w, "fig.svg"), "GitHub's").check();
	await expect(w).toContainText(RESOLVED);
	await w.getByRole("button", { name: "Close and undo this merge" }).click();
	const ask = page.getByRole("dialog", { name: "Close and undo this merge?" });
	await expect(ask).toContainText("Your choices will be lost.");
	await ask.getByRole("button", { name: "Cancel" }).click();
	await expect(w).toBeVisible();

	// Closed as soon as it opens after a reload, it still knows of the choice.
	const read = await holdMerge(page);
	await page.reload();
	await expect(editor(page)).toBeVisible({ timeout: 15_000 });
	await openPanel(page);
	await mergeBanner(page)
		.getByRole("button", { name: "Combine changes…" })
		.click();
	read();
	await w.getByRole("button", { name: "Close and undo this merge" }).click();
	await expect(ask).toBeVisible();
	await ask.getByRole("button", { name: "Undo this merge" }).click();
	await expect(w).toBeHidden();
	await expect(mergeBanner(page)).toBeHidden();
	expect(onDisk(server, "fig.svg")).toBe(svg("orange"));
	expect(git(server.paper, "status", "--porcelain")).toBe("");
	expect(git(server.paper, "rev-parse", "HEAD")).toBe(mine);
});

test("A text file that is not UTF-8, A file Revisions cannot show, Download a version, A file changed during the merge: after Merge… the cards name the branches, warn what one version drops, show the text, and offer each version's bytes, and a figure drawn again meanwhile stays as an uncommitted change", async ({
	page,
	server,
}) => {
	await open(page);
	const dir = server.paper;
	const pdf = (rgb: string) => onePagePdf().replace("0 0 1 rg", `${rgb} rg`);
	const latin1 = (s: string) => Buffer.from(s, "latin1");
	const eps = (s: string) => Buffer.from(`%!PS\r\n${s}\0\xff\r\n`, "latin1");
	commitFiles(dir, "Base", {
		"old.tex": latin1("caf\xe9 one\n"),
		"plot.eps": eps("base"),
		"fig.pdf": pdf("0 0 1"),
	});
	git(dir, "switch", "--quiet", "-c", "notes");
	commitFiles(dir, "Notes", {
		"old.tex": latin1("caf\xe9 notes\n"),
		"plot.eps": eps("notes"),
		"fig.pdf": pdf("0 1 0"),
	});
	git(dir, "switch", "--quiet", "main");
	commitFiles(dir, "Main", {
		"old.tex": latin1("caf\xe9 main\n"),
		"plot.eps": eps("main"),
		"fig.pdf": pdf("1 0 0"),
	});
	const p = await openPanel(page);
	await expect(history(page)).toContainText("Main");
	await p.getByRole("button", { name: "Merge…" }).click();
	const m = mergeWindow(page);
	await pick(m, "notes").click();
	await m.getByRole("button", { name: "Merge", exact: true }).click();
	const w = combineWindow(page);
	await expect(w).toContainText("3 files need a choice.");

	const old = wholeFile(w, "old.tex");
	await expect(old.getByRole("radio").nth(0)).toHaveAccessibleName("main");
	await expect(old.getByRole("radio").nth(1)).toHaveAccessibleName("notes");
	await expect(old.locator("pre")).toHaveText(["café main", "café notes"]);
	await expect(old).toContainText(
		"drops every change the other side made to this file",
	);
	await expect(old).toContainText("UTF-8");

	const plot = wholeFile(w, "plot.eps");
	await expect(plot.locator("label").nth(1)).toContainText(
		"Revisions can't show it",
	);
	await expect(plot.locator("label").nth(1)).toContainText("EPS");
	const downloading = page.waitForEvent("download");
	await plot
		.getByRole("button", { name: "Download the version on notes of plot.eps" })
		.click();
	const download = await downloading;
	expect(download.suggestedFilename()).toBe("plot (notes).eps");
	expect(readFileSync(await download.path()).equals(eps("notes"))).toBe(true);
	await expect(plot.getByRole("radio", { checked: true })).toHaveCount(0);

	// The page notices a figure drawn again by itself, and other files when the
	// user comes back to it.
	const changed = "This file changed on your computer during the merge.";
	const back = () =>
		page.evaluate(() => window.dispatchEvent(new Event("focus")));
	const fig = wholeFile(w, "fig.pdf");
	await expect(fig.getByRole("img")).toHaveCount(2);
	await expect(fig).not.toContainText(changed);
	writeFileSync(join(dir, "fig.pdf"), pdf("1 0 1"));
	await expect(fig).toContainText(changed);
	writeFileSync(join(dir, "plot.eps"), eps("again"));
	await back();
	await expect(plot).toContainText(changed);
	writeFileSync(join(dir, "plot.eps"), eps("main"));
	await back();
	await expect(plot).not.toContainText(changed);
	await pickFile(fig, "notes").check();
	await old.locator("pre").nth(0).click();
	await expect(pickFile(old, "main")).toBeChecked();
	await pickFile(plot, "notes").check();
	await expect(w).toContainText(RESOLVED);
	await w.getByRole("button", { name: "Commit", exact: true }).click();
	await expect(w).toBeHidden();
	expect(git(dir, "show", "HEAD:fig.pdf")).toBe(pdf("0 1 0").trim());
	expect(onDisk(server, "fig.pdf")).toBe(pdf("1 0 1"));
	expect(readFileSync(join(dir, "plot.eps")).equals(eps("notes"))).toBe(true);
	expect(git(dir, "status", "--porcelain")).toBe("M fig.pdf");
});

test("Nothing to merge, Move forward only, Changed since the preview: a branch main already has offers no Merge, a branch only ahead moves main forward with no merge commit, and one that moved after the preview is not merged until the refreshed preview is confirmed", async ({
	page,
	server,
}) => {
	await open(page);
	const dir = server.paper;
	git(dir, "branch", "old");
	git(dir, "switch", "--quiet", "-c", "ahead");
	commitFile(dir, "Ahead", "ahead.tex", "% ahead\n");
	git(dir, "switch", "--quiet", "main");
	const main = git(dir, "rev-parse", "HEAD");
	const p = await openPanel(page);
	await p.getByRole("button", { name: "Merge…" }).click();
	const w = mergeWindow(page);
	const merge = w.getByRole("button", { name: "Merge", exact: true });
	await pick(w, "old").click();
	await expect(w).toContainText(
		"main already has everything on old. Nothing to merge.",
	);
	await expect(merge).toBeDisabled();

	await pick(w, "ahead").click();
	await expect(w).toContainText(
		"main moves forward to include 1 commit. No merge commit.",
	);
	const later = git(
		dir,
		"commit-tree",
		git(dir, "rev-parse", "ahead^{tree}"),
		"-p",
		"ahead",
		"-m",
		"Later",
	);
	git(dir, "update-ref", "refs/heads/ahead", later);
	await merge.click();
	await expect(w.getByRole("alert")).toContainText(
		"A branch changed after the preview, so nothing was merged.",
	);
	await expect(w).toContainText(
		"main moves forward to include 2 commits. No merge commit.",
	);
	expect(git(dir, "rev-parse", "HEAD")).toBe(main);

	await merge.click();
	await expect(w).toBeHidden();
	expect(git(dir, "rev-parse", "HEAD")).toBe(later);
	expect(git(dir, "branch", "--show-current")).toBe("main");
});

test("Merge into a branch only on GitHub, Merge with uncommitted changes: Merge brings up the move prompt, and after Commit in it main is merged into a new local draft that tracks GitHub's, with nothing sent", async ({
	page,
	github,
	server,
}) => {
	await open(page);
	pushDraft(github);
	const dir = server.paper;
	commitFile(dir, "My appendix", "appendix.tex", "% appendix\n");
	const p = await openPanel(page);
	await expect(p).toContainText("Checked GitHub");
	await typeAtStart(page, "% unfinished\n");
	await p.getByRole("button", { name: "Merge…" }).click();
	const w = mergeWindow(page);
	await w
		.getByRole("radio", { name: "Merge main into another branch" })
		.check();
	await pick(w, "draft").click();
	await expect(w).toContainText("You'll be switched to draft.");
	const sent = git(bare(github), "for-each-ref");

	await w.getByRole("button", { name: "Merge", exact: true }).click();
	const dialog = prompt(page, "Merge main into draft");
	await dialog.getByLabel("Describe your changes").fill("Keep my line");
	await dialog.getByRole("button", { name: "Commit", exact: true }).click();
	await expect(dialog).toBeHidden();
	await expect(topbar(page).getByText("on branch draft")).toBeVisible();
	expect(git(dir, "rev-parse", "--abbrev-ref", "draft@{upstream}")).toBe(
		"origin/draft",
	);
	expect(git(dir, "log", "-1", "--format=%s")).toBe("Merge main into draft");
	expect(git(dir, "log", "-1", "--format=%P").split(" ")[1]).toBe(
		git(dir, "rev-parse", "main"),
	);
	expect(git(dir, "log", "-1", "--format=%s", "main")).toBe("Keep my line");
	await expect.poll(() => editorText(page)).toContain("% unfinished");
	await expect.poll(() => editorText(page)).toContain("\\title{Draft Title}");
	expect(git(bare(github), "for-each-ref")).toBe(sent);
});

test("Pick a branch by its row: a click anywhere on a branch's row picks it, the first in chip order where branches share a row, a chip picks its own branch, and rows of the current branch or of no branch pick nothing", async ({
	page,
	server,
}) => {
	await open(page);
	const dir = server.paper;
	git(dir, "switch", "--quiet", "-c", "notes");
	commitFile(dir, "My notes", "notes.tex", "% my notes\n");
	git(dir, "switch", "--quiet", "-c", "aside", "main");
	commitFile(dir, "Aside", "aside.tex", "% aside\n");
	git(dir, "branch", "zeta");
	git(dir, "switch", "--quiet", "main");
	commitFile(dir, "Main first", "one.tex", "% one\n");
	commitFile(dir, "Main edit", "two.tex", "% two\n");
	const p = await openPanel(page);
	await expect(history(page)).toContainText("Main edit");
	await p.getByRole("button", { name: "Merge…" }).click();
	const w = mergeWindow(page);
	const row = (subject: string) =>
		w
			.getByRole("list", { name: "History" })
			.getByRole("listitem")
			.filter({ hasText: subject })
			.getByText(subject, { exact: true });
	const preview = w.getByRole("region", { name: "Preview" });

	await row("Main edit").click();
	await row("Initial manuscript").click();
	await expect(preview).toHaveCount(0);

	await row("My notes").click();
	await expect(pick(w, "notes")).toHaveAttribute("aria-pressed", "true");
	await expect(preview).toContainText("1 file changes.");
	await row("Aside").click();
	await expect(pick(w, "aside")).toHaveAttribute("aria-pressed", "true");
	await expect(pick(w, "zeta")).toHaveAttribute("aria-pressed", "false");
	await pick(w, "zeta").click();
	await expect(pick(w, "zeta")).toHaveAttribute("aria-pressed", "true");
	await expect(pick(w, "aside")).toHaveAttribute("aria-pressed", "false");

	await w
		.getByRole("radio", { name: "Merge main into another branch" })
		.check();
	await row("Main first").click();
	await expect(pick(w, "zeta")).toHaveAttribute("aria-pressed", "true");
	await row("My notes").click();
	await expect(pick(w, "notes")).toHaveAttribute("aria-pressed", "true");
	await expect(preview).toContainText("You'll be switched to notes.");
});

test("Merge up to an earlier commit: on main, the older of notes' two commits picks notes up to it, and the merge takes only its change, leaving notes as it was", async ({
	page,
	server,
}) => {
	await open(page);
	const dir = server.paper;
	git(dir, "switch", "--quiet", "-c", "notes");
	const first = commitFile(dir, "First note", "notes.tex", "% first\n");
	const notes = commitFile(dir, "Second note", "later.tex", "% later\n");
	git(dir, "switch", "--quiet", "main");
	const main = commitFile(dir, "Main edit", "two.tex", "% two\n");
	const short = first.slice(0, 7);
	const p = await openPanel(page);
	await expect(history(page)).toContainText("Main edit");
	await p.getByRole("button", { name: "Merge…" }).click();
	const w = mergeWindow(page);
	const row = w
		.getByRole("list", { name: "History" })
		.getByRole("listitem")
		.filter({ hasText: "First note" });
	await row.getByText("First note", { exact: true }).click();
	await expect(row).toContainText(`notes up to ${short} → main`);
	await expect(pick(w, "notes")).toHaveAttribute("aria-pressed", "false");
	await expect(w).toContainText("1 file changes.");
	await expect(
		w
			.getByRole("list", { name: "Files the merge changes" })
			.getByRole("listitem"),
	).toHaveText([/notes\.tex.*changes cleanly/]);

	await w.getByRole("button", { name: "Merge", exact: true }).click();
	await expect(w).toBeHidden();
	await expect(p.getByRole("status")).toContainText(
		`notes up to ${short} was merged into main. Nothing was sent.`,
	);
	expect(git(dir, "log", "-1", "--format=%P %s")).toBe(
		`${main} ${first} Merge notes up to ${short} into main`,
	);
	expect(git(dir, "rev-parse", "notes")).toBe(notes);
	expect(git(dir, "ls-files", "later.tex")).toBe("");
});

test("Edit the description of a merge between branches: the Merge window shows no description, and the one edited at the top of Combine changes is the merge commit's", async ({
	page,
	server,
}) => {
	await open(page);
	const dir = server.paper;
	const retitled = (subject: string, title: string) =>
		commitFile(
			dir,
			subject,
			"main.tex",
			readFileSync(join(dir, "main.tex"), "utf8").replace(
				TITLE,
				`\\title{${title}}`,
			),
		);
	git(dir, "switch", "--quiet", "-c", "notes");
	const notes = retitled("My notes", "My Title");
	git(dir, "switch", "--quiet", "main");
	const main = retitled("Main edit", "Main Title");
	const p = await openPanel(page);
	await expect(history(page)).toContainText("Main edit");
	await p.getByRole("button", { name: "Merge…" }).click();
	const w = mergeWindow(page);
	await pick(w, "notes").click();
	await expect(w).toContainText("1 passage needs a choice");
	await expect(w).not.toContainText("Merge notes into main");
	await expect(
		w.getByRole("button", { name: "Edit", exact: true }),
	).toHaveCount(0);
	await w.getByRole("button", { name: "Merge", exact: true }).click();

	const c = combineWindow(page);
	await expect(description(c)).toHaveText("Merge notes into main");
	await c.getByRole("button", { name: "Edit", exact: true }).click();
	await c
		.getByRole("textbox", { name: "Description" })
		.fill("Take my title from notes");
	await c.getByRole("button", { name: "Save", exact: true }).click();
	await expect(description(c)).toHaveText("Take my title from notes");
	await passage(c, 1)
		.getByRole("radio", { name: "notes", exact: true })
		.check();
	await expect(c).toContainText(RESOLVED);
	await c.getByRole("button", { name: "Commit", exact: true }).click();
	await expect(c).toBeHidden();
	expect(git(dir, "log", "-1", "--format=%P %s")).toBe(
		`${main} ${notes} Take my title from notes`,
	);
});

test("Branch removed on GitHub: Get latest explains it and Send puts it back", async ({
	page,
	github,
	server,
}) => {
	await open(page);
	const p = await openPanel(page);
	await p.getByRole("button", { name: "Branch…" }).click();
	const branches = page.getByRole("dialog", { name: "Branches" });
	await branches.getByLabel("New branch name").fill("fix-title");
	await branches.getByRole("button", { name: "Create and switch" }).click();
	await expect(branches).toBeHidden();
	await retitle(page, "A Better Title");
	await commit(page, "Improve the title");
	await p.getByRole("button", { name: "Send", exact: true }).click();
	await expect(p.getByRole("status")).toContainText("Sent");

	// The pull request is closed and its branch deleted on GitHub.
	git(bare(github), "branch", "-D", "fix-title");
	const before = onDisk(server);
	await p.getByRole("button", { name: "Get latest" }).click();
	const problem = p
		.getByRole("alert")
		.filter({ hasText: "removed from GitHub" });
	await expect(problem).toBeVisible();
	await expect(problem).not.toContainText("@{upstream}");
	await expect(
		p.getByText(/fix-title, which was removed from GitHub/),
	).toBeVisible();
	expect(onDisk(server)).toBe(before);

	await problem.getByRole("button", { name: "Send" }).click();
	await expect(p.getByRole("status")).toContainText("Sent");
	expect(git(bare(github), "log", "-1", "--format=%s", "fix-title")).toBe(
		"Improve the title",
	);
	await expect(p.getByText(/fix-title · in sync with GitHub/)).toBeVisible();
});

/** Counts the page's fetches from GitHub as they are sent. */
function countFetches(page: Page) {
	const fetches = { sent: 0 };
	page.on("request", (r) => {
		if (r.method() === "POST" && r.url().endsWith("/git/fetch")) fetches.sent++;
	});
	return fetches;
}

test("Check on opening: commits pushed while the project was closed show as waiting, without pressing anything", async ({
	page,
	github,
	server,
}) => {
	await open(page);
	await page.goto("/");
	await expect(page.getByLabel("GitHub link")).toBeVisible();
	const other = coauthor(github);
	const theirs = other.push("Retitle", TITLE, "\\title{Their New Title}");
	other.remove();
	expect(git(server.paper, "rev-parse", "origin/main")).not.toBe(theirs);

	const fetches = countFetches(page);
	await page.goto(`/#/r/${PAPER.id}`);
	await expect(editor(page)).toBeVisible({ timeout: 15_000 });
	// Opening the project fetched, before Changes & history was opened.
	await expect
		.poll(() => git(server.paper, "rev-parse", "origin/main"))
		.toBe(theirs);
	expect(fetches.sent).toBe(1);

	const p = await openPanel(page);
	await expect(p.getByText("1 commit waiting on GitHub")).toBeVisible();
	expect(git(server.paper, "rev-parse", "HEAD")).not.toBe(theirs);
});

test("Periodic check: a commit pushed while the project is open shows as waiting within 5 minutes", async ({
	page,
	github,
}) => {
	const fetches = countFetches(page);
	await page.clock.install();
	await open(page);
	const p = await openPanel(page);
	// The checks on opening the project and the panel finish.
	await page.waitForTimeout(1000);
	const before = fetches.sent;
	const other = coauthor(github);
	other.push("Retitle", TITLE, "\\title{Their New Title}");
	other.remove();

	await page.clock.fastForward("04:00");
	await page.waitForTimeout(1000);
	expect(fetches.sent).toBe(before);
	await expect(p.getByText(/waiting on GitHub/)).toHaveCount(0);

	await page.clock.fastForward("01:30");
	await expect(p.getByText("1 commit waiting on GitHub")).toBeVisible();
	expect(fetches.sent).toBe(before + 1);
});

test("Check on returning to the page: a co-author's push shows in the top bar as soon as the page regains focus, beside the commits not yet sent", async ({
	page,
	github,
	server,
}) => {
	const fetches = countFetches(page);
	await open(page);
	// The check on opening the project finishes.
	await page.waitForTimeout(1000);
	const before = fetches.sent;
	const other = coauthor(github);
	other.push("Retitle", TITLE, "\\title{Their New Title}");
	other.remove();
	git(server.paper, "commit", "--quiet", "--allow-empty", "-m", "Mine");

	await page.evaluate(() => window.dispatchEvent(new Event("focus")));
	await expect(chip(page)).toHaveText("↑1 ↓1");
	await expect(changesButton(page)).toHaveAccessibleName(
		"Changes & history: 1 commit not sent · 1 commit waiting on GitHub",
	);
	expect(fetches.sent).toBe(before + 1);
});

test("GitHub unreachable: the panel says when GitHub was last reached, and editing, committing, and building continue", async ({
	page,
	github,
	server,
}) => {
	test.setTimeout(120_000);
	await page.clock.install();
	await open(page);
	const p = await openPanel(page);
	await expect(p.getByText("Checked GitHub just now")).toBeVisible();

	renameSync(bare(github), `${bare(github)}.away`);
	await page.clock.fastForward("05:00");
	await expect(
		p.getByText(
			"GitHub could not be reached. It was last reached 5 minutes ago, so your copy may be out of date.",
		),
	).toBeVisible();
	await expect(page.locator("dialog[open]")).toHaveCount(0);

	await typeAtStart(page, "% written offline\n");
	expect(onDisk(server)).toContain("% written offline");
	await commit(page, "Offline note");
	expect(git(server.paper, "log", "-1", "--format=%s")).toBe("Offline note");
	await expect(p.getByText(/GitHub could not be reached/)).toBeVisible();

	await page.getByRole("button", { name: "Build PDF" }).click();
	await expect(page.locator('[data-page="1"] canvas')).toHaveCount(1, {
		timeout: 60_000,
	});

	// Get latest reaches GitHub too, so the message clears.
	renameSync(`${bare(github)}.away`, bare(github));
	await p.getByRole("button", { name: /Get latest/ }).click();
	await expect(p.getByText("Checked GitHub just now")).toBeVisible();
	await expect(p.getByText(/GitHub could not be reached/)).toHaveCount(0);
});

test("Branch: create a branch and switch to it", async ({ page, server }) => {
	await open(page);
	const p = await openPanel(page);
	await p.getByRole("button", { name: "Branch…" }).click();
	const dialog = page.getByRole("dialog", { name: "Branches" });
	await dialog.getByLabel("New branch name").fill("notes");
	await dialog.getByRole("button", { name: "Create and switch" }).click();
	await expect(topbar(page).getByText("on branch notes")).toBeVisible();
	expect(git(server.paper, "branch", "--show-current")).toBe("notes");
});

/** Pushes a branch "draft" with its own title to GitHub. */
function pushDraft(github: Fake) {
	const other = coauthor(github);
	other.git("switch", "--quiet", "-c", "draft");
	other.push("Draft title", TITLE, "\\title{Draft Title}");
	other.remove();
}

/** Chooses Switch for `name` in the Branches dialog. */
async function switchTo(page: Page, name: string) {
	await panel(page).getByRole("button", { name: "Branch…" }).click();
	await page
		.getByRole("dialog", { name: "Branches" })
		.getByRole("button", { name: `Switch to ${name}` })
		.click();
}

/** The move prompt, whose title names the destination. */
const prompt = (page: Page, destination: string | RegExp) =>
	page.getByRole("dialog", { name: destination });

test("Commit and move: Commit in the prompt commits every change, then switches branch", async ({
	page,
	github,
	server,
}) => {
	await open(page);
	pushDraft(github);
	await typeAtStart(page, "% unfinished\n");
	writeFileSync(join(server.paper, "notes.tex"), "% my notes\n");
	await openPanel(page);
	await switchTo(page, "draft");

	const dialog = prompt(page, "Switch to branch draft");
	await expect(
		dialog.getByRole("list", { name: "Changed files" }),
	).toContainText("main.tex");
	await expect(
		dialog.getByRole("list", { name: "Changed files" }),
	).toContainText("notes.tex");
	const description = dialog.getByLabel("Describe your changes");
	await expect(description).toHaveValue("");
	await description.fill("Keep my notes");
	await dialog.getByRole("button", { name: "Commit", exact: true }).click();

	await expect(dialog).toBeHidden();
	await expect(topbar(page).getByText("on branch draft")).toBeVisible();
	expect(await editorText(page)).toContain("\\title{Draft Title}");
	expect(git(server.paper, "log", "-1", "--format=%s", "main")).toBe(
		"Keep my notes",
	);
	expect(
		git(server.paper, "show", "--name-only", "--format=", "main").split("\n"),
	).toEqual(["main.tex", "notes.tex"]);
	expect(git(server.paper, "status", "--porcelain")).toBe("");
});

test("Discard and move: Discard in the prompt shows the diff, discards after the confirm, then switches branch", async ({
	page,
	github,
	server,
}) => {
	await open(page);
	pushDraft(github);
	const main = git(server.paper, "rev-parse", "main");
	await typeAtStart(page, "% unfinished\n");
	await openPanel(page);
	await switchTo(page, "draft");

	const dialog = prompt(page, "Switch to branch draft");
	await dialog.getByRole("button", { name: "Discard…" }).click();
	const discard = page.getByRole("dialog", { name: /Discard/ });
	await expect(discard.locator(".diff-add")).toContainText("% unfinished");
	expect(git(server.paper, "branch", "--show-current")).toBe("main");
	await discard.getByRole("button", { name: "Discard these changes" }).click();

	await expect(dialog).toBeHidden();
	await expect(topbar(page).getByText("on branch draft")).toBeVisible();
	expect(await editorText(page)).toContain("\\title{Draft Title}");
	expect(git(server.paper, "rev-parse", "main")).toBe(main);
	expect(git(server.paper, "status", "--porcelain")).toBe("");
	expect(await editorText(page)).not.toContain("% unfinished");
});

/** The header text on a snapshot, where the branch name would be. */
const readOnly = (page: Page) =>
	topbar(page).getByRole("button", { name: "Read-only: earlier version" });
/** The dialog the header opens on a snapshot. */
const versionDialog = (page: Page) =>
	page.getByRole("dialog", { name: "This is an earlier version" });

/** Opens the header's dialog and chooses Return to `branch`. */
async function returnTo(page: Page, branch: string) {
	await readOnly(page).click();
	await versionDialog(page)
		.getByRole("button", { name: `Return to ${branch}` })
		.click();
}

/** Commits a later title, then views the first commit from the history. */
async function viewFirst(page: Page) {
	await open(page);
	const p = await openPanel(page);
	await retitle(page, "A Later Title");
	await commit(page, "Later title");
	await history(page)
		.getByRole("button", { name: /Initial manuscript/ })
		.click();
	await p.getByRole("button", { name: "View this version" }).click();
	await expect(readOnly(page)).toBeVisible();
	// There is no branch to merge into or from.
	await expect(p.getByRole("button", { name: "Merge…" })).toBeDisabled();
}

/** Types at the start of the open file and checks that nothing changed. */
async function typingIsRefused(page: Page, server: Server) {
	const disk = onDisk(server);
	await editor(page).click();
	await page.keyboard.press("Control+Home");
	await page.keyboard.type("% not allowed\n");
	expect(await editorText(page)).not.toContain("% not allowed");
	await expect(saveStatus(page)).toHaveText("Saved");
	expect(onDisk(server)).toBe(disk);
}

test("View an earlier version: the editor shows the files as they were, refuses edits, and the header reads Read-only: earlier version", async ({
	page,
	server,
}) => {
	await open(page);
	const p = await openPanel(page);
	await retitle(page, "A Later Title");
	await commit(page, "Later title");
	await expect(topbar(page).getByText("on branch main")).toBeVisible();
	await expect(readOnly(page)).toHaveCount(0);

	// Selecting an earlier commit offers to view it; the latest one does not.
	await expect(
		p.getByRole("button", { name: "View this version" }),
	).toHaveCount(0);
	await history(page)
		.getByRole("button", { name: /Initial manuscript/ })
		.click();
	await p.getByRole("button", { name: "View this version" }).click();
	await expect(readOnly(page)).toBeVisible();
	await expect(topbar(page).getByText(/on branch|at version/)).toHaveCount(0);
	await expect.poll(() => editorText(page)).toContain(TITLE);
	expect(git(server.paper, "branch", "--show-current")).toBe("");
	await typingIsRefused(page, server);
	// No banner or strip: the header is the only indicator.
	await expect(
		page.getByRole("region", { name: "Earlier version" }),
	).toHaveCount(0);
	await expect(page.locator(".banner")).toHaveCount(0);
});

test("Read-only reason: the header opens a dialog that names the version by date and subject, says why, and offers Return and Start a branch here", async ({
	page,
	server,
}) => {
	await viewFirst(page);
	const date = git(server.paper, "log", "-1", "--format=%aI", "HEAD");
	await readOnly(page).click();
	const dialog = versionDialog(page);
	await expect(dialog).toContainText("Initial manuscript");
	await expect(dialog.locator("time")).toHaveAttribute("datetime", date);
	await expect(dialog).toContainText("cannot be changed");
	for (const name of ["Return to main", "Start a branch here", "Close"])
		await expect(
			dialog.getByRole("button", { name, exact: true }),
		).toBeVisible();

	await dialog.getByRole("button", { name: "Close" }).click();
	await expect(dialog).toBeHidden();
	expect(git(server.paper, "branch", "--show-current")).toBe("");
});

test("Back to the branch: Return puts the clone on its branch again, and the editor accepts edits", async ({
	page,
	server,
}) => {
	await viewFirst(page);
	await returnTo(page, "main");
	await expect(versionDialog(page)).toBeHidden();
	await expect(topbar(page).getByText("on branch main")).toBeVisible();
	await expect(readOnly(page)).toHaveCount(0);
	expect(git(server.paper, "branch", "--show-current")).toBe("main");
	await expect.poll(() => editorText(page)).toContain("A Later Title");
	await typeAtStart(page, "% editable again\n");
	expect(onDisk(server)).toContain("% editable again");
});

test("Back to the branch: with uncommitted changes on a snapshot, Return shows the prompt without Commit, and Discard then returns", async ({
	page,
	server,
}) => {
	await viewFirst(page);
	writeFileSync(join(server.paper, "stray.tex"), "% made while detached\n");
	await returnTo(page, "main");
	const dialog = prompt(page, "Return to branch main");
	await expect(
		dialog.getByRole("list", { name: "Changed files" }),
	).toContainText("stray.tex");
	await expect(changesIn(dialog).locator(".diff-add")).toContainText(
		"% made while detached",
	);
	await expect(dialog.getByText(/^Since/)).toContainText(
		"Since the earlier version “Initial manuscript”, ",
	);
	await expect(
		dialog.getByRole("button", { name: "Commit", exact: true }),
	).toHaveCount(0);
	expect(git(server.paper, "branch", "--show-current")).toBe("");

	await dialog.getByRole("button", { name: "Discard…" }).click();
	await page
		.getByRole("dialog", { name: /Discard/ })
		.getByRole("button", { name: "Discard these changes" })
		.click();
	await expect(dialog).toBeHidden();
	await expect(topbar(page).getByText("on branch main")).toBeVisible();
	expect(git(server.paper, "branch", "--show-current")).toBe("main");
	expect(git(server.paper, "status", "--porcelain")).toBe("");
});

test("Refused text on a snapshot: Return goes ahead, and the refused text stays shown for copying, saved nowhere", async ({
	page,
	server,
}) => {
	await open(page);
	await openPanel(page);
	await retitle(page, "A Later Title");
	await commit(page, "Later title");
	const later = onDisk(server);
	// The clone becomes a snapshot before the autosave, as from another window.
	await editor(page).click();
	await page.keyboard.press("Control+Home");
	await page.keyboard.type("% typed as it moved\n");
	git(server.paper, "switch", "--quiet", "--detach", "HEAD~1");
	const first = onDisk(server);
	const refused = page
		.getByRole("alert")
		.filter({ hasText: "earlier version" });
	await expect(refused.getByLabel("Your unsaved text")).toHaveValue(
		/^% typed as it moved\n/,
	);
	await expect(readOnly(page)).toBeVisible();

	await returnTo(page, "main");
	await expect(versionDialog(page)).toBeHidden();
	await expect(topbar(page).getByText("on branch main")).toBeVisible();
	expect(git(server.paper, "branch", "--show-current")).toBe("main");
	await expect(refused.getByLabel("Your unsaved text")).toHaveValue(
		/^% typed as it moved\n/,
	);
	// Saved nowhere: not on the snapshot, not on the branch, even after more typing.
	expect(first).not.toContain("% typed as it moved");
	await page.keyboard.type("x");
	await page.waitForTimeout(1500);
	expect(onDisk(server)).toBe(later);
	expect(git(server.paper, "status", "--porcelain")).toBe("");

	await refused.getByRole("button", { name: "Reload" }).click();
	await expect(refused).toBeHidden();
	await expect
		.poll(() => editorText(page))
		.not.toContain("% typed as it moved");
	await typeAtStart(page, "% editable again\n");
	expect(onDisk(server)).toContain("% editable again");
});

test("Branch from an earlier version: Start a branch here asks for a name, the branch starts at that commit, and the editor accepts edits", async ({
	page,
	server,
}) => {
	await viewFirst(page);
	const first = git(server.paper, "rev-parse", "HEAD");
	await readOnly(page).click();
	const dialog = versionDialog(page);
	await dialog.getByRole("button", { name: "Start a branch here" }).click();
	await dialog.getByLabel("Branch name").fill("from-first");
	await dialog.getByRole("button", { name: "Create branch" }).click();
	await expect(dialog).toBeHidden();
	await expect(topbar(page).getByText("on branch from-first")).toBeVisible();
	expect(git(server.paper, "rev-parse", "HEAD")).toBe(first);
	await typeAtStart(page, "% on the new branch\n");
	expect(onDisk(server)).toContain("% on the new branch");
});

test("Switch from the history, Only a branch's latest commit offers a switch: an earlier commit of notes offers only View this version, its tip offers Switch to notes before it, and switching is a move that ends on notes with the editor accepting edits", async ({
	page,
	server,
}) => {
	await open(page);
	const dir = server.paper;
	git(dir, "switch", "--quiet", "-c", "notes");
	commitFile(dir, "First note", "notes.tex", "% first\n");
	const notes = commitFile(dir, "Second note", "later.tex", "% later\n");
	git(dir, "switch", "--quiet", "main");
	const p = await openPanel(page);
	await history(page)
		.getByRole("button", { name: /First note/ })
		.click();
	await expect(
		p.getByRole("button", { name: "View this version" }),
	).toBeVisible();
	await expect(p.getByRole("button", { name: /^Switch to/ })).toHaveCount(0);

	await history(page)
		.getByRole("button", { name: /Second note/ })
		.click();
	await expect(p.locator(".commit-view button")).toHaveText([
		"Switch to notes",
		"View this version",
	]);
	await typeAtStart(page, "% unfinished\n");
	await p.getByRole("button", { name: "Switch to notes" }).click();
	const dialog = prompt(page, "Switch to branch notes");
	await dialog.getByLabel("Describe your changes").fill("Unfinished");
	await dialog.getByRole("button", { name: "Commit", exact: true }).click();
	await expect(dialog).toBeHidden();
	await expect(topbar(page).getByText("on branch notes")).toBeVisible();
	expect(git(dir, "rev-parse", "HEAD")).toBe(notes);
	expect(git(dir, "log", "-1", "--format=%s", "main")).toBe("Unfinished");
	await typeAtStart(page, "% on notes\n");
	expect(onDisk(server)).toContain("% on notes");
});

test("Switch from a snapshot: the dialog on a branch's latest commit offers Switch to it beside Return, leaving out the branch Return names, and Switch to notes ends on notes with the editor accepting edits", async ({
	page,
	server,
}) => {
	await open(page);
	const dir = server.paper;
	git(dir, "switch", "--quiet", "-c", "notes");
	const notes = commitFile(dir, "My notes", "notes.tex", "% my notes\n");
	git(dir, "switch", "--quiet", "main");
	const main = commitFile(dir, "Main edit", "two.tex", "% two\n");
	git(dir, "branch", "also");
	const p = await openPanel(page);
	const view = async (subject: string, sha: string) => {
		await history(page)
			.getByRole("button", { name: new RegExp(subject) })
			.click();
		await p.getByRole("button", { name: "View this version" }).click();
		await expect.poll(() => git(dir, "rev-parse", "HEAD")).toBe(sha);
		await expect(readOnly(page)).toBeVisible();
	};
	const dialog = versionDialog(page);
	const buttons = dialog.locator(".row button");
	// From one snapshot to another the header reads the same, so a click can
	// come before the page notices the move, which then closes the dialog.
	const openDialog = (subject: string) =>
		expect(async () => {
			if (!(await dialog.isVisible()))
				await readOnly(page).click({ timeout: 1000 });
			await expect(dialog).toContainText(`“${subject}”`, { timeout: 1000 });
		}).toPass({ timeout: 15_000 });

	// Main's tip, viewed from a snapshot: Return already names main.
	await view("Initial manuscript", git(dir, "rev-parse", "main~1"));
	await view("Main edit", main);
	await openDialog("Main edit");
	await expect(buttons).toHaveText([
		"Return to main",
		"Switch to also",
		"Start a branch here",
		"Close",
	]);
	await dialog.getByRole("button", { name: "Close" }).click();

	await view("My notes", notes);
	await openDialog("My notes");
	await expect(buttons).toHaveText([
		"Return to main",
		"Switch to notes",
		"Start a branch here",
		"Close",
	]);
	await dialog.getByRole("button", { name: "Switch to notes" }).click();
	await expect(dialog).toBeHidden();
	await expect(topbar(page).getByText("on branch notes")).toBeVisible();
	expect(git(dir, "branch", "--show-current")).toBe("notes");
	await typeAtStart(page, "% on notes\n");
	expect(onDisk(server)).toContain("% on notes");
});

test("Switch to a branch only on GitHub: the tip of GitHub's draft offers Switch to draft, which makes a local draft that tracks it, and the editor accepts edits", async ({
	page,
	github,
	server,
}) => {
	await open(page);
	pushDraft(github);
	const p = await openPanel(page);
	await expect(history(page)).toContainText("Draft title");
	await history(page)
		.getByRole("button", { name: /Draft title/ })
		.click();
	await p.getByRole("button", { name: "Switch to draft" }).click();
	await expect(topbar(page).getByText("on branch draft")).toBeVisible();
	expect(
		git(server.paper, "rev-parse", "--abbrev-ref", "draft@{upstream}"),
	).toBe("origin/draft");
	await expect.poll(() => editorText(page)).toContain("\\title{Draft Title}");
	await typeAtStart(page, "% on draft\n");
	expect(onDisk(server)).toContain("% on draft");
});

test("Branch age does not lock editing: an old branch, and a branch Get latest advanced, stay editable", async ({
	page,
	github,
	server,
}) => {
	await open(page);
	// "old" holds only the first commit, older than and behind main.
	git(server.paper, "branch", "old");
	const p = await openPanel(page);
	await retitle(page, "A Later Title");
	await commit(page, "Later title");
	await switchTo(page, "old");
	await expect(topbar(page).getByText("on branch old")).toBeVisible();
	await expect(readOnly(page)).toHaveCount(0);
	await typeAtStart(page, "% on an old branch\n");
	expect(onDisk(server)).toContain("% on an old branch");
	await commit(page, "Old branch note");

	await switchTo(page, "main");
	await expect(topbar(page).getByText("on branch main")).toBeVisible();
	await p.getByRole("button", { name: "Send", exact: true }).click();
	await expect(p.getByRole("status")).toContainText("Sent");
	const other = coauthor(github);
	other.push("Their reference", "Small steps", "Smaller steps", "refs.bib");
	other.remove();
	await p.getByRole("button", { name: "Get latest" }).click();
	await expect(p.getByRole("status")).toContainText("up to date");
	await expect(readOnly(page)).toHaveCount(0);
	await typeAtStart(page, "% after Get latest\n");
	expect(onDisk(server)).toContain("% after Get latest");
});

test("Encoding read-only reason: a file that is not UTF-8 says so beside its name and offers no branch", async ({
	page,
	server,
}) => {
	await open(page);
	writeFileSync(
		join(server.paper, "latin1.tex"),
		Buffer.from("Caf\xe9 au lait\n", "latin1"),
	);
	await openFromTree(page, "latin1.tex");
	await expect(openFileName(page)).toHaveText("latin1.tex");
	await expect(saveStatus(page)).toContainText("not UTF-8");
	const pane = page.getByRole("region", { name: "Editor" });
	await expect(pane.getByRole("button", { name: /branch/i })).toHaveCount(0);
	await expect(readOnly(page)).toHaveCount(0);
	await expect(topbar(page).getByText("on branch main")).toBeVisible();
});

test("PDF from another version: a snapshot builds, and after Return in the header dialog that PDF is out of date", async ({
	page,
	server,
}) => {
	test.setTimeout(120_000);
	await viewFirst(page);
	await expect.poll(() => editorText(page)).toContain(TITLE);

	// The snapshot builds.
	await page.getByRole("button", { name: "Build PDF" }).click();
	await expect(page.locator('[data-page="1"] canvas')).toHaveCount(1, {
		timeout: 60_000,
	});
	await expect(page.getByText("The PDF is out of date")).toHaveCount(0);

	// Back on the branch, that PDF is out of date and the editor takes edits.
	await returnTo(page, "main");
	await expect(readOnly(page)).toHaveCount(0);
	await expect(topbar(page).getByText("on branch main")).toBeVisible();
	await expect.poll(() => editorText(page)).toContain("A Later Title");
	await expect(page.getByText("The PDF is out of date")).toBeVisible();
	await typeAtStart(page, "% editable again\n");
	expect(onDisk(server)).toContain("% editable again");
});

/** Commits a later title, leaves an uncommitted edit, and chooses View
 * this version on the first commit. */
async function viewWithChanges(page: Page) {
	await open(page);
	const p = await openPanel(page);
	await retitle(page, "A Later Title");
	await commit(page, "Later title");
	await typeAtStart(page, "% unfinished\n");
	await history(page)
		.getByRole("button", { name: /Initial manuscript/ })
		.click();
	await p.getByRole("button", { name: "View this version" }).click();
}

test("View with uncommitted changes: the prompt lists them, and the checkout stays until Commit succeeds", async ({
	page,
	server,
}) => {
	await viewWithChanges(page);
	const head = git(server.paper, "rev-parse", "HEAD");
	const dialog = prompt(page, /View the version/);
	await expect(dialog).toContainText("Initial manuscript");
	await expect(
		dialog.getByRole("list", { name: "Changed files" }).getByRole("listitem"),
	).toHaveText([/main\.tex/]);
	for (const name of ["Commit", "Discard…", "Cancel"])
		await expect(
			dialog.getByRole("button", { name, exact: true }),
		).toBeVisible();

	// A description is required; without one nothing happens.
	await dialog.getByRole("button", { name: "Commit", exact: true }).click();
	await expect(dialog).toBeVisible();
	expect(git(server.paper, "branch", "--show-current")).toBe("main");
	expect(git(server.paper, "rev-parse", "HEAD")).toBe(head);
	await expect(readOnly(page)).toHaveCount(0);

	await dialog.getByLabel("Describe your changes").fill("Unfinished note");
	await dialog.getByRole("button", { name: "Commit", exact: true }).click();
	await expect(dialog).toBeHidden();
	await expect(readOnly(page)).toBeVisible();
	expect(git(server.paper, "branch", "--show-current")).toBe("");
	expect(git(server.paper, "log", "-1", "--format=%s", "main")).toBe(
		"Unfinished note",
	);
});

/** Commits on main in the clone, as a co-author two days ago, then gives the
 * branch "draft" a newer commit, which the history lists first. */
function draftNewerThanMain(server: Server) {
	const twoDaysAgo = new Date(Date.now() - 49 * 3_600_000).toISOString();
	git(
		server.paper,
		...["commit", "--quiet", "--allow-empty", `--date=${twoDaysAgo}`],
		...["-m", "Tighten the abstract"],
	);
	const newer = git(
		server.paper,
		...["commit-tree", "main^{tree}", "-p", "main", "-m", "Newer on draft"],
	);
	git(server.paper, "branch", "draft", newer);
}

/** The part of the move prompt that shows what changed. */
const changesIn = (dialog: Locator) =>
	dialog.getByRole("region", { name: "Uncommitted changes" });

test("See the changes in the prompt: the diff marks the changed words, and a line names the current branch's last commit, not another branch's newer one", async ({
	page,
	server,
}) => {
	await open(page);
	draftNewerThanMain(server);
	writeFileSync(
		join(server.paper, "main.tex"),
		onDisk(server).replace("Shape Early Visual", "Shape Late Visual"),
	);
	await openPanel(page);
	await switchTo(page, "draft");

	const dialog = prompt(page, "Switch to branch draft");
	await expect(changesIn(dialog).locator(".diff-delete mark")).toHaveText([
		"Early",
	]);
	await expect(changesIn(dialog).locator(".diff-add mark")).toHaveText([
		"Late",
	]);
	await expect(dialog.getByText(/^Since/)).toHaveText(
		"Since the last commit on main, “Tighten the abstract”, 2 days ago.",
	);
	// In a tall window, a short diff leaves no empty space below the buttons.
	await page.setViewportSize({ width: 1280, height: 1000 });
	const bottom = async (l: Locator) => {
		const box = await l.boundingBox();
		if (!box) throw new Error("the prompt is not laid out");
		return box.y + box.height;
	};
	const cancel = dialog.getByRole("button", { name: "Cancel" });
	expect((await bottom(dialog)) - (await bottom(cancel))).toBeLessThan(40);
});

for (const [device, width, height] of [
	["laptop", 1280, 800],
	["phone", 390, 844],
] as const)
	test(`See the changes in the prompt: with many files and a long diff, only the changes scroll, and the description and buttons stay in view on a ${device}`, async ({
		page,
		server,
	}) => {
		await open(page);
		git(server.paper, "branch", "draft");
		for (let i = 10; i < 50; i++)
			writeFileSync(
				join(server.paper, `note-${i}.tex`),
				"% a note\n".repeat(9),
			);
		await openPanel(page);
		await switchTo(page, "draft");
		await page.setViewportSize({ width, height });

		const dialog = prompt(page, "Switch to branch draft");
		const last = changesIn(dialog).locator(".diff-file").last();
		await expect(last).toContainText("note-49.tex");
		const inView = async () => {
			for (const control of [
				dialog.getByRole("heading", { name: "Switch to branch draft" }),
				dialog.getByText(/^Since/),
				dialog.getByLabel("Describe your changes"),
				...["Commit", "Discard…", "Cancel"].map((name) =>
					dialog.getByRole("button", { name, exact: true }),
				),
			])
				await expect(control).toBeInViewport({ ratio: 1 });
		};
		await expect(last).not.toBeInViewport();
		await inView();
		await last.locator("tr").last().scrollIntoViewIfNeeded();
		await expect(last.locator("tr").last()).toBeInViewport();
		await inView();
	});

test("Changes cannot be loaded: the prompt says so for the diff, leaves out the last commit, and Commit still completes the move", async ({
	page,
	server,
}) => {
	await open(page);
	git(server.paper, "branch", "draft");
	await typeAtStart(page, "% unfinished\n");
	await openPanel(page);
	for (const url of ["**/git/diff", "**/git/commits/*"])
		await page.route(url, (route) =>
			route.fulfill({
				status: 500,
				json: { error: { code: "git_failed", message: "Git broke" } },
			}),
		);
	await switchTo(page, "draft");

	const dialog = prompt(page, "Switch to branch draft");
	await expect(changesIn(dialog).getByRole("alert")).toContainText(
		"The changes could not be loaded.",
	);
	await expect(
		dialog.getByRole("list", { name: "Changed files" }),
	).toContainText("main.tex");
	await expect(dialog.getByText(/^Since/)).toHaveCount(0);
	await dialog.getByLabel("Describe your changes").fill("Unfinished note");
	await dialog.getByRole("button", { name: "Commit", exact: true }).click();
	await expect(dialog).toBeHidden();
	expect(git(server.paper, "branch", "--show-current")).toBe("draft");
	expect(git(server.paper, "log", "-1", "--format=%s", "main")).toBe(
		"Unfinished note",
	);
});

test("Before the first commit: the prompt shows the changes and names no last commit", async ({
	page,
	server,
}) => {
	await open(page);
	const text = onDisk(server);
	git(server.paper, "switch", "--quiet", "--orphan", "fresh");
	writeFileSync(join(server.paper, "main.tex"), text);
	await page.reload();
	await expect(editor(page)).toBeVisible();
	await openPanel(page);
	await switchTo(page, "main");

	const dialog = prompt(page, "Switch to branch main");
	await expect(changesIn(dialog).locator(".diff-add").first()).toBeVisible();
	await expect(dialog.getByText(/^Since/)).toHaveCount(0);
});

test("Cancel: nothing is committed, discarded, or moved", async ({
	page,
	server,
}) => {
	await viewWithChanges(page);
	const head = git(server.paper, "rev-parse", "HEAD");
	const dialog = prompt(page, /View the version/);
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect(dialog).toBeHidden();
	expect(git(server.paper, "branch", "--show-current")).toBe("main");
	expect(git(server.paper, "rev-parse", "HEAD")).toBe(head);
	expect(git(server.paper, "status", "--porcelain")).toBe("M main.tex");
	expect(onDisk(server)).toMatch(/^% unfinished\n/);
	await expect(readOnly(page)).toHaveCount(0);
});

test("Get latest with uncommitted changes: the prompt shows, and the merge waits for the confirmed discard", async ({
	page,
	github,
	server,
}) => {
	await open(page);
	const other = coauthor(github);
	const theirs = other.push(
		"Their reference",
		"Small steps",
		"Smaller steps",
		"refs.bib",
	);
	other.remove();
	const head = git(server.paper, "rev-parse", "HEAD");
	await typeAtStart(page, "% unfinished\n");
	const p = await openPanel(page);
	await p.getByRole("button", { name: "Get latest" }).click();

	const dialog = prompt(page, "Get latest for branch main");
	await expect(
		dialog.getByRole("list", { name: "Changed files" }),
	).toContainText("main.tex");
	expect(git(server.paper, "rev-parse", "HEAD")).toBe(head);
	expect(onDisk(server, "refs.bib")).toContain("Small steps");

	await dialog.getByRole("button", { name: "Discard…" }).click();
	await page
		.getByRole("dialog", { name: /Discard/ })
		.getByRole("button", { name: "Discard these changes" })
		.click();
	await expect(dialog).toBeHidden();
	await expect(p.getByRole("status")).toContainText("up to date");
	expect(git(server.paper, "rev-parse", "HEAD")).toBe(theirs);
	expect(onDisk(server, "refs.bib")).toContain("Smaller steps");
	expect(onDisk(server)).not.toContain("% unfinished");
});

test("Move fails after a commit: the prompt says the work was committed and Get latest did not happen, and does not retry", async ({
	page,
	github,
	server,
}) => {
	await open(page);
	await typeAtStart(page, "% unfinished\n");
	const p = await openPanel(page);
	let pulls = 0;
	page.on("request", (r) => {
		if (r.method() === "POST" && r.url().endsWith("/git/pull")) pulls++;
	});
	await p.getByRole("button", { name: "Get latest" }).click();
	const dialog = prompt(page, "Get latest for branch main");
	await expect(dialog).toBeVisible();

	// GitHub goes away between the prompt and the commit.
	renameSync(bare(github), `${bare(github)}.away`);
	await dialog.getByLabel("Describe your changes").fill("Unfinished note");
	await dialog.getByRole("button", { name: "Commit", exact: true }).click();
	await expect(dialog.getByRole("alert")).toContainText("committed");
	await expect(dialog.getByRole("alert")).toContainText("did not happen");
	await expect(dialog.getByRole("alert")).toContainText(
		"Could not reach GitHub",
	);
	expect(git(server.paper, "branch", "--show-current")).toBe("main");
	expect(git(server.paper, "log", "-1", "--format=%s")).toBe("Unfinished note");
	expect(git(server.paper, "status", "--porcelain")).toBe("");
	await page.waitForTimeout(500);
	expect(pulls).toBe(2);

	await dialog.getByRole("button", { name: "Close" }).click();
	await expect(dialog).toBeHidden();
	expect(pulls).toBe(2);
});

test("Unfinished merge: a move is refused without a prompt until the merge is finished or undone", async ({
	page,
	github,
	server,
}) => {
	await conflictBanner(page, github);
	const head = git(server.paper, "rev-parse", "HEAD");
	const p = panel(page);
	await history(page)
		.getByRole("button", { name: /Initial manuscript/ })
		.click();
	await p.getByRole("button", { name: "View this version" }).click();
	await expect(
		p.getByRole("alert").filter({ hasText: "Finish or undo the merge first" }),
	).toBeVisible();
	await expect(page.getByRole("dialog")).toHaveCount(0);
	expect(git(server.paper, "branch", "--show-current")).toBe("main");
	expect(git(server.paper, "rev-parse", "HEAD")).toBe(head);
	git(server.paper, "rev-parse", "MERGE_HEAD");
	expect(onDisk(server)).toContain("<<<<<<<");
});

test("Commit link after newer pushes: the commit opens as a read-only snapshot, the header explains why and offers the way to edit, and a branch from it can be committed", async ({
	page,
	github,
	server,
}) => {
	// The author shares the tip of main, then pushes again to main.
	const first = git(bare(github), "rev-parse", "main");
	const other = coauthor(github);
	other.push("Later", TITLE, "\\title{Later}");
	other.remove();

	await open(page, `${PAPER.url}/commit/${first}`);
	await expect(readOnly(page)).toBeVisible();
	await typingIsRefused(page, server);

	await readOnly(page).click();
	const dialog = versionDialog(page);
	await expect(dialog).toContainText("Initial manuscript");
	await expect(dialog).toContainText("cannot be changed");
	await expect(
		dialog.getByRole("button", { name: "Return to main" }),
	).toBeVisible();
	await dialog.getByRole("button", { name: "Start a branch here" }).click();
	await dialog.getByLabel("Branch name").fill("from-snapshot");
	await dialog.getByRole("button", { name: "Create branch" }).click();
	await expect(topbar(page).getByText("on branch from-snapshot")).toBeVisible();
	await expect(readOnly(page)).toHaveCount(0);
	expect(git(server.paper, "rev-parse", "HEAD")).toBe(first);

	await typeAtStart(page, "% on a branch from the snapshot\n");
	await openPanel(page);
	await commit(page, "Note on the snapshot");
	expect(git(server.paper, "log", "-1", "--format=%s", "from-snapshot")).toBe(
		"Note on the snapshot",
	);
});

test("Leave with pending text: going Home saves the text on its branch first", async ({
	page,
	server,
}) => {
	await open(page);
	await editor(page).click();
	await page.keyboard.press("Control+Home");
	await page.keyboard.type("% typed just before leaving\n");
	// Well inside the 1 s autosave delay.
	await topbar(page).getByRole("link", { name: "Revisions" }).click();
	await expect(page.getByLabel("GitHub link")).toBeVisible();
	expect(onDisk(server)).toMatch(/^% typed just before leaving\n/);
	expect(git(server.paper, "branch", "--show-current")).toBe("main");
});

test.describe("slow switch", () => {
	// The server's git sleeps 2 s before every switch.
	const shim = mkdtempSync(join(tmpdir(), "revisions-slow-git-"));
	const real = execFileSync("sh", ["-c", "command -v git"], {
		encoding: "utf8",
	}).trim();
	writeFileSync(
		join(shim, "git"),
		`#!/bin/sh\n[ "$1" = switch ] && sleep 2\nexec '${real}' "$@"\n`,
		{ mode: 0o755 },
	);
	test.use({ serverEnv: { PATH: `${shim}:${process.env.PATH}` } });
	test.afterAll(() => rmSync(shim, { recursive: true, force: true }));

	test("Escape while working: the Branches dialog stays open until its switch finishes", async ({
		page,
		server,
	}) => {
		await open(page);
		git(server.paper, "branch", "draft");
		const p = await openPanel(page);
		await p.getByRole("button", { name: "Branch…" }).click();
		const dialog = page.getByRole("dialog", { name: "Branches" });
		const draft = dialog.getByRole("button", { name: "Switch to draft" });
		await draft.click();
		await expect(draft).toBeDisabled();

		// Twice: Chrome may close a dialog on a repeated Escape even after refusing one.
		await page.keyboard.press("Escape");
		await page.keyboard.press("Escape");
		await page.waitForTimeout(300);
		await expect(dialog).toBeVisible();
		expect(git(server.paper, "branch", "--show-current")).toBe("main");

		await expect(dialog).toBeHidden({ timeout: 10_000 });
		await expect(topbar(page).getByText("on branch draft")).toBeVisible();
		expect(git(server.paper, "branch", "--show-current")).toBe("draft");
	});
});

const refsOf = (dir: string) =>
	git(dir, "for-each-ref", "--format=%(objectname) %(refname)");
const hasBranch = (dir: string, name: string) =>
	git(dir, "branch", "--list", name) !== "";

/** Adds an empty commit on branch `name` of `dir` without checking it out. */
function commitOn(dir: string, name: string, subject: string) {
	const tip = git(dir, "rev-parse", name);
	const next = git(
		dir,
		"commit-tree",
		"-p",
		tip,
		"-m",
		subject,
		`${tip}^{tree}`,
	);
	git(dir, "update-ref", `refs/heads/${name}`, next);
	return next;
}

/**
 * On the page's clone: commits a new file on a new branch `name`, sends it,
 * and opens a pull request for it through the fake. Leaves the clone on that
 * branch and returns the pull request's number.
 */
async function propose(server: Server, github: Fake, name: string) {
	git(server.paper, "switch", "--quiet", "-c", name);
	writeFileSync(join(server.paper, `${name}.tex`), `% on ${name}\n`);
	git(server.paper, "add", "-A");
	git(server.paper, "commit", "--quiet", "-m", `Work on ${name}`);
	git(server.paper, "push", "--quiet", "-u", "origin", name);
	const res = await fetch(`${github.apiUrl}/repos/ada/paper/pulls`, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${github.token}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify({
			title: `Work on ${name}`,
			head: name,
			base: "main",
		}),
	});
	expect(res.status).toBe(201);
	return ((await res.json()) as { number: number }).number;
}

/** The author squash-merges the pull request for `name` and deletes its branch on GitHub. */
function squashMerge(github: Fake, name: string) {
	const author = coauthor(github);
	author.git("merge", "--quiet", "--squash", `origin/${name}`);
	author.git("commit", "--quiet", "-m", `Squashed ${name}`);
	author.git("push", "--quiet", "origin", "main");
	author.git("push", "--quiet", "origin", "--delete", name);
	author.remove();
}

/** Opens the deletion confirmation for `name` from the Branches dialog. */
async function previewDeletion(page: Page, name: string) {
	await panel(page).getByRole("button", { name: "Branch…" }).click();
	await page
		.getByRole("dialog", { name: "Branches" })
		.getByRole("button", { name: `Delete ${name}…` })
		.click();
	return page.getByRole("dialog", { name: `Delete branch ${name}?` });
}

const finished = (page: Page) =>
	panel(page).getByRole("list", { name: "Finished branches" });

test("Delete a branch with unique commits", async ({
	page,
	github,
	server,
}) => {
	await open(page);
	git(server.paper, "branch", "side");
	commitOn(server.paper, "side", "A note only on side");
	const before = refsOf(bare(github));
	await openPanel(page);

	const dialog = await previewDeletion(page, "side");
	const lost = dialog.getByRole("list", { name: "Commits that will be lost" });
	await expect(lost).toContainText("A note only on side");
	await expect(dialog).toContainText("lost from this computer");
	await expect(dialog).toContainText("GitHub is not changed");
	expect(hasBranch(server.paper, "side")).toBe(true);
	await dialog.getByRole("button", { name: "Delete branch" }).click();

	await expect(dialog).toBeHidden();
	await expect(panel(page).getByRole("status")).toContainText(
		"Branch side was deleted from this computer",
	);
	expect(hasBranch(server.paper, "side")).toBe(false);
	expect(hasBranch(server.paper, "main")).toBe(true);
	expect(refsOf(bare(github))).toBe(before);
});

test("Delete a squash-merged branch", async ({ page, github, server }) => {
	await open(page);
	await propose(server, github, "feature");
	git(server.paper, "switch", "--quiet", "main");
	squashMerge(github, "feature");
	await openPanel(page);
	// The check on opening the panel brings the pull request's reference.
	await expect(finished(page)).toContainText("feature");

	const dialog = await previewDeletion(page, "feature");
	await expect(dialog).toContainText(
		"Every commit on feature is kept elsewhere",
	);
	await expect(
		dialog.getByRole("list", { name: "Commits that will be lost" }),
	).toHaveCount(0);
	await dialog.getByRole("button", { name: "Delete branch" }).click();
	await expect(dialog).toBeHidden();
	expect(hasBranch(server.paper, "feature")).toBe(false);
});

test("Changed deletion preview", async ({ page, server }) => {
	await open(page);
	git(server.paper, "branch", "side");
	commitOn(server.paper, "side", "First note");
	await openPanel(page);
	const dialog = await previewDeletion(page, "side");
	const lost = dialog.getByRole("list", { name: "Commits that will be lost" });
	await expect(lost.getByRole("listitem")).toHaveCount(1);

	const late = commitOn(server.paper, "side", "A late note");
	await dialog.getByRole("button", { name: "Delete branch" }).click();
	await expect(dialog.getByRole("alert")).toContainText("nothing was deleted");
	await expect(lost.getByRole("listitem")).toHaveCount(2);
	await expect(lost).toContainText("A late note");
	expect(git(server.paper, "rev-parse", "side")).toBe(late);
});

test("Finished after a squash merge", async ({ page, github, server }) => {
	await open(page);
	const number = await propose(server, github, "feature");
	git(server.paper, "switch", "--quiet", "main");
	squashMerge(github, "feature");
	const before = refsOf(bare(github));

	await openPanel(page);
	const item = finished(page)
		.getByRole("listitem")
		.filter({ hasText: "feature" });
	await expect(item).toContainText("kept on GitHub");
	await expect(item).toContainText(
		`kept on GitHub, in pull request #${number}`,
	);
	// Listed, not removed: removal waits for the click.
	await page.waitForTimeout(500);
	expect(hasBranch(server.paper, "feature")).toBe(true);

	await item.getByRole("button", { name: "Remove branch feature" }).click();
	await expect(finished(page)).toHaveCount(0);
	expect(hasBranch(server.paper, "feature")).toBe(false);
	expect(refsOf(bare(github))).toBe(before);
});

test("Unsent work keeps a branch", async ({ page, github, server }) => {
	await open(page);
	await propose(server, github, "feature");
	git(server.paper, "switch", "--quiet", "main");
	await propose(server, github, "done");
	git(server.paper, "switch", "--quiet", "main");
	squashMerge(github, "feature");
	squashMerge(github, "done");
	commitOn(server.paper, "feature", "Never sent");

	await openPanel(page);
	// After the check, the branch with nothing unsent is listed; feature is not.
	await expect(finished(page).getByRole("listitem")).toHaveCount(1);
	await expect(finished(page)).toContainText("done");
	await expect(finished(page)).not.toContainText("feature");
	expect(hasBranch(server.paper, "feature")).toBe(true);
});

test("Finished current branch", async ({ page, github, server }) => {
	await open(page);
	await propose(server, github, "feature");
	squashMerge(github, "feature");
	await expect(topbar(page).getByText("on branch feature")).toBeVisible();

	await openPanel(page);
	const item = finished(page)
		.getByRole("listitem")
		.filter({ hasText: "feature" });
	await item.getByRole("button", { name: "Remove branch feature" }).click();
	await expect(topbar(page).getByText("on branch main")).toBeVisible();
	await expect(panel(page).getByRole("status")).toContainText(
		"You are now on branch main",
	);
	expect(git(server.paper, "branch", "--show-current")).toBe("main");
	expect(hasBranch(server.paper, "feature")).toBe(false);
});

test.describe("local-only project", () => {
	// Commits in a local-only project take Git's own identity, never GitHub's.
	const gitconfig = join(
		mkdtempSync(join(tmpdir(), "revisions-git-")),
		"config",
	);
	writeFileSync(
		gitconfig,
		"[user]\n\tname = Ada Example\n\temail = ada@example.com\n",
	);
	test.use({ serverEnv: { GIT_CONFIG_GLOBAL: gitconfig } });

	/** Links a copy whose origin is the "GitHub" repository's folder, which is
	 * not GitHub, and returns the copy. */
	async function openLocal(page: Page, github: Fake): Promise<string> {
		const dir = join(mkdtempSync(join(tmpdir(), "revisions-local-")), "thesis");
		git(tmpdir(), "clone", "--quiet", bare(github), dir);
		await page.goto("/");
		await page.getByLabel("Folder on this computer").fill(dir);
		await page.getByRole("button", { name: "Link" }).click();
		await expect(editor(page)).toBeVisible({ timeout: 15_000 });
		return dir;
	}

	test("Nothing reaches the network: no Send, Get latest, Pull request…, or Force-push…, the panel says Revisions doesn't send or receive, and nothing is checked on focus or after 5 minutes", async ({
		page,
		github,
	}) => {
		const fetches = countFetches(page);
		await page.clock.install();
		const dir = await openLocal(page, github);
		const before = git(dir, "rev-parse", "origin/main");
		const p = await openPanel(page);
		await expect(
			p.getByText(
				"Local only: Revisions doesn't send or receive changes for this project. Push and pull with Git.",
			),
		).toBeVisible();
		for (const name of [/Get latest/, /^Send/, "Pull request…", "Force-push…"])
			await expect(p.getByRole("button", { name })).toHaveCount(0);
		// Merging branches happens on this computer alone.
		await expect(p.getByRole("button", { name: "Merge…" })).toBeEnabled();
		await expect(p.getByText(/Checked GitHub|write access/)).toHaveCount(0);

		const other = coauthor(github);
		other.push("Retitle", TITLE, "\\title{Their New Title}");
		other.remove();
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await page.clock.fastForward("05:00");
		await page.waitForTimeout(1000);
		expect(fetches.sent).toBe(0);
		expect(git(dir, "rev-parse", "origin/main")).toBe(before);
		await expect(chip(page)).toHaveCount(0);
		await expect(
			page.getByRole("complementary", { name: "GitHub connection" }),
		).toHaveCount(0);
	});

	test("Commits not pushed: two commits show ↑2, with a tooltip saying they are not pushed to origin, until a push outside Revisions", async ({
		page,
		github,
	}) => {
		const dir = await openLocal(page, github);
		await openPanel(page);
		await typeAtStart(page, "% one\n");
		await commit(page, "One");
		await typeAtStart(page, "% two\n");
		await commit(page, "Two");
		await expect(chip(page)).toHaveText("↑2");
		await expect(chip(page)).toHaveAttribute(
			"title",
			"2 commits not pushed to origin",
		);
		await expect(changesButton(page)).toHaveAccessibleName(
			"Changes & history: 2 commits not pushed to origin",
		);

		git(dir, "push", "--quiet", "origin", "main");
		await expect(chip(page)).toHaveCount(0);
	});
});
