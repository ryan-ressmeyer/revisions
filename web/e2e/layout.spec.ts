import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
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

test("Narrow window: nothing covers the panes, which stay in the middle of the bar until what you do needs the room, and Changes & history and the build take a third row only when they cannot fit", async ({
	page,
	server,
}) => {
	await openPaper(page);
	const bar = page.getByRole("banner");
	const settings = bar.getByRole("button", { name: "Settings" });
	const entry = bar.getByLabel("Main document");
	const files = bar.getByRole("button", { name: "Files" });
	const panes = bar.getByRole("group", { name: "Show" });
	const chip = bar.locator(".work-chip");
	const changes = bar.getByRole("button", { name: /^Changes & history/ });
	const build = bar.getByRole("button", { name: "Build PDF" });
	const building = bar.getByRole("status");
	const cancel = bar.getByRole("button", { name: "Cancel" });
	await expect(entry).toBeVisible();
	const box = async (l: Locator) => {
		const b = await l.boundingBox();
		if (!b) throw new Error("the top bar is not laid out");
		return b;
	};
	// rows: 2 when what you do fits on one row, 3 when Changes & history and
	// the build take a row beneath the files and the panes.
	const layout = async (
		width: number,
		rows: 2 | 3,
		middle: boolean,
		right: Locator[],
	) => {
		await page.setViewportSize({ width, height: 800 });
		const [h, s, e, f, p, r] = await Promise.all([
			box(bar),
			box(settings),
			box(entry),
			box(files),
			box(panes),
			Promise.all(right.map(box)),
		]);
		const at = `${width}px`;
		// Where you are, with the main document, above what you do.
		expect(s.y + s.height, at).toBeLessThanOrEqual(f.y);
		expect(e.y + e.height, at).toBeLessThanOrEqual(f.y);
		// The files, then the panes, which nothing covers, all on the screen.
		expect(f.x + f.width, at).toBeLessThanOrEqual(p.x);
		for (const b of [f, p, ...r]) {
			expect(b.x, at).toBeGreaterThanOrEqual(0);
			expect(b.x + b.width, at).toBeLessThanOrEqual(width);
		}
		for (const b of r) {
			const apart =
				b.x >= p.x + p.width ||
				b.x + b.width <= p.x ||
				b.y >= p.y + p.height ||
				b.y + b.height <= p.y;
			expect(apart, `${at}: something covers the panes`).toBe(true);
			if (rows === 2) expect(b.x, at).toBeGreaterThanOrEqual(p.x + p.width);
			else expect(b.y, at).toBeGreaterThanOrEqual(p.y + p.height);
		}
		if (middle)
			expect(
				Math.abs(p.x + p.width / 2 - (h.x + h.width / 2)),
				`${at}: the panes are not in the middle`,
			).toBeLessThan(2);
		return h.height;
	};

	const two = await layout(1280, 2, true, [changes, build]);
	// ponytail: the widths assume the labels' widths. In DejaVu Sans, which
	// CI's Chrome uses, the panes leave the middle below ~817px; re-measure if
	// the labels change.
	expect(await layout(900, 2, true, [changes, build])).toBe(two);
	expect(await layout(640, 2, false, [changes, build])).toBe(two);
	expect(await layout(390, 3, true, [changes, build])).toBeGreaterThan(two);

	// The longest chip: uncommitted changes and two unsent commits. It shortens
	// before anything moves or a row is added.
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
	await expect(chip).toHaveText("Not committed · ↑2");
	const idle = [chip, changes, build];
	expect(await layout(1280, 2, true, idle)).toBe(two);
	expect(await layout(800, 2, false, idle)).toBe(two);
	expect(await layout(640, 2, false, idle)).toBe(two);
	expect(await layout(500, 3, true, idle)).toBeGreaterThan(two);
	expect(await layout(390, 3, true, idle)).toBeGreaterThan(two);

	// A build in progress is wider than Build PDF.
	await page.setViewportSize({ width: 1280, height: 800 });
	await build.click();
	await expect(building).toContainText("Building the PDF…");
	const busy = [chip, changes, building, cancel];
	expect(await layout(1280, 2, true, busy)).toBe(two);
	expect(await layout(900, 2, false, busy)).toBe(two);
	expect(await layout(640, 3, true, busy)).toBeGreaterThan(two);
	expect(await layout(390, 3, true, busy)).toBeGreaterThan(two);
	await cancel.click();
	await expect(build).toBeVisible();
});
