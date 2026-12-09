import { expect, test } from "vitest";
import { engineNeeded } from "./engine";

// The first line of each error as pdfLaTeX prints it, from a document that
// loads only that package. An error in a file outside the repository keeps
// the whole line as its message.
const tl = "/usr/share/texlive/texmf-dist/tex";
const xetex = {
	fontspec: `${tl}/latex/fontspec/fontspec.sty:101: Fatal Package fontspec Error: The fontspec package requires either XeTeX or`,
	"unicode-math": `${tl}/latex/unicode-math/unicode-math.sty:40: Package unicode-math Error: Cannot be run with pdftex!`,
	xeCJK: `${tl}/xelatex/xecjk/xeCJK.sty:43: Critical Package xeCJK Error: The xeCJK package requires XeTeX to function.`,
};
const luatex = {
	luacode: `${tl}/lualatex/luacode/luacode.sty:51: Package luacode Error: LuaTeX is required for this package. Aborting..`,
	luatexja: `${tl}/luatex/luatexja/luatexja-core.sty:79: Package luatexja-core Error: This package requires Lua(HB)(La)TeX.`,
	"lua-ul": `${tl}/lualatex/lua-ul/lua-ul.sty:35: Package lua-ul Error: LuaLaTeX required`,
};

test.each(Object.entries(xetex))("%s needs XeLaTeX", (_, message) => {
	expect(engineNeeded([{ message }])).toBe("xelatex");
});

test.each(Object.entries(luatex))("%s needs LuaLaTeX", (_, message) => {
	expect(engineNeeded([{ message }])).toBe("lualatex");
});

test("a package that needs LuaTeX wins over one that either engine runs", () => {
	expect(
		engineNeeded([{ message: xetex.fontspec }, { message: luatex.luacode }]),
	).toBe("lualatex");
});

test("other errors need no other engine", () => {
	expect(engineNeeded([])).toBeUndefined();
	expect(
		engineNeeded([
			{ message: "Undefined control sequence." },
			{ message: "LaTeX Error: File `fontspec-xetex.sty' not found." },
			{ message: "Package luatexbase Warning: xetex is fine" },
		]),
	).toBeUndefined();
});
