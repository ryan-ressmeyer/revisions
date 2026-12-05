import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, openPaper, type Server, showSource, test } from "./fixtures";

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
