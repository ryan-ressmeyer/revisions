import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import {
	approvePreamble,
	confirmAuthor,
	expect,
	inlineNotes,
	layoutBlock,
	onePagePdf,
	openFromTree,
	openPaper,
	preambleDialog,
	type Server,
	showSource,
	test,
} from "./fixtures";

const original = readFileSync(
	join(import.meta.dirname, "../../testdata/manuscript/main.tex"),
	"utf8",
);

/** What ensurePreamble adds for the fake's user, Gale Harper. */
const withPreamble = (text: string) =>
	text.replace(
		"\\begin{document}",
		`\\usepackage{changes}\n${layoutBlock}\n${inlineNotes}\n\\definechangesauthor[name={Gale Harper}, color=blue]{GH}\n\\begin{document}`,
	);

const editor = (page: Page) => page.getByRole("textbox", { name: "Source" });
const review = (page: Page) =>
	page.getByRole("complementary", { name: "Review" });
const onDisk = (server: Server, path = "main.tex") =>
	readFileSync(join(server.paper, path), "utf8");

/** Selects the first match of `text` after the cursor, with the search panel. */
async function select(page: Page, text: string) {
	await editor(page).click();
	await page.keyboard.press("Control+f");
	await page.keyboard.type(text);
	await page.keyboard.press("Enter");
	await page.keyboard.press("Escape");
}

/** The red, green and blue of the middle pixel of an image or a canvas. */
const middle = (picture: Locator) =>
	picture.evaluate((el: HTMLImageElement | HTMLCanvasElement) => {
		const canvas = document.createElement("canvas");
		canvas.width = canvas.height = 1;
		const w = el instanceof HTMLImageElement ? el.naturalWidth : el.width;
		const h = el instanceof HTMLImageElement ? el.naturalHeight : el.height;
		const context = canvas.getContext("2d");
		if (w) context?.drawImage(el, w / 2, h / 2, 1, 1, 0, 0, 1, 1);
		return [...(context?.getImageData(0, 0, 1, 1).data ?? [])].slice(0, 3);
	});

/** The whole document as the clipboard gets it from Select all and Copy. */
async function copyAll(page: Page): Promise<string> {
	await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
	await editor(page).click();
	await page.keyboard.press("Control+a");
	await page.keyboard.press("Control+c");
	return page.evaluate(() => navigator.clipboard.readText());
}

/** Replaces main.tex on disk and waits for the editor to load it. */
async function seed(page: Page, server: Server, text: string, shows: string) {
	writeFileSync(join(server.paper, "main.tex"), text);
	await expect(editor(page).getByText(shows).first()).toBeVisible();
}

test.describe("rendering", () => {
	test("Unknown macro: shows as raw source that is editable in place", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		await expect(editor(page).getByText("Introduction")).toBeVisible();
		await expect(editor(page).getByText("\\section{Introduction}")).toHaveCount(
			0,
		);
		await select(page, "\\vdeg{0.5");
		await expect(editor(page).getByText("\\vdeg{0.5}")).toBeVisible();
		await page.keyboard.press("ArrowRight");
		await page.keyboard.type("0");
		await expect(editor(page).getByText("\\vdeg{0.50}")).toBeVisible();
		await expect
			.poll(() => onDisk(server))
			.toBe(original.replace("\\vdeg{0.5}", "\\vdeg{0.50}"));
	});

	test("User macros: formulas use the manuscript's definitions, values show in prose, and a changed definition redraws", async ({
		page,
		server,
	}) => {
		const methodsPath = join(server.paper, "sections/methods.tex");
		await openPaper(page);
		const methods = readFileSync(methodsPath, "utf8");
		await openFromTree(page, "sections/methods.tex");

		const neurons = editor(page).locator(".rich-value", { hasText: "83" });
		await expect(neurons).toHaveAttribute("title", "\\NumNeurons");
		await expect(
			editor(page).locator(".rich-value", { hasText: "[1.02, 1.19]" }),
		).toHaveAttribute("title", "\\GainCI");
		await expect(editor(page).getByText("\\NumNeurons")).toHaveCount(0);

		const gain = editor(page).locator('.rich-math[aria-label="\\\\Gain"]');
		await expect(gain.locator(".katex")).toBeVisible();
		await expect(gain).toContainText("post");
		const count = editor(page).locator(
			'.rich-math[aria-label="n = \\\\NumNeurons"]',
		);
		await expect(count).toContainText("83");
		for (const formula of [gain, count]) {
			await expect(formula.locator(".katex-error")).toHaveCount(0);
			await expect(formula.locator('[style*="color:#cc0000"]')).toHaveCount(0);
		}

		// The cursor in a value shows its source; the file is not touched.
		await select(page, "\\NumSessions");
		await expect(
			editor(page).getByText("\\NumSessions\\ sessions"),
		).toBeVisible();
		await page.keyboard.press("Control+Home");
		await expect(editor(page).getByText("\\NumSessions")).toHaveCount(0);
		expect(readFileSync(methodsPath, "utf8")).toBe(methods);

		// A changed definition redraws the formula and the value that use it.
		const stats = join(server.paper, "stats.tex");
		writeFileSync(stats, readFileSync(stats, "utf8").replace("{83}", "{84}"));
		await expect(count).toContainText("84");
		await expect(
			editor(page).locator(".rich-value", { hasText: "84" }),
		).toHaveAttribute("title", "\\NumNeurons");
		await expect(gain.locator(".katex")).toBeVisible();
	});

	test("Cursor entry: a display equation shows its source while the cursor is in it", async ({
		page,
	}) => {
		await openPaper(page);
		await select(page, "The gain followed");
		const rendered = editor(page)
			.locator(".rich-math.display")
			.filter({ hasText: "50" });
		await expect(rendered.locator(".katex-display")).toBeVisible();
		const source = editor(page).locator(".cm-line", {
			hasText: "g(c) = 1 + g_{\\max}",
		});
		await expect(source).toHaveCount(0);

		await rendered.click();
		await expect(source).toBeVisible();
		await expect(rendered).toHaveCount(0);
		await select(page, "is the contrast at half");
		await expect(source).toHaveCount(0);
		await expect(rendered.locator(".katex-display")).toBeVisible();
	});

	test("Unresolved citation: chips say whether keys resolve, across files and before a build", async ({
		page,
	}) => {
		await openPaper(page);
		await select(page, "reached the opposite");
		await expect(
			editor(page).getByLabel("Unresolved citation: missing2019"),
		).toBeVisible();
		await expect(
			editor(page).getByLabel("Citation: rolfs2009").first(),
		).toBeVisible();
		await select(page, "not written yet");
		await expect(
			editor(page).getByLabel("Unresolved reference: sec:missing"),
		).toBeVisible();
		await expect(editor(page).getByLabel("Reference: tab:gain")).toBeVisible();

		await openFromTree(page, "sections/methods.tex");
		await expect(
			editor(page).getByLabel("Citation: engbert2003"),
		).toBeVisible();
	});

	test("Soft line breaks: a paragraph flows with marks, and deleting one joins the lines with one space", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		const line = editor(page).locator(".cm-line", {
			hasText: "The eyes are never still.",
		});
		// The whole paragraph is one visual line with a mark at each join.
		await expect(line).toContainText(
			"Even during steady fixation they drift and make",
		);
		await expect(line).toContainText("Section");
		await expect(line.locator(".rich-softbreak").first()).toHaveText("↳");
		await expect(line.locator(".rich-softbreak")).toHaveCount(5);

		// Backspace after the mark (cursor at the start of the next line).
		await select(page, "small, rapid");
		await page.keyboard.press("ArrowLeft");
		await page.keyboard.press("Backspace");
		await expect
			.poll(() => onDisk(server))
			.toBe(original.replace("make\nsmall, rapid", "make small, rapid"));
		await expect(line.locator(".rich-softbreak")).toHaveCount(4);

		// Delete before a mark (cursor at the end of the line).
		await select(page, "These");
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("Delete");
		await expect
			.poll(() => onDisk(server))
			.toBe(
				original
					.replace("make\nsmall, rapid", "make small, rapid")
					.replace("These\nmovements", "These movements"),
			);

		// Enter still makes a real line break, which flows like the others.
		await select(page, "These movements");
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("Enter");
		await expect
			.poll(() => onDisk(server))
			.toContain("These movements\nmatter");
	});

	test("Figures and tables: the image and the table render", async ({
		page,
	}) => {
		await openPaper(page);
		await select(page, "shows the mean eye position");
		const image = editor(page).getByRole("img", {
			name: "figures/trace.png",
		});
		await expect
			.poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth))
			.toBeGreaterThan(0);
		await select(page, "The gain followed");
		const table = editor(page).getByRole("table");
		await expect(table.getByRole("row")).toHaveCount(4);
		await expect(table.getByRole("cell", { name: "1.37" })).toBeVisible();
	});

	test("Figures: a click shows the figure larger, and Escape, Close, or a click outside it closes it", async ({
		page,
	}) => {
		await openPaper(page);
		await select(page, "shows the mean eye position");
		const image = editor(page).getByRole("img", { name: "figures/trace.png" });
		await expect
			.poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth))
			.toBeGreaterThan(0);
		const source = editor(page).getByText("\\includegraphics");
		await expect(source).toHaveCount(0);
		const inline = (await image.boundingBox())?.width ?? 0;

		await image.click();
		const zoom = page.getByRole("dialog", { name: "figures/trace.png" });
		const large = zoom.getByRole("img", { name: "figures/trace.png" });
		await expect(large).toBeVisible();
		expect((await large.boundingBox())?.width).toBeGreaterThan(inline * 2);
		await expect(source).toHaveCount(0);
		await large.click();
		await expect(zoom).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(zoom).toHaveCount(0);

		await image.click();
		await zoom.getByRole("button", { name: "Close" }).click();
		await expect(zoom).toHaveCount(0);

		await image.click();
		await expect(large).toBeVisible();
		await page.mouse.click(3, 3);
		await expect(zoom).toHaveCount(0);
		await expect(source).toHaveCount(0);
	});

	test("Figures: the enlarged figure zooms toward the pointer and pans, and a PDF is redrawn sharp", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		writeFileSync(join(server.paper, "figures/plot.pdf"), onePagePdf());
		writeFileSync(
			join(server.paper, "main.tex"),
			original.replace("figures/trace.png", "figures/plot.pdf"),
		);
		await page.reload();
		const image = editor(page).getByRole("img", { name: "figures/plot.pdf" });
		await expect(async () => {
			await select(page, "shows the mean eye position");
			await expect(image).toBeAttached({ timeout: 1000 });
		}).toPass();
		await image.click();
		const zoom = page.getByRole("dialog", { name: "figures/plot.pdf" });
		const large = zoom.getByRole("img", { name: "figures/plot.pdf" });
		await expect(large).toBeVisible();
		const box = async () => {
			const b = await large.boundingBox();
			if (!b) throw new Error("the enlarged figure has no box");
			return b;
		};
		const fit = await box();

		// The wheel zooms in, and the spot under the pointer stays under it.
		const at = { x: fit.x + fit.width / 4, y: fit.y + fit.height / 4 };
		await page.mouse.move(at.x, at.y);
		await page.mouse.wheel(0, -600);
		await expect
			.poll(async () => (await box()).width)
			.toBeGreaterThan(fit.width * 2.5);
		const zoomed = await box();
		expect((at.x - zoomed.x) / zoomed.width).toBeCloseTo(0.25, 1);
		expect((at.y - zoomed.y) / zoomed.height).toBeCloseTo(0.25, 1);

		// A drag pans by the distance dragged, and does not close the view.
		await page.mouse.down();
		await page.mouse.move(at.x - 120, at.y - 60, { steps: 5 });
		await page.mouse.up();
		const panned = await box();
		expect(Math.abs(panned.x - (zoomed.x - 120))).toBeLessThan(2);
		expect(Math.abs(panned.y - (zoomed.y - 60))).toBeLessThan(2);
		await expect(zoom).toBeVisible();

		// Once still, the PDF is drawn again at screen resolution: the blue
		// page fills the middle of a canvas as wide as the view in pixels.
		const sharp = zoom.locator("canvas");
		await expect(sharp).toBeVisible();
		const drawn = await sharp.evaluate((c: HTMLCanvasElement) => ({
			width: c.width,
			screen: Math.floor(c.getBoundingClientRect().width * devicePixelRatio),
			middle: Array.from(
				c.getContext("2d")?.getImageData(c.width / 2, c.height / 2, 1, 1)
					.data ?? [],
			),
		}));
		expect(drawn.width).toBeGreaterThanOrEqual(drawn.screen);
		expect(drawn.middle.slice(0, 3)).toEqual([0, 0, 255]);

		// Keys and buttons: 0 fits, Zoom in and + zoom in, Fit fits.
		await page.keyboard.press("0");
		await expect
			.poll(async () => (await box()).width)
			.toBeCloseTo(fit.width, 0);
		await zoom.getByRole("button", { name: "Zoom in" }).click();
		await expect
			.poll(async () => (await box()).width)
			.toBeGreaterThan(fit.width * 1.2);
		await zoom.getByRole("button", { name: "Fit" }).click();
		await expect
			.poll(async () => (await box()).width)
			.toBeCloseTo(fit.width, 0);
		await page.keyboard.press("+");
		await expect
			.poll(async () => (await box()).width)
			.toBeGreaterThan(fit.width * 1.2);
		await page.keyboard.press("-");
		await expect
			.poll(async () => (await box()).width)
			.toBeCloseTo(fit.width, 0);
	});

	test("Figures: a PDF figure placed through the manuscript's own macro renders, with its caption and a label references resolve to", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		writeFileSync(join(server.paper, "figures/plot.pdf"), onePagePdf());
		writeFileSync(
			join(server.paper, "main.tex"),
			original
				.replace(
					"\\begin{document}",
					"\\newcommand{\\fig}[3]{\\begin{figure}\\includegraphics{#1}\\caption{#2}\\label{#3}\\end{figure}}\n\\begin{document}",
				)
				.replace(
					"\\begin{figure}[ht]",
					"\\fig{figures/plot.pdf}{A plot of gain.}{fig:plot}\n\\begin{figure}[ht]",
				)
				.replace("Figure~\\ref{fig:trace}", "Figure~\\ref{fig:plot}"),
		);
		await page.reload();
		const image = editor(page).getByRole("img", { name: "figures/plot.pdf" });
		await expect(async () => {
			await select(page, "shows the mean eye position");
			await expect(image).toBeAttached({ timeout: 1000 });
		}).toPass();
		await expect
			.poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth))
			.toBeGreaterThan(0);
		await expect(editor(page).getByText("A plot of gain.")).toBeVisible();
		await expect(editor(page).getByLabel("Label: fig:plot")).toBeVisible();
		await expect(editor(page).getByText("{A plot")).toHaveCount(0);
		await expect(
			editor(page).getByLabel("Reference: fig:plot", { exact: true }),
		).toBeVisible();
	});

	test("Figures: a figure the manuscript places through two of its macros renders, with both captions and a label references resolve to", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		writeFileSync(join(server.paper, "figures/plot.pdf"), onePagePdf());
		writeFileSync(
			join(server.paper, "main.tex"),
			original
				.replace(
					"\\begin{document}",
					[
						"\\newcommand{\\fig}[3]{\\begin{figure}\\includegraphics{#1}\\caption{#2}\\label{#3}\\end{figure}}",
						"\\newcommand{\\figsplit}[4]{\\fig{#1}{#2}{#3}\\begin{figure}\\caption{#4}\\end{figure}}",
						"\\begin{document}",
					].join("\n"),
				)
				.replace(
					"\\begin{figure}[ht]",
					"\\figsplit{figures/plot.pdf}{A plot of gain.}{fig:plot}{Its panels, continued.}\n\\begin{figure}[ht]",
				)
				.replace("Figure~\\ref{fig:trace}", "Figure~\\ref{fig:plot}"),
		);
		await page.reload();
		const image = editor(page).getByRole("img", { name: "figures/plot.pdf" });
		await expect(async () => {
			await select(page, "shows the mean eye position");
			await expect(image).toBeAttached({ timeout: 1000 });
		}).toPass({ timeout: 10_000 });
		await expect(editor(page).getByText("A plot of gain.")).toBeVisible();
		await expect(
			editor(page).getByText("Its panels, continued."),
		).toBeVisible();
		await expect(editor(page).getByLabel("Label: fig:plot")).toBeVisible();
		await expect(
			editor(page).getByLabel("Reference: fig:plot", { exact: true }),
		).toBeVisible();
	});

	test("Figures: a figure replaced on disk is redrawn in place, inline, enlarged and in its preview, without a reload", async ({
		page,
		server,
	}) => {
		const plot = join(server.paper, "figures/plot.pdf");
		const blue = onePagePdf();
		const red = blue.replace("0 0 1 rg", "1 0 0 rg");
		const green = blue.replace("0 0 1 rg", "0 1 0 rg");
		await openPaper(page);
		writeFileSync(plot, blue);
		writeFileSync(
			join(server.paper, "main.tex"),
			original.replace("figures/trace.png", "figures/plot.pdf"),
		);
		await page.reload();
		const image = editor(page).getByRole("img", { name: "figures/plot.pdf" });
		await expect(async () => {
			await select(page, "shows the mean eye position");
			await expect(image).toBeAttached({ timeout: 1000 });
		}).toPass();
		await expect.poll(() => middle(image)).toEqual([0, 0, 255]);

		// The old picture stays up until the new one is ready, so the text
		// below never moves.
		const height = (await image.boundingBox())?.height ?? 0;
		await image.evaluate((img) => {
			const box = img.closest(".rich-figure") as HTMLElement;
			const seen = window as unknown as { lowest: number };
			seen.lowest = Number.POSITIVE_INFINITY;
			const look = () => {
				const h = box.isConnected
					? (box.querySelector("img")?.getBoundingClientRect().height ?? 0)
					: 0;
				seen.lowest = Math.min(seen.lowest, h);
				requestAnimationFrame(look);
			};
			look();
		});
		writeFileSync(plot, red);
		await expect.poll(() => middle(image)).toEqual([255, 0, 0]);
		expect(
			await page.evaluate(
				() => (window as unknown as { lowest: number }).lowest,
			),
		).toBeCloseTo(height, 0);

		// Enlarged, both the picture and the sharp drawing over it follow.
		await image.click();
		const zoom = page.getByRole("dialog", { name: "figures/plot.pdf" });
		await expect.poll(() => middle(zoom.getByRole("img"))).toEqual([255, 0, 0]);
		await expect
			.poll(() => middle(zoom.locator("canvas")))
			.toEqual([255, 0, 0]);
		writeFileSync(plot, green);
		await expect.poll(() => middle(zoom.getByRole("img"))).toEqual([0, 255, 0]);
		await expect
			.poll(() => middle(zoom.locator("canvas")))
			.toEqual([0, 255, 0]);
		await page.keyboard.press("Escape");
		await expect.poll(() => middle(image)).toEqual([0, 255, 0]);

		await openFromTree(page, "figures/plot.pdf");
		const preview = page
			.locator(".file-preview")
			.getByRole("img", { name: "figures/plot.pdf" });
		await expect.poll(() => middle(preview)).toEqual([0, 255, 0]);
		writeFileSync(plot, blue);
		await expect.poll(() => middle(preview)).toEqual([0, 0, 255]);
	});

	test("Figures: a figure file created while the manuscript is open appears without a reload", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		writeFileSync(
			join(server.paper, "main.tex"),
			original.replace("figures/trace.png", "figures/late.pdf"),
		);
		const missing = editor(page).getByText("Figure file not found:");
		await expect(async () => {
			await select(page, "shows the mean eye position");
			await expect(missing).toBeVisible({ timeout: 1000 });
		}).toPass();
		writeFileSync(join(server.paper, "figures/late.pdf"), onePagePdf());
		const image = editor(page).getByRole("img", { name: "figures/late.pdf" });
		await expect.poll(() => middle(image)).toEqual([0, 0, 255]);
		await expect(missing).toHaveCount(0);
	});

	test("Figures: an SVG figure opened on its own cannot act as the app", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		writeFileSync(
			join(server.paper, "figures/evil.svg"),
			`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" onload="document.title='ran in '+origin"><rect width="40" height="40"/></svg>`,
		);
		writeFileSync(
			join(server.paper, "main.tex"),
			original.replace("figures/trace.png", "figures/evil.svg"),
		);
		await page.reload();
		const image = editor(page).getByRole("img", { name: "figures/evil.svg" });
		await expect(async () => {
			await select(page, "shows the mean eye position");
			await expect(image).toBeAttached({ timeout: 1000 });
		}).toPass();
		await expect
			.poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth))
			.toBeGreaterThan(0);

		// What "Open image in new tab" does: the figure must not run in the
		// app's origin, where it could read the page token.
		const src = (await image.getAttribute("src")) ?? "";
		const tab = await page.context().newPage();
		await tab.goto(src);
		expect(await tab.evaluate(() => origin)).not.toBe(server.url);
		await tab.close();
	});

	test("Rich and Source hold the same text and change nothing", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		await expect(
			page.getByRole("button", { name: "Rich text" }),
		).toHaveAttribute("aria-pressed", "true");
		await expect(editor(page).getByText("\\documentclass")).toHaveCount(0);
		await expect(
			editor(page).getByRole("button", { name: /Document setup/ }),
		).toBeVisible();
		await editor(page)
			.getByRole("button", { name: /Document setup/ })
			.click();
		await expect(editor(page).getByText("\\documentclass")).toBeVisible();
		expect(await copyAll(page)).toBe(original);
		await showSource(page);
		await expect(editor(page).getByText("\\documentclass")).toBeVisible();
		expect(await copyAll(page)).toBe(original);
		await page.reload();
		await expect(
			page.getByRole("button", { name: "Source", exact: true }),
		).toHaveAttribute("aria-pressed", "true");
		expect(onDisk(server)).toBe(original);
	});
});

test.describe("comments", () => {
	test("Add comment, New author, Package not loaded, Shortcut in a text box: the first comment, added with Ctrl+Enter, declares the author and loads changes", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		await select(page, "never still");
		await page.getByRole("button", { name: "Comment" }).click();
		await page.getByLabel("Your comment").fill("Is this {100%} true?");
		await page.getByLabel("Your comment").press("Control+Enter");
		await confirmAuthor(page);
		await approvePreamble(page);
		const expected = withPreamble(original).replace(
			"never still",
			"\\highlight[id=GH, comment={Is this \\{100\\%\\} true?}]{never still}",
		);
		await expect.poll(() => onDisk(server)).toBe(expected);
		await expect(
			review(page).getByRole("listitem").filter({ hasText: "never still" }),
		).toContainText("Is this {100%} true?");
		await expect(editor(page).getByText("\\highlight")).toHaveCount(0);
	});

	test("Preamble lines need approval, Cancel the preamble lines: nothing is written until the user approves, and one Undo takes back the lines and the comment", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		await select(page, "never still");
		await page.getByRole("button", { name: "Comment" }).click();
		await page.getByLabel("Your comment").fill("Is this true?");
		await page.getByRole("button", { name: "Add comment" }).click();
		await confirmAuthor(page);
		const dialog = preambleDialog(page);
		await expect(dialog).toContainText("\\usepackage{changes}");
		await expect(dialog).toContainText(
			"\\definechangesauthor[name={Gale Harper}, color=blue]{GH}",
		);
		expect(onDisk(server)).toBe(original);
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect(dialog).toBeHidden();
		await expect(page.getByLabel("Your comment")).toHaveValue("Is this true?");
		expect(onDisk(server)).toBe(original);

		// Asked again; approving writes the lines with the comment, as one edit.
		await page.getByRole("button", { name: "Add comment" }).click();
		await approvePreamble(page);
		await expect
			.poll(() => onDisk(server))
			.toBe(
				withPreamble(original).replace(
					"never still",
					"\\highlight[id=GH, comment={Is this true?}]{never still}",
				),
			);
		await page.keyboard.press("Control+z");
		await expect.poll(() => onDisk(server)).toBe(original);
	});

	test("Reformatted block: indentation, line breaks and remarks ask nothing", async ({
		page,
		server,
	}) => {
		const reformatted = withPreamble(original)
			.replace("% tells the next run", "% for the next run")
			.replace("\\fi\\fi\\fi\\fi", "  \\fi\\fi\n  \\fi\\fi");
		await openPaper(page);
		writeFileSync(join(server.paper, "main.tex"), reformatted);
		await page.reload();
		await expect(editor(page)).toBeVisible();
		await select(page, "never still");
		await page.getByRole("button", { name: "Comment" }).click();
		await page.getByLabel("Your comment").fill("Is this true?");
		await page.getByRole("button", { name: "Add comment" }).click();
		await confirmAuthor(page);
		await expect
			.poll(() => onDisk(server))
			.toBe(
				reformatted.replace(
					"never still",
					"\\highlight[id=GH, comment={Is this true?}]{never still}",
				),
			);
		await expect(page.getByRole("dialog")).toHaveCount(0);
	});

	test("Changed block: the dialog shows the lines it replaces, and approving restores the block", async ({
		page,
		server,
	}) => {
		const changed = withPreamble(original).replace("{2in}", "{1.5in}");
		await openPaper(page);
		writeFileSync(join(server.paper, "main.tex"), changed);
		await page.reload();
		await expect(editor(page)).toBeVisible();
		await select(page, "never still");
		await page.getByRole("button", { name: "Highlight", exact: true }).click();
		await confirmAuthor(page);
		const dialog = page.getByRole("dialog", {
			name: "Update the preamble of main.tex?",
		});
		await expect(dialog.locator(".del")).toContainText(["{1.5in}"]);
		await dialog
			.getByRole("button", { name: "Update the lines and continue" })
			.click();
		await expect
			.poll(() => onDisk(server))
			.toBe(
				withPreamble(original).replace(
					"never still",
					"\\highlight[id=GH]{never still}",
				),
			);
	});

	test("Add comment: in an included file, the entry file gets the author declaration", async ({
		page,
		server,
	}) => {
		const methods = readFileSync(
			join(
				import.meta.dirname,
				"../../testdata/manuscript/sections/methods.tex",
			),
			"utf8",
		);
		await openPaper(page);
		await openFromTree(page, "sections/methods.tex");
		await select(page, "velocity threshold");
		await page.getByRole("button", { name: "Comment" }).click();
		await page.getByLabel("Your comment").fill("Which threshold?");
		await page.getByRole("button", { name: "Add comment" }).click();
		await confirmAuthor(page);
		await approvePreamble(page);
		await expect
			.poll(() => onDisk(server, "sections/methods.tex"))
			.toBe(
				methods.replace(
					"velocity threshold",
					"\\highlight[id=GH, comment={Which threshold?}]{velocity threshold}",
				),
			);
		expect(onDisk(server)).toBe(withPreamble(original));
	});

	test("Highlight: marks the selection with no comment, and Remove takes it away", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		await select(page, "never still");
		await page.getByRole("button", { name: "Highlight", exact: true }).click();
		await confirmAuthor(page);
		await approvePreamble(page);
		const expected = withPreamble(original).replace(
			"never still",
			"\\highlight[id=GH]{never still}",
		);
		await expect.poll(() => onDisk(server)).toBe(expected);
		await expect(editor(page).locator(".rich-highlight")).toHaveText(
			"never still",
		);
		const item = review(page)
			.getByRole("listitem")
			.filter({ hasText: "never still" });
		await expect(item).toContainText("Highlight");
		await item.getByRole("button", { name: "Remove" }).click();
		await expect.poll(() => onDisk(server)).toBe(withPreamble(original));
	});

	test("Add comment: a refused selection says why", async ({ page }) => {
		await openPaper(page);
		await select(page, "/ R_");
		await page.keyboard.press("Control+Alt+m");
		await page.getByLabel("Your comment").fill("Units?");
		await page.getByRole("button", { name: "Add comment" }).click();
		await expect(page.getByRole("alert")).toContainText(
			"The selection is inside math",
		);
	});

	test("Resolve comment: the macro goes and the text stays", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		await seed(
			page,
			server,
			original.replace(
				"never still",
				"\\highlight[id=AB, comment={Too strong?}]{never still}",
			),
			"never still",
		);
		const item = review(page)
			.getByRole("listitem")
			.filter({ hasText: "Too strong?" });
		await expect(item).toContainText("AB");
		await item.getByRole("button", { name: "Resolve" }).click();
		await expect.poll(() => onDisk(server)).toBe(original);
	});

	test("Show the comment at the cursor: its entry scrolls into view, and the panel still scrolls freely", async ({
		page,
		server,
	}) => {
		const words = ["Small", "persist", "fixation", "retinal", "image", "many"];
		words.push("photoreceptor", "widths", "measured", "neurons", "lateral");
		words.push("geniculate", "nucleus", "microsaccade", "grew", "contrast");
		const start = original.indexOf("\\begin{abstract}");
		const end = original.indexOf("\\end{abstract}");
		let abstract = original.slice(start, end);
		for (const [i, w] of words.entries())
			abstract = abstract.replace(
				w,
				`\\highlight[id=AB, comment={Note ${i}}]{${w}}`,
			);
		const text = (
			original.slice(0, start) +
			abstract +
			original.slice(end)
		).replace(
			"never still",
			"\\highlight[id=AB, comment={Too strong?}]{never still}",
		);
		await openPaper(page);
		await seed(page, server, text, "never still");
		const item = review(page)
			.getByRole("listitem")
			.filter({ hasText: "Too strong?" });
		await expect(item).toHaveCount(1);
		await expect(item).not.toBeInViewport();
		await editor(page).getByText("never still").click();
		await expect(item).toHaveAttribute("aria-current", "true");
		await expect(item).toBeInViewport();
		await review(page).hover();
		await page.mouse.wheel(0, -5000);
		await expect(item).not.toBeInViewport();
	});

	test("Edit comment: the comment's text changes in the source, Escape keeps it, one Undo brings it back, and Ctrl+Enter saves", async ({
		page,
		server,
	}) => {
		const text = original.replace(
			"never still",
			"\\highlight[id=AB, comment={Too strong?}]{never still}",
		);
		await openPaper(page);
		await seed(page, server, text, "never still");
		const item = review(page).getByRole("listitem").filter({ hasText: "AB" });
		const box = item.getByRole("textbox", { name: "Comment" });
		await item.getByText("Too strong?").dblclick();
		await expect(box).toHaveValue("Too strong?");
		await box.fill("Changed");
		await box.press("Escape");
		await expect(box).toHaveCount(0);
		await expect(item).toContainText("Too strong?");
		await item.getByRole("button", { name: "Edit" }).click();
		await box.fill("Too strong? Say 50% {often}.");
		await item.getByRole("button", { name: "Save" }).click();
		await expect
			.poll(() => onDisk(server))
			.toBe(
				original.replace(
					"never still",
					"\\highlight[id=AB, comment={Too strong? Say 50\\% \\{often\\}.}]{never still}",
				),
			);
		await expect(item).toContainText("Say 50% {often}.");
		await editor(page).click();
		await page.keyboard.press("Control+z");
		await expect.poll(() => onDisk(server)).toBe(text);
		await item.getByRole("button", { name: "Edit" }).click();
		await box.fill("Saved with the shortcut");
		await box.press("Control+Enter");
		await expect(box).toHaveCount(0);
		await expect
			.poll(() => onDisk(server))
			.toBe(text.replace("Too strong?", "Saved with the shortcut"));
	});

	test("Edit comment: leaving the box saves it, while Cancel and a blank box keep the old text", async ({
		page,
		server,
	}) => {
		const text = original.replace(
			"never still",
			"\\highlight[id=AB, comment={Too strong?}]{never still}",
		);
		await openPaper(page);
		await seed(page, server, text, "never still");
		const item = review(page).getByRole("listitem").filter({ hasText: "AB" });
		const box = item.getByRole("textbox", { name: "Comment" });
		const edit = item.getByRole("button", { name: "Edit" });
		await edit.click();
		await box.fill("Changed");
		await item.getByRole("button", { name: "Cancel" }).click();
		await expect(box).toHaveCount(0);
		await expect(item).toContainText("Too strong?");
		await edit.click();
		await box.fill("Changed");
		await page.keyboard.press("Tab");
		await page.keyboard.press("Tab");
		await expect(item.getByRole("button", { name: "Cancel" })).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(box).toHaveCount(0);
		await expect(item).toContainText("Too strong?");
		await edit.click();
		await box.fill(" ");
		await editor(page).click();
		await expect(box).toHaveCount(0);
		await expect(item).toContainText("Too strong?");
		await edit.click();
		await box.fill("Softer?");
		await editor(page).click();
		await expect(box).toHaveCount(0);
		await expect
			.poll(() => onDisk(server))
			.toBe(text.replace("Too strong?", "Softer?"));
	});

	const commented = (thread: string) =>
		original.replace(
			"never still",
			`\\highlight[id=AB, comment={${thread}}]{never still}`,
		);

	test("Reply to a comment, Reply needs no preamble lines: the reply is plain text at the end of the comment, even while tracking, and one Undo takes it back", async ({
		page,
		server,
	}) => {
		const text = commented("Too strong?");
		const replied = commented(
			"Too strong?\\newline{}\\textbf{GH:} Yes, for 50\\% of cells.",
		);
		await openPaper(page);
		await seed(page, server, text, "never still");
		const item = review(page).getByRole("listitem").filter({ hasText: "AB" });
		const box = item.getByRole("textbox", { name: "Reply" });
		const reply = item.getByRole("button", { name: "Reply", exact: true });
		// The author is asked for before anything is typed.
		await reply.click();
		const who = page.getByRole("dialog", { name: "Who are you?" });
		await who.getByRole("button", { name: "Cancel" }).click();
		await expect(who).toBeHidden();
		await expect(box).toHaveCount(0);
		await reply.click();
		await confirmAuthor(page);
		await expect(box).toBeFocused();
		await box.fill("Yes, for 50% of cells.");
		await item.getByRole("button", { name: "Save" }).click();
		await expect.poll(() => onDisk(server)).toBe(replied);
		await expect(page.getByRole("dialog")).toHaveCount(0);
		await expect(item.locator(".review-comment")).toHaveText([
			"Too strong?",
			"Yes, for 50% of cells.",
		]);
		await expect(item.locator(".review-meta b")).toHaveText(["AB", "GH"]);
		const dots = item.locator(".author-dot");
		await expect(dots.nth(0)).toHaveClass("author-dot author-0");
		await expect(dots.nth(1)).toHaveClass("author-dot author-1");
		await editor(page).click();
		await page.keyboard.press("Control+z");
		await expect.poll(() => onDisk(server)).toBe(text);

		await page.getByRole("button", { name: "Track changes" }).click();
		await approvePreamble(page);
		await reply.click();
		await box.fill("Yes, for 50% of cells.");
		await box.press("Control+Enter");
		await expect.poll(() => onDisk(server)).toBe(withPreamble(replied));
	});

	test("Reply to a comment: leaving the box saves it, while Escape, Cancel and a blank box add nothing, and a value without braces gets them", async ({
		page,
		server,
	}) => {
		const text = commented("Too strong?").replace("{Too strong?}", "bare");
		await openPaper(page);
		await seed(page, server, text, "never still");
		const item = review(page).getByRole("listitem").filter({ hasText: "AB" });
		const box = item.getByRole("textbox", { name: "Reply" });
		const reply = item.getByRole("button", { name: "Reply", exact: true });
		await reply.click();
		await confirmAuthor(page);
		await box.fill("Dropped");
		await box.press("Escape");
		await expect(box).toHaveCount(0);
		await reply.click();
		await expect(box).toHaveValue("");
		await box.fill("Dropped");
		await item.getByRole("button", { name: "Cancel" }).click();
		await expect(box).toHaveCount(0);
		await reply.click();
		await box.fill(" ");
		await editor(page).click();
		await expect(box).toHaveCount(0);
		await expect(item.locator(".review-comment")).toHaveText(["bare"]);
		await reply.click();
		await box.fill("Kept");
		await editor(page).click();
		await expect(box).toHaveCount(0);
		await expect
			.poll(() => onDisk(server))
			.toBe(commented("bare\\newline{}\\textbf{GH:} Kept"));
	});

	test("Edit one message of a thread, Remove one reply, Resolve a thread: the other messages keep every byte, no LaTeX shows, Remove in a reply's box asks first and one Undo brings the reply back, and Resolve removes them all", async ({
		page,
		server,
	}) => {
		const thread = (second: string) =>
			commented(
				`Too $x$ strong?\\newline{}\\textbf{RR:} ${second}\\newline{}\\textbf{AB:} Thanks.`,
			);
		await openPaper(page);
		await seed(page, server, thread("No, 50\\%."), "never still");
		await expect(editor(page).locator(".rich-highlight")).toHaveAttribute(
			"title",
			"Comment by AB: Too $x$ strong?\nRR: No, 50%.\nAB: Thanks.",
		);
		const item = review(page).getByRole("listitem").filter({ hasText: "AB" });
		const box = item.getByRole("textbox", { name: "Comment" });
		await item.getByRole("button", { name: "Edit reply by RR" }).click();
		await expect(box).toHaveValue("No, 50%.");
		await box.fill("Yes: {all}.");
		await item.getByRole("button", { name: "Save" }).click();
		await expect.poll(() => onDisk(server)).toBe(thread("Yes: \\{all\\}."));
		await item.getByText("Thanks.").dblclick();
		await expect(box).toHaveValue("Thanks.");
		await box.press("Escape");
		// Each message's Edit is beside its author.
		const heads = item.locator(".review-meta");
		await expect(heads.getByRole("button")).toHaveText([
			"Edit",
			"Edit",
			"Edit",
		]);
		const buttons = item.locator(".review-edit").getByRole("button");
		await heads.first().getByRole("button", { name: "Edit" }).click();
		await expect(box).toHaveValue("Too $x$ strong?");
		await expect(buttons).toHaveText(["Save", "Cancel"]);
		await box.press("Escape");
		await item.getByRole("button", { name: "Edit reply by RR" }).click();
		await expect(buttons).toHaveText(["Save", "Cancel", "Remove"]);
		// Not sure after all: the box and what was typed in it stay, unsaved.
		await box.fill("Half a thought");
		const sure = page.getByRole("dialog", { name: "Remove this reply?" });
		for (const back of ["Cancel", "Escape"]) {
			await buttons.getByText("Remove").click();
			await expect(sure).toContainText("RR");
			await sure.getByRole("heading").click();
			if (back === "Escape") await page.keyboard.press("Escape");
			else await sure.getByRole("button", { name: "Cancel" }).click();
			await expect(sure).toBeHidden();
			await expect(box).toHaveValue("Half a thought");
			await expect(box).toBeFocused();
		}
		expect(onDisk(server)).toBe(thread("Yes: \\{all\\}."));
		await buttons.getByText("Remove").click();
		await sure.getByRole("button", { name: "Remove" }).click();
		await expect(sure).toBeHidden();
		await expect(box).toHaveCount(0);
		await expect
			.poll(() => onDisk(server))
			.toBe(commented("Too $x$ strong?\\newline{}\\textbf{AB:} Thanks."));
		await expect(item.locator(".review-comment")).toHaveText([
			"Too $x$ strong?",
			"Thanks.",
		]);
		await editor(page).click();
		await page.keyboard.press("Control+z");
		await expect.poll(() => onDisk(server)).toBe(thread("Yes: \\{all\\}."));
		await item.getByRole("button", { name: "Resolve" }).click();
		await expect.poll(() => onDisk(server)).toBe(original);
	});
});

const tracked = original.replace(
	"The eyes are never still. Even",
	"The eyes are \\added[id=AB]{never }\\deleted[id=AB]{always }\\replaced[id=AB]{still}{moving}. \\highlight[id=AB, comment={ok}]{Even}",
);

test.describe("tracked changes", () => {
	test("Accept all: every tracked change is applied and comments stay", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		await seed(page, server, tracked, "always");
		await expect(page.getByRole("button", { name: /Review/ })).toContainText(
			"4",
		);
		await review(page).getByRole("button", { name: "Accept all" }).click();
		await expect
			.poll(() => onDisk(server))
			.toBe(
				original.replace(
					"never still. Even",
					"never still. \\highlight[id=AB, comment={ok}]{Even}",
				),
			);
	});

	test("Reject all: every tracked change is undone and comments stay", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		await seed(page, server, tracked, "always");
		await review(page).getByRole("button", { name: "Reject all" }).click();
		await expect
			.poll(() => onDisk(server))
			.toBe(
				original.replace(
					"The eyes are never still. Even",
					"The eyes are always moving. \\highlight[id=AB, comment={ok}]{Even}",
				),
			);
		await editor(page).click();
		await page.keyboard.press("Control+z");
		await expect.poll(() => onDisk(server)).toBe(tracked);
	});

	test("Accept and reject one change at a time", async ({ page, server }) => {
		await openPaper(page);
		await seed(page, server, tracked, "always");
		await review(page)
			.getByRole("listitem")
			.filter({ hasText: "always" })
			.getByRole("button", { name: "Accept" })
			.click();
		await review(page)
			.getByRole("listitem")
			.filter({ hasText: "never" })
			.getByRole("button", { name: "Reject" })
			.click();
		await expect
			.poll(() => onDisk(server))
			.toBe(
				tracked.replace("\\added[id=AB]{never }\\deleted[id=AB]{always }", ""),
			);
	});

	test("Default plain edit: with tracking off, typing leaves no markup", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		await expect(
			page.getByRole("button", { name: "Track changes" }),
		).toHaveAttribute("aria-pressed", "false");
		await select(page, "never still.");
		await page.keyboard.press("ArrowRight");
		await page.keyboard.type(" Really");
		await expect
			.poll(() => onDisk(server))
			.toBe(original.replace("never still.", "never still. Really"));
	});

	test("Tracked edit: typing a word gives one \\added, replacing one gives \\replaced", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		await page.getByRole("button", { name: "Track changes" }).click();
		await confirmAuthor(page);
		await approvePreamble(page);
		await expect(
			page.getByRole("button", { name: "Track changes" }),
		).toHaveAttribute("aria-pressed", "true");

		await select(page, "never still.");
		await page.keyboard.press("ArrowRight");
		await page.keyboard.type(" Really");
		const typed = withPreamble(original).replace(
			"never still.",
			"never still.\\added[id=GH]{ Really}",
		);
		await expect.poll(() => onDisk(server)).toBe(typed);

		await select(page, "drift");
		await page.keyboard.type("wander");
		await expect
			.poll(() => onDisk(server))
			.toBe(typed.replace("drift", "\\replaced[id=GH]{wander}{drift}"));
		await expect(editor(page).getByText("\\replaced")).toHaveCount(0);

		await page.keyboard.press("Control+z");
		await page.keyboard.press("Control+z");
		await page.keyboard.press("Control+z");
		await expect.poll(() => onDisk(server)).not.toContain("wander");
	});

	test("Tracked edit: an edit that cannot be tracked goes in plainly and says so", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		await page.getByRole("button", { name: "Track changes" }).click();
		await confirmAuthor(page);
		await approvePreamble(page);
		await select(page, "\\vdeg{0.5");
		await page.keyboard.press("ArrowRight");
		await page.keyboard.type("1");
		await expect(page.getByText("was not tracked")).toBeVisible();
		await expect.poll(() => onDisk(server)).toContain("\\vdeg{0.51}");
	});

	test("Markup off: a clean reading view that hides deletions and comments and changes no bytes", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		await seed(page, server, tracked, "always");
		const markup = page.getByRole("button", { name: "Markup" });
		await expect(markup).toHaveAttribute("aria-pressed", "true");
		await markup.click();
		await expect(markup).toHaveAttribute("aria-pressed", "false");
		await expect(editor(page).getByText("always")).toHaveCount(0);
		await expect(editor(page).getByText("moving")).toHaveCount(0);
		await expect(
			editor(page).locator(".rich-highlight, .rich-added, .rich-deleted"),
		).toHaveCount(0);
		await expect(editor(page)).toContainText("The eyes are never still. Even");
		await expect(review(page)).toHaveCount(0);
		expect(onDisk(server)).toBe(tracked);

		// Backspace just after hidden deleted text removes the visible
		// character before it, never the hidden text.
		await select(page, "still");
		await page.keyboard.press("ArrowLeft");
		await page.keyboard.press("Backspace");
		await expect
			.poll(() => onDisk(server))
			.toBe(tracked.replace("{never }", "{never}"));

		// A tracked edit made while markup is hidden is recorded in full.
		await page.getByRole("button", { name: "Track changes" }).click();
		await confirmAuthor(page);
		await approvePreamble(page);
		await select(page, "drift");
		await page.keyboard.type("wander");
		await expect
			.poll(() => onDisk(server))
			.toBe(
				withPreamble(tracked)
					.replace("{never }", "{never}")
					.replace("drift", "\\replaced[id=GH]{wander}{drift}"),
			);
		await expect(editor(page).getByText("drift")).toHaveCount(0);
		await expect(editor(page)).toContainText("wander");

		await markup.click();
		await expect(editor(page).getByText("always")).toBeVisible();
		await expect(review(page)).toBeVisible();
	});

	test("Backspace beside hidden markup never breaks a macro", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		await seed(page, server, tracked, "always");
		await select(page, "always");
		await page.keyboard.press("ArrowLeft");
		await page.keyboard.press("Backspace");
		await page.keyboard.press("Backspace");
		await expect
			.poll(() => onDisk(server))
			.toBe(tracked.replace("\\added[id=AB]{never }", "\\added[id=AB]{neve}"));
	});

	test("Deleting a commented sentence: deleting it again with the space before it stays tracked and keeps the comment", async ({
		page,
		server,
	}) => {
		const sentence = "We recorded \\NumNeurons{} cells.";
		const comment = "\\highlight[id=AB, comment={why}]{";
		const text = original.replace(
			"never still. Even",
			`never still. ${comment}${sentence}} Even`,
		);
		await openPaper(page);
		await seed(page, server, text, "We recorded");
		await page.getByRole("button", { name: "Track changes" }).click();
		await confirmAuthor(page);
		await approvePreamble(page);

		await select(page, sentence);
		await page.keyboard.press("Backspace");
		const struck = `${comment}\\deleted[id=GH]{${sentence}}}`;
		await expect
			.poll(() => onDisk(server))
			.toBe(withPreamble(text).replace(`${comment}${sentence}}`, struck));

		await select(page, ` ${comment}\\deleted[id=GH]{${sentence}`);
		await page.keyboard.press("Backspace");
		await expect
			.poll(() => onDisk(server))
			.toBe(
				withPreamble(text).replace(
					` ${comment}${sentence}}`,
					`\\deleted[id=GH]{ }${struck}`,
				),
			);
		await expect(page.getByText("was not tracked")).toHaveCount(0);

		await page.keyboard.press("Control+z");
		await expect
			.poll(() => onDisk(server))
			.toBe(withPreamble(text).replace(`${comment}${sentence}}`, struck));
	});

	test("Typing after deleted text: a click at the end of struck-out text and typing gives \\added after it", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		await seed(page, server, tracked, "always");
		await page.getByRole("button", { name: "Track changes" }).click();
		await confirmAuthor(page);
		await approvePreamble(page);

		const struck = editor(page).locator(".rich-deleted", { hasText: "always" });
		const box = await struck.boundingBox();
		if (!box) throw new Error("no struck-out text");
		await struck.click({ position: { x: box.width - 1, y: box.height / 2 } });
		await page.keyboard.type("X");
		await expect
			.poll(() => onDisk(server))
			.toBe(
				withPreamble(tracked).replace(
					"\\deleted[id=AB]{always }",
					"\\deleted[id=AB]{always }\\added[id=GH]{X}",
				),
			);
		await expect(page.getByText("was not tracked")).toHaveCount(0);
	});
});

test("A comment and a tracked change added in the browser build into a PDF", async ({
	page,
	server,
}) => {
	test.setTimeout(90_000);
	await openPaper(page);
	await select(page, "never still");
	await page.getByRole("button", { name: "Comment" }).click();
	await page.getByLabel("Your comment").fill("Check & cite");
	await page.getByRole("button", { name: "Add comment" }).click();
	await confirmAuthor(page);
	await approvePreamble(page);
	await page.getByRole("button", { name: "Track changes" }).click();
	await select(page, "drift");
	await page.keyboard.type("wander");
	await expect.poll(() => onDisk(server)).toContain("\\replaced[id=GH]");
	await page.getByRole("button", { name: "Build PDF" }).click();
	await expect(page.locator('[data-page="1"] canvas')).toHaveCount(1, {
		timeout: 60_000,
	});
	await expect(page.getByText("The PDF could not be built")).toHaveCount(0);
	await showSource(page);
	await expect(editor(page).getByText("\\highlight[id=GH")).toBeVisible();
});

test("Add comment: a comment in a caption the manuscript's own figure macro passes on, through another macro, is added and the PDF builds", async ({
	page,
	server,
}) => {
	test.setTimeout(90_000);
	await openPaper(page);
	const macros = [
		"\\newcommand{\\fig}[3]{\\begin{figure}\\includegraphics[width=0.6\\linewidth]{#1}\\caption{#2}\\label{#3}\\end{figure}}",
		"\\newcommand{\\figsplit}[4]{\\fig{#1}{#2}{#3}\\begin{figure}\\caption{#4}\\end{figure}}",
	].join("\n");
	const text = original
		.replace("\\begin{document}", `${macros}\n\\begin{document}`)
		.replace(
			"\\begin{figure}[ht]",
			"\\figsplit{figures/trace.png}{Gain across the session.}{fig:split}{Its panels, continued.}\n\\begin{figure}[ht]",
		);
	await seed(page, server, text, "Gain across the session.");
	await select(page, "across the session");
	await page.getByRole("button", { name: "Comment" }).click();
	await page.getByLabel("Your comment").fill("Which session?");
	await page.getByRole("button", { name: "Add comment" }).click();
	await confirmAuthor(page);
	await approvePreamble(page);
	await expect
		.poll(() => onDisk(server))
		.toBe(
			withPreamble(text).replace(
				"across the session",
				"\\highlight[id=GH, comment={Which session?}]{across the session}",
			),
		);
	await page.getByRole("button", { name: "Build PDF" }).click();
	await expect(page.locator('[data-page="1"] canvas')).toHaveCount(1, {
		timeout: 60_000,
	});
	await expect(page.getByText("The PDF could not be built")).toHaveCount(0);
});

test("Add comment: a comment in a table caption is drawn inline and the PDF builds", async ({
	page,
	server,
}) => {
	test.setTimeout(90_000);
	await openPaper(page);
	await select(page, "Response gain by stimulus contrast");
	await page.getByRole("button", { name: "Comment" }).click();
	await page.getByLabel("Your comment").fill("Which units?");
	await page.getByRole("button", { name: "Add comment" }).click();
	await confirmAuthor(page);
	await approvePreamble(page);
	await expect
		.poll(() => onDisk(server))
		.toBe(
			withPreamble(original).replace(
				"Response gain by stimulus contrast",
				"\\highlight[id=GH, comment={Which units?}]{Response gain by stimulus contrast}",
			),
		);
	await page.getByRole("button", { name: "Build PDF" }).click();
	await expect(page.locator('[data-page="1"] canvas')).toHaveCount(1, {
		timeout: 60_000,
	});
	await expect(page.getByText("The PDF could not be built")).toHaveCount(0);
});

// A manuscript shaped like the one that showed text popping in while
// scrolling: one long paragraph per line, many inline formulas.
function largeManuscript(): string {
	const sentence =
		"Responses near $x_{i}^{2} + \\alpha$ grew \\emph{steadily} with contrast \\citep{rolfs2009}, and the gain $g = R_{\\text{post}} / R_{\\text{pre}}$ stayed above one. ";
	const lines = ["\\documentclass{article}", "\\begin{document}"];
	for (let i = 0; i < 300; i++) {
		lines.push(`Paragraph ${i}. ${sentence.repeat(8)}`, "");
		if (i % 25 === 0)
			lines.push("\\begin{equation}", `E_{${i}} = mc^2`, "\\end{equation}", "");
	}
	lines.push("\\end{document}", "");
	return lines.join("\n");
}

test("Large manuscript: a quiet poll redraws nothing, and scrolling stays quick", async ({
	page,
	server,
}) => {
	test.setTimeout(60_000);
	await openPaper(page);
	await seed(page, server, largeManuscript(), "Paragraph 0.");
	const added = () =>
		page.evaluate(async () => {
			const content = document.querySelector(".cm-content") as HTMLElement;
			let n = 0;
			const watch = new MutationObserver((list) => {
				for (const m of list)
					for (const node of m.addedNodes)
						if (
							node instanceof HTMLElement &&
							/rich-(math|chip)/.test(node.className)
						)
							n++;
			});
			watch.observe(content, { childList: true, subtree: true });
			// Two polls of the disk check.
			await new Promise((r) => setTimeout(r, 4500));
			watch.disconnect();
			return n;
		});
	expect(await added()).toBe(0);

	// After an edit, its save, and the polls that follow, only text changed.
	await select(page, "Paragraph 3.");
	await page.keyboard.press("ArrowRight");
	await page.keyboard.type("x");
	await expect(page.getByText("Saved", { exact: true })).toBeVisible();
	expect(await added()).toBe(0);

	// Each jump of a few screens draws new lines; the bound is generous so
	// only a gross regression (re-rendering every formula) fails it.
	const slowest = await page.evaluate(async () => {
		const scroller = document.querySelector(".cm-scroller") as HTMLElement;
		const frame = () => new Promise((r) => requestAnimationFrame(r));
		let worst = 0;
		while (
			scroller.scrollTop + scroller.clientHeight <
			scroller.scrollHeight - 10
		) {
			const start = performance.now();
			scroller.scrollTop += 2500;
			await frame();
			await frame();
			worst = Math.max(worst, performance.now() - start);
		}
		return worst;
	});
	expect(slowest).toBeLessThan(1000);
});

/**
 * Sixty parts, each with prose over several source lines, a deleted passage,
 * a comment, and an equation: long enough to scroll, and laid out very
 * differently in Rich text, in Source, and with Markup off.
 */
function partsManuscript(): string {
	const lines = [
		"\\documentclass{article}",
		"\\usepackage{changes}",
		"\\begin{document}",
		"",
	];
	for (let i = 1; i <= 60; i++)
		lines.push(
			`\\section{Part ${i}}`,
			"",
			`Paragraph ${i} opens with marker${i} and runs on across several`,
			"source lines, which the inline view joins into one paragraph.",
			"\\deleted[id=AB]{An author struck out this passage, which runs on long enough to wrap and take real height while markup shows.}",
			"\\highlight[id=AB, comment={Is this right?}]{The text goes on.}",
			"",
			"\\begin{equation}",
			`  E_{${i}} = \\int_0^1 f(x)\\,dx`,
			"\\end{equation}",
			"",
		);
	lines.push("\\end{document}", "");
	return lines.join("\n");
}

/** The cursor's height on screen, or null while it is not drawn. */
const cursorAt = async (page: Page) =>
	(await page.locator(".cm-cursor-primary").boundingBox())?.y ?? null;

/** The height on screen of the first `text` the editor shows, or null. */
const textAt = (page: Page, text: string) =>
	page.locator(".cm-content").evaluate((content, text) => {
		const walk = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
		for (let n = walk.nextNode(); n; n = walk.nextNode()) {
			const at = n.textContent?.indexOf(text) ?? -1;
			if (at < 0) continue;
			const range = document.createRange();
			range.setStart(n, at);
			range.setEnd(n, at + text.length);
			return range.getBoundingClientRect().top;
		}
		return null;
	}, text);

/** Expects `height` to come back to `y`, give or take `slack` pixels. */
const expectNear = (
	height: () => Promise<number | null>,
	y: number,
	slack = 2,
) =>
	expect
		.poll(async () =>
			Math.abs(((await height()) ?? Number.POSITIVE_INFINITY) - y),
		)
		.toBeLessThanOrEqual(slack);

test.describe("switching views keeps the place", () => {
	test("Switch views: the cursor keeps its height, its row is marked, and typing goes on there", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		await seed(page, server, partsManuscript(), "marker1 ");
		await select(page, "marker40 and");
		await page.keyboard.press("ArrowRight");
		const y = (await cursorAt(page)) as number;
		expect(y).not.toBeNull();
		for (const name of ["Source", "Rich text", "Source"]) {
			await page.getByRole("button", { name, exact: true }).click();
			await expectNear(() => cursorAt(page), y);
			await expect(editor(page)).toBeFocused();
			const band = await page.locator(".place-mark").boundingBox();
			expect(band).not.toBeNull();
			expect(band?.y).toBeLessThanOrEqual(y + 1);
			expect((band?.y ?? 0) + (band?.height ?? 0)).toBeGreaterThan(y);
			// It spans the text, not just the left edge.
			const text = await page.locator(".cm-content").boundingBox();
			expect(band?.x).toBeLessThanOrEqual(text?.x ?? 0);
			expect((band?.x ?? 0) + (band?.width ?? 0)).toBeGreaterThanOrEqual(
				(text?.x ?? 0) + (text?.width ?? 0) - 1,
			);
		}
		await page.keyboard.type("X");
		await expect.poll(() => onDisk(server)).toContain("marker40 andX runs");
	});

	test("Switch views with the cursor scrolled away: the line at the top stays at the top", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		await seed(page, server, partsManuscript(), "marker1 ");
		await select(page, "marker10 and");
		// Scroll the cursor away, then bring marker30's line to the top.
		const scroller = page.locator(".cm-scroller");
		await scroller.hover();
		for (let i = 0; i < 80 && (await textAt(page, "marker30")) === null; i++)
			await page.mouse.wheel(0, 250);
		const top = (await scroller.boundingBox())?.y ?? 0;
		await page.mouse.wheel(
			0,
			((await textAt(page, "marker30")) ?? 0) - top - 4,
		);
		await expectNear(() => textAt(page, "marker30"), top + 4, 4);
		const y = (await textAt(page, "marker30")) as number;
		await page.getByRole("button", { name: "Source", exact: true }).click();
		// The line at the top edge is held; lines differ in height between the
		// views, so the text below it may move by less than a line.
		await expectNear(() => textAt(page, "marker30"), y, 24);
		await expect(editor(page)).toBeFocused();
	});

	test("Markup toggle: the cursor keeps its height and typing goes on there", async ({
		page,
		server,
	}) => {
		await openPaper(page);
		await seed(page, server, partsManuscript(), "marker1 ");
		await select(page, "marker40 and");
		await page.keyboard.press("ArrowRight");
		const y = (await cursorAt(page)) as number;
		expect(y).not.toBeNull();
		const markup = page.getByRole("button", { name: "Markup" });
		for (const pressed of ["false", "true"]) {
			await markup.click();
			await expect(markup).toHaveAttribute("aria-pressed", pressed);
			await expectNear(() => cursorAt(page), y);
			await expect(editor(page)).toBeFocused();
		}
		await page.keyboard.type("X");
		await expect.poll(() => onDisk(server)).toContain("marker40 andX runs");
	});
});
