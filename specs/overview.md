# Revisions Overview

## Summary

Revisions lets an author share a LaTeX manuscript held in a GitHub repository with a collaborator who is capable but not technical. The collaborator opens a shared GitHub URL. Revisions clones the repository to their machine, compiles it locally, and shows the PDF beside an Overleaf-style inline editor, with SyncTeX linking the two. The collaborator edits, comments, and tracks changes using the LaTeX `changes` package, then commits, pushes, branches, or opens a pull request from a commit-graph view. Version 1 runs as a local server opened in the system browser. It is a clean rewrite of Redraft and keeps only the Redraft safety lessons that the user re-justified.

## Motivation

Redraft [2] had weak constraints from the start. Incremental changes accumulated cruft, and the author lost touch with the codebase, which made it hard to plan further changes [1, Q1]. Redraft also never reached the collaboration workflow that motivated it. Its README lists Git operations, comments, review, and authentication as outside its milestone [2].

The target user is a co-author who reads and edits prose but does not use Git, LaTeX toolchains, or a terminal by choice. The first real collaborator uses a Mac and needs the experience to be seamless [1, Q33–Q34]. The author should not have to help with installation or with any single session [1, Q34].

The old repository is read-only evidence of earlier choices. It is not a feature checklist for this rewrite.

## Guide-level explanation

**Sharing.** The author pushes a commit and sends the collaborator a GitHub URL for a commit, branch, or pull request [1, Q2, Q26].

**Opening.** The collaborator pastes the URL into Revisions. On first use, Revisions clones the repository to the collaborator's machine. If a clone already exists, Revisions checks out the shared commit. If that clone has uncommitted work, Revisions asks whether to commit or discard it first [1, Q3; 15]. A repository already kept elsewhere on the computer can instead be linked by its folder, as `specs/git-workflow.md` describes [17]. Each repository Home lists has a menu to show its folder, copy its path, see its properties, and remove or unlink it [18]. Revisions finds the manuscript's entry file automatically, and the collaborator can choose another one [1, Q36].

**Reading and editing.** The screen splits into a read-only PDF and an editable inline view, in the style of Overleaf. Clicking in either pane jumps to the matching location in the other through SyncTeX [1, Q37]. The inline view renders common LaTeX constructs as formatted text, and anything it does not recognize stays visible as editable raw source. Moving the cursor into a rendered construct reveals its source [1, Q9–Q10]. Edits autosave. The collaborator rebuilds the PDF with a button or a keyboard shortcut. An out-of-date warning appears while the PDF lags the source, and a failed build leaves the last good PDF in place [1, Q16]. A button above the PDF saves it as a file [19]. A menu on the build button builds a copy for printing, without comments, highlights, or tracked-change marks [23].

**Commenting and tracking changes.** The collaborator highlights text and attaches a comment. The comment lives in the LaTeX source as a `changes` macro, and a Resolve button removes it [1, Q6, Q30]. Anyone can reply to a comment, and the replies stay with it in the source and in the PDF's note until it is resolved [42]. Tracked changes are off by default. When the collaborator turns them on for a session, edits are recorded as `changes` markup, and each tracked change has Accept and Reject buttons. Accept all and Reject all apply to every tracked change [1, Q8, Q38].

**Spelling.** The inline view underlines misspelled words in the prose and leaves LaTeX commands, keys, and math alone. Right-clicking an underlined word offers corrections, Add to dictionary, and Ignore. Added words are kept in `.revisions.toml`, so they travel with the manuscript to every co-author. A small count at the bottom right of the editor shows how many misspellings the open file holds, and clicking it opens a menu that hides or shows the underlines and moves to the next or previous one. The raw source view has no spell checking [27].

**Completion.** Typing in a citation's braces lists the project's citation keys, each with its authors, year, and title, and words from any of them find the entry. A reference's braces list the manuscript's labels, and a backslash lists its own macros and the commands the inline view renders. Choosing a command puts in its braces and fills an argument that holds a figure's file, caption, or label with that word, and Tab moves between them [40].

**Sending changes back.** A GitKraken-style commit graph shows local and remote history. Within the permissions of their own GitHub account, the collaborator can review diffs, commit, get the latest changes, send, create, switch, merge, or delete branches, open a pull request, force-push, and discard changes [1, Q11–Q12, Q28; 15; 37]. Force-push and discard each show what they will destroy and require one confirmation [1, Q29]. Any commit in the history can be viewed as a read-only snapshot, from which the collaborator goes back to their branch or starts a new one [9]. Revisions checks GitHub for co-authors' changes and offers to remove local branches that a merged pull request has finished. `specs/git-workflow.md` describes these journeys in full [15].

**Installing.** The collaborator follows a written page for macOS, Linux, or Windows that installs Git and a TeX distribution and then pastes one command. The command downloads Revisions from the latest GitHub Release of the public repository, which is MIT licensed, and puts it where the platform's app launcher finds it [9]. If `latexmk` is missing, Revisions guides them to install MacTeX, MiKTeX, or TeX Live [1, Q21, Q34]. When a new version is released, Revisions says so on its own screens, and one button installs it and restarts Revisions in the same tab [12]. Check for updates in Settings looks at once [20].

**Feedback.** A Feedback button in the top bar opens a filled-in GitHub issue form for a problem, an idea, or something confusing. A report of a problem carries the last unexpected failure Revisions showed, and a page that fails to draw offers to report itself [16].

## Reference-level explanation

**Architecture.** Revisions is native-first. TeX compiles on the collaborator's machine, and no hosted compile server exists [1, Q18–Q19]. The application is a local HTTP server bound to loopback and opened in the system browser. The UI is a web app so that a desktop shell can wrap it later [1, Q20]. The server is written in Go and the UI in TypeScript [7]. Code layout and the HTTP contract are in `specs/architecture.md`.

**Manuscript source of truth.** The Git working tree holds the manuscript. Comments and tracked changes are LaTeX source, using the `changes` package [1, Q6–Q7]. Revisions keeps no separate database of comments or edits.

**Configuration.** A `.revisions.toml` file at the repository root MAY name the entry file, overriding auto-detection [1, Q36]. It MAY also name the TeX engine [7], and it MAY list words the spell checker accepts. Configuration that belongs to the manuscript lives in this one file rather than in further files of its own [27, Q1]. The `changes` author ID is a per-user Revisions setting, with a default suggested from the GitHub account [1, Q31]. The build timeout is also a per-user setting [7].

**Builds.** `latexmk` chooses between Biber and BibTeX. Figures must be in a format the engine reads natively. EPS and SVG conversion need shell escape, which is disabled, so they are unsupported [7].

**Git host seam.** GitHub is the only host in v1. Host-specific operations, including sign-in, URL parsing, and pull-request creation, sit behind a narrow interface so that hosts such as Forgejo can be added later [1, Q12]. A repository that is not on GitHub, or has no remote, can still be linked from Home as a local-only project, which Revisions edits, builds, and commits but never sends or receives. `specs/git-workflow.md` describes local-only projects [33].

**Non-goals.** Version 1 excludes the following [1, Q24–Q25]:

- real-time co-editing;
- hosted compilation, or any operated server beyond a static share page;
- bundling or managing a TeX distribution;
- automatic compilation on edit;
- document formats other than LaTeX;
- a merge tool beyond the Combine changes window that `specs/git-workflow.md` describes, which replaced resolving conflicts in the raw editor [36];
- a reference-management UI, so `.bib` files are edited as raw source, and Revisions reads them only to validate and complete citations [40];
- offline features beyond what the local server provides.

**Deferred.** These are out of scope for v1 but not ruled out [1, Q20, Q24, Q26]:

- signed desktop installers;
- in-browser WebAssembly (WASM) compilation;
- Git hosts other than GitHub, beyond linking their repositories as local-only projects;
- a static share page, hosted on kamaji, that turns a shared URL into a one-click open button.

**Definition of the first usable version.** The first collaborator, starting from a Mac with nothing preinstalled, installs Revisions and its prerequisites from written instructions without the author's help. They then complete the journey above against a real manuscript repository. OpenIrisDPI is the reference and test repository, and a private manuscript repository is the working repository [1, Q33–Q35].

## Requirements

Requirements for opening a shared URL, moving with uncommitted work, viewing earlier versions, receiving and sending changes, pull requests, branches, saves around Git operations, and destructive Git operations are in `specs/git-workflow.md`.

### Requirement: Entry-file selection

Revisions SHALL use the entry file named in `.revisions.toml` when present. Otherwise it SHALL detect `.tex` files that contain `\documentclass`, use the first one detected (using alphabetical order), and let the user select another. The top bar SHALL always show the main document; when there is nothing to choose, the picker SHALL be shown disabled.

#### Scenario: Several candidates

- WHEN a repository without `.revisions.toml` contains two `.tex` files with `\documentclass`
- THEN Revisions opens the first detected file and offers the other as a selectable entry file

#### Scenario: Config override

- WHEN `.revisions.toml` names an entry file
- THEN Revisions uses that file without auto-detection

#### Scenario: One candidate

- WHEN a repository has one `.tex` file with `\documentclass`, or `.revisions.toml` names the entry file
- THEN the top bar shows that file as the main document in a disabled picker

### Requirement: Split view with SyncTeX

Revisions SHALL show a read-only PDF view beside an editable inline view and SHALL link them in both directions through SyncTeX. The user SHALL be able to hide either view, and the choice SHALL be remembered in the browser. A SyncTeX jump SHALL show the view it lands in, and the Changes & history panel SHALL open even while the PDF is hidden [8].

#### Scenario: PDF to source

- WHEN the user clicks a location in the PDF
- THEN the inline view scrolls to and places the cursor at the corresponding source location

#### Scenario: Source to PDF

- WHEN the user invokes SyncTeX from a location in the inline view
- THEN the PDF view scrolls to and marks the corresponding output location

#### Scenario: Hide a view

- WHEN the user chooses to show only the editor and reloads the page
- THEN the PDF stays hidden until the user shows it or invokes SyncTeX from the editor

### Requirement: File tree

Revisions SHALL show the repository's files as a tree in a sidebar that can be folded away, folders first, with the main document marked and the open file highlighted. Choosing a text file SHALL open it in the editor, after saving the current file; choosing an image SHALL show it read-only, and choosing a PDF SHALL show its first page read-only, labelled as such [24]; any other file SHALL give a one-line explanation that it cannot be opened. The tree SHALL work from the keyboard [8].

#### Scenario: Open from the tree

- WHEN the user chooses a text file in a folder of the tree
- THEN the editor shows that file and the tree highlights it

### Requirement: Fully editable inline view

Every part of the source SHALL be editable in the inline view. Revisions SHALL render sections, emphasis, lists, citations, cross-references, inline math, display equations, figures, tables, and `changes` markup. Unrecognized LaTeX SHALL appear inline as editable raw source. Moving the cursor into a rendered construct SHALL reveal its source. A click on a figure's image SHALL instead show the figure as large as the window allows, without moving the cursor, until Escape, a Close button, or a click outside the figure closes it [24, 25]. There the wheel or a pinch SHALL zoom toward the pointer, from fitting the window to eight times that, a drag SHALL pan without letting the figure leave the window, and buttons and the +, −, and 0 keys SHALL zoom in, zoom out, and fit. A PDF figure SHALL be drawn again at the zoom shown once the view is still, so that it stays sharp [25]. The exception is `changes` markup: its macro syntax SHALL stay hidden in the inline view even while the cursor is inside the changed text, show only in the raw source view, and be protected from edits that would remove part of it. Citations and cross-references SHALL show whether they resolve. Validity SHALL come from parsing the repository's `.bib` files and `\label` commands directly, so that it is available before the first build [7]. A label given as an argument to a macro the manuscript defines, whose definition passes that argument whole to `\label`, SHALL count as defined [26]. A definition passes an argument to a command when its body does, or when its body passes the argument whole to another macro the manuscript defines that does, so that a macro which places its figure through another of the manuscript's macros gets the same figure, captions, and label [38]. Macros the manuscript defines with `\newcommand`, `\renewcommand`, `\providecommand`, `\DeclareRobustCommand`, or a simple `\def`, in the entry file and the files it includes, SHALL be used to render math, a later definition winning. In prose, a use of such a macro that takes no arguments and stands for plain text or a number SHALL show that text, name the macro on hover, and reveal its source when the cursor enters it [10]. A use of such a macro whose definition passes its parameters to `\includegraphics` as the file SHALL show that figure in place of the macro's name and the arguments that name the file [24]. An argument that the definition passes whole to `\caption` SHALL render as a caption, and one it passes to `\label` as a label, with their braces hidden, each revealing only its own source when the cursor enters it; its other arguments SHALL render as prose [25]. A caption SHALL be set apart from body text by a smaller face and a faint rule down its left edge [25]. Other macros in prose stay raw source, and definitions stay as written [10].

#### Scenario: Unknown macro

- WHEN the source contains a command the renderer does not recognize
- THEN the inline view shows that command as raw source the user can edit in place

#### Scenario: Cursor entry

- WHEN the cursor moves into a rendered display equation
- THEN the inline view shows the equation's LaTeX source for editing

#### Scenario: Enlarge a figure

- WHEN the user clicks the image of a figure in the inline view
- THEN the figure shows as large as the window allows, the source stays hidden, and Escape, Close, or a click outside the figure returns to the editor

#### Scenario: Zoom into a panel

- WHEN the user turns the wheel over one panel of an enlarged PDF figure
- THEN the figure grows about the pointer, that panel stays under it, and once the view is still the figure is drawn sharp at the new size

#### Scenario: Unresolved citation

- WHEN a `\cite` key matches no bibliography entry
- THEN the inline view marks that citation as unresolved

#### Scenario: Manuscript macros

- WHEN a file the preamble inputs defines `\newcommand{\NumNeurons}{83}` and `\newcommand{\Gain}{G_{\text{post}}}`, and the text uses `\NumNeurons{}` in prose and `$\Gain$` in math
- THEN the prose shows 83 and names `\NumNeurons` on hover, and the formula renders without an error

#### Scenario: Figure through a macro

- WHEN the preamble defines `\newcommand{\fig}[3]{\begin{figure}\includegraphics{#1}\caption{#2}\label{#3}\end{figure}}` and the text uses `\fig{figures/plot.pdf}{A plot of gain.}{fig:plot}`
- THEN the inline view shows the first page of `figures/plot.pdf` where the macro's name and first argument stood, then "A plot of gain." as a caption and `fig:plot` as a label, with no braces

#### Scenario: Label through a macro

- WHEN the preamble defines `\newcommand{\fig}[3]{\begin{figure}\includegraphics{#1}\caption{#2}\label{#3}\end{figure}}`, the text uses `\fig{figures/plot.pdf}{A plot of gain.}{fig:plot}`, and a sentence refers to it with `\ref{fig:plot}`
- THEN the inline view shows that reference as resolved, before any build

#### Scenario: Figure through two macros

- WHEN the preamble defines `\fig` as above and `\newcommand{\figsplit}[4]{\fig{#1}{#2}{#3}\begin{figure}\caption{#4}\end{figure}}`, the text uses `\figsplit{figures/plot.pdf}{A plot of gain.}{fig:plot}{Its panels, continued.}`, and a sentence refers to it with `\ref{fig:plot}`
- THEN the inline view shows the first page of `figures/plot.pdf` where `\figsplit` and its first argument stood, then both captions as captions and `fig:plot` as a label, and the reference as resolved

### Requirement: Single line breaks flow

In the inline view, a single line break between two lines of running prose SHALL NOT break the line: the text SHALL flow as one paragraph, with a faint `↳` mark at the join in place of the break. A line break after `\\`, at the end of a line with a `%` comment, next to a line that holds only block commands such as `\begin`, `\end`, `\item`, a heading, or `\label`, or inside display math, verbatim text, a table, or the preamble SHALL stay a visible break. Deleting the mark SHALL remove the line break from the source and leave exactly one space between the words. Typing Enter SHALL still insert a line break. The raw source view is unaffected [8].

#### Scenario: Paragraph flows

- WHEN a paragraph in the source is written over several lines
- THEN the inline view shows it as one paragraph with a mark at each join

#### Scenario: Join two lines

- WHEN the user deletes a line-break mark with Backspace after it or Delete before it
- THEN the source has the two lines joined by exactly one space

### Requirement: Responsive inline view

The inline view SHALL stay responsive on a manuscript of the size of a full journal article, with long paragraphs on single lines and hundreds of formulas. Opening a project SHALL show the open file's text before the other files of the project load. A disk check that finds nothing changed SHALL redraw nothing, and a formula or figure SHALL be drawn once and reused when it scrolls back into view [8]. When the disk check finds that a figure's file was replaced, added, or removed, the inline view, the enlarged figure, and the read-only view of the file SHALL follow without reloading the page, and a replaced figure SHALL keep its old picture until the new one is ready, so that the text around it does not jump [41].

#### Scenario: Quiet disk check

- WHEN the disk check runs and no file has changed
- THEN the inline view redraws no rendered formula, citation, or figure

#### Scenario: Figure replaced on disk

- WHEN a script writes a new version of `figures/plot.pdf` while the inline view shows that figure
- THEN the next disk check shows the new version in the same place, and the old picture stays up until then

#### Scenario: Figure created while the manuscript is open

- WHEN the inline view says that `figures/late.pdf` is not found and that file is then written
- THEN the next disk check shows the figure in place of the message

### Requirement: Comments as `changes` macros

Revisions SHALL store each comment as a `\highlight[id=…, comment={…}]{text}` macro in the source. A comment SHALL take replies, which reverses the choice of single comments in [1, Q30] [42]. A reply SHALL go at the end of the `comment=` value it answers, as `\newline{}\textbf{<author ID>:} <text>`, so that the PDF shows the thread in one note with each reply on its own line under its author's ID. Text typed in Revisions SHALL never read as the start of a reply. Every comment the panel shows SHALL have a Reply button, hand-written comments and comments on tracked changes included, and the panel SHALL show the thread in order, each message with its author and their colour. A reply SHALL keep every byte of the text before it, adding only the braces that a value without any needs, SHALL be one edit that one Undo takes back, and SHALL never be a tracked change. It SHALL need the user's author ID, asked for before the box opens when Settings has none, but no preamble lines. Wherever else Revisions shows a comment's text, a reply SHALL show as its author's ID and its text, never as LaTeX. While a reply is being edited, a red Remove button at the right edge below the box, apart from Save and Cancel, SHALL ask whether to remove it, and on Remove SHALL take out that reply alone, whoever wrote it, as one edit that one Undo takes back. Cancel or Escape there SHALL return to the box with its text as typed and nothing saved. The first message SHALL have no Remove button, because the macro and its highlight carry its author's ID. A Resolve button SHALL remove the macro, replies included, and keep the highlighted text [1, Q30; 42]. The user SHALL also be able to highlight text without a comment, stored as `\highlight[id=…]{text}`, under the same rules; a Remove button takes it away as Resolve does [8]. When the cursor enters a comment or tracked change, its entry in the review panel SHALL scroll into view if it is out of view; otherwise the panel SHALL scroll freely. Every message the panel shows SHALL be editable there, whoever wrote it, through an Edit button beside its author or a double-click on its text, the note of a hand-written `\comment` and a hand-written `comment=` included. Saving SHALL write the new text as a new comment's text is written, in place of the old text in the same macro, as one edit that one Undo takes back, and SHALL keep every byte of the thread's other messages; LaTeX in a hand-written comment is then kept as the characters shown, not as commands. Saving unchanged text SHALL change nothing. Moving focus out of the box SHALL save it as Save does, so that no box stays open; Escape, Cancel, and a box left blank SHALL keep the old text [28]. The box for a reply SHALL follow the same rules, so that one left blank adds nothing. The `changes` package draws a comment as a margin note, which LaTeX cannot place inside a float, a box, a table cell, a footnote, a caption, or the boxed abstract of some journal templates. A comment SHALL stay a margin note in body text and SHALL be drawn inline, inside the text, only where a margin note cannot go. The switch SHALL live in the manuscript's preamble, so that the manuscript builds the same way outside Revisions: a block of whole lines, marked as added by Revisions, that Revisions writes once next to `\usepackage{changes}` and never duplicates. The block SHALL do nothing when the comments are not todonotes notes or LaTeX predates its hook system (2020-10). Comments SHALL be allowed in footnotes and captions [12], including an argument of one of the manuscript's own macros whose only use, in its body or through its other macros, is the whole text of a `\caption` [38]. A highlight SHALL wrap with its text, across lines and pages, and keep its coloured background, and SHALL never stop a build that would succeed without it, whatever citations, units or macros it holds. Where it runs across a page break, its background SHALL cover only its own lines, never a footnote, a float, or a page of floats beside them [32]. Margin notes SHALL be set in a column at least 2in wide: when a manuscript has margin notes and its right margin is too narrow for that column, every page SHALL be widened to the right to hold it, with the text, line breaks and page breaks where they would otherwise be. A manuscript with no margin notes, including one whose last comment was resolved and one built with the `final` option of `changes`, SHALL keep its paper size. These switches SHALL live in a second marked block that Revisions writes once beside the first, and SHALL apply only to the default highlight and deleted markup and to todonotes notes [21, 32].

#### Scenario: Add comment

- WHEN the user selects text and adds a comment
- THEN Revisions wraps the selection in a `\highlight` macro carrying the user's author ID and comment text

#### Scenario: Resolve comment

- WHEN the user presses Resolve on a comment
- THEN Revisions removes the `\highlight` macro and leaves the previously highlighted text unchanged

#### Scenario: Show the comment at the cursor

- WHEN the review panel lists more comments than fit and the user clicks in the highlighted text of a comment whose entry is out of view
- THEN the panel scrolls until that entry is in view and marks it as current

#### Scenario: Edit comment

- WHEN the user presses Edit on a comment, changes its text, and saves
- THEN the comment text in its `\highlight` macro is the new text, the highlighted text is unchanged, and one Undo brings back the old text

#### Scenario: Reply to a comment

- WHEN the user presses Reply on a comment `Is this right?` by GH, types `Yes, 50% of cells.`, and saves, with Track changes on or off
- THEN the macro's comment is `Is this right?\newline{}\textbf{RR:} Yes, 50\% of cells.` for a user whose author ID is RR, the panel shows both messages in order with their authors, and one Undo takes the reply back

#### Scenario: Reply needs no preamble lines

- WHEN a user whose author ID the preamble does not declare replies to a comment
- THEN Revisions writes the reply without asking to change the preamble

#### Scenario: Reply to a hand-written comment

- WHEN the user replies to a comment written by hand as `comment=bare`, or to one whose text holds LaTeX
- THEN the comment's own text keeps every byte, inside braces that Revisions adds when it has none, and the reply follows it

#### Scenario: Edit one message of a thread

- WHEN the user presses Edit on one message of a thread, changes its text, and saves
- THEN only that message's text changes in the source, and every other message keeps its bytes

#### Scenario: Remove one reply

- WHEN the user presses Edit on one reply of a thread, then Remove, then Remove again in the question that follows
- THEN only that reply leaves the source, every other message keeps its bytes and author, and one Undo brings the reply back; Cancel in the question instead returns to the box as it was

#### Scenario: Resolve a thread

- WHEN the user presses Resolve on a comment with replies
- THEN the comment and all its replies are removed and the highlighted text is unchanged

#### Scenario: Thread in the PDF

- WHEN comments with replies sit in body text, a caption, a footnote, a table cell, an abstract, and an `\added`, the manuscript loads `verbatim` or `comment` after `changes`, and the user builds the PDF
- THEN the build succeeds, each thread is drawn whole in one note, and no text after it is missing

#### Scenario: Comment in a caption

- WHEN the user adds a comment to text in a figure or table caption and builds the PDF
- THEN the build succeeds, the comment is drawn inline in the caption, and a comment in body text after it is still a margin note

#### Scenario: Comment in a caption given to the manuscript's own macro

- WHEN the preamble defines `\fig` and `\figsplit` as in the scenario Figure through two macros, and the user adds a comment to text in the second argument of `\figsplit{figures/plot.pdf}{A plot of gain.}{fig:plot}{Its panels, continued.}` and builds the PDF
- THEN the comment wraps that text inside the argument, the build succeeds, and the comment is drawn inline in the caption

#### Scenario: Long highlight

- WHEN the user comments on text longer than a line that runs across a page break with a footnote at its foot, and builds the PDF
- THEN the highlight wraps with the text, nothing runs past the margin, and the footnote is not highlighted

#### Scenario: Comment column

- WHEN a manuscript whose right margin is narrower than 2in has a comment in body text and the user builds the PDF
- THEN every page is wider than the paper, the note sits in a column at least 2in wide, and once the last comment is resolved the next build has the paper's width again

#### Scenario: Highlight without a comment

- WHEN the user selects text and presses Highlight
- THEN Revisions wraps the selection in a `\highlight` macro carrying the user's author ID and no comment

### Requirement: Author identity

Revisions SHALL use the author ID from its settings for `changes` markup, suggesting a default from the GitHub account. Comments and tracked changes need lines in the main document's preamble: `\usepackage{changes}` when the manuscript does not load the package [7], a `\definechangesauthor` line when the author is not yet defined, and the block that draws comments inline where a margin note cannot go [12] and the block that lays comments and deleted text out readably [21, 32], each block also in a manuscript that already loads `changes`. Revisions SHALL treat these lines as one set and SHALL NOT change the source to add or repair any of them without the user's approval [22]. Before the first comment, highlight, or tracked change that needs any of them, Revisions SHALL show the file and every line it will add or replace, and SHALL write them, together with that change as one edit, only when the user approves. Cancelling SHALL change no file and add no markup, and SHALL keep a comment's text in its box. There SHALL be no way to approve only part of the set. A block SHALL count as present when its marker line is there and the code after it does what Revisions' current block does: indentation, line breaks, spacing after a command, and `%` remarks SHALL NOT count as changes. A block whose code does something else, whether edited by hand or written by an older release, SHALL be replaced whole on approval, from its marker line to its closing `\fi\fi` line, keeping every other byte and the file's line endings. When that closing line cannot be found before the next block or `\begin{document}`, Revisions SHALL add nothing and SHALL name the line where the block starts.

#### Scenario: New author

- WHEN a user whose author ID is not defined in the preamble adds their first comment and approves the preamble lines
- THEN Revisions adds the `\definechangesauthor` declaration for that ID to the preamble

#### Scenario: Package not loaded

- WHEN a user adds a comment or tracked change to a manuscript that does not load `changes` and approves the preamble lines
- THEN Revisions adds `\usepackage{changes}` to the preamble

#### Scenario: Package loaded without the blocks

- WHEN a user adds a comment to a manuscript that loads `changes`, with or without options, but lacks the inline-notes block, the layout block, or both, and approves the preamble lines
- THEN Revisions adds each missing block on the line after that `\usepackage`, keeping every existing byte and the file's line endings, and asks nothing on later comments

#### Scenario: Preamble lines need approval

- WHEN a user adds a comment to a manuscript that lacks any of Revisions' preamble lines
- THEN Revisions shows the file and the lines, changes nothing until the user approves, and on approval writes the lines and the comment as one edit that one Undo takes back

#### Scenario: Cancel the preamble lines

- WHEN the user cancels instead of approving the preamble lines
- THEN no file changes, no markup is added, and the comment's text stays in its box

#### Scenario: Reformatted block

- WHEN a block's lines have been reindented, rewrapped, or given different `%` remarks
- THEN Revisions counts the block as present and asks nothing

#### Scenario: Changed block

- WHEN a block's code does something other than Revisions' current block, and the user adds a comment
- THEN Revisions shows the lines it will replace and the lines that replace them, and on approval replaces the block whole, keeping every other byte

#### Scenario: Block without an end

- WHEN a changed block has lost its closing `\fi\fi` line
- THEN Revisions adds nothing and names the line where the block starts

### Requirement: Tracked changes toggle

Tracked changes SHALL be off by default and SHALL be toggled per session. While tracking is on, insertions, deletions, and replacements SHALL be written as `\added`, `\deleted`, and `\replaced`. Each tracked change SHALL offer Accept and Reject, and the editor SHALL offer Accept all and Reject all.

In Rich text, a selection that crosses or holds comments and other tracked changes SHALL be tracked one visible piece at a time: text becomes `\deleted`, text already deleted stays as it is, the author's own inserted text is removed, and every comment and every other author's change keeps its markup. When a piece cannot be tracked, the whole edit SHALL go in plainly, as any edit that cannot be tracked does. Typing in deleted text, or in the old text of a replacement, SHALL be written as `\added` just outside it: before it when the cursor is at its start, after it otherwise [31]. A letter or star typed just after a command's name lengthens the name, so it SHALL go in plainly, as any edit that cannot be tracked does, and a command typed by hand is therefore never split by markup. Choosing the command from the completion list tracks it instead [40].

In the PDF, deleted text and the old text of a replacement SHALL be struck through on each line they span, across line and page breaks. A tracked deletion SHALL never stop a build that would succeed without it, whatever citations, units or macros it holds. The strike SHALL mark only the deleted text's own lines, never a footnote, a float, or a page of floats beside them. It SHALL live in the layout block of Revisions' preamble lines and apply only to the default deleted markup of `changes` [32].

#### Scenario: Default plain edit

- WHEN a user edits prose without turning tracking on
- THEN the source receives a plain edit with no `changes` markup

#### Scenario: Tracked edit

- WHEN tracking is on and the user replaces a word
- THEN the source records a `\replaced` macro with the user's author ID

#### Scenario: Deleting a commented sentence

- WHEN tracking is on and the user deletes a sentence whose words carry a comment, then selects the struck-out sentence again with the space before it and deletes that
- THEN the sentence is recorded as `\deleted` inside the comment's highlight, the space as a `\deleted` of its own, and the comment stays

#### Scenario: Typing after deleted text

- WHEN tracking is on and the user clicks at the end of struck-out text and types
- THEN the typing is recorded as `\added` after the `\deleted`, not inside it

#### Scenario: Command typed by hand

- WHEN tracking is on and the user types `\emph` one key at a time in a paragraph
- THEN the source holds `\emph` whole, with no markup inside its name, and Revisions says the edit was not tracked

#### Scenario: Deletion holding citations and units

- WHEN tracking is on, the user deletes a passage that holds `\citep[see][p.~3]{k}`, `\parencite[p.~3]{k}` or `\SI{3}{\milli\second}` and runs across a page break with a footnote at its foot, and builds the PDF
- THEN the build succeeds, every line of the passage is struck through, and the footnote is not

#### Scenario: Accept all

- WHEN the user chooses Accept all
- THEN every tracked change is applied and its markup is removed from the source

### Requirement: Show or hide markup

The inline view SHALL offer a Markup toggle, on by default. With markup off, the inline view SHALL read as if every tracked change were accepted and no comment existed: comment highlights and inserted text show as plain text, and deleted text, the old text of replacements, and notes are hidden. The review panel SHALL close. Hidden text SHALL be protected from edits as hidden markup is, edits made with tracking on SHALL still be recorded as tracked changes, and the source on disk SHALL not change. The raw source view is unaffected [8].

#### Scenario: Clean reading view

- WHEN the user turns Markup off in a file with comments and tracked changes
- THEN deleted text and comment highlights disappear from the inline view and the file on disk is unchanged

#### Scenario: Tracked edit with markup hidden

- WHEN tracking is on, Markup is off, and the user replaces a word
- THEN the source records a `\replaced` macro and the inline view shows only the new word

### Requirement: Switching views keeps the place

Switching between Rich text and Source, and turning Markup on or off, SHALL leave the reader looking at the same text. While the cursor is on screen, it SHALL stay at the same height in the editor, and its row SHALL be marked for a moment as Show in PDF marks the PDF. When the user has scrolled the cursor out of sight, the line at the top of the editor SHALL stay at the top instead. Afterwards the editor SHALL have the keyboard focus, so that typing goes on at the cursor [30].

#### Scenario: Cursor on screen

- WHEN the cursor is in view in Rich text and the user switches to Source
- THEN the cursor is at the same height in the editor, its row is marked for a moment, and typing goes on at the cursor

#### Scenario: Cursor scrolled away

- WHEN the user has scrolled the cursor out of view and switches views
- THEN the line that was at the top of the editor stays at the top

#### Scenario: Markup toggle

- WHEN the cursor is in view and the user turns Markup off
- THEN the cursor is at the same height in the editor and typing goes on at the cursor

### Requirement: Spell check in the inline view

The inline view SHALL underline each misspelled word of the open `.tex` file with a wavy red line and SHALL mark it as misspelled for screen readers. The raw source view SHALL show no underline, count, or spelling menu [27].

A word is a run of letters, digits, and apostrophes that holds at least one letter. A hyphenated word SHALL be checked part by part, a possessive `'s` SHALL pass when the word before it passes, and a soft hyphen `\-` inside a word SHALL NOT split it. Acronyms, words with digits, and words with inner capitals SHALL be checked like any other word [27, Q6].

Revisions SHALL check the text after `\begin{document}`, or the whole file when it has no `\documentclass`. That covers running prose, headings, captions, footnotes, list items, table cells, emphasised and highlighted text, the inserted or new text of tracked changes, and the brace arguments of commands the inline view does not render, except a fixed list of commands whose arguments are names, lengths, or keys, such as `\bibliographystyle`, `\setcounter`, and `\vspace` [27, Q5]. Revisions SHALL NOT check the preamble, math, command names, the bracketed options of commands the inline view does not render, citation, reference, and label keys, file paths, URLs, `%` comments, verbatim text, deleted text or the old text of a replacement, the text shown for the manuscript's own macros, or text hidden while Markup is off. A misspelling inside a table SHALL count, and SHALL be underlined once the table's source is revealed. The word being typed SHALL NOT be underlined until the cursor leaves it.

A word SHALL count as correct when it is in Revisions' US English dictionary [27, Q2], in the list of scientific words Revisions ships [27, Q7], in the `words` list of `.revisions.toml`, in the `author` or `editor` field of an entry in one of the project's `.bib` files, or ignored in this session [27, Q4]. A word listed in lower case SHALL also be correct capitalised or in capitals. A word listed with capitals SHALL be correct only in that form or in capitals.

Right-clicking an underlined word, or pressing Mod-. with the cursor in one, SHALL open a menu that lists up to five corrections, then Add to dictionary and Ignore. With no corrections, the menu SHALL say "No suggestions". A right-click anywhere else SHALL show the browser's own menu [27, Q3, Q9]. Choosing a correction SHALL replace the word as an ordinary edit, so that it is recorded as a tracked change while tracking is on. When the open file cannot be edited, the menu SHALL leave out corrections, and on a snapshot it SHALL also leave out Add to dictionary.

Add to dictionary SHALL add the word to the `words` list of the `.revisions.toml` at the repository root, creating the file when it is absent. It SHALL keep the list one word per line in alphabetical order and SHALL keep every other byte of the file. The word SHALL stop being underlined at once, and the change to `.revisions.toml` SHALL show among the uncommitted changes like any other. A word is removed by editing `.revisions.toml`. When `.revisions.toml` changes on disk, as after Get latest, its list SHALL take effect without a reload [27, Q1]. Ignore SHALL stop underlining the word in every file until the page reloads, and SHALL store nothing [27, Q10].

A small button at the bottom right of the editor SHALL show how many misspellings the open file holds. Clicking it SHALL open a menu that hides or shows the underlines and goes to the next or previous misspelling, each item showing its shortcut. Mod-; SHALL select the next misspelling after the cursor, and Mod-Shift-; the previous one, wrapping around within the open file [27, Q4, Q8, Q9]. The choice to hide the underlines SHALL be remembered in the browser, and while they are hidden the count SHALL stay, dimmed. Next and Previous SHALL show hidden underlines again, as if the user had chosen to show them [27]. Spelling SHALL add no control to the top bar [27, Q4].

#### Scenario: Misspelled word

- WHEN a paragraph in the inline view contains "teh"
- THEN "teh" is underlined, and the raw source view shows it without an underline

#### Scenario: LaTeX is not prose

- WHEN a paragraph holds `\citep{hubel1962}`, `$\alpha$`, `\ref{fig:gain}`, `\vspace{2mm}`, and a `%` comment with a misspelling, and a `\footnote` in it holds "teh"
- THEN only "teh" is underlined

#### Scenario: Word being typed

- WHEN the user types "recieve" in a paragraph
- THEN the word is not underlined until the cursor leaves it

#### Scenario: Tracked correction

- WHEN tracking is on and the user chooses a correction from the menu of an underlined word
- THEN the source records a `\replaced` macro holding the correction

#### Scenario: Add to dictionary

- WHEN the user adds "eyetracker" to the dictionary in a repository without `.revisions.toml`
- THEN `.revisions.toml` holds a `words` list with "eyetracker", the word is no longer underlined, and `.revisions.toml` shows as an uncommitted change

#### Scenario: Add keeps the file

- WHEN `.revisions.toml` names an entry file and lists two words, and the user adds a word that sorts between them
- THEN the file gains only that word's line, between the other two, and every other byte stays

#### Scenario: A co-author's words

- WHEN Get latest brings a `.revisions.toml` whose `words` list holds a word underlined on screen
- THEN that word is no longer underlined, without a reload

#### Scenario: Ignore a word

- WHEN the user ignores a word that appears twice
- THEN neither occurrence is underlined, `.revisions.toml` is unchanged, and after a reload both are underlined again

#### Scenario: Names from the bibliography

- WHEN a `.bib` entry has `author = {Hubel, David H. and Wiesel, Torsten N.}`
- THEN "Hubel" and "Wiesel" in prose are not underlined

#### Scenario: Next misspelling

- WHEN the open file has three misspellings and the user presses Mod-; four times with the cursor at the start
- THEN the count shows 3, and the selection moves to each misspelling in turn and then back to the first

#### Scenario: Hide underlines

- WHEN the user hides the underlines from the count's menu and reloads the page
- THEN no word is underlined, and the count still shows, dimmed

#### Scenario: Next shows hidden underlines

- WHEN the underlines are hidden and the user presses Mod-;
- THEN the next misspelling is selected, the underlines show again, and the count is no longer dimmed

#### Scenario: Spelling on a snapshot

- WHEN the user right-clicks an underlined word while viewing an earlier commit as a snapshot
- THEN the menu offers only Ignore

### Requirement: Completion while typing

While the user types in a `.tex` file, in either view, Revisions SHALL offer completions in a list at the cursor [40]. Inside the braces of a citation command the inline view renders, such as `\cite`, `\citep`, or `\parencite`, the list SHALL hold the citation keys that count as resolved. Inside the braces of a reference command, such as `\ref`, `\eqref`, or `\cref`, it SHALL hold the labels that count as defined, from every file. After a backslash, it SHALL hold the manuscript's own macros, read as the inline view reads them, and the citation, reference, emphasis, and heading commands the inline view renders. No list SHALL open in a `%` comment, after an escaped backslash, or in a file that cannot be edited.

A citation SHALL show its key, the family names of its authors with its year, as in "Rucci & Poletti 2015" or "Engbert et al. 2003", and, while selected, its title. The text typed in a citation's braces SHALL match an entry when each of its words appears in the entry's key, family names, year, or title, in any order, ignoring case and accents. A reference or command SHALL match when its name holds the text typed. Matches that begin with the text typed SHALL come first. Keys already in the same command SHALL be left out. Choosing a key or label SHALL replace the one being typed, from the last comma, or the opening brace, to the end of the key the cursor is in.

A macro that stands for plain text or a number SHALL show its value, and any other macro SHALL show its definition while selected. Choosing a command SHALL insert it with a pair of braces for each argument it requires and put the cursor in the first pair. Tab SHALL then move to each following argument and, after the last, past the command. An argument the macro uses as the file of an `\includegraphics`, or as the whole text of a `\caption` or `\label`, SHALL hold the word `file`, `caption`, or `label`, selected so that typing replaces it. Choosing a citation or reference command SHALL open the list of keys or labels at once. A macro without arguments SHALL be left out once its whole name is typed, so that Enter after it starts a new line.

The list SHALL open as the user types and on Ctrl-Space. Enter or a click SHALL choose the selected completion, and Escape SHALL close the list. A completion SHALL go in as an ordinary edit, recorded as a tracked change while tracking is on, and one Undo SHALL take it back whole. While tracking is on, a chosen command SHALL replace the partial name typed before it without recording that name, which went in plainly, and SHALL be recorded as one `\added`. Inside it, Tab SHALL still move between the arguments, and a citation or reference command SHALL still open its list [40].

#### Scenario: Citation by author and year

- WHEN the user types `poletti 2015` between the braces of `\citep{}` in the inline view
- THEN the list offers `rucci2015` with "Rucci & Poletti 2015", and Enter leaves `\citep{rucci2015}`

#### Scenario: A second key

- WHEN the user types `, ` after `rucci2015` in `\cite{rucci2015}` in the raw source view
- THEN the list leaves out `rucci2015`, and choosing `rolfs2009` leaves `\cite{rucci2015, rolfs2009}`

#### Scenario: Reference to another file

- WHEN the user types `meth` between the braces of `\ref{}`, and another file defines `\label{sec:methods}`
- THEN the list offers `sec:methods`, and Enter leaves `\ref{sec:methods}`

#### Scenario: Macro arguments

- WHEN the manuscript defines `\fig` with three arguments that it passes to `\includegraphics`, `\caption`, and `\label`, and the user types `\fi` and chooses `\fig`
- THEN the source holds `\fig{file}{caption}{label}` with `file` selected, and after the user types `trace` and presses Tab, `caption` is selected

#### Scenario: Command then key

- WHEN the user types `\parenc` and chooses `\parencite`
- THEN the source holds `\parencite{}` with the cursor between the braces, and the list offers the citation keys

#### Scenario: Tracked completion

- WHEN tracking is on, the manuscript defines `\fig` as above, and the user types `\fi` and chooses `\fig`
- THEN the source holds `\added[id=GH]{\fig{file}{caption}{label}}` with `file` selected, Tab selects `caption`, and one Undo then leaves `\fi`

### Requirement: Colour scheme

Settings SHALL offer Appearance: System, Light, or Dark, with System as the default. The choice SHALL belong to the viewer's browser, not to the manuscript or the server's settings, and SHALL apply before the page first paints, so a reload never flashes the other scheme [8].

#### Scenario: Choose a scheme

- WHEN the user chooses Light in Settings on a computer set to dark mode and reloads the page
- THEN the page is light from its first paint

### Requirement: Byte-preserving writes

Revisions SHALL write only the minimal byte range that an edit changes and SHALL never reformat untouched source, so that diffs stay small by default. Line breaks inside the changed range SHALL take the file's majority line ending, and line breaks outside it SHALL keep their original bytes. A file that is not valid UTF-8 SHALL open read-only [7].

#### Scenario: Mixed line endings

- WHEN the user edits one line of a file that mixes CRLF and LF line endings
- THEN every other line keeps its original line ending

#### Scenario: One-word edit

- WHEN the user changes one word in a paragraph
- THEN the resulting Git diff touches only that word's line, with whitespace and line endings elsewhere unchanged

#### Scenario: No-op save

- WHEN a save contains no change from the file on disk
- THEN Revisions does not write the file

### Requirement: Stale-write rejection

Each save SHALL carry the hash of the file version it was based on. Revisions SHALL reject a save whose base hash does not match the file on disk.

#### Scenario: External change

- WHEN a file changes on disk after the editor loaded it and the editor then saves
- THEN Revisions rejects the save and leaves the disk file unchanged

### Requirement: Autosave and auto-reload

Revisions SHALL autosave edits frequently and SHALL auto-reload a file from disk when it has no pending local edits. On a collision, it SHALL show an error with a Reload button and SHALL display the rejected text for copying before reload. Revisions SHALL NOT use a single-session lock. Autosave SHALL run 1 s after the last change and before any build or Git operation. The disk check SHALL run every 2 s and when the window gains focus [7].

#### Scenario: Clean reload

- WHEN a file changes on disk and the editor has no pending edits to it
- THEN the editor shows the new disk contents without user action

#### Scenario: Collision

- WHEN a save is rejected as stale
- THEN the editor shows an error, displays the rejected text for copying, and offers a Reload button

### Requirement: Unsaved-work warning

Revisions SHALL warn before the browser tab closes while edits are unsaved. It SHALL NOT persist drafts in browser storage.

#### Scenario: Close with pending edits

- WHEN the user closes the tab before an autosave completes
- THEN the browser shows a leave-page warning

### Requirement: Quit

Revisions SHALL offer Quit Revisions in Settings, because the installed app has no window of its own on macOS and Linux. Quitting SHALL first save pending edits, and SHALL refuse and say why when they cannot be saved. It SHALL cancel any running build. The server SHALL answer the request, then stop and let requests in flight finish. The page SHALL then say plainly that Revisions has stopped, that the tab can be closed, and how to start it again, and SHALL send no further requests. The quit request SHALL pass the same loopback hardening as every other request [10].

#### Scenario: Quit

- WHEN the user chooses Quit Revisions in Settings less than a second after typing
- THEN the edit is saved, the program exits, and the page says that Revisions has stopped and how to start it again

### Requirement: Explicit PDF builds

Revisions SHALL compile only when the user presses the build button or shortcut. The shortcut is Ctrl+Enter, or ⌘+Enter on macOS, and SHALL NOT build while the cursor is in a text box: there it SHALL add a new comment, save a comment being edited, or commit with the commit description, and do nothing in other boxes [29]. It SHALL show an out-of-date warning while the PDF lags the source. A failed build SHALL keep the last good PDF visible and show the error. The log of the build that made the PDF on screen SHALL stay available after later failed builds [8]. The failure SHALL have a Copy button that copies its problems and the full build log, ready to paste [34]. A build after one that failed, timed out, or was cancelled SHALL compile again from the start, so that it shows the real error again when nothing changed and succeeds once the source is fixed, with no cache to clear by hand [11]. The `changes` package draws a comment as a margin note, which LaTeX cannot place in some parts of a document. When a build fails with `Float(s) lost` or `Not in outer par mode` and the document contains comments, the failure SHALL explain in plain language that a comment sits where LaTeX cannot place a margin note, giving as examples the abstract of some journal templates, a caption, a footnote, a table, and a boxed area. It SHALL also name each comment found in such a place, with a link that opens it [11]. When the main document's preamble lacks the block that draws such comments inline, or holds a changed copy of it, the failure SHALL offer one action that shows Revisions' preamble lines, other than an author line, and on approval adds or repairs them as an ordinary edit, shown in Changes & history like any other, and builds again [12, 22]. Some packages, such as `fontspec`, work only with XeLaTeX or LuaLaTeX. When a build fails because a package needs an engine other than the one in use, the failure SHALL say so in plain language and SHALL offer one action that sets `engine` in `.revisions.toml` to that engine, XeLaTeX unless the package needs LuaLaTeX, and builds again. The change SHALL show among the uncommitted changes like any other [35].

#### Scenario: Edit after build

- WHEN the user edits source after a successful build
- THEN the PDF view shows an out-of-date warning and does not rebuild

#### Scenario: Failed build

- WHEN a build fails
- THEN the last good PDF stays visible and the compiler error is shown

#### Scenario: Copy a failed build

- WHEN a build fails and the user clicks Copy
- THEN the clipboard holds the failure's problems and its full build log

#### Scenario: Log of the PDF on screen

- WHEN a build fails after a successful one and the user opens the build log of the PDF
- THEN Revisions shows the log of the successful build, not the failed one

#### Scenario: Rebuild after a failure

- WHEN a build fails and the user builds again without changing the source
- THEN the build runs the compiler again and shows the same error with its file and line

#### Scenario: Fixed after a failure

- WHEN a build fails, including one whose bibliography step failed too, and the user fixes the source and builds again
- THEN the PDF builds, with its citations resolved

#### Scenario: Comment where a margin note cannot go

- WHEN a build fails with `Float(s) lost` because a comment sits in a figure
- THEN the failure explains that LaTeX cannot place a comment's margin note there and names that comment, and clicking it opens the comment's line

#### Scenario: Draw comments inline from a failed build

- WHEN a build fails with `Float(s) lost` because a comment sits in a figure of a manuscript that loads `changes` without the inline-notes block, and the user takes the offered action and approves the lines
- THEN Revisions adds both blocks after `\usepackage{changes}` in the main document, the build succeeds, and the added lines show as an uncommitted change

#### Scenario: Package that needs another engine

- WHEN a build with pdfLaTeX fails because the main document loads `fontspec`, and the user takes the offered action
- THEN `.revisions.toml` names `xelatex`, the build succeeds, and `.revisions.toml` shows as an uncommitted change

#### Scenario: Shortcut in a text box

- WHEN the user writes a new comment and presses Ctrl+Enter
- THEN the comment is added, as the Add comment button adds it

### Requirement: Download the PDF

While a PDF is shown, the PDF view's toolbar SHALL have a Download PDF button, drawn as an icon whose label and tooltip read "Download PDF". It SHALL save the PDF on screen, byte for byte, through the browser's ordinary download, named after the repository: `paper.pdf` for `github.com/ada/paper`. It SHALL do so when the PDF is out of date or a later build failed, and SHALL NOT build. Whether the browser asks where to save is the browser's setting [19].

#### Scenario: Download the PDF on screen

- WHEN a build has succeeded, a later build has failed, and the user presses Download PDF
- THEN the browser saves `paper.pdf` with the bytes of the PDF on screen, and no build starts

### Requirement: Build without comments

The Build PDF button SHALL open a menu that holds Build without comments, for printing. It SHALL build the PDF as the `final` option of `changes` draws it: every tracked change accepted, no comments, highlights, or marks, and the paper's own width. It SHALL do so whatever options the manuscript gives `changes`, and SHALL change no file. Its PDF SHALL take the place of the one on screen, so that Download PDF saves it, and the PDF view SHALL say that it was built without comments. The next build from the Build PDF button or the shortcut SHALL draw the comments again [23].

#### Scenario: Build without comments

- WHEN a manuscript has comments and tracked changes and the user chooses Build without comments from the Build PDF menu
- THEN the PDF shows the text with every tracked change accepted and no comments, the PDF view says it was built without comments, no file changes, and the next Build PDF shows the comments again

### Requirement: Local build isolation

Builds SHALL run `latexmk` on the user's machine with shell escape disabled, output written to a directory outside the repository, a timeout, and a cap on retained log size. The timeout SHALL be a user setting with a default of 300 s, because a slow machine with a large manuscript can need longer. The user SHALL be able to cancel a running build. The retained log SHALL be capped at 1 MiB. Builds SHALL ignore `latexmkrc` files, which are executable code [7].

#### Scenario: Build output

- WHEN a build completes
- THEN the repository working tree contains no new PDF or auxiliary files

#### Scenario: Runaway build

- WHEN a build exceeds the timeout
- THEN Revisions terminates it and reports a timeout

#### Scenario: Longer timeout

- WHEN the user raises the build timeout in settings
- THEN a build that runs longer than the default but shorter than the new limit completes

### Requirement: TeX detection and guidance

Revisions SHALL detect `latexmk` on `PATH` and in the standard install directories of MacTeX, TeX Live, and MiKTeX [7]. When it is missing, Revisions SHALL guide the user to install MacTeX, MiKTeX, or TeX Live, as appropriate to their platform. Revisions SHALL NOT bundle or manage a TeX distribution.

#### Scenario: Missing TeX

- WHEN the user requests a build and `latexmk` is not on `PATH`
- THEN Revisions shows platform-specific installation guidance instead of attempting the build

### Requirement: Git detection and guidance

Revisions SHALL detect the system Git. When it is missing, Revisions SHALL guide the user to install it for their platform. Revisions SHALL NOT bundle Git [7].

#### Scenario: Missing Git

- WHEN the user opens a shared URL and Git is not installed
- THEN Revisions shows platform-specific installation guidance instead of attempting the clone

### Requirement: Self-service install on three platforms

Revisions SHALL provide copy-paste commands or web-based instructions for installing it and its prerequisites on macOS, Linux, and Windows, assuming nothing is preinstalled. Where a step can be done without a terminal, the instructions SHALL offer that path.

Releases SHALL be published as GitHub Releases of `ryan-ressmeyer/revisions` [9]. Each platform SHALL have a one-line install command that downloads the latest release for the computer, checks it against the release's SHA-256 checksums, and installs it for the current user without administrator rights, so that it opens from Spotlight, the Start menu, or the desktop's applications menu. Running the command again SHALL upgrade in place. The command SHALL then say in plain language whether Git and TeX were found and what to do if not. Git and TeX SHALL be detected and guided, not bundled [9].

#### Scenario: Fresh Mac

- WHEN a collaborator with a fresh Mac follows the macOS instructions
- THEN they reach a working Revisions session without the author's involvement

#### Scenario: Install and upgrade

- WHEN a collaborator runs the install command, opens Revisions from the platform's launcher, and later runs the command again after a new release
- THEN the first run installs Revisions for their user, and the second stops the running copy and replaces it with the new version

#### Scenario: Tampered download

- WHEN the downloaded program does not match the release's checksum
- THEN the install command leaves any installed Revisions unchanged and says why

### Requirement: Update from inside Revisions

A build stamped with a release version SHALL ask GitHub for the latest release when it starts and at most four times a day after that. The request SHALL carry no GitHub token and nothing about the user or their manuscripts. A failed or offline background check SHALL be silent and SHALL delay neither the start nor any request. Settings SHALL also have a Check for updates button beside the running version, which asks at once, so that a collaborator told of a release can find it without restarting. It SHALL show the release as any check does, or say that the running version is the latest, or say that it could not ask; a development build's SHALL say that it does not update [20]. A development build SHALL never offer an update. A release SHALL be offered only when its version is higher than the running one, compared number by number, so that 0.10.0 is newer than 0.9.0, and never when it is a pre-release. While one is offered, the home screen and the project SHALL show "Version X is available" with an Update button and a link to the release notes, and Settings SHALL show the running version and the same action. Nothing SHALL be installed until the user presses Update.

Update SHALL first save pending edits as Quit does, and SHALL refuse and say why when they cannot be saved. Revisions SHALL then download the program for the computer from that release over HTTPS, check it against the release's SHA-256 checksums, put it in place of the running program, cancel any running build, and restart on the same port with the same folders and options. The open tab SHALL come back on the new version by itself, and no second tab SHALL open. On any failure the running version SHALL stay in place and keep working, and Revisions SHALL say plainly what happened and show the install command as the manual way to update. The update request SHALL pass the same loopback hardening as every other request [12].

#### Scenario: Update in place

- WHEN a newer release exists and the user presses Update less than a second after typing
- THEN the edit is saved, the new version replaces the program, and the same tab shows the new version from the same port

#### Scenario: Tampered update

- WHEN the downloaded program does not match the release's checksum, or the release has no program for the computer
- THEN Revisions keeps the running version, says what went wrong, and shows the install command

#### Scenario: Folder not writable

- WHEN the folder that holds the program cannot be written
- THEN Revisions changes nothing, says so, and shows the install command

#### Scenario: No downgrade or pre-release

- WHEN the latest release is not higher than the running version, is a pre-release, or the running build is a development build
- THEN Revisions offers no update

#### Scenario: Check for updates

- WHEN a newer release has been published since Revisions last asked and the user presses Check for updates in Settings
- THEN Settings, the home screen, and the project show "Version X is available" with Update, without a restart

#### Scenario: Nothing newer, or no answer

- WHEN the user presses Check for updates and the running version is the latest, or GitHub cannot be reached
- THEN Settings says that the running version is the latest, or that it could not ask, and any update already offered stays offered

### Requirement: Feedback

The top bar of the home screen and the project SHALL hold a Feedback button that offers three kinds of feedback: something does not work, an idea, and something confusing. Each SHALL open GitHub's new-issue form for that kind on the public Revisions repository in a new tab, filled in with the running version, the platform, the Git and `latexmk` versions, and the browser. Revisions SHALL post nothing itself: the user reads, edits, and submits the issue on GitHub, and the form SHALL say that issues are public. Revisions SHALL keep the last unexpected failure it showed: a server error the user cannot act on (`internal`, `git_failed`, `host_failed`, an answer that is not the contract's), no answer from the server, or an uncaught error in the page. The report of something that does not work SHALL carry that failure's message, cut to fit a URL. Revisions SHALL never add a repository name, file path, or manuscript text of its own; the message of a failure is added as Revisions showed it. When the page itself fails to draw, Revisions SHALL show a plain explanation with a button that reports the failure and a button that reloads the page, in place of a blank page [16].

#### Scenario: Give feedback

- WHEN the user presses Feedback and chooses an idea
- THEN GitHub's form for ideas opens in a new tab, filled in with the version and platform

#### Scenario: Report a failure

- WHEN Revisions has shown an unexpected failure and the user then reports that something does not work
- THEN GitHub's form for problems opens with that failure's message filled in

#### Scenario: Crash

- WHEN the page fails to draw
- THEN Revisions shows what happened with Report this problem and Reload, and Report this problem opens GitHub's form for problems with the error filled in

### Requirement: Path containment

Every file path Revisions reads or writes SHALL resolve inside the repository root. Revisions SHALL refuse symbolic links. It SHALL refuse paths inside the repository's `.git` directory, because writing hooks or configuration there would execute code.

#### Scenario: Escaping path

- WHEN a request names a path containing `..` that resolves outside the repository
- THEN Revisions rejects the request without reading or writing the file

#### Scenario: Symlink

- WHEN a requested path is a symbolic link
- THEN Revisions refuses it

### Requirement: Loopback hardening

The local server SHALL validate the `Host` header and the request `Origin`, and SHALL require a per-process token on every request that mutates state or uses the user's GitHub credentials.

#### Scenario: Foreign origin

- WHEN a web page from another origin sends a request to the local server
- THEN the server rejects it

#### Scenario: DNS rebinding

- WHEN a request arrives with a `Host` header other than the loopback address and port
- THEN the server rejects it

### Requirement: GitHub sign-in

Collaborators SHALL sign in with their own GitHub account through OAuth. GitHub permissions SHALL decide which operations they can perform. Sign-in SHALL use the OAuth device flow, which needs no client secret. The complete credential SHALL be stored in the operating-system keychain when one is available [7]. Revisions SHALL retain refresh tokens and expiry times when GitHub supplies them, accept older plain-token storage, and renew expiring credentials on demand, with one renewal at a time. It SHALL NOT request `offline_access`, force expiry, or run a background keepalive [13–14]. The periodic check for changes on GitHub is an ordinary request that renews a credential only when it needs one, not a keepalive [15].

A rejected sign-in SHALL clear stale identity and permission caches and show a persistent explanation with Reconnect GitHub. Reconnect SHALL attempt renewal when possible and otherwise offer the one-time-code flow in place. An old request SHALL NOT invalidate newer credentials. Offline, server, permission, and credential-storage errors SHALL be distinguished from proven unauthorized responses; transient failures SHALL NOT discard credentials. When GitHub cannot be reached, the notice SHALL say so and offer Dismiss rather than Reconnect GitHub; once dismissed, it SHALL NOT return until the page is loaded again, while the top bar's crossed-out cloud goes on marking a failed check [39]. An environment token override SHALL explain that it must be replaced or removed and Revisions restarted, rather than offer a futile sign-in [13].

Home and the open project SHALL stay mounted through sign-out, auth loss, reconnect, failure, and cancellation. The pasted URL, pending or rejected text, undo history, and PR form SHALL remain accessible. The user MAY defer reconnect and continue local editing, saving, and building, including opening existing clones without GitHub. Revisions SHALL NOT persist browser drafts or replay Open, a Git mutation, or PR creation after reconnection. It SHALL refresh identity, permissions, and history after reconnect, invalidate destructive previews, and leave author settings unchanged [13].

#### Scenario: Device sign-in

- WHEN a signed-out collaborator starts sign-in
- THEN Revisions shows a one-time code and the GitHub page to enter it on, and becomes signed in once GitHub confirms the code

#### Scenario: Read-only collaborator

- WHEN a signed-in collaborator lacks write access to the repository
- THEN Revisions does not offer pushing to that repository's branches

#### Scenario: Expiring credential

- WHEN GitHub supplied an expiring access token and a usable refresh token, and an authenticated request needs renewal
- THEN Revisions rotates and durably stores the complete pair once, validates the account, and uses the new credential without requiring a code

#### Scenario: Rejected cached sign-in

- WHEN GitHub rejects a token whose account was already cached
- THEN Revisions stops reporting that cached account as signed in and explains how to reconnect, while keeping local history and status available

#### Scenario: Reconnect in place

- WHEN the user reconnects or cancels reconnection after auth loss
- THEN the pasted Home URL or the project's pending or rejected text and undo history stay available, and the user explicitly retries the interrupted action

#### Scenario: Rejected pull request

- WHEN GitHub rejects authentication while the user submits a pull request
- THEN reconnect keeps the PR form and does not submit it again automatically

#### Scenario: Temporary GitHub failure

- WHEN renewal or an authenticated request fails without a proven unauthorized response
- THEN Revisions preserves credentials and distinguishes that failure from needing a new sign-in

#### Scenario: Offline notice

- WHEN GitHub cannot be reached and the user dismisses the notice that says so
- THEN the notice offers no Reconnect GitHub, does not return while the page stays open, and the top bar keeps its crossed-out cloud

#### Scenario: Credential storage failure

- WHEN credentials cannot be read or a rotated pair cannot be durably stored
- THEN Revisions reports a storage failure rather than claiming successful sign-in or reusing a consumed refresh token

#### Scenario: Environment credential override

- WHEN an environment token overrides sign-in and the user attempts reconnect
- THEN Revisions explains how to replace or remove the override and restart, without starting a device flow

## Alternatives considered

**Web-first with server-side TeX.** The user chose this first [1, Q5]. It was reversed because the user does not want to operate a compile server, and local compilation keeps builds available without depending on a hosted service [1, Q17–Q19].

**In-browser WASM compilation.** It would standardize builds while keeping them local [1, Q18]. At the user's request, BusyTeX, texlyre-busytex, Siglum, and SwiftLaTeX were reviewed [3–6]. None showed end-to-end compilation of a real journal manuscript. The review found experimental status, small communities, 120–430 MB downloads, uncertain Biber support, no EPS or SVG conversion, and an AGPL license on the most complete wrapper. The user judged the option too immature for v1 and deferred it [1, Q19].

**Native desktop application.** Rejected for v1 because of the cost of signing and shipping apps for Apple and Windows. A web UI keeps a desktop shell possible later [1, Q20].

**Comments in a sidecar file, server database, or Git-host review comments.** Rejected in favor of LaTeX macros so that comments travel with the source [1, Q6].

**The package's `\comment` for replies.** It looks like the natural macro for a reply placed after the comment. Rejected [42]: when the manuscript loads `verbatim` after `changes`, the build succeeds but everything after the reply is missing from the PDF, and with the `comment` package the build fails, because both packages redefine `\comment`; Rich text shows a `\comment` note's text in the middle of the sentence; and resolving the comment leaves its replies behind.

**A macro of Revisions' own for replies.** Rejected because it needs another line in the manuscript's preamble, and so the user's approval before a first reply [42].

**Always tracking changes.** Rejected in favor of a per-session toggle with plain edits by default [1, Q8].

**Protected chips for unknown LaTeX.** Redraft protected unrecognized constructs and sent them to a separate Source View [2]. The user called this a poor design and expects to edit anything in the inline view [1, Q9].

**Single-session lock.** Rejected in favor of frequent autosave, auto-reload, and collision errors, so the view always reflects the current source [1, Q16].

**Storage-backed durable drafts.** Redraft kept failed saves in browser storage tied to session and snapshot identity [2]. Replaced by a leave-page warning and showing rejected text for copying [1, Q22].

**Auto-stash or WIP commit when switching commits.** Rejected in favor of refusing and explaining [1, Q27]. Refusing was later replaced by a prompt that commits or discards and then switches, and stashes were rejected again; see `specs/git-workflow.md` [15].

**Backup refs for force-push and discard.** Rejected in favor of confirmation that shows the consequences [1, Q29].

**The browser's own spell checking.** Redraft turned it on. Browsers treat the `spellcheck` attribute as a hint, Chromium 152 was reported to check only text the user types, and WebKit does not mark misspellings in pasted text, so a manuscript's existing text might never be checked. Automated tests cannot see its underlines, and the words it learns stay on one computer. Rejected in favour of Revisions' own checker [27].

**Harper, a grammar checker compiled to WebAssembly.** It would catch grammar as well as spelling. It adds 20.6 MB to a 15.7 MB program, needs the Content-Security-Policy to allow WebAssembly, supports only English, and describes its API as unstable. Rejected [27].

**LanguageTool.** It needs a Java server or sends the manuscript's text to a web service. Rejected [27].

**A separate word-list file in the repository.** Rejected so that the manuscript's configuration stays in `.revisions.toml` [27, Q1].

**Skipping acronyms and words with digits**, as Word and Google Docs do by default. Rejected in favour of checking every word and adding legitimate ones to a dictionary [27, Q6].

## Prior art

**Redraft** [2] is the predecessor. The user re-examined each of its safety mechanisms against its complexity cost and kept the following [1, Q13–Q23].

- **Byte preservation**, because silent reformatting would produce large diffs.
- **Stale-write rejection**, reduced to one base-file hash per save. Redraft checked every snapshotted dependency [2].
- **Explicit builds**, with an out-of-date warning and the last good PDF retained.
- **Build isolation**, reduced to an output directory outside the repository, shell escape off, a timeout, and a log cap. Redraft also copied the whole project to a temporary directory and checked it for special files [2].
- **Unsaved-work protection**, reduced to a leave-page warning and copyable rejected text.
- **Path containment and loopback hardening**, which now also protect the user's GitHub token.

Redraft's OpenIrisDPI trust profile, protected objects, and separate Source View are not carried forward.

**Overleaf** is the model for the split layout, SyncTeX navigation, citation and reference status, and retaining the last good PDF [1, Q10, Q16, Q37]. **GitKraken** is the model for the commit graph [1, Q28]. The LaTeX **`changes`** package supplies the comment and tracked-change markup [1, Q7].

Overleaf also checks spelling in the browser with Hunspell and offers corrections and a learned word from a context menu. It keeps learned words per user on its server, where Revisions keeps them per manuscript in the repository [27].

## Unresolved questions

- [NEEDS CLARIFICATION: How a kamaji-hosted share page would reach collaborators outside the tailnet. Deferred.]

## Sources

- [1] `notes/grill-rewrite-overview-01.md`. Interview, session 01, 2026-11-09. Q numbers refer to its questions.
- [2] `~/repos/redraft-editor/README.md`. Redraft's editing, source preservation, safety boundary, and trust profile. Read-only reference.
- [3] https://github.com/TeXlyre/texlyre-busytex. Cited through [1].
- [4] https://github.com/busytex/busytex. Cited through [1].
- [5] https://github.com/SiglumProject/siglum. Cited through [1].
- [6] https://github.com/SwiftLaTeX/SwiftLaTeX. Cited through [1].
- [7] `notes/decisions-v1-kickoff.md`. Stack choice and the decisions that closed the earlier open questions, 2026-11-10.
- [8] `notes/feedback-demo-01.md`. Feedback on the first demo build, 2026-11-11.
- [9] `notes/feedback-demo-02.md`. Feedback on the second demo build and the publication decisions, 2026-11-11.
- [10] The owner's request of 2026-11-11, "add a quit button and fix the stats macros", made after the installed app could only be stopped on macOS by logging out, and after a real manuscript's stats macros showed as errors and raw source in the inline view.
- [11] The owner's report against v0.1.0, 2026-11-11: a comment in the abstract of a journal template stopped the build with `Float(s) lost`, and pressing Build PDF again later reported a failure with no error, file, or line, because `latexmk` skips a step that failed before until a source changes.
- [12] `notes/feedback-release-01.md`. Feedback on the first release and the owner's choice of the hybrid for comments where a margin note cannot go, 2026-11-12.
- [13] Owner's approved GitHub credential renewal and in-place reconnection plan, 2026-11-13, following a warm cached sign-in whose token GitHub rejected with 401.
- [14] GitHub OAuth App authorization, expiring access tokens and device-flow refresh: https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#expiring-access-tokens; token expiry and revocation: https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/token-expiration-and-revocation.
- [15] `notes/grill-git-workflow-01.md`. Git workflow interview, 2026-11-16 to 2026-11-17, and `specs/git-workflow.md`, which it produced.
- [16] The owner's request of 2026-11-19 for a way to send feedback to GitHub from the UI, in general and when something breaks, and the owner's choice of a prefilled GitHub form over posting from Revisions.
- [17] The owner's request of 2026-11-20 to open repositories kept and used outside the Revisions folder.
- [18] The owner's request of 2026-11-22 for a menu on each repository on Home with Show in folder, Copy path, Properties, and Remove or Unlink.
- [19] The owner's request of 2026-11-24 for a download button in the PDF toolbar, and the owner's choices of the browser's ordinary download over a forced save dialog and of the repository's name for the file.
- [20] The owner's request of 2026-11-24 for a button beside the version in Settings that checks for a new version, so that collaborators told of a release can find it at once.
- [21] The owner's report of 2026-11-27 of a collaborator's feedback on a manuscript with 0.75in margins: comments filled the narrow margin one word per line and ran off the page, and long highlights ran past the margin on a single line. The owner chose a wider page with a column for notes over inline notes, and chose tikzmark's position-based highlighting after word-by-word highlighting with ulem was found to stop builds on common citation and siunitx commands.
- [22] The owner's request of 2026-11-27 that Revisions change no source without the user's approval, so that preamble lines that are missing or broken are added or repaired only after the user agrees; the owner's choice of one all-or-nothing set of preamble lines over letting a user skip the blocks that only lay comments out; and the owner's ask that edits that leave a block doing the same thing never cause it to be rewritten.
- [23] The owner's request of 2026-11-28 for a Build PDF menu that builds without comments, highlights, or the wider page, for printing, and the owner's choice that this PDF take the place of the one on screen until the next build.
- [24] The owner's report of 2026-12-01 that PDF figures did not show in the inline view, found to be because the manuscript places every figure through its own `\manuscriptfigure` macro; the owner's request that figure files open from the file tree and that a figure in the inline view show larger on a click; and the owner's choice of a click that enlarges over one that reveals the source.
- [25] The owner's requests of 2026-12-01, after trying [24], to zoom into the enlarged figure to see single panels, and to hide the braces around a macro figure's caption while still showing its label and setting the caption apart from plain text, with a faint rule at its left.
- [26] The owner's request of 2026-12-01 that labels given to the manuscript's own macros, such as the third argument of `\manuscriptfigure`, count as defined, so that references to figures resolve.
- [27] `notes/grill-spell-check-01.md`. Spell-check research and interview, 2026-12-04 to 2026-12-05, with the sources the research cites. Q numbers refer to its questions.
- [28] The owner's request of 2026-12-05 that the review panel show the comment at the cursor without scrolling by hand, and that a comment's text be editable after it is entered; and the owner's choices of 2026-12-06 that every comment the panel shows be editable, hand-written ones included, since Git keeps every earlier version, and that leaving the edit box save it, so that it cannot stay open forgotten.
- [29] The owner's request of 2026-12-07 that Ctrl+Enter in the new-comment box add the comment, after it was found to build the PDF instead because the build shortcut took the key first; the commit description had the same fault.
- [30] The owner's report of 2026-12-07 that switching between Rich text and Source lost the cursor and left the view far from the text being read, so that every switch needed scrolling, and the owner's wish for a mark showing where the cursor is after a switch; and the owner's ask of the same day to check the Markup toggle and fix it the same way, after it was found to move the cursor's line about a third of the editor and lose the cursor too.
- [31] The owner's report of 2026-12-07 of a collaborator's trouble with tracked changes in Rich text: deleting a sentence that held a macro and a comment gave a message and went in untracked, and text typed in struck-out text was deleted along with it. Both were found to be edits that tracking refused and made plainly: a selection that crossed or held a comment's hidden markup, and typing inside a `\deleted`.
- [32] The owner's report of 2026-12-08 that a tracked deletion holding `\parencite[…]`, `\citep[…][…]`, `\SI` or `\qty` stopped the build, found to be because `changes` strikes deleted text with ulem's `\sout`, which also stops on natbib's citations without options once they resolve. The owner chose a strike drawn from where the deletion starts and ends over refusing to track such deletions or showing deleted text without a strike, and, once a strike and a highlight that cross a page break were found to cover footnotes and floats, chose to fix both together.
- [33] `notes/grill-local-projects-01.md`. Interview on linking repositories that are not on GitHub as local-only projects, and on Choose folder…, 2026-12-08, with the estimate of full Forgejo support that preceded it.
- [34] The owner's request of 2026-12-09, after a dissertation that loads `fontspec` failed to build with pdfLaTeX, for a Copy button on a failed build, so that its error can be pasted elsewhere.
- [35] The owner's request of the same day that Revisions lead a user to the fix for that failure. The owner chose an action offered by the failure over choosing the engine from the preamble, which would miss packages that a class loads and would switch templates that load `fontspec` only under XeTeX.
- [36] `notes/grill-merge-conflicts-01.md`. Interview on combining changes after the first real merge conflict, 2026-12-09.
- [37] `notes/grill-merge-branches-01.md`. Interview on merging one branch into another with Merge…, 2026-12-10.
- [38] The owner's report of 2026-12-16 that a comment could not be added to a figure caption, and that a figure placed through `\manuscriptfiguresplit`, which passes its file, first caption and label on to `\manuscriptfigure`, did not show in the inline view. Both came from reading a macro's body only for its own `\includegraphics`, `\caption`, and `\label`, and from comments not reading the manuscript's macros at all. The owner asked for one fix across the project.
- [39] The owner's report of 2026-12-16 that, offline, the notice that GitHub could not be reached was larger than the top bar's crossed-out cloud and could not be dismissed, and the owner's choice that it may show once when the page loads.
- [40] The owner's request of 2026-12-16 for completion while writing a citation or a macro, extended at the owner's choice to reference labels, and the owner's approval of the same day of a plan that rewords the non-goal on reference management so that `.bib` files are read to complete citations as well as to validate them. Building it showed that typing a command while tracking is on split its name with markup, as in `\f\added[id=GH]{i}`. The owner chose that a command typed by hand go in plainly and that a chosen completion be tracked as one addition, over never tracking new commands or offering no completions while tracking.
- [41] The owner's report of 2026-12-27 that a figure regenerated on disk kept its old picture in the inline view until the browser was refreshed, while the enlarged figure showed the new one, and the owner's approval of the same day of a plan that tells versions of a figure apart by size and modification time, over reading every image to hash it. Reproducing it showed that a figure file created while the manuscript was open did not appear either.
- [42] GitHub issue #1, "Comments": https://github.com/ryan-ressmeyer/revisions/issues/1. A co-author asked to respond to a comment without resolving it. The owner's approval of 2026-12-29 of replies inside the `comment=` value, over `\comment`, after both were tried in throwaway builds; it reverses [1, Q30], which chose single comments. After trying it the same day, the owner asked for a way to remove one reply, and for each message's Edit beside its author, and then moved Remove from beside Edit into the editing box, behind a question.
