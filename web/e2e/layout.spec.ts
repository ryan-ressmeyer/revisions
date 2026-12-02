import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, onePagePdf, openFromTree, openPaper, test } from "./fixtures";

const tree = (page: Page) => page.getByRole("tree", { name: "Files" });
const item = (page: Page, path: string) =>
	tree(page).locator(`[data-path="${path}"]`);
const editorPane = (page: Page) => page.getByRole("region", { name: "Editor" });
const pdfPane = (page: Page) => page.getByRole("region", { name: "PDF" });

test("File tree: folders first, the main document marked, text opens, images preview, others explain", async ({
	page,
	server,
}) => {
	await openPaper(page);
	const top = tree(page).locator('[role="treeitem"][aria-level="1"]');
	await expect(top).toHaveCount(6);
	expect(
		await top.evaluateAll((els) => els.map((e) => e.dataset.path)),
	).toEqual([
		"figures",
		"sections",
		"main.tex",
		"refs.bib",
		"stats.tex",
		"supplement.tex",
	]);
	await expect(item(page, "main.tex")).toHaveAttribute("aria-selected", "true");
	await expect(item(page, "main.tex")).toContainText("main document");

	await openFromTree(page, "sections/methods.tex");
	await expect(item(page, "sections/methods.tex")).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(editorPane(page).getByText("Methods").first()).toBeVisible();

	// Keyboard: Home, ArrowRight opens a folder, ArrowDown, Enter.
	await item(page, "sections/methods.tex").focus();
	await page.keyboard.press("Home");
	await expect(item(page, "figures")).toBeFocused();
	await page.keyboard.press("ArrowRight");
	await expect(item(page, "figures")).toHaveAttribute("aria-expanded", "true");
	await page.keyboard.press("ArrowDown");
	await expect(item(page, "figures/trace.png")).toBeFocused();
	await page.keyboard.press("Enter");
	const preview = editorPane(page).getByRole("img", {
		name: "figures/trace.png",
	});
	await expect
		.poll(() => preview.evaluate((el) => (el as HTMLImageElement).naturalWidth))
		.toBeGreaterThan(0);
	await page.keyboard.press("ArrowLeft");
	await expect(item(page, "figures")).toBeFocused();
	await page.keyboard.press("ArrowLeft");
	await expect(item(page, "figures")).toHaveAttribute("aria-expanded", "false");

	// Back to a text file from the preview.
	await openFromTree(page, "main.tex");
	await expect(preview).toHaveCount(0);
	await expect(editorPane(page).getByText("Introduction")).toBeVisible();

	writeFileSync(join(server.paper, "data.bin"), "\u0000\u0001");
	writeFileSync(join(server.paper, "figures/plot.pdf"), onePagePdf());
	await page.reload();
	await item(page, "data.bin").click();
	await expect(
		page.getByText("data.bin cannot be opened in Revisions"),
	).toBeVisible();
	await expect(item(page, "main.tex")).toHaveAttribute("aria-selected", "true");

	// A PDF figure previews its first page.
	await openFromTree(page, "figures/plot.pdf");
	const pdf = editorPane(page).getByRole("img", { name: "figures/plot.pdf" });
	await expect
		.poll(() => pdf.evaluate((el) => (el as HTMLImageElement).naturalWidth))
		.toBeGreaterThan(0);
	await expect(
		editorPane(page).getByText("First page of a PDF, read-only"),
	).toBeVisible();
	await openFromTree(page, "main.tex");

	// The sidebar folds away, and stays folded after a reload.
	const files = page.getByRole("button", { name: "Files" });
	await expect(files).toHaveAttribute("aria-expanded", "true");
	await files.click();
	await expect(tree(page)).toBeHidden();
	await page.reload();
	await expect(page.getByRole("textbox", { name: "Source" })).toBeVisible();
	await expect(tree(page)).toBeHidden();
	await files.click();
	await expect(tree(page)).toBeVisible();
});

test("Panes: the editor or the PDF can be hidden, the choice is remembered, and Changes & history still opens", async ({
	page,
}) => {
	await openPaper(page);
	const show = (name: string) =>
		page.getByRole("group", { name: "Show" }).getByRole("button", { name });
	await expect(show("Both")).toHaveAttribute("aria-pressed", "true");

	await show("Editor").click();
	await expect(pdfPane(page)).toBeHidden();
	await expect(editorPane(page)).toBeVisible();
	await page.reload();
	await expect(page.getByRole("textbox", { name: "Source" })).toBeVisible();
	await expect(pdfPane(page)).toBeHidden();
	await expect(show("Editor")).toHaveAttribute("aria-pressed", "true");

	await page.getByRole("button", { name: "Changes & history" }).click();
	const panel = page.getByRole("region", { name: "Changes & history" });
	await expect(panel).toBeVisible();
	await expect(panel.getByRole("button", { name: /Get latest/ })).toBeVisible();
	// Escape closes the panel when no dialog is open.
	await page.keyboard.press("Escape");
	await expect(panel).toBeHidden();
	await expect(
		page.getByRole("button", { name: "Changes & history" }),
	).toBeFocused();

	await show("PDF").click();
	await expect(editorPane(page)).toBeHidden();
	await expect(pdfPane(page)).toBeVisible();
	await show("Both").click();
	await expect(editorPane(page)).toBeVisible();
	await expect(pdfPane(page)).toBeVisible();
});

test("File tree: files added or removed on disk appear and go without a reload", async ({
	page,
	server,
}) => {
	await openPaper(page);
	await expect(item(page, "main.tex")).toBeVisible();
	writeFileSync(join(server.paper, "notes.tex"), "Added outside Revisions.\n");
	await expect(item(page, "notes.tex")).toBeVisible();
	rmSync(join(server.paper, "notes.tex"));
	await expect(item(page, "notes.tex")).toHaveCount(0);
});

test("File name: a name that starts with punctuation reads in order", async ({
	page,
	server,
}) => {
	await openPaper(page);
	writeFileSync(join(server.paper, "!notes.tex"), "Notes.\n");
	await openFromTree(page, "!notes.tex");
	const name = editorPane(page).locator(".file-name");
	await expect(name).toContainText("!notes.tex");
	// The bang must be drawn before the n, not moved to the end.
	const [bang, n] = await name.evaluate((el) => {
		const text = el.querySelector("bdi")?.firstChild ?? el.firstChild;
		const left = (i: number) => {
			const r = document.createRange();
			r.setStart(text as Node, i);
			r.setEnd(text as Node, i + 1);
			return r.getBoundingClientRect().left;
		};
		return [left(0), left(1)];
	});
	expect(bang).toBeLessThan(n);
});

test("Top bar: two rows at every width, where you are above what you do, and the chip never adds a row", async ({
	page,
	server,
}) => {
	await openPaper(page);
	const bar = page.getByRole("banner");
	const settings = bar.getByRole("button", { name: "Settings" });
	const build = bar.getByRole("button", { name: "Build PDF" });
	const entry = bar.getByLabel("Main document");
	const files = bar.getByRole("button", { name: "Files" });
	const panes = bar.getByRole("group", { name: "Show" });
	await expect(entry).toBeVisible();
	const layout = async () => {
		const [s, b, h, e, f, p] = await Promise.all([
			settings.boundingBox(),
			build.boundingBox(),
			bar.boundingBox(),
			entry.boundingBox(),
			files.boundingBox(),
			panes.boundingBox(),
		]);
		if (!s || !b || !h || !e || !f || !p)
			throw new Error("the top bar is not laid out");
		// Where you are, with the main document, above what you do.
		expect(s.y + s.height).toBeLessThanOrEqual(b.y);
		expect(e.y + e.height).toBeLessThanOrEqual(b.y);
		expect(f.y).toBeGreaterThanOrEqual(s.y + s.height);
		// Files on the left, the panes in the middle, the build on the right.
		expect(f.x + f.width).toBeLessThanOrEqual(p.x);
		expect(p.x + p.width).toBeLessThanOrEqual(b.x);
		expect(Math.abs(p.x + p.width / 2 - (h.x + h.width / 2))).toBeLessThan(2);
		return h.height;
	};
	await page.setViewportSize({ width: 1280, height: 800 });
	const clean = await layout();
	await page.setViewportSize({ width: 800, height: 800 });
	expect(await layout()).toBe(clean);

	// The longest chip: uncommitted changes and two unsent commits.
	const git = (...args: string[]) =>
		execFileSync("git", ["-C", server.paper, ...args], {
			env: {
				...process.env,
				GIT_AUTHOR_NAME: "Ada Example",
				GIT_AUTHOR_EMAIL: "ada@example.com",
				GIT_COMMITTER_NAME: "Ada Example",
				GIT_COMMITTER_EMAIL: "ada@example.com",
			},
		});
	git("commit", "--quiet", "--allow-empty", "-m", "One");
	git("commit", "--quiet", "--allow-empty", "-m", "Two");
	writeFileSync(join(server.paper, "notes.txt"), "Not committed.\n");
	await expect(bar.locator(".work-chip")).toHaveText("Not committed · ↑2");
	expect(await layout()).toBe(clean);
	await page.setViewportSize({ width: 1280, height: 800 });
	expect(await layout()).toBe(clean);
});
