# Scenario tests

Every Scenario in `specs/overview.md` and then `specs/git-workflow.md`, grouped by Requirement, with the automated test that covers it. Replace `pending` with the test when you write it: a Go test as `path/file_test.go: TestName`, a Vitest or Playwright test as `path/file.test.ts: "test title"`.

## Entry-file selection

| Scenario | Test |
|---|---|
| Several candidates | `internal/server/routes_files_test.go: TestProjectOffersEveryEntryCandidate`, `TestChoosingAnotherEntry`; `internal/workspace/project_test.go: TestEntryIsTheFirstFileWithDocumentclass`; `web/e2e/editing.spec.ts: "Several candidates: opens the first entry file and offers the other"` |
| Config override | `internal/server/routes_files_test.go: TestConfigEntryOverridesDetection`; `internal/workspace/project_test.go: TestConfigNamesEntryAndEngine` |
| One candidate | `web/e2e/editing.spec.ts: "One candidate: the top bar shows the main document, and the picker is disabled"` |

## Split view with SyncTeX

| Scenario | Test |
|---|---|
| PDF to source | `internal/server/routes_build_test.go: TestBuildLifecycle/SyncTeX_round_trip`; `web/e2e/build.spec.ts: "PDF to source: double-click and Ctrl-click open the file at that line"` |
| Source to PDF | `internal/server/routes_build_test.go: TestBuildLifecycle/SyncTeX_round_trip`; `web/e2e/build.spec.ts: "Source to PDF: Show in PDF scrolls to the cursor's place and marks it"` |
| Hide a view | `web/e2e/layout.spec.ts: "Panes: the editor or the PDF can be hidden, the choice is remembered, and Changes & history still opens"`; `web/e2e/build.spec.ts: "Hidden panes: a click in the PDF and Show in PDF bring back the pane they need"` |

## File tree

| Scenario | Test |
|---|---|
| Open from the tree | `web/e2e/layout.spec.ts: "File tree: folders first, the main document marked, text opens, images preview, others explain"`, `"File tree: files added or removed on disk appear and go without a reload"`; `internal/server/routes_files_test.go: TestStateTreeChangesWhenFilesComeAndGo` |

## Fully editable inline view

| Scenario | Test |
|---|---|
| Unknown macro | `web/src/core/latex/plan.test.ts: "Unknown macro: an unrecognised command gets no decorations"`; `web/e2e/rich.spec.ts: "Unknown macro: shows as raw source that is editable in place"` |
| Cursor entry | `web/src/core/latex/plan.test.ts: "Cursor entry: a selection inside a display equation reveals only that equation"`; `web/e2e/rich.spec.ts: "Cursor entry: a display equation shows its source while the cursor is in it"` |
| Enlarge a figure | `web/e2e/rich.spec.ts: "Figures: a click shows the figure larger, and Escape, Close, or a click outside it closes it"` |
| Zoom into a panel | `web/e2e/rich.spec.ts: "Figures: the enlarged figure zooms toward the pointer and pans, and a PDF is redrawn sharp"` |
| Unresolved citation | `web/src/core/latex/plan.test.ts: "Unresolved citation: keys and labels resolve against the repository"`; `web/e2e/rich.spec.ts: "Unresolved citation: chips say whether keys resolve, across files and before a build"` |
| Manuscript macros | `web/src/core/latex/macros.test.ts` (every definition form, include order, hostile definitions, macros for KaTeX, values); `web/src/core/latex/plan.test.ts: "the fixture: stats from an \\input file in the preamble reach an included section"`, `"a value macro in prose is drawn as its value, in all three forms"`, `"math carries the macros it uses, and a changed definition changes the widget"`; `web/e2e/rich.spec.ts: "User macros: formulas use the manuscript's definitions, values show in prose, and a changed definition redraws"` |
| Figure through a macro | `web/src/core/latex/plan.test.ts: "a macro that wraps \\includegraphics shows the figure its argument names"`, `"a figure macro with an optional first parameter reads its path from the right argument"`; `web/e2e/rich.spec.ts: "Figures: a PDF figure placed through the manuscript's own macro renders, with its caption and a label references resolve to"` |
| Label through a macro | `web/src/core/latex/project.test.ts: "a label a user macro passes to \\label, directly or through another macro, counts wherever the macro is used"`; `web/e2e/rich.spec.ts: "Figures: a PDF figure placed through the manuscript's own macro renders, with its caption and a label references resolve to"` |
| Figure through two macros | `web/src/core/latex/macros.test.ts: "roles pass through the manuscript's own macros, past captions measured in a box and % comments"`, `"a path built from parameters, an optional width, and a parameter used outside its caption"`, `"a macro that uses itself, directly or through another, ends"`; `web/src/core/latex/plan.test.ts: "a figure macro that places its figure through another macro shows it, with each caption and its label"`; `web/src/core/latex/project.test.ts: "a label a user macro passes to \\label, directly or through another macro, counts wherever the macro is used"`; `web/e2e/rich.spec.ts: "Figures: a figure the manuscript places through two of its macros renders, with both captions and a label references resolve to"` |

## Single line breaks flow

| Scenario | Test |
|---|---|
| Paragraph flows | `web/src/core/latex/plan.test.ts: "a single line break inside a paragraph flows, with a mark at the join"`, `"hard breaks stay: \\\\, comments, block commands, blank lines"`, `"never inside display math, verbatim, tables or the preamble"`; `web/e2e/rich.spec.ts: "Soft line breaks: a paragraph flows with marks, and deleting one joins the lines with one space"` |
| Join two lines | `web/src/core/latex/plan.test.ts: "Deleting the mark joins the lines with exactly one space"`; `web/e2e/rich.spec.ts: "Soft line breaks: a paragraph flows with marks, and deleting one joins the lines with one space"` |

## Responsive inline view

| Scenario | Test |
|---|---|
| Quiet disk check | `web/e2e/rich.spec.ts: "Large manuscript: a quiet poll redraws nothing, and scrolling stays quick"` |
| Figure replaced on disk | `internal/server/routes_files_test.go: TestStateTreeChangesWhenAnImageIsReplaced`; `web/e2e/rich.spec.ts: "Figures: a figure replaced on disk is redrawn in place, inline, enlarged and in its preview, without a reload"` |
| Figure created while the manuscript is open | `web/e2e/rich.spec.ts: "Figures: a figure file created while the manuscript is open appears without a reload"` |

## Comments as `changes` macros

| Scenario | Test |
|---|---|
| Add comment | `web/src/core/changes/changes.test.ts: "Add comment: the selection is wrapped in a \\highlight with the author ID and comment"`; `web/e2e/rich.spec.ts: "Add comment, New author, Package not loaded, Shortcut in a text box: the first comment, added with Ctrl+Enter, declares the author and loads changes"`, `"Add comment: a refused selection says why"` |
| Resolve comment | `web/src/core/changes/changes.test.ts: "Resolve comment: the \\highlight is removed and its text kept byte for byte"`; `web/e2e/rich.spec.ts: "Resolve comment: the macro goes and the text stays"` |
| Show the comment at the cursor | `web/e2e/rich.spec.ts: "Show the comment at the cursor: its entry scrolls into view, and the panel still scrolls freely"` |
| Edit comment | `web/src/core/changes/changes.test.ts: "Edit comment: only the comment text changes, written as a new comment is"`, `"editing a hand-written comment or note replaces its text, and unchanged text changes nothing"`; `web/e2e/rich.spec.ts: "Edit comment: the comment's text changes in the source, Escape keeps it, one Undo brings it back, and Ctrl+Enter saves"`, `"Edit comment: leaving the box saves it, while Cancel and a blank box keep the old text"` |
| Reply to a comment | `web/src/core/changes/changes.test.ts: "Reply to a comment: each reply goes at the end of the comment, under its author's ID"`, `"only a separator outside braces starts a reply, so typed text and LaTeX in a comment never do"`, `"a thread shown as one text names each reply's author, with no LaTeX"`; `web/e2e/rich.spec.ts: "Reply to a comment, Reply needs no preamble lines: the reply is plain text at the end of the comment, even while tracking, and one Undo takes it back"`, `"Reply to a comment: leaving the box saves it, while Escape, Cancel and a blank box add nothing, and a value without braces gets them"` |
| Reply needs no preamble lines | `web/e2e/rich.spec.ts: "Reply to a comment, Reply needs no preamble lines: the reply is plain text at the end of the comment, even while tracking, and one Undo takes it back"` |
| Reply to a hand-written comment | `web/src/core/changes/changes.test.ts: "Reply to a hand-written comment: its own text keeps every byte, and it gets braces when it has none"`; `web/e2e/rich.spec.ts: "Reply to a comment: leaving the box saves it, while Escape, Cancel and a blank box add nothing, and a value without braces gets them"` |
| Edit one message of a thread | `web/src/core/changes/changes.test.ts: "Edit one message: the other messages of a thread keep every byte"`; `web/e2e/rich.spec.ts: "Edit one message of a thread, Remove one reply, Resolve a thread: the other messages keep every byte, no LaTeX shows, Remove in a reply's box asks first and one Undo brings the reply back, and Resolve removes them all"` |
| Remove one reply | `web/src/core/changes/changes.test.ts: "Remove one reply: only that reply goes, and the first message is not a reply"`; `web/e2e/rich.spec.ts: "Edit one message of a thread, Remove one reply, Resolve a thread: the other messages keep every byte, no LaTeX shows, Remove in a reply's box asks first and one Undo brings the reply back, and Resolve removes them all"` |
| Resolve a thread | `web/src/core/changes/changes.test.ts: "Reply to a comment: each reply goes at the end of the comment, under its author's ID"`; `web/e2e/rich.spec.ts: "Edit one message of a thread, Remove one reply, Resolve a thread: the other messages keep every byte, no LaTeX shows, Remove in a reply's box asks first and one Undo brings the reply back, and Resolve removes them all"` |
| Thread in the PDF | `web/src/core/changes/compile.test.ts: "a thread in each place, and on a tracked change, compiles with %s loaded after changes, and all of it is drawn"` (each installed engine, with `verbatim` and with `comment`) |
| Comment in a caption | `web/src/core/changes/changes.test.ts: "a comment may go in a footnote or a caption, where the preamble block draws it inline"`; `web/src/core/changes/compile.test.ts: "a comment in each place that cannot hold a margin note compiles inline, and body comments after it stay in the margin"` (each installed engine; every place with a following body comment), `"elsarticle: comments in the abstract and keywords in frontmatter compile inline"`, `"amsart: a comment in the abstract compiles inline"`, `"the blocks do nothing without todonotes or the hook system, or in final mode, and break nothing"`; `web/e2e/rich.spec.ts: "Add comment: a comment in a table caption is drawn inline and the PDF builds"` |
| Comment in a caption given to the manuscript's own macro | `web/src/core/changes/changes.test.ts: "a comment may go in an argument the manuscript's own macro passes whole to \\caption, directly or through another macro"`; `web/src/core/changes/compile.test.ts: "a comment in each place that cannot hold a margin note compiles inline, and body comments after it stay in the margin"` (each installed engine; the macro caption and continued caption places); `web/e2e/rich.spec.ts: "Add comment: a comment in a caption the manuscript's own figure macro passes on, through another macro, is added and the PDF builds"` |
| Long highlight | `web/src/core/changes/compile.test.ts: "a highlight wraps with its text, across a page break, whatever citations and units it holds"`, `"a deletion and a highlight across pages mark only their own lines, not a footnote, a top figure or a page of floats"` (each installed engine) |
| Comment column | `web/src/core/changes/compile.test.ts: "a margin note widens the page to give notes a 2in column, and resolving the last one brings back the paper width"` (each installed engine), `"the blocks do nothing without todonotes or the hook system, or in final mode, and break nothing"` |
| Highlight without a comment | `web/src/core/changes/changes.test.ts: "Highlight: the selection is wrapped in a \\highlight with the author ID and no comment"`, `"Highlight: refused for the same selections as a comment"`; `web/src/core/changes/compile.test.ts` (builds one); `web/e2e/rich.spec.ts: "Highlight: marks the selection with no comment, and Remove takes it away"` |

## Author identity

| Scenario | Test |
|---|---|
| New author | `web/src/core/changes/changes.test.ts: "New author: a preamble that loads changes gets only the author, in the next colour"`; `web/e2e/rich.spec.ts: "Add comment, New author, Package not loaded, Shortcut in a text box: the first comment, added with Ctrl+Enter, declares the author and loads changes"` |
| Package not loaded | `web/src/core/changes/changes.test.ts: "Package not loaded: \\usepackage{changes}, the two blocks and the author go just before \\begin{document}"`; `web/e2e/rich.spec.ts: "Add comment, New author, Package not loaded, Shortcut in a text box: the first comment, added with Ctrl+Enter, declares the author and loads changes"` |
| Package loaded without the blocks | `web/src/core/changes/changes.test.ts: "a preamble that loads changes with options but has no blocks gets them on the next line, once"`, `"a preamble with only the inline-notes block gets the layout block on the line after \\usepackage{changes}, once"`, `"the block keeps CRLF line endings and every existing byte"`, `"a \\usepackage{changes} on the \\begin{document} line gets the block on lines of its own"` |
| Preamble lines need approval | `web/e2e/rich.spec.ts: "Preamble lines need approval, Cancel the preamble lines: nothing is written until the user approves, and one Undo takes back the lines and the comment"`; `web/e2e/build.spec.ts: "Comment where a margin note cannot go: after approval the blocks go into the preamble and the build succeeds"` |
| Cancel the preamble lines | `web/e2e/rich.spec.ts: "Preamble lines need approval, Cancel the preamble lines: nothing is written until the user approves, and one Undo takes back the lines and the comment"` |
| Reformatted block | `web/src/core/changes/changes.test.ts: "Reformatted block: indentation, line breaks, spacing after a command and % remarks are not changes"`; `web/e2e/rich.spec.ts: "Reformatted block: indentation, line breaks and remarks ask nothing"` |
| Changed block | `web/src/core/changes/changes.test.ts: "Changed block: a block that does something else is replaced whole, keeping every other byte"`; `web/e2e/rich.spec.ts: "Changed block: the dialog shows the lines it replaces, and approving restores the block"` |
| Block without an end | `web/src/core/changes/changes.test.ts: "Block without an end: a changed block with no closing \\fi\\fi is refused with its line"` |

## Tracked changes toggle

| Scenario | Test |
|---|---|
| Default plain edit | `web/e2e/rich.spec.ts: "Default plain edit: with tracking off, typing leaves no markup"` |
| Tracked edit | `web/src/core/changes/track.test.ts: "Tracked edit: replacing a word records a \\replaced with the author ID"`; `web/e2e/rich.spec.ts: "Tracked edit: typing a word gives one \\added, replacing one gives \\replaced"`, `"Tracked edit: an edit that cannot be tracked goes in plainly and says so"` |
| Deleting a commented sentence | `web/src/core/changes/track.test.ts: "Deleting a commented sentence: deleting it again with the space before it stays tracked and keeps the comment"`; `web/e2e/rich.spec.ts: "Deleting a commented sentence: deleting it again with the space before it stays tracked and keeps the comment"` |
| Typing after deleted text | `web/src/core/changes/track.test.ts: "Typing after deleted text: typing in struck-out text goes in as \\added just outside it"`; `web/e2e/rich.spec.ts: "Typing after deleted text: a click at the end of struck-out text and typing gives \\added after it"` |
| Deletion holding citations and units | `web/src/core/changes/compile.test.ts: "a tracked deletion is struck on each of its lines, across a page break, whatever citations and units it holds"`, `"text deleted inside a comment and the old text of a replacement are struck, and the comment keeps its highlight"`, `"a tracked deletion holding biblatex citations with options compiles and is struck"` (with biber), `"a deletion and a highlight across pages mark only their own lines, not a footnote, a top figure or a page of floats"` (each installed engine) |
| Command typed by hand | `web/src/core/changes/track.test.ts: "Command typed by hand: letters and a star typed after a command name go in plainly, and letters after \\\\ are tracked"`; `web/e2e/completion.spec.ts: "Command typed by hand: with tracking on, typing \\emph leaves it whole and says it was not tracked"` |
| Accept all | `web/src/core/changes/changes.test.ts: "Accept all: every tracked change is applied, nested ones included, and comments stay"`; `web/e2e/rich.spec.ts: "Accept all: every tracked change is applied and comments stay"` |

## Show or hide markup

| Scenario | Test |
|---|---|
| Clean reading view | `web/src/core/latex/plan.test.ts: "Markup hidden: inserted text reads plainly and deleted text, old text and notes are hidden"`; `web/src/core/changes/guard.test.ts: "guardEdit with markup hidden"`; `web/e2e/rich.spec.ts: "Markup off: a clean reading view that hides deletions and comments and changes no bytes"` |
| Tracked edit with markup hidden | `web/e2e/rich.spec.ts: "Markup off: a clean reading view that hides deletions and comments and changes no bytes"` |

## Switching views keeps the place

| Scenario | Test |
|---|---|
| Cursor on screen | `web/e2e/rich.spec.ts: "Switch views: the cursor keeps its height, its row is marked, and typing goes on there"` |
| Cursor scrolled away | `web/e2e/rich.spec.ts: "Switch views with the cursor scrolled away: the line at the top stays at the top"` |
| Markup toggle | `web/e2e/rich.spec.ts: "Markup toggle: the cursor keeps its height and typing goes on there"` |

## Spell check in the inline view

| Scenario | Test |
|---|---|
| Misspelled word | `web/e2e/spelling.spec.ts: "Misspelled word: teh is underlined in the inline view, and the raw source view shows it without an underline"` |
| LaTeX is not prose | `web/e2e/spelling.spec.ts: "LaTeX is not prose: among a citation, math, a reference, a length and a comment, only teh in a footnote is underlined"` |
| Word being typed | `web/e2e/spelling.spec.ts: "Word being typed: recieve is not underlined until the cursor leaves it"` |
| Tracked correction | `web/e2e/spelling.spec.ts: "Tracked correction: with tracking on, choosing the from the menu of teh records \\replaced, and a right-click elsewhere keeps the browser's menu"` |
| Add to dictionary | `internal/server/routes_files_test.go: TestAddWordCreatesTheConfigAndReadsBack`; `web/e2e/spelling.spec.ts: "Add to dictionary: eyetracker goes into a new .revisions.toml, is no longer underlined, and shows as an uncommitted change"` |
| Add keeps the file | `internal/workspace/save_test.go: TestAddWordWritesExactBytes`; `internal/server/routes_files_test.go: TestAddWordKeepsTheConfig`; `web/e2e/spelling.spec.ts: "Add keeps the file: the word's line goes between the two listed words, and every other byte stays"` |
| A co-author's words | `web/e2e/git.spec.ts: "A co-author's words: Get latest brings a .revisions.toml whose words list holds a word underlined on screen, and the word is no longer underlined, without a reload"` |
| Ignore a word | `web/e2e/spelling.spec.ts: "Ignore a word: neither teh is underlined, .revisions.toml is unchanged, and after a reload both are underlined again"` |
| Names from the bibliography | `web/e2e/spelling.spec.ts: "Names from the bibliography: Hubel and Wiesel in an author field are not underlined in prose"` |
| Next misspelling | `web/e2e/spelling.spec.ts: "Next misspelling: with three misspellings and the cursor at the start, Mod-; four times selects each in turn and then the first again"` |
| Hide underlines | `web/e2e/spelling.spec.ts: "Hide underlines: hidden from the count's menu, after a reload no word is underlined, and the count still shows, dimmed"` |
| Next shows hidden underlines | `web/e2e/spelling.spec.ts: "Next shows hidden underlines: with the underlines hidden, Mod-; selects the next misspelling, the underlines show again, and the count is no longer dimmed"` |
| Spelling on a snapshot | `web/e2e/spelling.spec.ts: "Spelling on a snapshot: right-clicking an underlined word of an earlier commit offers only Ignore"` |

## Completion while typing

| Scenario | Test |
|---|---|
| Citation by author and year | `web/src/core/latex/complete.test.ts: "words match a key, family name, year or title in any order, ignoring case and accents"`; `web/e2e/completion.spec.ts: "Citation by author and year: poletti 2015 in the braces of \\citep offers rucci2015 with its authors and year, and Enter puts in the key"` |
| A second key | `web/src/core/latex/complete.test.ts: "after a comma, replaces only the key being typed and leaves out keys already in the command"`; `web/e2e/completion.spec.ts: "A second key: after rucci2015, in the raw source view, the list leaves out rucci2015 and choosing rolfs2009 adds it"` |
| Reference to another file | `web/src/core/latex/complete.test.ts: "inside a reference's braces, offers the labels of every file"`; `web/e2e/completion.spec.ts: "Reference to another file: meth in the braces of \\ref offers sec:methods from sections/methods.tex"` |
| Macro arguments | `web/src/core/latex/complete.test.ts: "after a backslash, offers the manuscript's macros with braces for their arguments, named by what the macro does with them"`; `web/e2e/completion.spec.ts: "Macro arguments: choosing \\fig puts in file, caption and label, with file selected, and Tab moves to caption"` |
| Command then key | `web/src/core/latex/complete.test.ts: "offers the commands the inline view renders, and a citation command opens its keys"`; `web/e2e/completion.spec.ts: "Command then key: choosing \\parencite puts the cursor between its braces and lists the citation keys"` |
| Tracked completion | `web/src/core/changes/track.test.ts: "Tracked completion: the partial name goes and the command is one \\added"`; `web/e2e/completion.spec.ts: "Tracked completion: choosing \\fig with tracking on gives one \\added, Tab still moves to caption, and one Undo leaves \\fi"` |

## Colour scheme

| Scenario | Test |
|---|---|
| Choose a scheme | `web/e2e/editing.spec.ts: "Colour scheme: follows the system until chosen, applies at once, and holds before first paint after a reload"` |

## Byte-preserving writes

| Scenario | Test |
|---|---|
| Mixed line endings | `internal/server/routes_files_test.go: TestMixedLineEndingsSurviveAnEdit`; `internal/workspace/save_test.go: TestSaveWritesExactBytes` |
| One-word edit | `internal/server/routes_files_test.go: TestOneWordEditTouchesOneLine` |
| No-op save | `internal/server/routes_files_test.go: TestNoOpSaveDoesNotWrite`; `internal/workspace/save_test.go: TestSaveWithoutChangeDoesNotWrite` |

## Stale-write rejection

| Scenario | Test |
|---|---|
| External change | `internal/server/routes_files_test.go: TestStaleSaveIsRejected`; `internal/workspace/save_test.go: TestSaveRejectsAStaleBase`, `TestConcurrentSavesFromOneBaseLetOneWin` |

## Autosave and auto-reload

| Scenario | Test |
|---|---|
| Clean reload | `web/src/core/sync/sync.test.ts: "Clean reload: a disk change with no pending edits is adopted silently"`; `web/e2e/editing.spec.ts: "Clean reload: a change on disk appears in the editor without action"` |
| Collision | `web/src/core/sync/sync.test.ts: "Collision: a stale save keeps the rejected text and stops autosave until reload"`; `web/e2e/editing.spec.ts: "Collision: a stale save shows the rejected text with Copy and Reload"` |

## Unsaved-work warning

| Scenario | Test |
|---|---|
| Close with pending edits | `web/src/core/sync/sync.test.ts: "Close with pending edits: unsaved work lasts from the first edit until the save is confirmed"`; `web/e2e/editing.spec.ts: "Close with pending edits: the browser warns before the tab closes"` |

## Quit

| Scenario | Test |
|---|---|
| Quit | `cmd/revisions/main_test.go: TestQuitStopsServing`; `internal/server/routes_app_test.go: TestQuitAnswersThenAsksToStop`, `TestQuitRefusesAForeignPage`; `internal/server/routes_build_test.go: TestQuitCancelsTheRunningBuild`; `web/e2e/editing.spec.ts: "Quit: the last edit is saved, the program stops, and the page says so without errors"` (the real binary exits with code 0) |

## Explicit PDF builds

| Scenario | Test |
|---|---|
| Edit after build | `internal/server/routes_build_test.go: TestBuildLifecycle/Edit_after_build`; `web/e2e/build.spec.ts: "Edit after build: the PDF is marked out of date and is not rebuilt"` |
| Failed build | `internal/server/routes_build_test.go: TestBuildLifecycle/Failed_build`; `web/e2e/build.spec.ts: "Failed build: the last good PDF stays and the error is shown"` |
| Copy a failed build | `web/e2e/build.spec.ts: "Copy a failed build: the clipboard gets the problems and the full build log"` |
| Log of the PDF on screen | `internal/build/build_test.go: TestTheGoodPDFKeepsTheLogOfItsBuild`; `internal/server/routes_build_test.go: TestBuildLifecycle/Failed_build`; `web/e2e/build.spec.ts: "Build log: shows the log of the build whose PDF is on screen, after a failed build"` |
| Rebuild after a failure | `internal/build/build_test.go: TestRebuildAfterAFailureShowsTheErrorAgain`, `TestRecoveryAfterABiberFailure` |
| Fixed after a failure | `internal/build/build_test.go: TestRebuildAfterAFailureShowsTheErrorAgain`, `TestRecoveryAfterABiberFailure` (skipped without biber) |
| Comment where a margin note cannot go | `web/src/core/changes/notes.test.ts: "a comment where a margin note cannot go is explained and named, with its file and line"`, `"Not in outer par mode is explained the same way"`, `"nothing to explain for other errors, or for a document without comments"`, `"comments only in ordinary text still get the explanation, with no names"`, `"a comment in a caption the manuscript's own macro passes on, directly or through another macro, is named as in a caption"`; `web/e2e/build.spec.ts: "Comment where a margin note cannot go: the failure says why and opens the comment"` |
| Draw comments inline from a failed build | `web/src/core/changes/compile.test.ts: "without the block a comment in a figure stops the build with Float(s) lost, and adding the blocks fixes it"`; `web/src/core/changes/changes.test.ts: "only a missing or changed inline-notes block needs the failed build's repair"`; `web/e2e/build.spec.ts: "Comment where a margin note cannot go: after approval the blocks go into the preamble and the build succeeds"` |
| Package that needs another engine | `web/src/core/latex/engine.test.ts` (the message of each package, as pdfLaTeX prints it); `internal/workspace/save_test.go: TestSetEngineWritesExactBytes`, `TestSetEngineRefuses`; `internal/server/routes_files_test.go: TestPutEngine`; `web/e2e/build.spec.ts: "Package that needs another engine: Build with XeLaTeX names it in .revisions.toml and the build succeeds"` |
| Shortcut in a text box | `web/e2e/rich.spec.ts: "Add comment, New author, Package not loaded, Shortcut in a text box: the first comment, added with Ctrl+Enter, declares the author and loads changes"`, `"Edit comment: the comment's text changes in the source, Escape keeps it, one Undo brings it back, and Ctrl+Enter saves"`; `web/e2e/git.spec.ts: "Commit: every change is in the commit, which becomes the newest in the graph, and the top bar signals an unsent commit"`; `web/e2e/build.spec.ts: "Failed build: the last good PDF stays and the error is shown"` (Ctrl+Enter in the editor still builds) |

## Download the PDF

| Scenario | Test |
|---|---|
| Download the PDF on screen | `web/e2e/build.spec.ts: "Download the PDF on screen: saves it under the repository's name, byte for byte, without building"` |

## Build without comments

| Scenario | Test |
|---|---|
| Build without comments | `internal/build/build_test.go: TestABuildWithoutCommentsHidesThemUntilTheNextBuild` (an explicit `[draft]` option, right after a normal build); `internal/server/routes_build_test.go: TestBuildWithoutComments`; `web/e2e/build.spec.ts: "Build without comments: the menu builds a PDF for printing, and Build PDF brings the comments back"`; `web/src/core/changes/compile.test.ts: "the blocks do nothing without todonotes or the hook system, or in final mode, and break nothing"` (the paper's width in final mode) |

## Local build isolation

| Scenario | Test |
|---|---|
| Build output | `internal/server/routes_build_test.go: TestBuildLifecycle/Build_output` |
| Runaway build | `internal/server/routes_build_test.go: TestRunawayBuildTimesOut`; `internal/build/kill_unix_test.go: TestTimeoutKillsTheWholeProcessTree` |
| Longer timeout | `internal/server/routes_build_test.go: TestLongerTimeoutLetsASlowBuildFinish`; `web/e2e/editing.spec.ts: "Settings persist: the build time limit survives a reload"` (the setting in the UI) |

## TeX detection and guidance

| Scenario | Test |
|---|---|
| Missing TeX | `internal/server/routes_build_test.go: TestBuildWithoutTeXAsksForAnInstall`; `internal/build/build_test.go: TestFindToolSearchesPathThenWellKnownDirs`; `web/e2e/build.spec.ts: "Missing TeX: shows install guidance instead of building"` |

## Git detection and guidance

| Scenario | Test |
|---|---|
| Missing Git | `internal/server/routes_auth_test.go: TestOpenMissingGit`; `web/e2e/start.spec.ts: "Missing Git: shows install guidance for the platform"` |

## Self-service install on three platforms

| Scenario | Test |
|---|---|
| Fresh Mac | Manual, on a Mac that has never had the command line developer tools, Git, or TeX installed, using only `docs/install-macos.md` and a GitHub account that can read a test manuscript repository. (1) Start the MacTeX download from the link in step 1. (2) Open Terminal and paste the install line from step 2; pass when it prints `Installed revisions v…`, `Git: not found.`, and macOS shows the command line developer tools window; click Install and Agree and wait. (3) Open MacTeX.pkg and install it; on macOS 27 or later, also paste the two MacTeX update lines from step 3. (4) Press Command-Space, type Revisions, press Return; pass when a browser tab opens on the sign-in screen and no "cannot be opened" warning appears. (5) Sign in with GitHub through the one-time code. (6) Paste the shared link under Open a manuscript and click Open. (7) Click Build PDF, add a comment, commit it, and choose Send. (8) Run the install line again; pass when it reports the version and the next Spotlight launch works. Pass when every step works from the page alone, without the author or any command not on the page. Needs a published release. Installer on a real macOS runner: `cmd/revisions/install_test.go: TestInstallScript` in CI's `install` job, which also opens the installed `.app`. |
| Install and upgrade | `cmd/revisions/install_test.go: TestInstallScript` (runs `install.sh` on Linux and macOS and `install.ps1` on Windows against a local release, then upgrades; CI's `install` job also opens the app from its `.app` bundle or Start menu shortcut and checks that the upgrade stops it) |
| Tampered download | `cmd/revisions/install_test.go: TestInstallScript` |

## Update from inside Revisions

| Scenario | Test |
|---|---|
| Update in place | `cmd/revisions/update_test.go: TestUpdateReplacesTheRunningProgram` (two real programs and a local release; runs on Linux, macOS, and Windows in CI); `internal/update/update_test.go: TestInstallReplacesTheProgram`, `TestLatestAsksForThePublishedReleaseAndSendsNothingElse`; `web/e2e/update.spec.ts: "Update: the notice offers the new version, and Update saves, installs it, and the tab comes back on it"` |
| Tampered update | `cmd/revisions/update_test.go: TestUpdateReplacesTheRunningProgram` (a bad checksum through the API); `internal/update/update_test.go: TestInstallRefusesABadChecksum`, `TestInstallRefusesAReleaseWithoutThisPlatform` |
| Folder not writable | `internal/update/update_test.go: TestInstallSaysWhenTheFolderIsNotWritable` (skipped on Windows and as root) |
| No downgrade or pre-release | `internal/update/update_test.go: TestNewer`; `internal/server/routes_app_test.go: TestADevBuildOffersNoUpdate` |
| Check for updates | `internal/server/routes_app_test.go: TestCheckForUpdatesAsksAtOnce`; `web/e2e/update.spec.ts: "Check for updates: Settings asks at once, says when this is the latest, and offers a release published since"` |
| Nothing newer, or no answer | `internal/server/routes_app_test.go: TestCheckForUpdatesAsksAtOnce`, `TestADevBuildOffersNoUpdate`; `web/e2e/update.spec.ts: "Check for updates: Settings asks at once, says when this is the latest, and offers a release published since"` |

## Feedback

| Scenario | Test |
|---|---|
| Give feedback | `web/e2e/feedback.spec.ts: "Give feedback: each kind opens its GitHub form filled in with the version and platform, on the start page and in a project"`; `web/src/ui/issues.test.ts: "opens the form for the kind on the public repository, with the environment filled in"`, `"every kind has an issue form with the fields Revisions fills in"` |
| Report a failure | `web/e2e/feedback.spec.ts: "Report a failure: an uncaught error in the page fills in the problem report"`; `web/src/ui/issues.test.ts: "unexpected failures are kept; refusals the user can act on are not"`, `"a problem report carries the failure, cut to fit a URL"` |
| Crash | `web/src/ui/Feedback.test.tsx: "Crash: a page that fails to draw explains itself and offers to report and reload"` |

## Path containment

| Scenario | Test |
|---|---|
| Escaping path | `internal/server/routes_files_test.go: TestEscapingPathIsRejected`; `internal/workspace/path_test.go: TestResolveRejectsPathsThatLeaveTheRoot`, `TestResolveRefusesTheGitDirectory` |
| Symlink | `internal/server/routes_files_test.go: TestSymlinkIsRefused`; `internal/workspace/path_test.go: TestResolveRefusesSymbolicLinks` |

## Loopback hardening

| Scenario | Test |
|---|---|
| Foreign origin | `internal/server/server_test.go: TestForeignOriginRejected`, `TestMutatingRequestNeedsOrigin`, `TestNoCORSHeaders` |
| DNS rebinding | `internal/server/server_test.go: TestWrongHostRejected` |

## GitHub sign-in

| Scenario | Test |
|---|---|
| Device sign-in | `internal/server/routes_auth_test.go: TestDeviceSignIn`; `internal/server/auth_recovery_test.go: TestDeviceCredentialSurvivesTransientIdentityFailure`, `TestDeviceIdentityRejectionDisconnectsWithoutOldAccountFallback`; `web/e2e/start.spec.ts: "Device sign-in: shows the one-time code and signs in once GitHub confirms it"` |
| Read-only collaborator | `internal/server/routes_git_test.go: TestReadOnlyCollaborator`; `web/e2e/git.spec.ts: "No write access: opening the project says sharing needs write access, the commit box repeats it, and Send, Force-push, and pull requests are not offered"` |
| Expiring credential | `internal/host/github/github_test.go: TestExpiringDeviceCredentialAndRefresh`; `internal/settings/token_test.go: TestCredentialRecordSurvivesRestartAndLegacyMigration`; `internal/server/auth_recovery_test.go: TestRenewalRotatesDurablyOnceAcrossConcurrentRequests`, `TestLateRejectionCannotEraseRenewedCredential`, `TestLatePermissionResponseCannotRefillNewAccountCache`, `TestReconnectRotatesAndRefreshesPermissionsWithoutChangingAuthor` |
| Rejected cached sign-in | `internal/server/auth_recovery_test.go: TestWarmIdentityRejectionIsActionable`, `TestLocalHistoryAndStatusExposeAuthLoss`; `internal/server/network_auth_test.go: TestFailedNetworkGitProvesAuthWithTheOperationToken` |
| Reconnect in place | `web/e2e/auth-recovery.spec.ts: "Reconnect keeps the pasted URL and never replays Open"`, `"Reconnect and cancellation retain stale-save text and the same editor undo history"`, `"Sign-out and reconnect retain pending text and editor identity"`, `"Sign-out and reconnect retain failed text and editor identity"`; `internal/server/auth_recovery_test.go: TestCancelAndSignOutEndDeviceFlow` |
| Rejected pull request | `web/e2e/auth-recovery.spec.ts: "A rejected PR keeps its form through reconnect without automatic resubmission"`; `internal/server/auth_recovery_test.go: TestRejectedMutationRenewsButIsNeverReplayed` |
| Temporary GitHub failure | `internal/server/auth_recovery_test.go: TestRenewalFailuresAreNotAllSignOut`, `TestNonAuthFailuresKeepCredentials`, `TestRotatedCredentialSurvivesTransientIdentityFailure`, `TestRejectedIdentityDoesNotRetryFailedRefreshInTheSameRequest`; `internal/server/network_auth_test.go: TestFailedNetworkGitWithoutProvenUnauthorizedKeepsCredential` |
| Offline notice | `web/e2e/git.spec.ts: "Offline notice: with GitHub unreachable, the notice offers Dismiss instead of Reconnect GitHub, and stays dismissed while the chip keeps the cloud"` |
| Credential storage failure | `internal/server/auth_recovery_test.go: TestCredentialReadErrorsAndEnvironmentOverride`, `TestRefreshStorageFailureNeverClaimsDurableSuccess`, `TestFailedSignOutDoesNotUnblockConsumedRefreshPair`, `TestExplicitReconnectRevalidatesDurablyRecoveredPair`; `internal/settings/token_test.go: TestTokenStoreDoesNotHideReadFailures`, `TestTokenStoreFileShadowsStaleKeychain`, `TestFileSignOutDoesNotNeedAnInactiveKeychain`, `TestActiveKeychainDeletionFailureIsSurfacedAndMasked`, `TestCredentialStagingSurvivesKeychainFailure`, `TestFailedKeychainMigrationCleanupRetainsCompleteRecord` |
| Environment credential override | `internal/server/auth_recovery_test.go: TestCredentialReadErrorsAndEnvironmentOverride`; `internal/server/routes_auth_test.go: TestOpenNeedsSignInAndAGoodURL`; `web/e2e/auth-recovery.spec.ts: "A rejected override explains configuration without offering a sign-in loop"` |

## Open a shared GitHub URL

Requirements from here on are in `specs/git-workflow.md`.

| Scenario | Test |
|---|---|
| First open | `internal/server/routes_auth_test.go: TestOpenFirstOpen`; `web/e2e/start.spec.ts: "First open: a pasted link opens the entry file in the editor"` |
| Existing clone | `internal/server/routes_auth_test.go: TestOpenExistingClone` |
| Commit link after newer pushes | `web/e2e/git.spec.ts: "Commit link after newer pushes: the commit opens as a read-only snapshot, the header explains why and offers the way to edit, and a branch from it can be committed"` |

## Link a folder on this computer

| Scenario | Test |
|---|---|
| Link a folder | `internal/server/routes_link_test.go: TestLinkAFolder`; `web/e2e/start.spec.ts: "Link a folder: a copy kept elsewhere opens in the editor, and a folder that is not set up says so"` |
| Folder with an SSH remote | `internal/server/routes_link_test.go: TestLinkedSSHRemoteUsesTheSignedInAccount`; `internal/host/github/github_test.go: TestParseRemote` |
| Folder not set up correctly | `internal/server/routes_link_test.go: TestLinkRefusesAFolderNotSetUp`; `web/e2e/start.spec.ts: "Link a folder: a copy kept elsewhere opens in the editor, and a folder that is not set up says so"` |
| Repository already on this computer | `internal/server/routes_link_test.go: TestLinkRefusesARepositoryAlreadyHere` |

## Choose a folder to link

| Scenario | Test |
|---|---|
| Choose a folder | `internal/server/routes_app_test.go: TestChooseAFolder`, `TestOneFolderDialogAtATime`; `web/e2e/start.spec.ts: "Choose a folder: the path box holds the folder chosen, and nothing is linked until Link"` |
| Close the dialog | `internal/server/routes_app_test.go: TestCloseTheFolderDialog`; `web/e2e/start.spec.ts: "Close the dialog: the path box is as it was, and nothing is linked"` |
| No dialog program | `internal/server/routes_app_test.go: TestNoFolderDialogProgram`; `web/e2e/start.spec.ts: "No dialog program: Home shows no Choose folder… button, and a typed path links as before"` |

## Local-only projects

| Scenario | Test |
|---|---|
| Link a repository on another host | `internal/server/routes_link_test.go: TestLinkARepositoryOnAnotherHost`; `web/e2e/start.spec.ts: "Link a repository on another host: Home lists it as Local only with its folder, and the project opens without sign-in"` |
| Link a repository with no remote | `internal/server/routes_link_test.go: TestLinkARepositoryWithNoRemote`; `internal/workspace/workspace_test.go: TestLocalIDFolderName` |
| Nothing reaches the network | `internal/server/routes_link_test.go: TestLocalOnlyContactsNoRemote`; `web/e2e/git.spec.ts: "Nothing reaches the network: no Send, Get latest, Pull request…, or Force-push…, the panel says Revisions doesn't send or receive, and nothing is checked on focus or after 5 minutes"` |
| Commits not pushed | `internal/server/routes_link_test.go: TestLocalOnlyCountsCommitsNotPushed`; `web/e2e/git.spec.ts: "Commits not pushed: two commits show ↑2, with a tooltip saying they are not pushed to origin, until a push outside Revisions"` |
| A branch fetched outside Revisions | `internal/server/routes_link_test.go: TestLocalOnlyChecksOutAFetchedBranch` |
| No Git identity | `internal/server/routes_link_test.go: TestLocalOnlyCommitNeedsGitIdentity` |
| Two copies of one remote | `internal/server/routes_link_test.go: TestLinkTwoCopiesOfOneRemote` |

## Manage a repository from Home

| Scenario | Test |
|---|---|
| Show in folder and copy path | `internal/server/routes_repos_test.go: TestShowInFolder`; `web/e2e/start.spec.ts: "Repository menu: copy path, properties, remove a copy with unsaved work, and unlink a folder"` |
| Properties | `internal/server/routes_repos_test.go: TestUnlinkAFolder`; `web/e2e/start.spec.ts: "Repository menu: copy path, properties, remove a copy with unsaved work, and unlink a folder"` |
| Remove a copy | `internal/server/routes_repos_test.go: TestRemoveACopy` |
| Remove a copy with work not on GitHub | `internal/server/routes_repos_test.go: TestRemoveACopy`, `TestRemoveRefusesAFolderReachedThroughALink`; `web/e2e/start.spec.ts: "Repository menu: copy path, properties, remove a copy with unsaved work, and unlink a folder"` |
| Unlink a folder | `internal/server/routes_repos_test.go: TestUnlinkAFolder`; `web/e2e/start.spec.ts: "Repository menu: copy path, properties, remove a copy with unsaved work, and unlink a folder"` |

## Uncommitted work before a move

| Scenario | Test |
|---|---|
| Dirty clone | `web/e2e/start.spec.ts: "Dirty clone: the move prompt for that clone shows, the copy as it is stays available, and Commit opens the link"` |
| View with uncommitted changes | `web/e2e/git.spec.ts: "View with uncommitted changes: the prompt lists them, and the checkout stays until Commit succeeds"` |
| See the changes in the prompt | `web/e2e/git.spec.ts: "See the changes in the prompt: the diff marks the changed words, and a line names the current branch's last commit, not another branch's newer one"`, `"See the changes in the prompt: with many files and a long diff, only the changes scroll, and the description and buttons stay in view on a laptop"`, and the same `on a phone`, `"Before the first commit: the prompt shows the changes and names no last commit"`, `"Back to the branch: with uncommitted changes on a snapshot, Return shows the prompt without Commit, and Discard then returns"`; `web/e2e/start.spec.ts: "Dirty clone: the move prompt for that clone shows, the copy as it is stays available, and Commit opens the link"` |
| Changes cannot be loaded | `web/e2e/git.spec.ts: "Changes cannot be loaded: the prompt says so for the diff, leaves out the last commit, and Commit still completes the move"` |
| Commit and move | `web/e2e/git.spec.ts: "Commit and move: Commit in the prompt commits every change, then switches branch"` |
| Discard and move | `web/e2e/git.spec.ts: "Discard and move: Discard in the prompt shows the diff, discards after the confirm, then switches branch"` |
| Cancel | `web/e2e/git.spec.ts: "Cancel: nothing is committed, discarded, or moved"` |
| Move fails after a commit | `web/e2e/git.spec.ts: "Move fails after a commit: the prompt says the work was committed and Get latest did not happen, and does not retry"` |
| Refused text on a snapshot | `web/src/core/sync/sync.test.ts: "Refused text on a snapshot: a save refused as detached is kept for copying and never retried"`; `web/e2e/git.spec.ts: "Refused text on a snapshot: Return goes ahead, and the refused text stays shown for copying, saved nowhere"` |
| Unfinished merge | `web/e2e/git.spec.ts: "Unfinished merge: a move is refused without a prompt until the merge is finished or undone"` |

## View an earlier version

| Scenario | Test |
|---|---|
| View an earlier version | `web/e2e/git.spec.ts: "View an earlier version: the editor shows the files as they were, refuses edits, and the header reads Read-only: earlier version"` |
| Read-only reason | `web/e2e/git.spec.ts: "Read-only reason: the header opens a dialog that names the version by date and subject, says why, and offers Return and Start a branch here"` |
| Back to the branch | `web/e2e/git.spec.ts: "Back to the branch: Return puts the clone on its branch again, and the editor accepts edits"`, `"Back to the branch: with uncommitted changes on a snapshot, Return shows the prompt without Commit, and Discard then returns"` |
| Branch from an earlier version | `web/e2e/git.spec.ts: "Branch from an earlier version: Start a branch here asks for a name, the branch starts at that commit, and the editor accepts edits"` |
| Branch age does not lock editing | `web/e2e/git.spec.ts: "Branch age does not lock editing: an old branch, and a branch Get latest advanced, stay editable"` |
| Encoding read-only reason | `web/e2e/git.spec.ts: "Encoding read-only reason: a file that is not UTF-8 says so beside its name and offers no branch"` |
| PDF from another version | `internal/server/routes_build_test.go: TestPDFFromAnotherVersionIsOutOfDate`; `web/e2e/git.spec.ts: "PDF from another version: a snapshot builds, and after Return in the header dialog that PDF is out of date"` |

## Switch to a branch from the history

| Scenario | Test |
|---|---|
| Switch from the history | `web/e2e/git.spec.ts: "Switch from the history, Only a branch's latest commit offers a switch: an earlier commit of notes offers only View this version, its tip offers Switch to notes before it, and switching is a move that ends on notes with the editor accepting edits"` |
| Only a branch's latest commit offers a switch | `web/src/core/graph/refs.test.ts: "a commit's branches to pick or switch to: other than the current one, in chip order, with a GitHub branch only when this computer lacks it"`; `web/e2e/git.spec.ts: "Switch from the history, Only a branch's latest commit offers a switch: an earlier commit of notes offers only View this version, its tip offers Switch to notes before it, and switching is a move that ends on notes with the editor accepting edits"` |
| Switch from a snapshot | `web/e2e/git.spec.ts: "Switch from a snapshot: the dialog on a branch's latest commit offers Switch to it beside Return, leaving out the branch Return names, and Switch to notes ends on notes with the editor accepting edits"` |
| Switch to a branch only on GitHub | `web/e2e/git.spec.ts: "Switch to a branch only on GitHub: the tip of GitHub's draft offers Switch to draft, which makes a local draft that tracks it, and the editor accepts edits"` |

## Get latest

| Scenario | Test |
|---|---|
| Get latest with uncommitted changes | `internal/server/routes_git_test.go: TestPullRefusesAnyUncommittedChange`; `web/e2e/git.spec.ts: "Get latest with uncommitted changes: the prompt shows, and the merge waits for the confirmed discard"` |
| Conflict | `internal/server/routes_git_test.go: TestPullMergesAndReportsConflicts`, `TestPullLeavesOverlappingWordsInAConflictBlock`; `web/src/core/merge/merge.test.ts: "as Get latest left the file, every passage is found, and the overlapping one needs a choice"`; `web/e2e/git.spec.ts: "Conflict, Choose GitHub's, Back to unresolved, Choose both, Resolve in the card, Back to your edit, Finish in the window: each version is one option saved to the file, Your edit brings back the typing, and Commit at the top waits until no conflict block is left"`, `"Edit in the editor: the window closes and leaves the merge unfinished with the cursor on the passage in Source, the banner counts it and reopens the window, and a commit after editing the markers out finishes the merge"`, `"Get latest: Undo this merge puts the copy back as it was"` |
| Edits to different words combine | `internal/server/routes_git_test.go: TestPullCombinesEditsToDifferentWords`, `TestMergeDescribesEachPassage`; `web/e2e/git.spec.ts: "Edits to different words combine, Change an auto-merged passage, Edit the description: Get latest writes a co-author's word and mine in one line, Combine changes shows it auto-merged with both words marked, choosing Mine and then Auto-merged changes the file, and the description edited at the top is the merge commit's"` |
| Comment resolved on one side | `internal/server/routes_git_test.go: TestPullKeepsBothEndsOfAMacro` |
| Edits to a figure that Git would blend | `internal/server/whole_files_test.go: TestFiguresAreNeverBlended` |
| Branch removed on GitHub | `internal/server/routes_git_test.go: TestBranchRemovedOnGitHub`; `web/e2e/git.spec.ts: "Branch removed on GitHub: Get latest explains it and Send puts it back"` |

## Combine changes

| Scenario | Test |
|---|---|
| Choose GitHub's | `internal/server/routes_git_test.go: TestMergeDescribesEachPassage`; `web/src/core/merge/merge.test.ts: "after choosing GitHub's the passage is found with GitHub's side and no longer needs a choice"`; `web/e2e/git.spec.ts: "Conflict, Choose GitHub's, Back to unresolved, Choose both, Resolve in the card, Back to your edit, Finish in the window: each version is one option saved to the file, Your edit brings back the typing, and Commit at the top waits until no conflict block is left"` |
| Choose both | `web/src/core/merge/merge.test.ts: "Both is the collaborator's side followed by GitHub's, on lines of their own"`; `web/e2e/git.spec.ts: "Conflict, Choose GitHub's, Back to unresolved, Choose both, Resolve in the card, Back to your edit, Finish in the window: each version is one option saved to the file, Your edit brings back the typing, and Commit at the top waits until no conflict block is left"` |
| Resolve in the card | `web/src/core/merge/merge.test.ts: "a passage edited by hand is not found, its blocks still count, and text the window wrote is found"`; `web/e2e/git.spec.ts: "Conflict, Choose GitHub's, Back to unresolved, Choose both, Resolve in the card, Back to your edit, Finish in the window: each version is one option saved to the file, Your edit brings back the typing, and Commit at the top waits until no conflict block is left"` |
| Back to your edit | `web/e2e/git.spec.ts: "Conflict, Choose GitHub's, Back to unresolved, Choose both, Resolve in the card, Back to your edit, Finish in the window: each version is one option saved to the file, Your edit brings back the typing, and Commit at the top waits until no conflict block is left"` |
| Back to unresolved | `web/e2e/git.spec.ts: "Conflict, Choose GitHub's, Back to unresolved, Choose both, Resolve in the card, Back to your edit, Finish in the window: each version is one option saved to the file, Your edit brings back the typing, and Commit at the top waits until no conflict block is left"` |
| Change an auto-merged passage | `web/src/core/merge/merge.test.ts: "a combined passage marks the words each side changed"`; `web/e2e/git.spec.ts: "Edits to different words combine, Change an auto-merged passage, Edit the description: Get latest writes a co-author's word and mine in one line, Combine changes shows it auto-merged with both words marked, choosing Mine and then Auto-merged changes the file, and the description edited at the top is the merge commit's"` |
| Edit in the editor | `web/src/core/merge/merge.test.ts: "a passage edited by hand is not found, its blocks still count, and text the window wrote is found"`, `"text changed outside the passages: a passage is still found by the lines around it"`; `web/e2e/git.spec.ts: "Edit in the editor: the window closes and leaves the merge unfinished with the cursor on the passage in Source, the banner counts it and reopens the window, and a commit after editing the markers out finishes the merge"` |
| Finish in the window | `web/e2e/git.spec.ts: "Conflict, Choose GitHub's, Back to unresolved, Choose both, Resolve in the card, Back to your edit, Finish in the window: each version is one option saved to the file, Your edit brings back the typing, and Commit at the top waits until no conflict block is left"` |
| Close the window | `web/src/core/merge/merge.test.ts: "a passage differs from what Get latest wrote once it holds other text or cannot be found, but not when text around it changed"`; `web/e2e/git.spec.ts: "Close the window, Close after a choice: closing undoes the merge at once when nothing was chosen, and after a choice asks first, Cancel keeping the window and the choice"` |
| Close after a choice | `web/src/core/merge/merge.test.ts: "a passage differs from what Get latest wrote once it holds other text or cannot be found, but not when text around it changed"`; `web/e2e/git.spec.ts: "Close the window, Close after a choice: closing undoes the merge at once when nothing was chosen, and after a choice asks first, Cancel keeping the window and the choice"` |
| Edit the description | `web/e2e/git.spec.ts: "Edits to different words combine, Change an auto-merged passage, Edit the description: Get latest writes a co-author's word and mine in one line, Combine changes shows it auto-merged with both words marked, choosing Mine and then Auto-merged changes the file, and the description edited at the top is the merge commit's"` |
| Both sides changed a figure | `internal/server/whole_files_test.go: TestMergeDescribesEachWholeFile`, `TestChooseAVersionOfAWholeFile`, `TestChosenVersionIsCommittedByteForByte`; `web/e2e/git.spec.ts: "Both sides changed a figure, Choose by clicking a version, One side deleted a file, Choices after a reload: beside a text conflict, each file has a card with both versions and nothing chosen, clicking a picture chooses it and its magnifying glass enlarges it, the choices are kept through a reload, and the commit holds the versions chosen"` |
| Choose by clicking a version | `web/e2e/git.spec.ts: "Both sides changed a figure, Choose by clicking a version, One side deleted a file, Choices after a reload: beside a text conflict, each file has a card with both versions and nothing chosen, clicking a picture chooses it and its magnifying glass enlarges it, the choices are kept through a reload, and the commit holds the versions chosen"` |
| One side deleted a file | `internal/server/whole_files_test.go: TestChooseAVersionOfAWholeFile`, `TestChoosingADeletionStaysInTheCopy`; `web/e2e/git.spec.ts: "Both sides changed a figure, Choose by clicking a version, One side deleted a file, Choices after a reload: beside a text conflict, each file has a card with both versions and nothing chosen, clicking a picture chooses it and its magnifying glass enlarges it, the choices are kept through a reload, and the commit holds the versions chosen"` |
| A text file that is not UTF-8 | `internal/server/whole_files_test.go: TestMergeDescribesEachWholeFile`; `web/e2e/git.spec.ts: "A text file that is not UTF-8, A file Revisions cannot show, Download a version, A file changed during the merge: after Merge… the cards name the branches, warn what one version drops, show the text, and offer each version's bytes, and a figure drawn again meanwhile stays as an uncommitted change"` |
| A file Revisions cannot show | `web/e2e/git.spec.ts: "A text file that is not UTF-8, A file Revisions cannot show, Download a version, A file changed during the merge: after Merge… the cards name the branches, warn what one version drops, show the text, and offer each version's bytes, and a figure drawn again meanwhile stays as an uncommitted change"` |
| Download a version | `internal/server/whole_files_test.go: TestMergeDescribesEachWholeFile`; `web/e2e/git.spec.ts: "A text file that is not UTF-8, A file Revisions cannot show, Download a version, A file changed during the merge: after Merge… the cards name the branches, warn what one version drops, show the text, and offer each version's bytes, and a figure drawn again meanwhile stays as an uncommitted change"` |
| Commit without a choice | `internal/server/whole_files_test.go: TestCommitWaitsForAChoiceOfEachWholeFile`; `web/e2e/git.spec.ts: "Commit without a choice, Close after choosing a file: the commit form is refused and points to Combine changes, and closing the window after a choice asks first, then undoes the merge"` |
| Choices after a reload | `web/e2e/git.spec.ts: "Both sides changed a figure, Choose by clicking a version, One side deleted a file, Choices after a reload: beside a text conflict, each file has a card with both versions and nothing chosen, clicking a picture chooses it and its magnifying glass enlarges it, the choices are kept through a reload, and the commit holds the versions chosen"` |
| Close after choosing a file | `internal/server/whole_files_test.go: TestUndoDropsTheChoices`; `web/e2e/git.spec.ts: "Commit without a choice, Close after choosing a file: the commit form is refused and points to Combine changes, and closing the window after a choice asks first, then undoes the merge"` |
| A file changed during the merge | `internal/server/whole_files_test.go: TestFileChangedDuringAMerge`; `web/e2e/git.spec.ts: "A text file that is not UTF-8, A file Revisions cannot show, Download a version, A file changed during the merge: after Merge… the cards name the branches, warn what one version drops, show the text, and offer each version's bytes, and a figure drawn again meanwhile stays as an uncommitted change"` |

## Save mine on a new branch

| Scenario | Test |
|---|---|
| Save mine on a new branch | `internal/server/routes_git_test.go: TestUseGitHubsVersion`, `TestUseGitHubsVersionStepFails`; `web/e2e/git.spec.ts: "Save mine on a new branch, Suggested name taken: offered in the banner and at the top of the window, the dialog suggests my-changes-<today>-2, then the copy matches GitHub, my commit is on that branch, and GitHub is unchanged"` |
| Suggested name taken | `internal/server/routes_git_test.go: TestUseGitHubsVersion`; `web/e2e/git.spec.ts: "Save mine on a new branch, Suggested name taken: offered in the banner and at the top of the window, the dialog suggests my-changes-<today>-2, then the copy matches GitHub, my commit is on that branch, and GitHub is unchanged"` |
| A figure changed during the merge | `internal/server/whole_files_test.go: TestFileChangedDuringAMerge` |

## Merge branches

| Scenario | Test |
|---|---|
| Merge a branch into this one | `internal/server/routes_git_test.go: TestMergeABranchIntoThisOne`, `TestLocalOnlyMergesBranches`; `web/e2e/git.spec.ts: "Merge a branch into this one, Condensed graph: Merge… sits after Branch…, the graph runs the commits every branch has into one row, picking notes previews the file it adds as changing cleanly with its diff, and the merge commit on main is Merge notes into main, with nothing sent"` |
| Merge this branch into another | `internal/server/routes_git_test.go: TestMergeThisBranchIntoAnother`; `web/e2e/git.spec.ts: "Merge this branch into another, Preview a conflict, Merge with a conflict, Undo a merge into another branch, Target behind GitHub: from notes into main the preview counts a passage that combines and one that needs a choice, shows the diff, says I'll be switched and to get the latest first, and changes nothing; Combine changes then names both sides by branch, and closing it undoes the merge on main"` |
| Preview a conflict | `internal/server/routes_git_test.go: TestPreviewAndMergeAConflict`; `web/e2e/git.spec.ts: "Merge this branch into another, Preview a conflict, Merge with a conflict, Undo a merge into another branch, Target behind GitHub: from notes into main the preview counts a passage that combines and one that needs a choice, shows the diff, says I'll be switched and to get the latest first, and changes nothing; Combine changes then names both sides by branch, and closing it undoes the merge on main"` |
| Preview a file that needs a choice | `internal/server/whole_files_test.go: TestPreviewNamesTheFilesThatNeedAChoice`; `web/e2e/git.spec.ts: "Preview a file that needs a choice: a figure both branches changed and one that a branch deleted are listed as needing a choice, beside a file that changes cleanly, with no diff"` |
| Merge with a conflict | `internal/server/routes_git_test.go: TestPreviewAndMergeAConflict`; `web/e2e/git.spec.ts: "Merge this branch into another, Preview a conflict, Merge with a conflict, Undo a merge into another branch, Target behind GitHub: from notes into main the preview counts a passage that combines and one that needs a choice, shows the diff, says I'll be switched and to get the latest first, and changes nothing; Combine changes then names both sides by branch, and closing it undoes the merge on main"` |
| Undo a merge into another branch | `internal/server/routes_git_test.go: TestUndoAMergeIntoAnotherBranch`; `web/e2e/git.spec.ts: "Merge this branch into another, Preview a conflict, Merge with a conflict, Undo a merge into another branch, Target behind GitHub: from notes into main the preview counts a passage that combines and one that needs a choice, shows the diff, says I'll be switched and to get the latest first, and changes nothing; Combine changes then names both sides by branch, and closing it undoes the merge on main"` |
| Nothing to merge | `internal/server/routes_git_test.go: TestNothingToMergeAndMoveForwardOnly`; `web/e2e/git.spec.ts: "Nothing to merge, Move forward only, Changed since the preview: a branch main already has offers no Merge, a branch only ahead moves main forward with no merge commit, and one that moved after the preview is not merged until the refreshed preview is confirmed"` |
| Move forward only | `internal/server/routes_git_test.go: TestNothingToMergeAndMoveForwardOnly`; `web/e2e/git.spec.ts: "Nothing to merge, Move forward only, Changed since the preview: a branch main already has offers no Merge, a branch only ahead moves main forward with no merge commit, and one that moved after the preview is not merged until the refreshed preview is confirmed"` |
| Condensed graph | `web/src/core/graph/condense.test.ts: "Condensed graph: merging into main shows what main lacks, every tip, and the split point, and runs the rest together"`, `"Condensed graph: merging main into another shows what main has and another branch lacks"`, `"Condensed graph: every split point shows, between any two branches"`; `web/e2e/git.spec.ts: "Merge a branch into this one, Condensed graph: Merge… sits after Branch…, the graph runs the commits every branch has into one row, picking notes previews the file it adds as changing cleanly with its diff, and the merge commit on main is Merge notes into main, with nothing sent"` |
| Merge into a branch only on GitHub | `internal/server/routes_git_test.go: TestMergeIntoABranchOnlyOnGitHub`; `web/e2e/git.spec.ts: "Merge into a branch only on GitHub, Merge with uncommitted changes: Merge brings up the move prompt, and after Commit in it main is merged into a new local draft that tracks GitHub's, with nothing sent"` |
| Merge with uncommitted changes | `internal/server/routes_git_test.go: TestMergeRefusesUncommittedChangesAndMovedBranches`; `web/e2e/git.spec.ts: "Merge into a branch only on GitHub, Merge with uncommitted changes: Merge brings up the move prompt, and after Commit in it main is merged into a new local draft that tracks GitHub's, with nothing sent"` |
| Target behind GitHub | `internal/server/routes_git_test.go: TestPreviewAndMergeAConflict`; `web/e2e/git.spec.ts: "Merge this branch into another, Preview a conflict, Merge with a conflict, Undo a merge into another branch, Target behind GitHub: from notes into main the preview counts a passage that combines and one that needs a choice, shows the diff, says I'll be switched and to get the latest first, and changes nothing; Combine changes then names both sides by branch, and closing it undoes the merge on main"` |
| Changed since the preview | `internal/server/routes_git_test.go: TestMergeRefusesUncommittedChangesAndMovedBranches`; `web/e2e/git.spec.ts: "Nothing to merge, Move forward only, Changed since the preview: a branch main already has offers no Merge, a branch only ahead moves main forward with no merge commit, and one that moved after the preview is not merged until the refreshed preview is confirmed"` |
| Pick a branch by its row | `web/src/core/graph/refs.test.ts: "a commit's branches to pick or switch to: other than the current one, in chip order, with a GitHub branch only when this computer lacks it"`; `web/e2e/git.spec.ts: "Pick a branch by its row: a click anywhere on a branch's row picks it, the first in chip order where branches share a row, a chip picks its own branch, and rows of the current branch or of no branch pick nothing"` |
| Merge up to an earlier commit | `internal/server/routes_git_test.go: TestMergeUpToAnEarlierCommit`; `web/src/core/graph/condense.test.ts: "Merge up to an earlier commit: the commit is named after the branch with the fewest commits after it, by name on a tie"`, `"Merge up to an earlier commit: a branch on this computer stands for its GitHub copy, so a commit only GitHub's copy holds takes another branch's name"`; `web/e2e/git.spec.ts: "Merge up to an earlier commit: on main, the older of notes' two commits picks notes up to it, and the merge takes only its change, leaving notes as it was"` |
| Edit the description of a merge between branches | `web/e2e/git.spec.ts: "Edit the description of a merge between branches: the Merge window shows no description, and the one edited at the top of Combine changes is the merge commit's"` |

## Check GitHub for changes

| Scenario | Test |
|---|---|
| Check on opening | `web/e2e/git.spec.ts: "Check on opening: commits pushed while the project was closed show as waiting, without pressing anything"` |
| Periodic check | `web/e2e/git.spec.ts: "Periodic check: a commit pushed while the project is open shows as waiting within 5 minutes"` |
| Check on returning to the page | `web/e2e/git.spec.ts: "Check on returning to the page: a co-author's push shows in the top bar as soon as the page regains focus, beside the commits not yet sent"` |
| GitHub unreachable | `web/e2e/git.spec.ts: "GitHub unreachable: the panel says when GitHub was last reached, and editing, committing, and building continue"` |

## Where the work stands

| Scenario | Test |
|---|---|
| Uncommitted changes | `web/e2e/git.spec.ts: "Uncommitted changes: once an edit is saved, the top bar reads Not committed"` |
| Unsent commits | `web/e2e/git.spec.ts: "Unsent commits: a commit on a branch never sent shows ↑1 in the top bar and on Send, and the signal clears after Send"` |
| Commits waiting on GitHub | `web/e2e/git.spec.ts: "Commits waiting on GitHub: a co-author's push shows ↓1 in the top bar without opening the panel, and it clears after Get latest"` |
| GitHub unreachable on the top bar | `web/e2e/git.spec.ts: "GitHub unreachable on the top bar: a crossed-out cloud says when GitHub was last reached, and clears once a check reaches it"` |
| Narrow window | `web/e2e/layout.spec.ts: "Narrow window: nothing covers the panes, which stay in the middle of the bar until what you do needs the room, and Changes & history and the build take a third row only when they cannot fit"` |

## Send and open a pull request

| Scenario | Test |
|---|---|
| Open a pull request | `internal/server/routes_git_test.go: TestOpenAPullRequest`; `web/e2e/git.spec.ts: "Open a pull request: a branch never sent is sent, and its pull request shows in the graph"` |
| Pull request from the shared branch | `internal/server/routes_git_test.go: TestPullRequestFromTheSharedBranch`, `TestPullRequestLeavesAMovedBaseAlone`; `web/e2e/git.spec.ts: "Pull request from the shared branch: the unsent commits move to a new branch, main matches GitHub again, and the pull request opens"` |
| Send during a merge | `internal/server/routes_git_test.go: TestSendRefusesDuringAMerge`; `web/e2e/git.spec.ts: "Send during a merge: nothing is sent, the page says to finish or undo the merge, and offers neither Get latest nor Force-push"` |
| Nothing to propose | `internal/server/routes_git_test.go: TestPullRequestRefusesBeforeAnyStep`; `web/e2e/git.spec.ts: "Nothing to propose: GitHub already has every commit, so nothing changes and the page says so"` |
| Pull request step fails | `internal/server/routes_git_test.go: TestPullRequestStepFails`; `web/e2e/git.spec.ts: "Pull request step fails: the page says the branch was made and main moved, nothing was sent, and why, with no retry"` |
| No write access | `internal/server/routes_git_test.go: TestReadOnlyCollaborator`, `TestPullRequestRefusesBeforeAnyStep`; `web/e2e/git.spec.ts: "No write access: opening the project says sharing needs write access, the commit box repeats it, and Send, Force-push, and pull requests are not offered"` |

## Delete a local branch

| Scenario | Test |
|---|---|
| Delete a branch with unique commits | `internal/server/routes_git_test.go: TestDeleteALocalBranch`; `internal/gitx/gitx_test.go: TestDeleteBranchOnlyFromTheExpectedCommit`; `web/e2e/git.spec.ts: "Delete a branch with unique commits"` |
| Delete a squash-merged branch | `internal/server/routes_git_test.go: TestFinishedBranches`; `web/e2e/git.spec.ts: "Delete a squash-merged branch"` |
| Changed deletion preview | `internal/server/routes_git_test.go: TestDeleteALocalBranch`; `web/e2e/git.spec.ts: "Changed deletion preview"` |

## Tidy finished branches

| Scenario | Test |
|---|---|
| Finished after a squash merge | `internal/server/routes_git_test.go: TestFinishedBranches`; `web/e2e/git.spec.ts: "Finished after a squash merge"` |
| Unsent work keeps a branch | `internal/server/routes_git_test.go: TestFinishedBranches`; `web/e2e/git.spec.ts: "Unsent work keeps a branch"` |
| Finished current branch | `internal/server/routes_git_test.go: TestFinishedBranches`; `web/e2e/git.spec.ts: "Finished current branch"` |

## Saves around Git operations

| Scenario | Test |
|---|---|
| Discard while another window types | `internal/server/routes_git_test.go: TestDiscardWhileAnotherWindowTypes` |
| Save during View this version | `internal/server/routes_git_test.go: TestSaveDuringViewThisVersion` |
| Leave with pending text | `web/e2e/git.spec.ts: "Leave with pending text: going Home saves the text on its branch first"` |
| Escape while working | `web/e2e/git.spec.ts: "Escape while working: the Branches dialog stays open until its switch finishes"` |
| Save during a slow fetch | `internal/server/routes_git_test.go: TestSaveDuringASlowFetch` |

## Git operations

| Scenario | Test |
|---|---|
| Commit | `web/e2e/git.spec.ts: "Commit: every change is in the commit, which becomes the newest in the graph, and the top bar signals an unsent commit"` |

## Review changes before committing

| Scenario | Test |
|---|---|
| Commit opens the review | `web/e2e/git.spec.ts: "Commit opens the review: Commit… shows the changed files, the diff, and the description, and committing from it commits every change and closes the window"` |
| Jump to a changed line | `web/e2e/git.spec.ts: "Jump to a changed line: choosing a line in the review closes it and puts the cursor there, and Commit… brings the description back"` |
| An earlier commit's changes | `web/e2e/git.spec.ts: "An earlier commit's changes: the larger window shows that commit's diff, read-only, with no description and no jump"` |
| Nothing to commit | `web/e2e/git.spec.ts: "Nothing to commit: Commit… is disabled"` |

## Show changed words

| Scenario | Test |
|---|---|
| A one-word edit | `web/src/core/diff/words.test.ts`; `web/e2e/git.spec.ts: "A one-word edit: the diff marks only the old word on the removed line and the new word on the added line"` |

## Destructive-operation confirmation

| Scenario | Test |
|---|---|
| Force-push | `internal/server/routes_git_test.go: TestForcePush`; `web/e2e/git.spec.ts: "Force-push: lists the remote commits to erase and pushes only after the confirm"`, `"Force-push: when GitHub moves after the preview, nothing is pushed and the list is refreshed"` |
| Discard | `internal/server/routes_git_test.go: TestDiscard`; `web/e2e/git.spec.ts: "Discard: shows the diff and restores the file only after the confirm"`, `"Discard: a change made after the preview is not discarded, and the preview is refreshed"` |
