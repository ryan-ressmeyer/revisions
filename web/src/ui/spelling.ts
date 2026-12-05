// Spell checking in Rich mode, added beside richView. Core decides which
// source is prose (Plan.prose, spellingWords) and which names the .bib files
// hold (bibNames); this file checks the words, underlines the misspellings,
// counts them, and offers corrections in a menu.
import {
	type Extension,
	Prec,
	StateEffect,
	StateField,
} from "@codemirror/state";
import {
	Decoration,
	type DecorationSet,
	EditorView,
	keymap,
	showTooltip,
	type TooltipView,
	ViewPlugin,
	type ViewUpdate,
} from "@codemirror/view";
import affUrl from "../../dict/en_US.aff?url&no-inline";
import dicUrl from "../../dict/en_US.dic?url&no-inline";
import scientificUrl from "../../dict/scientific.dic?url&no-inline";
import { bibNames } from "../core/bib/bib";
import type { Plan } from "../core/latex/plan";
import type { SourceFile } from "../core/latex/project";
import { type SpellingWord, spellingWords } from "../core/latex/spelling";
import { dictionary, type Lexicon, passes, wordList } from "./dictionary";
import { refreshRich, richPlan } from "./rich";

export interface SpellingConfig {
	/** The `words` list of `.revisions.toml`, as last loaded. */
	words: () => readonly string[];
	/** The project's `.tex` and `.bib` files, as last loaded. */
	sources: () => readonly SourceFile[];
	/** An earlier version is on screen: the menu offers only Ignore. */
	snapshot: boolean;
	/**
	 * Adds a word to `.revisions.toml`, resolving once `words` holds it. A
	 * failure rejects, and is reported by the caller.
	 */
	add: (word: string) => Promise<void>;
}

// One dictionary for the page, loaded once the first file shows, and the
// verdicts it has given, so a re-plan checks only words it has not seen.
let english: ReturnType<typeof dictionary> | undefined;
let loading = false;
const verdicts = new Map<string, boolean>();
/** Every editor with spelling, told when the dictionary or a list changes. */
const views = new Set<EditorView>();
const recheck = StateEffect.define<null>();
const recheckAll = () => {
	for (const view of views) view.dispatch({ effects: recheck.of(null) });
};
/** Words ignored in this page, in every file. */
const ignored = new Set<string>();
/** Words on their way into `.revisions.toml`. */
const adding = new Set<string>();

async function text(url: string): Promise<string> {
	const response = await fetch(url);
	if (!response.ok) throw new Error(`${url}: ${response.status}`);
	return response.text();
}

function load() {
	if (loading) return;
	loading = true;
	Promise.all([text(affUrl), text(dicUrl), text(scientificUrl)]).then(
		([aff, dic, scientific]) => {
			english = dictionary(aff, dic, scientific);
			recheckAll();
		},
		// The next editor to open tries again.
		() => {
			loading = false;
		},
	);
}

interface Spelling {
	plan: Plan | undefined;
	/** Every word of the plan's prose. */
	words: readonly SpellingWord[];
	/** The project's words, bibliography names, and words ignored. */
	personal: Lexicon;
	/** The word being typed: it touches the cursor and the last edit changed it. */
	typing: SpellingWord | undefined;
	/** The misspellings, less the word being typed. */
	wrong: readonly SpellingWord[];
	marks: DecorationSet;
}

const misspelt = Decoration.mark({
	class: "rich-misspelt",
	attributes: { "aria-invalid": "spelling" },
});

/** Opens the spelling menu of a misspelling, or closes it with null. */
const openMenu = StateEffect.define<SpellingWord | null>();

const mistakes = (n: number) =>
	n === 0
		? "No spelling mistakes"
		: `${n} spelling mistake${n === 1 ? "" : "s"}`;

/** Spelling for one open `.tex` file in Rich mode, beside `richView`. */
export function spelling(config: SpellingConfig): Extension {
	const personalOf = (): Lexicon =>
		wordList([
			...config.words(),
			...config
				.sources()
				.filter((f) => f.path.endsWith(".bib"))
				.flatMap((f) => bibNames(f.text)),
			...ignored,
			...adding,
		]);
	const correct = (personal: Lexicon, word: string) => {
		if (!english) return true;
		let known = verdicts.get(word);
		if (known === undefined) {
			known = passes(word, english);
			verdicts.set(word, known);
		}
		return known || passes(word, personal);
	};
	const check = (
		value: Omit<Spelling, "wrong" | "marks">,
	): Pick<Spelling, "wrong" | "marks"> => {
		const { personal, typing } = value;
		const wrong = value.words.filter(
			(w) =>
				w !== typing &&
				!correct(personal, w.text) &&
				!(w.base && correct(personal, w.base)),
		);
		return {
			wrong,
			marks: Decoration.set(wrong.map((w) => misspelt.range(w.from, w.to))),
		};
	};

	const field = StateField.define<Spelling>({
		create(state) {
			const plan = state.facet(richPlan);
			const value = {
				plan,
				words: plan ? spellingWords(state.doc.toString(), plan.prose) : [],
				personal: personalOf(),
				typing: undefined,
			};
			return { ...value, ...check(value) };
		},
		update(value, tr) {
			const plan = tr.state.facet(richPlan);
			const words =
				plan === value.plan
					? value.words
					: plan
						? spellingWords(tr.state.doc.toString(), plan.prose)
						: [];
			const refresh = tr.effects.some(
				(e) => e.is(recheck) || e.is(refreshRich),
			);
			const personal = refresh ? personalOf() : value.personal;
			const head = tr.state.selection.main.head;
			const touches = (w: { from: number; to: number }) =>
				w.from <= head && head <= w.to;
			let typing = tr.docChanged ? undefined : value.typing;
			if (tr.isUserEvent("input") || tr.isUserEvent("delete")) {
				let from = Number.MAX_SAFE_INTEGER;
				let to = -1;
				tr.changes.iterChangedRanges((_a, _b, f, t) => {
					from = Math.min(from, f);
					to = Math.max(to, t);
				});
				typing = words.find((w) => touches(w) && w.from <= to && from <= w.to);
			} else if (typing && !touches(typing)) typing = undefined;
			if (!refresh && words === value.words && typing === value.typing)
				return value;
			const next = { plan, words, personal, typing };
			return { ...next, ...check(next) };
		},
		provide: (f) => EditorView.decorations.from(f, (v) => v.marks),
	});

	// The misspelling whose menu is open. An edit closes it.
	const menu = StateField.define<SpellingWord | null>({
		create: () => null,
		update(value, tr) {
			for (const e of tr.effects) if (e.is(openMenu)) return e.value;
			return tr.docChanged ? null : value;
		},
		provide: (f) =>
			showTooltip.from(f, (word) =>
				word
					? { pos: word.from, create: (view) => menuView(view, word) }
					: null,
			),
	});

	const menuView = (view: EditorView, word: SpellingWord): TooltipView => {
		const dom = document.createElement("div");
		dom.className = "spelling-menu";
		dom.setAttribute("role", "menu");
		dom.setAttribute("aria-label", "Spelling");
		const close = (focus: boolean) => {
			view.dispatch({ effects: openMenu.of(null) });
			if (focus) view.focus();
		};
		const item = (label: string, run: () => void) => {
			const button = document.createElement("button");
			button.type = "button";
			button.className = "quiet";
			button.setAttribute("role", "menuitem");
			button.textContent = label;
			button.addEventListener("click", () => {
				close(true);
				run();
			});
			dom.append(button);
		};
		// A correction is an ordinary edit, which tracked changes records.
		if (!view.state.readOnly) {
			const corrections = english?.suggest(word.text) ?? [];
			for (const c of corrections)
				item(c, () =>
					view.dispatch({
						changes: { from: word.from, to: word.to, insert: c },
						selection: { anchor: word.from + c.length },
						userEvent: "input",
					}),
				);
			if (corrections.length === 0) {
				const none = document.createElement("div");
				none.className = "muted";
				none.textContent = "No suggestions";
				dom.append(none);
			}
			dom.append(document.createElement("hr"));
		}
		// A possessive is listed without its 's.
		const listed = word.base ?? word.text;
		if (!config.snapshot)
			item("Add to dictionary", () => {
				adding.add(listed);
				recheckAll();
				const done = () => {
					adding.delete(listed);
					recheckAll();
				};
				config.add(listed).then(done, done);
			});
		item("Ignore", () => {
			ignored.add(listed);
			recheckAll();
		});
		// Arrow keys move between the items; Escape or leaving closes.
		dom.addEventListener("keydown", (event) => {
			const items = [...dom.querySelectorAll("button")];
			const at = items.indexOf(document.activeElement as HTMLButtonElement);
			const step =
				event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
			if (step) items.at((at + step) % items.length)?.focus();
			else if (event.key === "Escape") close(true);
			else return;
			event.preventDefault();
		});
		// A press keeps the focus where it is, so the item gets its click.
		dom.addEventListener("mousedown", (event) => event.preventDefault());
		dom.addEventListener("focusout", (event) => {
			if (!dom.contains(event.relatedTarget as Node | null)) close(false);
		});
		return { dom, mount: () => dom.querySelector("button")?.focus() };
	};

	const open = (view: EditorView, at: number) => {
		const word = view.state
			.field(field)
			.wrong.find((w) => w.from <= at && at <= w.to);
		if (word) view.dispatch({ effects: openMenu.of(word) });
		return word !== undefined;
	};

	const count = ViewPlugin.fromClass(
		class {
			readonly dom = document.createElement("div");
			readonly button = document.createElement("button");
			constructor(readonly view: EditorView) {
				views.add(view);
				// After the file has painted.
				if (!english) requestAnimationFrame(() => setTimeout(load));
				this.dom.className = "spelling";
				this.button.type = "button";
				this.dom.append(this.button);
				view.dom.append(this.dom);
				this.draw();
			}
			update(update: ViewUpdate) {
				if (update.startState.field(field) !== update.state.field(field))
					this.draw();
			}
			draw() {
				this.dom.hidden = !english;
				this.button.textContent = mistakes(
					this.view.state.field(field).wrong.length,
				);
			}
			destroy() {
				views.delete(this.view);
				this.dom.remove();
			}
		},
	);

	return [
		field,
		menu,
		count,
		Prec.high(
			keymap.of([
				{
					key: "Mod-.",
					run: (view) => open(view, view.state.selection.main.head),
				},
			]),
		),
		// A right-click on an underline opens the menu instead of the browser's.
		EditorView.domEventHandlers({
			contextmenu(event, view) {
				const mark =
					event.target instanceof Element &&
					event.target.closest(".rich-misspelt");
				if (!mark || !open(view, view.posAtDOM(mark))) return false;
				event.preventDefault();
				return true;
			},
		}),
	];
}
