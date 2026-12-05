import { execFileSync } from "node:child_process";
import {
	appendFileSync,
	existsSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import {
	approvePreamble,
	confirmAuthor,
	expect,
	openPaper,
	type Server,
	showSource,
	test,
} from "./fixtures";

const editor = (page: Page) => page.getByRole("textbox", { name: "Source" });
/** The words underlined as misspelled, as screen readers find them. */
const underlined = (page: Page) =>
	editor(page).locator('[aria-invalid="spelling"]');
/** The count over the editor's bottom-right corner. */
const count = (page: Page) =>
	page.getByRole("button", { name: /spelling mistake/ });

/** Opens the paper with `body` as the whole document of main.tex, and waits
 * for the dictionary. */
async function openWith(page: Page, server: Server, body: string) {
	await openPaper(page);
	writeFileSync(
		join(server.paper, "main.tex"),
		`\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`,
	);
	// The manuscript's abstract goes once the editor loads the new text.
	await expect(editor(page)).not.toContainText("Small eye movements");
	await expect(count(page)).toBeVisible({ timeout: 10_000 });
}

/** Opens the spelling menu of the first underlined `word` with a right-click. */
async function menuOf(page: Page, word: string) {
	await underlined(page)
		.filter({ hasText: word })
		.first()
		.click({ button: "right" });
	const menu = page.getByRole("menu", { name: "Spelling" });
	await expect(menu).toBeVisible();
	return menu;
}

const onDisk = (server: Server, path = "main.tex") =>
	readFileSync(join(server.paper, path), "utf8");

const git = (dir: string, ...args: string[]) =>
	execFileSync("git", ["-C", dir, ...args], {
		env: {
			...process.env,
			GIT_AUTHOR_NAME: "Ada Example",
			GIT_AUTHOR_EMAIL: "ada@example.com",
			GIT_COMMITTER_NAME: "Ada Example",
			GIT_COMMITTER_EMAIL: "ada@example.com",
		},
	});

/** Puts the cursor at the end of the line holding `text`. */
async function endOf(page: Page, text: string) {
	await editor(page).getByText(text).click();
	await page.keyboard.press("End");
}

test("Misspelled word: teh is underlined in the inline view, and the raw source view shows it without an underline", async ({
	page,
	server,
}) => {
	await openWith(page, server, "We saw teh effect in every cell.");
	await expect(underlined(page)).toHaveText(["teh"]);
	await expect(underlined(page)).toHaveCSS("text-decoration-style", "wavy");
	await expect(count(page)).toHaveText("1 spelling mistake");

	await showSource(page);
	await expect(editor(page)).toContainText("We saw teh effect");
	await expect(underlined(page)).toHaveCount(0);
	await expect(count(page)).toHaveCount(0);
});

test("LaTeX is not prose: among a citation, math, a reference, a length and a comment, only teh in a footnote is underlined", async ({
	page,
	server,
}) => {
	await openWith(
		page,
		server,
		[
			"Gains rose \\citep{hubel1962} by $\\alpha$, as Figure~\\ref{fig:gain} shows.\\vspace{2mm}",
			"The end\\footnote{See teh appendix.}. % a remarkk with a mispeling",
		].join("\n"),
	);
	await expect(underlined(page)).toHaveText(["teh"]);
	await expect(count(page)).toHaveText("1 spelling mistake");
});

test("Word being typed: recieve is not underlined until the cursor leaves it", async ({
	page,
	server,
}) => {
	await openWith(page, server, "We saw the effect");
	await expect(count(page)).toHaveText("No spelling mistakes");
	await endOf(page, "We saw the effect");
	await page.keyboard.type(" they recieve");
	await page.keyboard.press("ArrowLeft");
	await page.keyboard.press("ArrowLeft");
	await page.waitForTimeout(300);
	await expect(underlined(page)).toHaveCount(0);

	await page.keyboard.press("End");
	await page.keyboard.type(" well");
	await expect(underlined(page)).toHaveText(["recieve"]);
	await expect(count(page)).toHaveText("1 spelling mistake");
});

test("Names from the bibliography: Hubel and Wiesel in an author field are not underlined in prose", async ({
	page,
	server,
}) => {
	await openWith(page, server, "As Hubel and Wiesel saw teh cells respond.");
	await expect(underlined(page)).toHaveText(["Hubel", "teh"]);

	appendFileSync(
		join(server.paper, "refs.bib"),
		"\n@article{hubel1962,\n  author = {Hubel, David H. and Wiesel, Torsten N.},\n  title = {Receptive fields},\n  year = {1962},\n}\n",
	);
	await expect(underlined(page)).toHaveText(["teh"]);
});

test("Tracked correction: with tracking on, choosing the from the menu of teh records \\replaced, and a right-click elsewhere keeps the browser's menu", async ({
	page,
	server,
}) => {
	await openWith(page, server, "We saw teh effect.");
	const contextMenus: boolean[] = [];
	await page.exposeFunction("contextMenu", (cancelled: boolean) =>
		contextMenus.push(cancelled),
	);
	await page.evaluate(() =>
		window.addEventListener("contextmenu", (e) =>
			(window as unknown as { contextMenu(c: boolean): void }).contextMenu(
				e.defaultPrevented,
			),
		),
	);
	await editor(page).getByText("effect").click({ button: "right" });
	await expect.poll(() => contextMenus).toEqual([false]);
	await expect(page.getByRole("menu", { name: "Spelling" })).toHaveCount(0);
	await page.keyboard.press("Escape");

	await page.getByRole("button", { name: "Track changes" }).click();
	await confirmAuthor(page);
	await approvePreamble(page);
	await expect(
		page.getByRole("button", { name: "Track changes" }),
	).toHaveAttribute("aria-pressed", "true");

	const menu = await menuOf(page, "teh");
	expect(contextMenus).toEqual([false, true]);
	const items = menu.getByRole("menuitem");
	await expect(items).toHaveCount(7);
	await expect(items.nth(5)).toHaveText("Add to dictionary");
	await expect(items.nth(6)).toHaveText("Ignore");
	await menu.getByRole("menuitem", { name: "the", exact: true }).click();
	await expect
		.poll(() => onDisk(server))
		.toContain("We saw \\replaced[id=GH]{the}{teh} effect.");
	await expect(underlined(page)).toHaveCount(0);
});

test("Add to dictionary: eyetracker goes into a new .revisions.toml, is no longer underlined, and shows as an uncommitted change", async ({
	page,
	server,
}) => {
	await openWith(page, server, "The eyetracker failed.");
	const menu = await menuOf(page, "eyetracker");
	await expect(menu).toContainText("No suggestions");
	await menu.getByRole("menuitem", { name: "Add to dictionary" }).click();
	await expect(underlined(page)).toHaveCount(0);
	await expect
		.poll(() => existsSync(join(server.paper, ".revisions.toml")))
		.toBe(true);
	expect(onDisk(server, ".revisions.toml")).toBe(
		'words = [\n  "eyetracker",\n]\n',
	);

	await page.getByRole("button", { name: /Changes & history/ }).click();
	const panel = page.getByRole("region", { name: "Changes & history" });
	await panel.getByRole("button", { name: /Uncommitted changes/ }).click();
	await expect(
		panel.getByRole("listitem").filter({ hasText: ".revisions.toml" }).first(),
	).toBeVisible();

	await page.reload();
	await expect(count(page)).toHaveText("No spelling mistakes");
});

test("Add keeps the file: the word's line goes between the two listed words, and every other byte stays", async ({
	page,
	server,
}) => {
	const config =
		'entry = "main.tex"  # the main document\r\n\r\nwords = [\r\n  "anticorrelated", # since 2025\r\n  "zonular",\r\n]\r\n';
	await openWith(page, server, "The eyetracker failed.");
	writeFileSync(join(server.paper, ".revisions.toml"), config);
	const menu = await menuOf(page, "eyetracker");
	await menu.getByRole("menuitem", { name: "Add to dictionary" }).click();
	await expect
		.poll(() => onDisk(server, ".revisions.toml"))
		.toBe(config.replace('  "zonular",', '  "eyetracker",\r\n  "zonular",'));
	await expect(underlined(page)).toHaveCount(0);
});

test("Ignore a word: neither teh is underlined, .revisions.toml is unchanged, and after a reload both are underlined again", async ({
	page,
	server,
}) => {
	await openWith(page, server, "First teh one, then teh other.");
	await expect(underlined(page)).toHaveText(["teh", "teh"]);
	// From the keyboard: Mod-. in the word, then up from the first item.
	await underlined(page).last().click();
	await page.keyboard.press("Control+Period");
	const menu = page.getByRole("menu", { name: "Spelling" });
	await expect(menu.getByRole("menuitem").first()).toBeFocused();
	await page.keyboard.press("ArrowUp");
	await expect(menu.getByRole("menuitem", { name: "Ignore" })).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(menu).toHaveCount(0);
	await expect(underlined(page)).toHaveCount(0);
	await expect(count(page)).toHaveText("No spelling mistakes");
	expect(existsSync(join(server.paper, ".revisions.toml"))).toBe(false);

	await page.reload();
	await expect(underlined(page)).toHaveText(["teh", "teh"]);
});

test("Spelling on a snapshot: right-clicking an underlined word of an earlier commit offers only Ignore", async ({
	page,
	server,
}) => {
	await openWith(page, server, "We saw teh effect.");
	git(server.paper, "commit", "--quiet", "-am", "Teh");
	git(server.paper, "commit", "--quiet", "--allow-empty", "-m", "Later");
	git(server.paper, "switch", "--quiet", "--detach", "HEAD~1");
	await expect(
		page
			.getByRole("banner")
			.getByRole("button", { name: "Read-only: earlier version" }),
	).toBeVisible();

	const menu = await menuOf(page, "teh");
	await expect(menu.getByRole("menuitem")).toHaveText(["Ignore"]);
	await expect(menu).not.toContainText("No suggestions");
});

/** The text the editor has selected. */
const selected = (page: Page) =>
	page.evaluate(() => getSelection()?.toString());

test("Next misspelling: with three misspellings and the cursor at the start, Mod-; four times selects each in turn and then the first again", async ({
	page,
	server,
}) => {
	await openWith(
		page,
		server,
		"One wrod here.\n\n\\begin{tabular}{ll}\nCell & secnd \\\\\n\\end{tabular}\n\nAnd a thrid.",
	);
	await expect(count(page)).toHaveText("3 spelling mistakes");
	// The table's misspelling is underlined once its source shows.
	await expect(underlined(page)).toHaveText(["wrod", "thrid"]);
	await editor(page).click();
	await page.keyboard.press("Control+Home");
	for (const word of ["wrod", "secnd", "thrid", "wrod"]) {
		await page.keyboard.press("Control+Semicolon");
		await expect.poll(() => selected(page)).toBe(word);
		if (word === "secnd")
			await expect(underlined(page)).toHaveText(["wrod", "secnd", "thrid"]);
	}
	await page.keyboard.press("Control+Shift+Semicolon");
	await expect.poll(() => selected(page)).toBe("thrid");
});

/** Chooses an item of the count's menu. */
async function fromCount(page: Page, item: string | RegExp) {
	await count(page).click();
	await page
		.getByRole("menu", { name: "Spelling mistakes" })
		.getByRole("menuitem", { name: item })
		.click();
}

test("Hide underlines: hidden from the count's menu, after a reload no word is underlined, and the count still shows, dimmed", async ({
	page,
	server,
}) => {
	await openWith(page, server, "We saw teh effect.");
	await expect(underlined(page)).toHaveText(["teh"]);
	await count(page).click();
	const menu = page.getByRole("menu", { name: "Spelling mistakes" });
	await expect(menu.getByRole("menuitem")).toHaveText([
		"Hide underlines",
		"Next misspellingCtrl+;",
		"Previous misspellingCtrl+Shift+;",
	]);
	await page.keyboard.press("Escape");
	await expect(menu).toHaveCount(0);
	await expect(count(page)).toBeFocused();

	await fromCount(page, "Hide underlines");
	await expect(underlined(page)).toHaveCount(0);
	await page.reload();
	await expect(count(page)).toHaveText("1 spelling mistake");
	await expect(count(page)).toHaveClass(/dim/);
	await expect(underlined(page)).toHaveCount(0);
});

test("Next shows hidden underlines: with the underlines hidden, Mod-; selects the next misspelling, the underlines show again, and the count is no longer dimmed", async ({
	page,
	server,
}) => {
	await openWith(page, server, "We saw teh effect.");
	await fromCount(page, "Hide underlines");
	await expect(count(page)).toHaveClass(/dim/);
	await expect(underlined(page)).toHaveCount(0);

	await editor(page).click();
	await page.keyboard.press("Control+Home");
	await page.keyboard.press("Control+Semicolon");
	await expect.poll(() => selected(page)).toBe("teh");
	await expect(underlined(page)).toHaveText(["teh"]);
	await expect(count(page)).not.toHaveClass(/dim/);
	await page.reload();
	await expect(underlined(page)).toHaveText(["teh"]);
});
