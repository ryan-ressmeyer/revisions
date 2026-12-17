import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import {
	approvePreamble,
	confirmAuthor,
	editorText,
	expect,
	openPaper,
	type Server,
	showSource,
	test,
} from "./fixtures";

const editor = (page: Page) => page.getByRole("textbox", { name: "Source" });
const options = (page: Page) =>
	page.getByRole("listbox", { name: "Completions" }).getByRole("option");
const selected = (page: Page) =>
	page.evaluate(() => window.getSelection()?.toString());

/** Waits as a reader would before choosing: CodeMirror ignores Enter for
 * 75 ms after the list opens, so that a key pressed as it appears types. */
const settle = (page: Page) => page.waitForTimeout(100);
async function choose(page: Page) {
	await settle(page);
	await page.keyboard.press("Enter");
}

const fig =
	"\\newcommand{\\fig}[3]{\\includegraphics{figures/#1}\\caption{#2}\\label{#3}}";

/** Opens the paper, in the raw source view when `source`, with `body` as the
 * document of main.tex after `preamble`, and puts the cursor at the end of
 * the body's first line. */
async function openWith(
	page: Page,
	server: Server,
	body: string,
	{ preamble = "", source = false } = {},
) {
	await openPaper(page);
	if (source) await showSource(page);
	writeFileSync(
		join(server.paper, "main.tex"),
		`\\documentclass{article}\n${preamble}\n\\begin{document}\n${body}\n\\end{document}\n`,
	);
	const prose = body.split(/[\n\\]/)[0]?.trim() ?? "";
	await expect(editor(page)).toContainText(prose);
	await editor(page).getByText(prose).click();
	await page.keyboard.press("End");
}

test("Citation by author and year: poletti 2015 in the braces of \\citep offers rucci2015 with its authors and year, and Enter puts in the key", async ({
	page,
	server,
}) => {
	await openWith(page, server, "Drift is small");
	await page.keyboard.type(" \\citep{}");
	await page.keyboard.press("ArrowLeft");
	await page.keyboard.type("poletti 201");
	await expect(options(page)).toHaveText([
		/^rucci2015\s*Rucci & Poletti 2015$/,
	]);
	await expect(page.locator(".cm-completionInfo")).toHaveText(
		"Control and Functions of Fixational Eye Movements",
	);
	await settle(page);
	// The list follows each key at once, so Enter just after one chooses.
	await page.keyboard.type("5");
	await page.keyboard.press("Enter");
	await expect(options(page)).toHaveCount(0);
	expect(await editorText(page)).toContain("Drift is small \\citep{rucci2015}");
});

test("A second key: after rucci2015, in the raw source view, the list leaves out rucci2015 and choosing rolfs2009 adds it", async ({
	page,
	server,
}) => {
	await openWith(page, server, "Shown before \\cite{rucci2015}.", {
		source: true,
	});
	await page.keyboard.press("ArrowLeft");
	await page.keyboard.press("ArrowLeft");
	await page.keyboard.type(", ");
	await expect(options(page)).toHaveText([/^engbert2003/, /^rolfs2009/]);
	await options(page).filter({ hasText: "rolfs2009" }).click();
	expect(await editorText(page)).toContain(
		"Shown before \\cite{rucci2015, rolfs2009}.",
	);
});

test("Reference to another file: meth in the braces of \\ref offers sec:methods from sections/methods.tex", async ({
	page,
	server,
}) => {
	await openWith(page, server, "Details are in");
	await page.keyboard.type(" \\ref{}");
	await page.keyboard.press("ArrowLeft");
	await page.keyboard.type("meth");
	await expect(options(page)).toHaveText(["sec:methods"]);
	await choose(page);
	expect(await editorText(page)).toContain("Details are in \\ref{sec:methods}");
});

test("Macro arguments: choosing \\fig puts in file, caption and label, with file selected, and Tab moves to caption", async ({
	page,
	server,
}) => {
	await openWith(page, server, "Figures follow.", {
		preamble: fig,
		source: true,
	});
	await page.keyboard.type(" \\fi");
	await expect(options(page).first()).toHaveText(/^\\fig/);
	await choose(page);
	expect(await selected(page)).toBe("file");
	await page.keyboard.type("trace");
	await page.keyboard.press("Tab");
	expect(await selected(page)).toBe("caption");
	expect(await editorText(page)).toContain(
		"Figures follow. \\fig{trace}{caption}{label}",
	);
});

test("Command then key: choosing \\parencite puts the cursor between its braces and lists the citation keys", async ({
	page,
	server,
}) => {
	await openWith(page, server, "As reported");
	await page.keyboard.type(" \\parenc");
	await expect(options(page)).toHaveText([/^\\parencite/]);
	await choose(page);
	await expect(options(page)).toHaveText([
		/^engbert2003/,
		/^rolfs2009/,
		/^rucci2015/,
	]);
	await page.keyboard.type("rolf");
	await choose(page);
	expect(await editorText(page)).toContain(
		"As reported \\parencite{rolfs2009}",
	);
});

/** Turns Track changes on, answering the author and preamble dialogs, and
 * puts the cursor back at the end of the line holding `text`. */
async function startTracking(page: Page, text: string) {
	await page.getByRole("button", { name: "Track changes" }).click();
	await confirmAuthor(page);
	await approvePreamble(page);
	await expect(
		page.getByRole("button", { name: "Track changes" }),
	).toHaveAttribute("aria-pressed", "true");
	await editor(page).getByText(text).click();
	await page.keyboard.press("End");
}

test("Command typed by hand: with tracking on, typing \\emph leaves it whole and says it was not tracked", async ({
	page,
	server,
}) => {
	await openWith(page, server, "Words follow.", { source: true });
	await startTracking(page, "Words follow.");
	await page.keyboard.type("\\emph");
	await page.keyboard.press("Escape");
	await expect(page.getByText(/That edit was not tracked/)).toBeVisible();
	expect(await editorText(page)).toContain("Words follow.\\emph\n");
});

test("Tracked completion: choosing \\fig with tracking on gives one \\added, Tab still moves to caption, and one Undo leaves \\fi", async ({
	page,
	server,
}) => {
	await openWith(page, server, "Figures follow.", {
		preamble: fig,
		source: true,
	});
	await startTracking(page, "Figures follow.");
	await page.keyboard.type("\\fi");
	await expect(options(page).first()).toHaveText(/^\\fig/);
	await choose(page);
	expect(await selected(page)).toBe("file");
	expect(await editorText(page)).toContain(
		"Figures follow.\\added[id=GH]{\\fig{file}{caption}{label}}\n",
	);
	await page.keyboard.press("Tab");
	expect(await selected(page)).toBe("caption");
	await page.keyboard.press("ControlOrMeta+z");
	expect(await editorText(page)).toContain("Figures follow.\\fi\n");
});
