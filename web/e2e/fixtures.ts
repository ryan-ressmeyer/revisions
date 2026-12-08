import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { test as base, expect, type Page } from "@playwright/test";

const root = resolve(import.meta.dirname, "../..");
const binary = join(
	root,
	"bin",
	process.platform === "win32" ? "revisions.exe" : "revisions",
);

/** The seeded repository every test can open. */
export const PAPER = {
	url: "https://github.com/ada/paper",
	id: "github.com/ada/paper",
};

export interface Fake {
	apiUrl: string;
	webUrl: string;
	token: string;
	/** Directory holding the bare repositories as `<owner>/<name>.git`. */
	remotes: string;
}

export interface Server {
	url: string;
	/** REVISIONS_HOME: clones are at `<home>/<host>/<owner>/<name>`. */
	home: string;
	configDir: string;
	cacheDir: string;
	/** The clone of {@link PAPER} once it is opened. */
	paper: string;
	/** Resolves with the exit code once the process has ended. */
	exited: Promise<number | null>;
	stop(): Promise<void>;
}

/**
 * Starts bin/revisions, or `program`, on fresh temporary directories, pointed
 * at `fake` and signed in unless `env` empties REVISIONS_GITHUB_TOKEN.
 */
export async function startServer(
	fake: Fake,
	env: Record<string, string> = {},
	program = binary,
): Promise<Server> {
	const dir = mkdtempSync(join(tmpdir(), "revisions-e2e-"));
	const port = await freePort();
	const home = join(dir, "home");
	const child = spawn(program, ["--no-browser", "--port", String(port)], {
		stdio: "inherit",
		env: {
			...process.env,
			REVISIONS_HOME: home,
			REVISIONS_CONFIG_DIR: join(dir, "config"),
			REVISIONS_CACHE_DIR: join(dir, "cache"),
			REVISIONS_GITHUB_API_URL: fake.apiUrl,
			REVISIONS_GITHUB_URL: fake.webUrl,
			REVISIONS_GITHUB_CLIENT_ID: "e2e",
			REVISIONS_TOKEN_STORE: "file",
			REVISIONS_GITHUB_TOKEN: fake.token,
			...env,
		},
	});
	const exited = once(child, "exit");
	const url = `http://127.0.0.1:${port}`;
	const stop = async () => {
		child.kill();
		await exited;
		rmSync(dir, { recursive: true, force: true });
	};
	try {
		await waitForPing(url, child);
	} catch (error) {
		await stop();
		throw error;
	}
	return {
		url,
		home,
		configDir: join(dir, "config"),
		cacheDir: join(dir, "cache"),
		paper: join(home, PAPER.id),
		exited: exited.then(([code]) => code as number | null),
		stop,
	};
}

/**
 * One GitHub fake per worker, with {@link PAPER} seeded from
 * testdata/manuscript and the device flow approving on the first poll. Every
 * test gets its own server, and `page` navigates relative to it. A file sets
 * extra environment for its server with `test.use({ serverEnv: {...} })`.
 */
export const test = base.extend<
	{ serverEnv: Record<string, string>; server: Server },
	{ fake: Fake }
>({
	fake: [
		// biome-ignore lint/correctness/noEmptyPattern: Playwright reads fixture dependencies from the destructuring
		async ({}, use) => {
			const fake = await startFake();
			await use(fake);
			await fake.stop();
		},
		{ scope: "worker" },
	],

	serverEnv: [{}, { option: true }],

	server: async ({ fake, serverEnv }, use) => {
		const server = await startServer(fake, serverEnv);
		try {
			await use(server);
		} finally {
			await server.stop();
		}
	},

	baseURL: async ({ server }, use) => {
		await use(server.url);
	},
});

export { expect };

/**
 * Starts a GitHub fake with {@link PAPER} seeded from testdata/manuscript
 * and the device flow approving on the first poll. `args` adds flags, such
 * as `-push=false`.
 */
export async function startFake(
	args: string[] = [],
): Promise<Fake & { stop(): Promise<void> }> {
	const program = process.env.REVISIONS_E2E_GITHUBFAKE;
	if (!program) throw new Error("global-setup did not build githubfake");
	const remotes = mkdtempSync(join(tmpdir(), "revisions-remotes-"));
	const child = spawn(
		program,
		[
			"-remotes",
			remotes,
			"-seed",
			`ada/paper=${join(root, "testdata/manuscript")}`,
			"-auto-approve",
			...args,
		],
		{ stdio: ["ignore", "pipe", "inherit"] },
	);
	const exited = once(child, "exit");
	const line = await firstLine(child);
	return {
		...JSON.parse(line),
		remotes,
		stop: async () => {
			child.kill();
			await exited;
			rmSync(remotes, { recursive: true, force: true });
		},
	};
}

/**
 * Pastes {@link PAPER}'s URL on the home screen and waits for the editor.
 * `home` is the home screen's address, by default that of the test's server.
 */
export async function openPaper(page: Page, home = "/") {
	await page.goto(home);
	await page.getByLabel("GitHub link").fill(PAPER.url);
	await page.getByRole("button", { name: "Open" }).click();
	await expect(page.getByRole("textbox", { name: "Source" })).toBeVisible({
		timeout: 15_000,
	});
}

/** Answers the one-time author dialog with the suggested values. */
export async function confirmAuthor(page: Page) {
	const dialog = page.getByRole("dialog", { name: "Who are you?" });
	await expect(dialog.getByLabel("Author ID")).toHaveValue("GH");
	await expect(dialog.getByLabel("Your name")).toHaveValue("Gale Harper");
	await dialog.getByRole("button", { name: "Save" }).click();
	await expect(dialog).toBeHidden();
}

/** The dialog that asks before Revisions adds its lines to main.tex. */
export const preambleDialog = (page: Page) =>
	page.getByRole("dialog", { name: "Add lines to the preamble of main.tex?" });

/** Approves the lines Revisions adds to main.tex before the first markup. */
export async function approvePreamble(page: Page) {
	const dialog = preambleDialog(page);
	await dialog
		.getByRole("button", { name: "Add the lines and continue" })
		.click();
	await expect(dialog).toBeHidden();
}

/** Opens `path` from the file tree, expanding the folders on the way. */
export async function openFromTree(page: Page, path: string) {
	const tree = page.getByRole("tree", { name: "Files" });
	const parts = path.split("/");
	for (let i = 1; i < parts.length; i++) {
		const folder = tree.locator(`[data-path="${parts.slice(0, i).join("/")}"]`);
		if ((await folder.getAttribute("aria-expanded")) !== "true")
			await folder.click();
	}
	await tree.locator(`[data-path="${path}"]`).click();
}

/** The name of the file open in the editor, in the editor's toolbar. */
export const openFileName = (page: Page) =>
	page.getByRole("region", { name: "Editor" }).locator(".file-name");

/** Switches the editor to Source mode, where every character shows. */
export async function showSource(page: Page) {
	const button = page.getByRole("button", { name: "Source", exact: true });
	if ((await button.getAttribute("aria-pressed")) !== "true")
		await button.click();
	await expect(button).toHaveAttribute("aria-pressed", "true");
}

/** The text of the source editor, one line per CodeMirror line. Switches
 * to Source mode first. */
export async function editorText(page: Page): Promise<string> {
	await showSource(page);
	return page
		.locator(".cm-content")
		.evaluate((el) =>
			[...el.querySelectorAll(".cm-line")]
				.map((line) => line.textContent)
				.join("\n"),
		);
}

async function firstLine(child: ChildProcess): Promise<string> {
	if (!child.stdout) throw new Error("no stdout");
	const lines = createInterface({ input: child.stdout });
	for await (const line of lines) return line;
	throw new Error("githubfake exited without printing its address");
}

// A free port rather than a fixed one, so that several worktrees can run their
// end-to-end tests at the same time.
function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const probe = createServer().once("error", reject);
		probe.listen(0, "127.0.0.1", () => {
			const { port } = probe.address() as AddressInfo;
			probe.close(() => resolve(port));
		});
	});
}

async function waitForPing(url: string, child: { exitCode: number | null }) {
	for (let attempt = 0; attempt < 100; attempt++) {
		if (child.exitCode !== null) break;
		const up = await fetch(`${url}/api/ping`).then(
			(r) => r.ok,
			() => false,
		);
		if (up) return;
		await new Promise((r) => setTimeout(r, 50));
	}
	throw new Error(`bin/revisions did not start at ${url}; run make build`);
}

/** The block that wraps long highlights and widens the page for margin notes. */
export const layoutBlock = [
	"% Added by Revisions: draw highlights that wrap, and widen the page to give margin notes a column.",
	"\\edef\\RevisionsHighlight{\\csname Changes@optionhighlightmarkup\\endcsname}\\def\\RevisionsBackground{background}",
	"\\IfFileExists{tikzmarklibraryhighlighting.code.tex}{\\let\\RevisionsTikzmark\\relax}{}",
	"\\def\\RevisionsColumn{\\ifdefined\\RevisionsColumns\\else\\newcount\\RevisionsColumns\\gdef\\RevisionsColumnNow{0}\\expandafter\\def\\csname page@node\\endcsname{\\RevisionsPageNode}% marks where each page's main text starts and ends",
	"\\AddToHook{cmd/@makecol/before}{\\global\\advance\\RevisionsColumns1 \\xdef\\RevisionsColumnNow{\\the\\RevisionsColumns}\\edef\\RevisionsDepth{\\the\\dp255}\\setbox255\\vbox to\\ht255{\\pgfmark{RevisionsColumnTop\\RevisionsColumnNow}\\unvbox255\\kern-\\RevisionsDepth\\pgfmark{RevisionsColumnEnd\\RevisionsColumnNow}\\nointerlineskip\\hbox{\\vrule height0pt depth\\RevisionsDepth width0pt}}}",
	"\\AddToHook{shipout/after}{\\gdef\\RevisionsColumnNow{0}}\\fi}",
	"\\def\\RevisionsAt#1#2#3{\\pgfextractx{\\dimen0}{\\pgfpointanchor{#1}{center}}\\edef#2{\\the\\dimen0}\\pgfextracty{\\dimen0}{\\pgfpointanchor{#1}{center}}\\edef#3{\\the\\dimen0}}",
	"\\def\\RevisionsPageNode{\\path(current page.north west)++(1in+\\hoffset+\\oddsidemargin,-1in-\\voffset-\\topmargin-\\headheight-\\headsep-\\topskip)coordinate(RevisionsNW)++(\\textwidth,\\topskip-\\textheight)coordinate(RevisionsSE);% the first and last baselines of the main text, or the text area",
	"\\iftikzmarkoncurrentpage{RevisionsColumnTop\\RevisionsColumnNow}\\path(pic cs:RevisionsColumnTop\\RevisionsColumnNow)coordinate(RevisionsTop)(pic cs:RevisionsColumnEnd\\RevisionsColumnNow)coordinate(RevisionsEnd)(RevisionsNW|-RevisionsTop)++(0,-\\topskip)coordinate(RevisionsNW)(RevisionsSE|-RevisionsEnd)coordinate(RevisionsSE);\\fi",
	"\\RevisionsAt{RevisionsNW}\\RevisionsLeft\\RevisionsTop\\RevisionsAt{RevisionsSE}\\RevisionsRight\\RevisionsBottom\\node[minimum width=\\RevisionsRight-\\RevisionsLeft,minimum height=\\RevisionsTop-\\RevisionsBottom,anchor=north west,line width=0mm,inner sep=0pt,outer sep=0pt](page)at(RevisionsNW){};}",
	"\\ifx\\RevisionsHighlight\\RevisionsBackground\\ifdefined\\sethighlightmarkup\\ifdefined\\AddToHook\\ifdefined\\RevisionsTikzmark",
	"\\usepackage{tikz}\\usetikzlibrary{tikzmark}\\usetikzmarklibrary{highlighting}\\RevisionsColumn\\newcount\\RevisionsHighlights",
	"\\expandafter\\let\\expandafter\\RevisionsDrawBand\\csname hl@draw\\endcsname\\def\\RevisionsMiddle{page.north westpage.south east}% no band on a page of floats",
	"\\expandafter\\def\\csname hl@draw\\endcsname#1#2#3{\\def\\RevisionsBand{#2#3}\\ifx\\RevisionsBand\\RevisionsMiddle\\ifnum\\RevisionsColumnNow=0 \\else\\RevisionsDrawBand{#1}{#2}{#3}\\fi\\else\\RevisionsDrawBand{#1}{#2}{#3}\\fi}",
	"\\tikzset{revisions highlight/.style 2 args={highlighter/initial height=#1,highlighter/final height=#1,highlighter/initial depth=#2,highlighter/final depth=#2,highlighter/initial offset=1pt,highlighter/final offset=1pt,highlighter/left margin=1pt,highlighter/right margin=1pt,rounded corners=1pt}}",
	"\\sethighlightmarkup{\\leavevmode\\global\\advance\\RevisionsHighlights1 \\xglobal\\colorlet{RevisionsHighlight\\the\\RevisionsHighlights}{authorcolor!30}\\edef\\RevisionsStart{\\noexpand\\StartHighlighting[fill=RevisionsHighlight\\the\\RevisionsHighlights,revisions highlight={\\the\\dimexpr.7\\baselineskip}{\\the\\dimexpr.3\\baselineskip}]}\\RevisionsStart#1\\StopHighlighting}",
	"\\fi\\fi\\fi\\fi",
	"\\def\\RevisionsMarks#1#2{\\tikzmark{RevisionsStrikeStart#1}#2\\tikzmark{RevisionsStrikeEnd#1}}% strike deleted text from where it starts and ends, never reading it",
	"\\def\\RevisionsStrike#1#2#3#4{\\def\\RevisionsHere{#4}\\iftikzmarkoncurrentpage{RevisionsStrikeStart#1}\\def\\RevisionsHere{1}\\fi\\def\\RevisionsDone{0}\\iftikzmarkoncurrentpage{RevisionsStrikeEnd#1}\\def\\RevisionsDone{1}\\fi\\iftikzmarkexists{RevisionsStrikeEnd#1}\\else\\def\\RevisionsDone{1}\\def\\RevisionsHere{0}\\fi",
	"\\ifnum\\RevisionsHere=1 \\RevisionsStrikePage{#1}{#2}{#3}\\fi\\ifnum\\RevisionsDone=0 \\xdef\\RevisionsPending{\\unexpanded\\expandafter{\\RevisionsPending}\\noexpand\\RevisionsStrike{#1}{#2}{#3}{\\RevisionsHere}}\\fi}% on a later page, or begun on this one",
	"\\def\\RevisionsStrikePage#1#2#3{\\begin{tikzpicture}[remember picture,overlay,line width=.4pt,color=RevisionsStrike#1]\\RevisionsPageNode\\path(RevisionsNW)coordinate(RevisionsFrom)(RevisionsSE)coordinate(RevisionsTo);",
	"\\def\\RevisionsStarts{0}\\iftikzmarkoncurrentpage{RevisionsStrikeStart#1}\\def\\RevisionsStarts{1}\\path(pic cs:RevisionsStrikeStart#1)coordinate(RevisionsFrom);\\fi",
	"\\def\\RevisionsEnds{0}\\iftikzmarkoncurrentpage{RevisionsStrikeEnd#1}\\def\\RevisionsEnds{1}\\path(pic cs:RevisionsStrikeEnd#1)coordinate(RevisionsTo);\\fi",
	"\\RevisionsAt{RevisionsFrom}\\RevisionsXs\\RevisionsYs\\RevisionsAt{RevisionsTo}\\RevisionsXe\\RevisionsYe\\edef\\RevisionsN{\\the\\numexpr\\dimexpr\\RevisionsYs-\\RevisionsYe\\relax/\\dimexpr#2\\relax\\relax}\\ifnum\\RevisionsN<0 \\def\\RevisionsN{0}\\fi",
	"\\ifnum\\RevisionsStarts\\RevisionsEnds\\RevisionsColumnNow>0 \\foreach\\RevisionsK in{0,...,\\RevisionsN}{\\edef\\RevisionsLine{{\\ifnum\\RevisionsK=0 \\RevisionsXs\\else\\RevisionsLeft\\fi}{\\ifnum\\RevisionsK=\\RevisionsN\\space\\RevisionsXe\\else\\RevisionsRight\\fi}{\\the\\dimexpr\\RevisionsYs-(\\RevisionsYs-\\RevisionsYe)*\\RevisionsK/\\ifnum\\RevisionsN=0 1\\else\\RevisionsN\\fi+#3\\relax}}\\expandafter\\RevisionsStrikeLine\\RevisionsLine}\\fi% none on a page of floats",
	"\\end{tikzpicture}}",
	"\\def\\RevisionsStrikeLine#1#2#3{\\draw(#1,#3)--(#2,#3);}% one line of struck-out text",
	"\\edef\\RevisionsDeleted{\\csname Changes@optiondeletedmarkup\\endcsname}\\def\\RevisionsSout{sout}",
	"\\ifx\\RevisionsDeleted\\RevisionsSout\\ifdefined\\setdeletedmarkup\\ifdefined\\AddToHook\\ifdefined\\RevisionsTikzmark",
	"\\usepackage{tikz}\\usetikzlibrary{tikzmark}\\RevisionsColumn\\newcount\\RevisionsStrikes\\def\\RevisionsPending{}",
	"\\AddToHook{shipout/foreground}{\\let\\RevisionsNow\\RevisionsPending\\gdef\\RevisionsPending{}\\RevisionsNow}% each page draws its strikes and keeps the rest",
	"\\setdeletedmarkup{\\leavevmode\\global\\advance\\RevisionsStrikes1 \\xglobal\\colorlet{RevisionsStrike\\the\\RevisionsStrikes}{.}\\xdef\\RevisionsPending{\\unexpanded\\expandafter{\\RevisionsPending}\\noexpand\\RevisionsStrike{\\the\\RevisionsStrikes}{\\the\\dimexpr\\ifdim\\baselineskip>0pt \\baselineskip\\else\\normalbaselineskip\\fi\\relax}{\\the\\dimexpr.5ex+.2pt\\relax}{0}}\\expandafter\\RevisionsMarks\\expandafter{\\the\\RevisionsStrikes}{#1}}",
	"\\fi\\fi\\fi\\fi",
	"\\ifdefined\\setuptodonotes\\ifdefined\\AddToHook",
	"\\setuptodonotes{size=\\footnotesize}",
	"\\AddToHook{cmd/@todonotes@drawMarginNoteWithLine/before}{\\ifdefined\\RevisionsNoteSeen\\else\\global\\let\\RevisionsNoteSeen\\relax\\immediate\\write\\csname @auxout\\endcsname{\\string\\global\\string\\let\\string\\RevisionsMarginNotes\\string\\relax}\\fi}% tells the next run",
	"\\AtBeginDocument{\\ifdefined\\RevisionsMarginNotes\\ifdim\\marginparwidth<2in \\setlength\\marginparwidth{2in}\\fi",
	"\\dimen0=\\dimexpr1.25in+\\hoffset+\\oddsidemargin+\\textwidth+\\marginparsep+\\marginparwidth\\relax",
	"\\ifdim\\paperwidth<\\dimen0 \\paperwidth=\\dimen0 \\fi\\ifdefined\\pdfpagewidth\\pdfpagewidth=\\paperwidth\\fi\\ifdefined\\pagewidth\\pagewidth=\\paperwidth\\fi\\fi}",
	"\\fi\\fi",
].join("\n");

/** The block that draws comments inline where a margin note cannot go. */
export const inlineNotes = [
	"% Added by Revisions: draw comments inline where LaTeX cannot place a margin note.",
	"\\ifdefined\\setuptodonotes\\ifdefined\\AddToHook",
	"\\AddToHook{cmd/todo/before}{\\ifinner\\setuptodonotes{inline, inlinewidth=10em}\\fi}% boxes, table cells",
	"\\AddToHook{cmd/@arrayparboxrestore/after}{\\setuptodonotes{inline}}% floats, footnotes",
	"\\AddToHook{env/abstract/begin}{\\setuptodonotes{inline}}% abstracts",
	"\\AddToHook{env/frontmatter/begin}{\\setuptodonotes{inline}}% elsarticle title block",
	"\\fi\\fi",
].join("\n");

/** A valid one-page PDF of a filled blue rectangle, 200 × 100 pt. */
export function onePagePdf(): string {
	const content = "0 0 1 rg 0 0 200 100 re f";
	const objects = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R >>",
		`<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
	];
	let pdf = "%PDF-1.4\n";
	const offsets = objects.map((body, i) => {
		const at = pdf.length;
		pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
		return at;
	});
	const xref = pdf.length;
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (const at of offsets) pdf += `${String(at).padStart(10, "0")} 00000 n \n`;
	return `${pdf}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}
