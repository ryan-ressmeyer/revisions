// User macros: what a manuscript defines with `\newcommand` and its kin or
// a simple `\def`, read from the source text, and what the inline view does
// with it: hand it to KaTeX for math, and draw plain values in prose.
import { type Command, type Group, type Node, scan } from "./scan";

/** A macro the manuscript defines. */
export interface Macro {
	/** Number of parameters, 0 to 9. */
	params: number;
	/** The default of the first parameter, when that parameter is optional. */
	optional?: string;
	/** The replacement text as written, without its outer braces. */
	body: string;
}

/** Macros by name, without the backslash. */
export type Macros = ReadonlyMap<string, Macro>;

/** One definition and the range it covers. */
export interface Definition {
	name: string;
	macro: Macro;
	/** `\providecommand`, which keeps a definition that already exists. */
	provide: boolean;
	/** Just after the definition's closing brace. */
	to: number;
}

/** Commands that define a macro. `\DeclareRobustCommand` reads like `\newcommand`. */
export const definers = new Set([
	"newcommand",
	"renewcommand",
	"providecommand",
	"DeclareRobustCommand",
	"def",
]);

// ponytail: a definition whose body is longer than this is ignored, as if
// it were not there, which bounds the work on a hostile file. Raise it if a
// real manuscript has a longer macro worth showing.
const maxBody = 10_000;

const defHead = /\s*\\([A-Za-z]+)\s*((?:#[1-9])*)\{/y;
const newHead =
	/\s*\*?\s*(?:\{\s*\\([A-Za-z]+)\s*\}|\\([A-Za-z]+))\s*(?:\[\s*([0-9])\s*\]\s*)?/y;

/**
 * The definition made by `\<command>` (one of {@link definers}) whose name
 * ends at `at`, or undefined for a form it does not understand: a malformed
 * one, a delimited `\def` parameter, a body that does not close, or one over
 * the size limit.
 */
export function definitionAt(
	text: string,
	command: string,
	at: number,
): Definition | undefined {
	if (command === "def") {
		defHead.lastIndex = at;
		const m = defHead.exec(text);
		if (!m?.[1]) return undefined;
		const spec = m[2] ?? "";
		const params = spec.length / 2;
		for (let i = 1; i <= params; i++)
			if (spec[2 * i - 1] !== String(i)) return undefined;
		const open = defHead.lastIndex - 1;
		const close = closing(text, open);
		if (close < 0) return undefined;
		const body = text.slice(open + 1, close);
		return {
			name: m[1],
			macro: { params, body },
			provide: false,
			to: close + 1,
		};
	}
	newHead.lastIndex = at;
	const m = newHead.exec(text);
	const name = m?.[1] ?? m?.[2];
	if (!m || !name) return undefined;
	const params = Number(m[3] ?? 0);
	let p = newHead.lastIndex;
	let optional: string | undefined;
	if (m[3] !== undefined && text[p] === "[") {
		const close = closing(text, p);
		if (close < 0 || params === 0) return undefined;
		optional = text.slice(p + 1, close);
		p = close + 1;
		while (/\s/.test(text[p] ?? "")) p++;
	}
	if (text[p] !== "{") return undefined;
	const close = closing(text, p);
	if (close < 0) return undefined;
	const macro: Macro = { params, body: text.slice(p + 1, close) };
	if (optional !== undefined) macro.optional = optional;
	return {
		name,
		macro,
		provide: command === "providecommand",
		to: close + 1,
	};
}

// The offset of the `}` or `]` that closes the `{` or `[` at `open`, as TeX
// pairs them: escaped braces and comments do not count. -1 when there is
// none within the size limit.
function closing(text: string, open: number): number {
	const bracket = text[open] === "[";
	const end = Math.min(text.length, open + 1 + maxBody);
	let level = 0;
	for (let i = open + 1; i < end; i++) {
		const c = text[i];
		if (c === "\\") i++;
		else if (c === "%") {
			const line = text.indexOf("\n", i);
			if (line < 0) return -1;
			i = line;
		} else if (c === "{") level++;
		else if (c === "}") {
			if (level === 0) return bracket ? -1 : i;
			level--;
		} else if (c === "]" && bracket && level === 0) return i;
	}
	return -1;
}

const plain = /^[^\\{}$%#&^_~]+$/;

/**
 * What a use of `macro` passes for each parameter (`args[0]` fills `#1`),
 * from the groups that follow the command: a bracket group or the default
 * for an optional first parameter, and a closed brace group for each other
 * one. Stops at the first parameter the use leaves unfilled; `next` is the
 * index of the first group no parameter takes.
 */
export function macroArgs(
	macro: Macro,
	groups: readonly (Group | undefined)[],
): { args: (Group | string)[]; next: number } {
	const args: (Group | string)[] = [];
	let next = 0;
	for (let n = 1; n <= macro.params; n++) {
		const g = groups[next];
		const optional = n === 1 && macro.optional !== undefined;
		if (optional && !g?.bracket) {
			args.push(macro.optional ?? "");
			continue;
		}
		if (!g?.closed || g.bracket !== optional) break;
		args.push(g);
		next++;
	}
	return { args, next };
}

/**
 * The text a macro stands for when it takes no parameters and its body is
 * plain text or a number, such as `962` or `[-0.009, +0.004]`, with white
 * space collapsed. Undefined for anything that needs typesetting.
 */
export function macroValue(macro: Macro): string | undefined {
	if (macro.params > 0) return undefined;
	const text = macro.body.replace(/\s+/g, " ").trim();
	return plain.test(text) ? text : undefined;
}

// More than this many characters of macro text in one formula is refused.
// ponytail: the count ignores a body that repeats an argument (`#1#1`),
// which can still grow exponentially, as a `\def` written inside a formula
// already could before user macros were passed. Count argument copies if a
// manuscript ever does that.
const maxExpansion = 20_000;
const controlWord = /\\([A-Za-z]+)/g;

/**
 * KaTeX's `macros` option for the formula `tex`: every user macro it uses,
 * directly or through another macro, written so that KaTeX expands it as
 * LaTeX would. Undefined when it uses none, or when expanding them would
 * write more than 20 000 characters, as a macro that refers to itself
 * would; the formula then fails as an unknown macro does.
 */
export function mathMacros(
	tex: string,
	macros: Macros,
): Record<string, string> | undefined {
	if (macros.size === 0) return undefined;
	const sizes = new Map<string, number>();
	const size = (name: string, macro: Macro): number => {
		const known = sizes.get(name);
		if (known !== undefined) return known;
		sizes.set(name, Number.POSITIVE_INFINITY); // until known: a cycle
		const total =
			macro.body.length + (macro.optional?.length ?? 0) + uses(macro.body);
		sizes.set(name, total);
		return total;
	};
	const uses = (s: string): number => {
		let total = 0;
		for (const [, name = ""] of s.matchAll(controlWord)) {
			const macro = macros.get(name);
			if (!macro) continue;
			total += size(name, macro);
			if (total > maxExpansion) return Number.POSITIVE_INFINITY;
		}
		return total;
	};
	if (uses(tex) > maxExpansion || sizes.size === 0) return undefined;
	const out: Record<string, string> = {};
	for (const name of sizes.keys()) {
		const macro = macros.get(name) as Macro;
		const cs = `\\${name}`;
		if (macro.optional === undefined) {
			out[cs] = forKaTeX(macro.body, macro.params);
			continue;
		}
		// KaTeX has no optional parameters. The bare form takes the default;
		// `\name[…]` meets an undefined macro and fails as one.
		const optional = macro.optional;
		out[cs] = `\\@ifnextchar[{${cs}@optional}{${cs}@default}`;
		out[`${cs}@default`] = forKaTeX(
			macro.body.replace(/#(#|[1-9])/g, (all, d: string) =>
				d === "#" ? all : d === "1" ? optional : `#${Number(d) - 1}`,
			),
			macro.params - 1,
		);
	}
	return out;
}

// KaTeX counts a string macro's parameters from the `#1`, `#2`, … in its
// body. When the body skips one, all are named in a group that
// `\@secondoftwo` drops, so the macro still takes every argument.
function forKaTeX(body: string, params: number): string {
	const named = body.replace(/##/g, "");
	for (let i = 1; i <= params; i++) {
		if (named.includes(`#${i}`)) continue;
		const all = Array.from({ length: params }, (_, k) => `#${k + 1}`).join("");
		return `\\@secondoftwo{${all}}{${body}}`;
	}
	return body;
}

/**
 * What a parameter of a user macro becomes:
 * - `graphics`: part of the file an `\includegraphics` reads;
 * - `caption`: the whole text of a `\caption`, or of its short form;
 * - `label`: the whole key of a `\label`;
 * - `other`: anything else, part of a caption or an option included.
 */
export type ParamUse = "graphics" | "caption" | "label" | "other";

/** What a user macro does with its parameters: see {@link macroRoles}. */
export interface MacroRoles {
	/**
	 * The file named by the first `\includegraphics` that a parameter fills,
	 * with `#1`–`#9` standing for the parameters, as in `figures/#1.pdf`.
	 */
	graphics?: string;
	/** Each parameter's uses, by number. A parameter never used has none. */
	uses: ReadonlyMap<number, ReadonlySet<ParamUse>>;
}

const param = /##|#([1-9])/g;
const wholeParam = /^\s*#([1-9])\s*$/;
// ponytail: past this many macros deep, a use counts as `other`, which
// bounds the recursion on a hostile file. Raise it if a real manuscript
// nests figure macros deeper.
const maxNesting = 16;
// Read once per set of macros, however often each is used.
const rolesRead = new WeakMap<Macros, Map<string, MacroRoles>>();

/**
 * What `name`'s body does with each parameter, following the manuscript's
 * own macros that the body uses, as `\figsplit` passes `{#1}{#2}{#3}` on to
 * `\fig`. The body is read as TeX reads it: `%` comments do not count. A
 * macro that uses itself, directly or through others, is followed once;
 * its parameters there count as `other`.
 */
export function macroRoles(name: string, macros: Macros): MacroRoles {
	return rolesOf(name, macros, new Set());
}

function rolesOf(
	name: string,
	macros: Macros,
	stack: ReadonlySet<string>,
): MacroRoles {
	const read = rolesRead.get(macros) ?? new Map<string, MacroRoles>();
	rolesRead.set(macros, read);
	const known = read.get(name);
	if (known) return known;
	const uses = new Map<number, Set<ParamUse>>();
	const out: { graphics?: string; uses: typeof uses } = { uses };
	const body = macros.get(name)?.body;
	if (body === undefined) return out;
	const inside = new Set(stack).add(name);
	const add = (n: number, use: ParamUse) => {
		const set = uses.get(n) ?? new Set();
		uses.set(n, set.add(use));
	};
	const each = (s: string, use: ParamUse) => {
		for (const m of s.matchAll(param)) if (m[1]) add(Number(m[1]), use);
	};
	const filled = (s: string) => [...s.matchAll(param)].some((m) => m[1]);
	const text = (g: Group) => body.slice(g.from + 1, g.to - 1);
	const whole = (g: Group) =>
		g.closed ? Number(wholeParam.exec(text(g))?.[1] ?? 0) : 0;
	const visit = (nodes: readonly Node[]) => {
		for (const n of nodes) {
			if (n.kind === "comment") continue;
			if (n.kind === "command") command(n);
			else if ("children" in n) visit(n.children);
			else each(body.slice(n.from, n.to), "other");
		}
	};
	const command = (cmd: Command) => {
		const { name: called, args } = cmd;
		const [first, path] = args;
		if (called === "includegraphics" && path?.closed) {
			if (first) visit(first.children);
			const file = text(path);
			if (out.graphics === undefined && filled(file)) out.graphics = file;
			each(file, "graphics");
			return;
		}
		if (called === "caption" || called === "label") {
			for (const a of args) {
				if (!a) continue;
				const n = whole(a);
				if (n) add(n, called);
				else visit(a.children);
			}
			return;
		}
		const macro = macros.get(called);
		if (!macro || inside.has(called) || inside.size >= maxNesting) {
			visit(cmd.children);
			return;
		}
		const inner = rolesOf(called, macros, inside);
		const given = macroArgs(macro, args);
		given.args.forEach((a, i) => {
			const got = inner.uses.get(i + 1);
			if (typeof a === "string" || !got) return;
			const n = whole(a);
			for (const use of got) {
				if (n) add(n, use);
				else each(text(a), use === "graphics" ? use : "other");
			}
		});
		if (out.graphics === undefined && inner.graphics !== undefined) {
			const file = inner.graphics.replace(param, (all, k?: string) => {
				if (!k) return all;
				const a = given.args[Number(k) - 1];
				return typeof a === "object" ? text(a) : (a ?? "");
			});
			if (filled(file)) out.graphics = file;
		}
		for (const g of args.slice(given.next)) if (g) visit(g.children);
	};
	visit(scan(body).children);
	read.set(name, out);
	return out;
}
