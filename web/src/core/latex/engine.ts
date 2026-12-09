// Which engine a failed build needs, from the errors of packages that run
// only with XeTeX or LuaTeX when another engine loads them.
// ponytail: matches the messages of fontspec (and polyglossia, which loads
// it), unicode-math, xeCJK, luacode, luatexja, and lua-ul; a package with
// other wording gets no offer, and its error still shows. Add its message
// here when one is reported.

const needsLuaTeX = /\bLua\S*TeX\b[^.]*\brequired\b|\brequires Lua/;
const needsXeTeX = /\brequires (?:either )?XeTeX\b|Cannot be run with pdftex/;

export type Engine = "xelatex" | "lualatex";

/** The engine the errors say the document needs, or undefined. LuaLaTeX
 * wins, because fontspec and unicode-math run with it too. */
export function engineNeeded(
	errors: readonly { message: string }[],
): Engine | undefined {
	if (errors.some((e) => needsLuaTeX.test(e.message))) return "lualatex";
	if (errors.some((e) => needsXeTeX.test(e.message))) return "xelatex";
	return undefined;
}
