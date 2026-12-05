# Grill: Spell Check (Session 01)
format: structured-notes
date: 2026-12-05
source: conversation (Ryan Ressmeyer with Claude Code, spell-check research and interview, 2026-12-04 to 2026-12-05)

## Summary
The owner asked for a spell checker in the inline view only, starting from research into options. After a survey of browser spell checking, JavaScript and WebAssembly checkers, and Overleaf's design, the owner chose Revisions' own checker: core finds the prose words, and nspell checks them against a Hunspell dictionary on the page. Ten interview questions followed, one at a time, and the owner approved the remaining details as defaults. Two questions the spec draft left open were settled afterwards: Revisions ships SCOWL's size 80, and Next and Previous show hidden underlines again. The request, the questions, and the answers are verbatim in their own section.

## Background
- Rich and Source modes share one CodeMirror view per file. Rich mode is `richView`, added in `web/src/ui/Project.tsx` only when the mode is rich and the file is `.tex`, so an extension added beside it never reaches Source mode [1].
- CodeMirror sets `spellcheck="false"` on its content by default, so Revisions had no spell checking in either mode. Redraft set `spellcheck: "true"` and relied on the browser [1, 2].
- Core's scanner already separates prose from command names, keys, math, comments, and verbatim text, and the render plan is rebuilt on every edit [1].
- The app's Content-Security-Policy has `script-src 'self'`, which blocks WebAssembly unless `'wasm-unsafe-eval'` is added [1].
- The server reads `.revisions.toml` only as top-level `key = "string"` lines; its comment says to swap in a real TOML reader when the file needs more than strings [1].
- `PUT R/file` never creates a file [3].
- `.bib` parsing in core reads entry keys only, not fields [1].

## Research
- **Browser spell checking.** A CodeMirror forum report of September 2026 says Chromium 152 "only runs its as-you-type spellchecker over text that is genuinely TYPED", so text loaded into the editor is never underlined. The maintainer could not reproduce it, and a later reply says plain Chrome 152 worked, so the report is disputed [4]. A WebKit bug reports that misspellings in pasted text are not marked [5]. MDN calls the `spellcheck` attribute a hint that browsers need not honour [6]. Playwright cannot see the browser's underlines, so the behaviour could not be covered by automated tests.
- **Overleaf** runs Hunspell compiled to WebAssembly in a Web Worker, rechecks changed lines in the viewport after a 1 s pause, splits words with `Intl.Segmenter`, and offers suggestions and "learn" from a context menu. Learned words are sent to the server per user [7].
- **Packages** (npm registry, 2026-12-04). `nspell` 2.1.5: MIT, 42 kB, plain JavaScript, last published 2022. `dictionary-en` 4.0.0: MIT and BSD, 552 kB `.dic`, built from SCOWL. `typo-js` 2.0.0: BSD, published November 2026. `hunspell-wasm` 0.3.0: LGPL, GPL, or MPL. `harper.js` 3.2.0: Apache-2.0, a 20.6 MB WebAssembly file, English only, "early access" with an unstable API, and spelling plus grammar rules that can be toggled, custom words, and dialects [8].
- The Revisions binary was 15.7 MB at the time, so Harper would more than double it.
- **Options presented.** (A) The browser's own spell checking, scoped by core with `spellcheck="false"` marks. (B) Revisions' own checker: core finds the words, and nspell with a Hunspell dictionary checks them. (C) Harper, for grammar as well as spelling. LanguageTool was rejected because it needs a Java server or sends manuscript text to a web service. Checking on the Go server was rejected because the server does not read LaTeX.

## Decisions
- Revisions checks spelling itself (option B): core finds the prose words, and nspell checks them against a Hunspell dictionary on the page. Spell checking appears only in the inline view.
- Words added to the dictionary are stored in `.revisions.toml` as a `words` list, so they travel with the manuscript. All configuration stays in `.revisions.toml`, without extra files where avoidable (Q1).
- US English only (Q2).
- Right-click on an underlined word, or a shortcut at the cursor, opens a menu of suggestions, Add to dictionary, and Ignore (Q3).
- Extras in the first version: names in the project's `.bib` files count as known, Ignore lasts until reload and is not saved, and a small count of misspellings sits at the bottom right of the editor. Clicking the count opens a menu that shows or hides the underlines and moves to the next or previous misspelling, with each shortcut shown. No control goes in the top bar (Q4).
- The arguments of commands the inline view does not render are checked, except those of a fixed list of commands whose arguments are names (Q5).
- No kind of word is exempt: acronyms, words with digits, and inner capitals are checked like any other word. Missing ones are added to the dictionary by users or by Revisions (Q6).
- Revisions ships a larger standard SCOWL dictionary than `dictionary-en` and a curated list of scientific words of its own (Q7).
- The count and Next and Previous cover the open file (Q8).
- Shortcuts: Mod-; for the next misspelling, Mod-Shift-; for the previous one, Mod-. for the menu at the cursor (Q9).
- Ignore covers the word everywhere until the page reloads (Q10).
- Defaults proposed by the agent and approved:
  - The word being typed is not underlined until the cursor leaves it.
  - Checked: body text, headings, captions, footnotes, list items, table cells, emphasised and highlighted text, and inserted or new text of tracked changes.
  - Not checked: the preamble, math, command names, citation, reference, and label keys, file paths, URLs, `%` comments, verbatim text, deleted text, the old text of a `\replaced`, text shown for the manuscript's own macros, and text hidden while Markup is off.
  - The comment box is a plain text box, so the browser's own spell checking covers it.
  - Case follows Hunspell: a word added in lower case is also accepted capitalised or in all caps, and a word added with capitals only in that form or in all caps.
  - Hyphenated words are checked part by part, a possessive `'s` passes when the word before it does, and a soft hyphen `\-` inside a word is ignored.
  - Author and editor names in the `.bib` files count as known words.
  - `words` holds one word per line in alphabetical order. Add to dictionary creates `.revisions.toml` when it is absent and keeps every other byte. A word is removed by editing the file from the file tree.
  - The menu lists up to five suggestions, then Add to dictionary and Ignore, or "No suggestions".
  - On a snapshot the underlines and count still show, but the menu offers only Ignore.
  - Misspellings get a wavy red underline and `aria-invalid="spelling"`.
  - The count reads, for example, "3 spelling mistakes". The show or hide choice is remembered per browser, and the count dims while the underlines are hidden.
  - Switching to Source removes the underlines and the count.
- Settled after the draft: the SCOWL dictionary is size 80 (`en_US-huge`), with no measurement of sizes 70 and 80 first, and Next and Previous show the underlines again when they are hidden [9].

## Questions and answers (verbatim)

**Request.**
> I'd like to add a spell checker to revisions. We should start by doing research and specing out what this feature would looklike. Return to me with options for an elegant, and powerful way of implementing this feature. It should only appear in rich text editing, not the source editing.

**Choice of approach. A (the browser's own spell checking), B (Revisions' own checker with nspell and a Hunspell dictionary), or C (Harper)?**
> Option B seems like the best option to me. We would need a way to store additions to the dictionary. Maybe we could have an additional file that's saved to the repo? Now that we've made that decision let's start digging deeper into the spec. Keep asking questions of me.

**Q1. Add to dictionary will save words to a file in the manuscript's repository (your choice). Where should that file live, and what should it be called? In every option it holds one word per line, kept in alphabetical order so two co-authors adding words rarely cause a Git merge conflict. (`.revisions-words.txt` at the root; `words.txt` beside the main document; a words list in `.revisions.toml`.)**
> A words list in .revisions.toml

> Sorry, continue. I just wanted to add that in the interest of parsimony we should try and keep all configuration in the .revisions.toml and not spawn extra files if it can be avoided.

**Q2. Which English should Revisions check against? Each extra dictionary adds about 575 kB to the program. (US English only; a key in `.revisions.toml`; read from babel or polyglossia; babel first, with `.revisions.toml` overriding.)**
> US English only (Recommended)

**Q3. How should the collaborator reach the suggestions and Add to dictionary for an underlined word? Picking a suggestion is an ordinary edit, so with tracked changes on it becomes a `\replaced`. (Right-click plus a shortcut; left-click on the word; a hover tooltip.)**
> Right-click + shortcut (Recommended)

**Q4. Which extras belong in the first version? Choose any or none; the base is underlines, right-click menu with suggestions, and Add to dictionary. (Next misspelling and a count; Ignore, not saved; `.bib` names count as known; a switch to hide underlines.)**
> .bib names count as known, Ignore (not saved), Next misspelling + count

> I'd also add though that the number of misspellings should be very small. Maybe in the bottom right or something? Then clicking on the icon could bring to next misspelling.

> I'll also add it would be useful to have a way to turn off and on spelling errors, but i don't want a top-bar slider because that UI is already quite full. Maybe a better way to do this would be to have it so that when you click the bottom spelling errors section it pops up a menu that gives the option to toggle visibility or go to next/previous spelling mistake (with a hint on what the hotkey is).

**Q5. Should the text inside the braces of commands core doesn't recognise be checked? Examples: `\footnote{…}`, `\textcolor{red}{…}`, `\todo{…}`, a manuscript's own macros. Command names themselves are never checked, and math, keys, labels, citations, file paths, and URLs are always skipped. (Check, except name-taking ones; check all of them; never check them.)**
> Check, except name-taking ones (Recommended)

**Q6. Which kinds of words should never be underlined, whatever the dictionary says? Word and Google Docs skip the first two by default. Anything not skipped can still be added or ignored. (ALL CAPS; words with digits; inner capitals.)**
> None. These words can be added to dictionary or we should add them ourselves to the default dictionary.

**Q7. You said acronyms and technical terms should be added to a dictionary, possibly by us. Should Revisions ship words beyond the standard US dictionary (`dictionary-en`, built from the SCOWL word lists)? This would live in Revisions' own code, not in manuscripts, so it adds no file to anyone's repository. (Ship a curated supplement; use a larger standard dictionary; both; neither for now.)**
> Both

**Q8. What should the misspelling count at the bottom right, and Next/Previous in its menu, cover? Manuscripts often split into several .tex files through `\input`. (The open file; the whole manuscript; the open file, with a project total.)**
> The open file (Recommended)

**Q9. Which keyboard shortcuts? ('Mod' is Cmd on a Mac and Ctrl elsewhere. Right-click, Ctrl-click on a Mac, and the keyboard's menu key or Shift-F10 also open the menu on an underlined word.) (Mod-; / Mod-Shift-; / Mod-.; F7 / Shift-F7 / Shift-F10; Alt-] / Alt-[ / Alt-=.)**
> Mod-; / Mod-Shift-; / Mod-. (Recommended)

**Q10. Ignore (not saved) stops underlining a word without adding it to .revisions.toml. What should it cover, and for how long? (That word everywhere, until reload; that one spot, until reload; that word everywhere, remembered per browser.)**
> That word everywhere, until reload (Recommended)

**Defaults approval.**
> This all look good. Draft the spec on a branch.

**Follow-up on the draft's two open questions. Which larger dictionary to ship, SCOWL's size 70 or size 80? Should Next and Previous turn the underlines back on when they are hidden?**
> Good, go ahead and For the clarification the we can ship the size 80 and the next and previous while hidden should turn underlines back on.

## References
- [1] `web/src/ui/Project.tsx`, `web/src/ui/Editor.tsx`, `web/src/ui/rich.ts`, `web/src/core/latex/scan.ts`, `web/src/core/bib/bib.ts`, `internal/workspace/project.go`, `internal/server/server_test.go`, and `@codemirror/view`, at commit `3bc2e91`.
- [2] `~/repos/redraft-editor/src/public/editor.ts`, line 624. Read-only reference.
- [3] `specs/architecture.md`, HTTP contract, `PUT R/file`.
- [4] CodeMirror forum, "Native spellcheck is never applied to a CodeMirror 6 editing host on Chromium 152 (Electron 44)", September 2026: https://discuss.codemirror.net/t/native-spellcheck-is-never-applied-to-a-codemirror-6-editing-host-on-chromium-152-electron-44/9886, and its repro: https://gist.github.com/mauriciolongo/daeff5511fdc9ea402506a917f1a83e5
- [5] WebKit bug 185584, "[macOS] Spelling errors in the middle of an inserted paragraph are not displayed": https://bugs.webkit.org/show_bug.cgi?id=185584
- [6] MDN, the `spellcheck` global attribute: https://developer.mozilla.org/docs/Web/HTML/Global_attributes/spellcheck
- [7] Overleaf source, `services/web/frontend/js/features/source-editor/hunspell/` and `extensions/spelling/`: https://github.com/overleaf/overleaf
- [8] `npm view` and `npm pack --dry-run` for each package, 2026-12-04; Harper: https://github.com/Automattic/harper and https://writewithharper.com/docs/harperjs/linting
- [9] `specs/overview.md` and `specs/architecture.md` at commit `426d6b7`, the draft that left both questions open.
