# Revisions Git Workflow

## Summary

This spec defines how a collaborator reads history, revises, keeps unfinished work, receives co-authors' changes, shares revisions, and tidies up. Revisions uses ordinary Git behind a small set of controls. A commit is the only way to keep unfinished work. One prompt commits or discards uncommitted changes and then completes the move they blocked. Finished branches are found through GitHub's pull-request references and removed with one click. Where a co-author's changes and the collaborator's meet in one passage, Revisions combines them word by word and shows each such passage in a Combine changes window for review or a choice. A figure or other file that cannot be combined shows there with both versions, and the merge waits until one is chosen. Merge… merges one branch into another on this computer after a preview, and a conflict continues in the same window. A repository that is not on GitHub links as a local-only project, which Revisions never sends or receives. `specs/overview.md` keeps the product overview and GitHub sign-in.

## Motivation

Revisions serves co-authors who may not understand Git [2, Q11]. The owner found the full-width read-only banner on an earlier version too heavy, and met read-only states that they did not expect [1]. An earlier attempt at a fuller workflow added native stashes, explicit history branching, and confirmed branch deletion. It stalled because `git stash drop` deletes by list position. Another Git process can shift the list between validation and deletion, so the wrong saved work is deleted, and Git offers no guard against that [1]. The owner chose to rebuild the workflow around a small core instead [1, Q1].

Four gaps in the released workflow shape this spec:

- Work can be committed but never sent, and nothing on screen says so once the commit message disappears.
- Finished branches accumulate on the collaborator's computer, and after a squash merge Git cannot tell that their commits were taken in.
- Revisions learns about co-authors' commits only when the collaborator presses Get latest.
- A conflict leaves the collaborator to edit Git's markers in the raw editor, with no way to take the co-author's version instead. A manuscript that keeps each paragraph on one line conflicts whenever two people change different words of one paragraph [11].

Setting commits aside on a new branch, the way out of a conflict that this spec adds, opened one more gap. The only way to bring those commits back was a pull request, and GitHub then reports the same conflict and resolves it in its own marker editor [15].

## Guide-level explanation

**Three levels of saved.** An edit is saved to disk a second after typing stops. A commit records it on this computer. Send puts the commits on GitHub, where co-authors see them. The top bar signals uncommitted changes and commits not yet sent, so a collaborator who closes the panel still sees that their revisions have not reached anyone. It also counts co-authors' commits waiting on GitHub, and marks when GitHub could not be reached [8, Q6–Q7].

**Reviewing before a commit.** Commit…, beside Get latest, opens a window of about tablet width with the changed files, their diff, and the description. Clicking a changed line closes it and puts the cursor on that line in the editor, to fix what the review found. The same window shows an earlier commit's changes, read-only [8, Q1–Q4]. A changed paragraph shows as the removed line above the added one, with the words that changed marked on each, so a one-word edit stands out in a long paragraph [9, Q1].

**Where to revise.** A collaborator may revise on the branch they were sent or start their own branch. Revisions sets no default [1, Q1].

**Reading history.** Choosing View this version in the history shows the manuscript as it was at that commit. This snapshot is read-only. The header, which names the branch while on one, reads "Read-only: earlier version" instead. Clicking it explains why and offers two exits: Return to the branch most recently left, and Start a branch here [1, Q3, Q4, Q15]. A commit that is a branch's latest commit also offers Switch to that branch, beside View this version in the history and in the dialog when the snapshot is that commit, so a branch can be opened for editing from the history without Branch… [17].

**Moving with unfinished work.** Viewing a version, switching branch, opening a link, and Get latest all need a clean working copy. When there are uncommitted changes, one prompt shows them, with the changed words marked and the commit they are measured from, and offers Commit, Discard, or Cancel, so the collaborator can decide without leaving it [21]. After a commit or a confirmed discard, Revisions completes the move [1, Q2, Q7].

**Receiving changes.** Revisions checks GitHub when a project opens, when Changes & history opens, when the page regains focus, and every 5 minutes. The panel and the top bar show how many commits are waiting and whether GitHub could be reached. Get latest combines them with the collaborator's work [1, Q12, Q13].

**Combining changes.** Where the collaborator and a co-author both changed one passage, Revisions combines the two word by word when their edits touch different words, and waits for the collaborator to read the result before it finishes. Where both changed the same words, the Combine changes window shows Git's conflict block with plain instructions. Each card offers its versions as one choice, such as Mine, GitHub's, or Both, and the collaborator can also edit the block there; switching between versions never loses what they typed. A file that cannot be combined, such as a figure both changed or one that a side deleted, gets a card of its own with the two versions side by side and nothing chosen, and the merge cannot be committed until the collaborator picks one [19]. Commit sits at the top of the window, under the merge's description, which Edit opens for changes, and the window says when nothing is left to choose. Beside Commit, Save mine on a new branch, use GitHub's… keeps the collaborator's commits on a new branch on this computer and returns the shared branch to GitHub's version, so they can start again from it. Closing the window goes back to how things were before Get latest [12; 14; 15].

**Merging branches.** Merge… brings one branch's work into another on this computer, for example commits set aside on a new branch back into the shared branch. The collaborator chooses the direction, into the current branch or from it into another, and picks the other branch by its row on the history graph, condensed to the commits that could move. Merging into the current branch, an earlier commit can be picked instead, to merge the other branch only up to it. Before anything changes, a preview says what the merge will do: nothing, only move the target forward, or change listed files, with how many passages will combine and how many will need a choice. Merging into another branch switches to it and stays there. A conflict continues in the Combine changes window, with the two sides named by their branches and the description editable there. Nothing is sent until the collaborator chooses Send [15; 17].

**Sharing.** Send pushes the current branch. Pull request… sends the branch if needed and opens the pull request in one step. A collaborator who revised directly on the shared branch can still package that work as a pull request: Revisions asks for a branch name, moves the unsent commits onto it, and returns the shared branch to match GitHub [1, Q11].

**Finishing.** After the author merges a pull request and deletes its branch on GitHub, the collaborator's copy of that branch is finished. Revisions notices on its next check and offers to remove it, saying that everything on it is kept on GitHub. One click removes it; nothing is removed without that click. Any other local branch can be deleted after a confirmation that lists the commits that exist only on it [1, Q5, Q6].

**Local-only projects.** A manuscript whose repository is not on GitHub, such as one on a self-hosted Forgejo server or one that has never left the computer, can still be linked from Home, by typing its folder's path or with Choose folder…, which opens the system's folder dialog. Revisions edits, builds, and commits it like any other project but never sends or receives its changes: the author pushes and pulls with Git. The top bar still counts commits not yet pushed to `origin`, and the history shows the `origin` branches as Git last fetched them [10, Q1–Q3].

## Reference-level explanation

### Terms

- **Snapshot.** A commit checked out without a branch (a detached HEAD).
- **Move.** An operation that changes which version the working copy holds: View this version, Return to a branch, switching branch, opening a link that moves an existing clone, Get latest, and Merge….
- **Uncommitted changes.** Changed or untracked files, as `R/git/status` reports them.
- **Unsent commits.** Commits reachable from the current branch and from no remote-tracking branch or pull-request reference.
- **Kept on GitHub.** Reachable from a remote-tracking branch or a pull-request reference, as of the last fetch.
- **Finished branch.** A local branch whose GitHub branch was removed, whose commits are all kept on GitHub, and which has no uncommitted changes when it is the current branch.
- **Local-only project.** A linked repository whose `origin` is not a repository on GitHub, or which has no `origin`.
- **Passage.** The run of whole lines that one conflict covers after Get latest or Merge…, as Git groups the lines both sides changed.
- **Whole file.** A conflicted file that cannot be merged by words, so one side's version of it is chosen: a figure, a file that is not UTF-8 text, or a file that one side deleted and the other changed [19].
- **Split point.** The newest commit that two branches share, where the history graph shows one leaving the other (their merge base).

### The move prompt

Before a move, Revisions saves pending editor text. If the save fails, nothing else happens, with one exception: a snapshot refuses every save, so text it refused does not block a move from it. That text stays shown for copying, with Reload, and is saved nowhere, not even on the version the move reaches [1]. If the working copy is clean, the move runs. Otherwise the prompt names the destination, shows the changes, and offers:

- **Commit.** The ordinary commit form, with a required description that is never prefilled. Revisions commits every change on the current branch, then moves.
- **Discard.** The existing discard confirmation with its diff. After confirmation, Revisions discards, then moves.
- **Cancel.** Nothing changes.

The changes are the list of changed files and then their diff, with changed words marked as in Commit…. A line above them names the commit they are measured from: Since the last commit on main, “Tighten the abstract”, 2 days ago. The line does not call it the collaborator's own commit, because it may be a co-author's. On a snapshot it names the version shown instead: Since the earlier version “Tighten the abstract”, 2 days ago. The line is left out before the first commit and when the commit cannot be read. When the diff cannot be loaded, the prompt says so in its place and the choices still work. Choosing a line in this diff does nothing, because going to the editor would abandon the move [21].

The prompt is as wide as the window that Commit… opens, but only as tall as its contents. The list and the diff scroll by themselves, so the description and every button stay in view however long the diff is. Only in a window too short for the rest does the whole prompt scroll.

On a snapshot, Commit is not offered, because a snapshot cannot be committed to. While a merge is unfinished there is no prompt. Revisions refuses the move and says to finish or undo the merge first.

When the commit or discard succeeds and the move fails, Revisions says what was committed or discarded, and that the move did not happen and why. It stays where it is and never retries on its own.

Creating a branch at the current version is not a move. Uncommitted changes come along, as released. Switching stays stricter than Git. Any uncommitted change blocks it, including changes Git would carry across.

On Home, opening a link that would move an existing clone with uncommitted changes shows the same prompt for that clone. "Open this copy as it is" remains available.

### Pull request in one sweep

Pull request… asks for a title, description, and base branch, as released. The base defaults to the repository's default branch.

- **On a branch other than the base,** Revisions sends the branch if it has unsent commits or no GitHub branch, then opens the pull request.
- **On the base branch,** the dialog also asks for a new branch name. Revisions creates that branch at the current commit, moving onto it with any uncommitted changes. It then moves the local base branch back to its GitHub branch, sends the new branch, and opens the pull request. The dialog says that uncommitted changes come along but are not part of the pull request.

Revisions refuses before any step when there is nothing to propose (no commit on the current branch is missing from the base's GitHub branch), when a merge is unfinished, or when the account cannot push. When a step fails, Revisions states which steps were done and which were not, and never retries on its own.

Moving the local base branch loses nothing, because its unsent commits are then on the new branch. It also prevents the leftover a squash merge would otherwise cause, because the local base never holds commits that GitHub took in under another form.

### Finished branches and pull-request references

GitHub keeps every pull request's head commit at `refs/pull/<n>/head`. That namespace is read-only [4], and the references outlive the branch they came from [1]. Every fetch of `origin` also fetches `+refs/pull/*/head:refs/pull/*/head` and prunes as it does for branches. These references stay out of the commit graph, which lists only branches and remote-tracking branches.

A branch's commits are kept on GitHub when `git rev-list <branch> --not --remotes --glob=refs/pull/*` lists nothing. After a squash merge, the branch's own commits are still held by its pull request's reference, so a squash-merged branch counts as finished. That retention is observed, not documented. If a reference were missing, the branch would not be offered for removal, so the check fails safe [1].

Removing a finished branch never touches GitHub. When the finished branch is the current one, removal first switches to the repository's default branch, the one `R/git/status` names as `defaultBranch`, then deletes. If the switch succeeds and the deletion fails, Revisions says so.

Two cases are not detected and stay with manual deletion: a merged pull request whose branch is left on GitHub, and a branch removed from GitHub that never had a pull request.

### Checking GitHub

The page fetches when a project opens, when Changes & history opens, when the page regains focus, and every 5 minutes while a project is open. The interval is fixed. A check is skipped while another Git operation runs, and when signed out. A check only fetches: it never changes the working copy or the current branch.

The panel shows the number of commits waiting on GitHub for the current branch and when GitHub was last reached, by a check, Get latest, or Send. When a check cannot reach GitHub, the panel says that GitHub could not be reached since that time, so the copy may be out of date. The top bar's chip carries the same count as ↓ and the same failure as a crossed-out cloud, as Where the work stands describes. A rejected sign-in during a check shows the existing reconnect explanation. Neither failure blocks editing, committing, or building.

A check is an ordinary authenticated request, so it renews an expiring credential the same way any request does. It is not a keepalive.

### Combining changes

When Get latest or Merge… stops on a conflict, Revisions merges each conflicted text file again from its three versions (the common ancestor, the collaborator's, and the incoming one: GitHub's after Get latest, the other branch's after Merge…) with words as the unit instead of lines [11; 13]. A word is a run of characters other than whitespace, and the whitespace between words is kept as it was. Two edits in one passage combine when at least one word that neither side changed lies between them; otherwise they overlap. Splitting a file into words and joining them back changes no byte. Taking off a macro, as resolving a comment does, edits its opening brace and its closing one, and only one of the two may overlap the other side's edits. When either version of a passage would so be left with a brace without its partner, that version is merged again with everything between two braces kept as part of one word, so it holds the whole macro or none of it [22]. The file is then written with each passage resolved as far as words allow:

- A passage whose edits all combine holds the combined text, without markers.
- A passage with overlapping edits holds Git's conflict block: `<<<<<<< Yours`, the collaborator's version, `=======`, GitHub's version, and `>>>>>>> GitHub's`, each marker on a line of its own. Both versions already include every edit from the other side that does not overlap, so they differ only where both changed the same words, and choosing one loses nothing else. After Merge…, the two markers name the branches instead: `<<<<<<< <current branch>` and `>>>>>>> <other branch>` [15, Q4].

The merge stops before its commit even when every passage combines, so the collaborator reads the result first [12, Q1].

**Whole files.** Three kinds of conflicted file are not merged by words, and one side's version is chosen instead [19]:

- a figure that both sides changed: PNG, JPEG, GIF, SVG, PDF, EPS, or PS, by the file's ending. The merge always stops on one, even where Git could merge the two line by line, as it can an SVG, because the blend would be a figure nobody made. TikZ and PGF files are text and are merged by words [19, Q8];
- a file that both sides changed and that is not UTF-8 text;
- a file of any kind that one side deleted and the other changed.

A repository whose `.gitattributes` says how to merge a figure's type keeps that rule. Until a choice, the copy holds the collaborator's version, or the changed version of a file that one side deleted [19, Q4].

A script may write a whole file again during the merge, so that the copy holds neither side's version. Revisions never writes to such a file. The choice still stands and the merge commit gets the version chosen, and the file on disk is left as an uncommitted change after the merge is committed or undone [19, Q7].

**The Combine changes window.** It opens when Get latest or Merge… stops on a conflict, and from the merge banner while the merge is unfinished. It is the size of the Commit… window. Its heading names the authors of the incoming commits, or after Merge… the branch they come from, and counts the passages and the files that still need a choice, as in "1 passage and 2 files need a choice". Once none does, it reads "Everything is resolved. Commit to finish combining." Under the heading is the description the merge commit will have, shown as text with Edit beside it. Edit turns the text into a field and becomes Save, which keeps the change and locks the text again. The description starts as "Combine local changes with GitHub latest" after Get latest, and as "Merge `<source>` into `<target>`" after Merge…, as Merging branches names the two; it is the commit form's description, so a change in either place shows in both. Under the description, one row holds Commit and, after Get latest, Save mine on a new branch, use GitHub's…, so every way to finish is in view before the cards. Commit is disabled while any passage or file needs a choice and highlighted once none does. Below the row is one card per passage, grouped by file, in file order, and then one card per whole file [12, Q2; 14; 15, Q5; 17; 19].

Each passage's card offers its versions as one set of options, with the option for the text the file holds selected. Choosing an option puts that version in the passage at once [14]:

- **Auto-merged.** The combined text, with the words each side changed marked. The options are Auto-merged, which is selected at first, Mine, and GitHub's.
- **Needs a choice.** The conflict block in an editable box, with the words that differ marked, and instructions in plain words: the text between `<<<<<<< Yours` and `=======` is the collaborator's, the text between `=======` and `>>>>>>> GitHub's` is GitHub's, and the passage is resolved once the box holds the text wanted and none of the three marker lines. The options are Unresolved, which is the conflict block and is selected at first, Mine, GitHub's, and Both, which is the collaborator's version followed by GitHub's. The box stays editable whichever option is selected [12, Q5].

After Merge…, Mine and GitHub's are named by the current branch and the other branch, as the markers are. A long name is shortened on its button, with the full name in the button's tooltip [15, Q4].

Editing the box adds a last option, Your edit, and selects it. Your edit holds the last text typed in the box, so the collaborator can try another version and come back to their own. On either kind of card, when the file holds text that matches none of the versions, for example after a change in the editor, Your edit holds that text and is selected [14].

A whole file's card shows the two versions side by side at the same size, or stacked in a narrow window, each headed Mine or GitHub's, or by its branch after Merge…, with who last changed it on that side and when. Each version is one large option: a click anywhere on it chooses it, its picture or text included, except on the buttons in it. The version chosen has a marked border and a filled radio mark. Nothing is selected at first, and the card reads "Needs a choice" [19, Q1, Q3; 20]:

- **A figure** shows as a picture, a PDF by its first page. A magnifying glass appears at its bottom right while the pointer is over the picture or when the keyboard reaches it, and always on a touch screen. It enlarges the picture as in the inline view and chooses nothing [20].
- **Text** shows in a scrolling box. When both sides changed a file that is not UTF-8, the card warns that choosing one version drops every change the other side made to that file, and that saving the file as UTF-8 lets Revisions combine it next time [19, Q2, Q5].
- **Any other file,** EPS and PS included, shows its type and size and says that Revisions can't show it.
- **A side that deleted the file** shows "Deleted". The card says who deleted the file and who changed it, and the two versions are headed Keep the file and Delete the file, with Mine or GitHub's beside it [19, Q4; 20].

Every version has Download, which saves that side's bytes under the file's name with the side added, so a collaborator who wants both can add the second by hand [19, Q6]. Choosing puts that side's version in the copy at once, byte for byte, or removes the file. The other option stays available until the commit, but a choice cannot be taken back to none; undoing the merge does that. Choices are kept with the merge, so they survive a reload of the page. When the file changed on disk during the merge, the card says so, that this version isn't part of the choice, and that it will still be there as an uncommitted change afterwards [19, Q7].

Every passage's card also offers Edit in the editor, which closes the window, leaves the merge unfinished, and puts the cursor on the passage in Source. It is a way out, not the path: the merge banner keeps counting what needs a choice and reopens the window [12, Q5]. Closing the window any other way undoes the merge, as Undo this merge in the merge banner does, and the window's ✕ is titled "Close and undo this merge". The window has no separate Undo this merge, so the merge is handled from the window alone. After a merge into another branch, undoing leaves the collaborator on that branch. When any passage holds text other than what the merge wrote, or a version of any file is chosen, the window first asks "Close and undo this merge? Your choices will be lost.", and Cancel keeps it open; closed while it is still reading the merge, it waits until it knows [14; 15, Q2, Q5].

A choice or an edit in a card is saved to the file as typing in the editor is, with the same protection against stale writes, so the window, the editor, and Commit… show the same text. When the file has been changed in the editor so that the window can no longer find a passage, the card says the file was edited by hand, counts the conflict blocks left in it, and offers Edit in the editor. Commit in the window finishes the merge with the description shown at its top [14; 15, Q5]. The commit form in Changes & history finishes it too, so the server refuses either while a conflict block or an unchosen file is left, names the files, and points to Combine changes [19, Q1].

**Save mine on a new branch.** Offered as Save mine on a new branch, use GitHub's… only while a merge from Get latest is unfinished, in the merge banner and at the top of the window [14]. Its dialog, titled Save mine on a new branch, says that the collaborator's commits that GitHub lacks move to a new branch on this computer, that choices made in this merge are dropped, and that nothing is sent. It asks for the branch name, suggesting `my-changes-<YYYY-MM-DD>` with `-2`, `-3`, and so on appended when that name exists here or on GitHub. On confirmation Revisions undoes the merge, creates the branch at the current commit, and moves the current branch to its GitHub branch, staying on it. It loses no file or change that is not part of the merge, and changes nothing on GitHub: when a file changed during the merge would be lost, a whole file included, Revisions names it and does nothing [19, Q7]. When a step fails, it says which steps were done and does not retry [12, Q3].

### Merging branches

**Merge….** It sits in the Changes & history row after Branch… and before Pull request…, in local-only projects too. It is disabled on a snapshot and while a merge is unfinished. It opens the Merge window, the size of the Commit… window, which holds, from top to bottom [15, Q5]:

- **Direction.** Two options: Merge another branch into `<current>`, selected at first, and Merge `<current>` into another branch.
- **The graph.** The history graph as Changes & history draws it, condensed for the direction. When merging into the current branch, a commit shows only if the current branch lacks it. When merging the current branch into another, a commit shows only if the current branch has it and at least one other branch lacks it. Branch tips and split points always show, and every other run of commits becomes one row, "N earlier commits". Clicking anywhere on a row picks from it [17]:
  - A row at a branch's tip picks that branch, whether it is on this computer or only on GitHub. When several branches have their tip there, the row picks the first of them that can be picked, in chip order, and clicking a chip picks that chip's branch. The current branch cannot be picked.
  - When merging into the current branch, any other row of a commit the current branch lacks picks that commit, and the merge takes the other branch only up to it. The source is then named after the branch that holds the commit with the fewest commits after it, as "`<branch>` up to `<commit>`", with the commit's short hash.
  - Other rows, and every row that is not at a branch's tip when merging the current branch into another, pick nothing.

  Once a branch or commit is picked, its lane and the current branch's are highlighted, the commits that would move are marked, the rest is dimmed, and an arrow shows the direction [15, Q1].
- **The preview.** Once a branch is picked, one line gives the outcome:
  - "`<target>` already has everything on `<source>`. Nothing to merge."
  - "`<target>` moves forward to include N commits. No merge commit."
  - "N files change.", followed by how many passages combine automatically, how many passages need a choice, and how many whole files need a choice, when any do.

  Below it, each file the merge would change on the target is listed with its result: changes cleanly, N passages combine, N passages need a choice, or, for a whole file, needs a choice. Clicking a file shows what the merge would change in it, in the diff view of Commit…, with a passage that needs a choice shown as both versions. For a whole file it says instead that the file cannot be combined and that the choice comes after Merge [19]. When the merge goes into another branch, the preview says "You'll be switched to `<target>`." When GitHub has commits on the target that this computer lacks, it says to use Get latest on the target before sending. The preview is worked out from Git's objects, as the word merge would do it, and changes no file, branch, or index [15, Q3; 16].
- **Merge**, disabled until a branch or commit is picked and when there is nothing to merge, and **Cancel**.

The window has no description. The merge's description is "Merge `<source>` into `<target>`", and it is edited, when the merge stops on a conflict, at the top of Combine changes [17].

**After Merge.** Merge is a move: uncommitted changes bring up the move prompt, and the merge goes on after a commit or a confirmed discard. When the merge goes into another branch, Revisions first switches to it, creating a local branch that tracks it when it exists only on GitHub, and stays on it [15, Q2]. Then:

- a target that the source only extends moves forward to the source, with no merge commit;
- a merge that Git completes is committed at once with "Merge `<source>` into `<target>`", since the preview was the review;
- a conflict is merged again by words and opens Combine changes, as after Get latest, with the sides named by their branches and no Save mine on a new branch.

If either branch moved after the preview, Revisions merges nothing, says so, and shows the new preview. After an earlier commit was picked, only the target counts, because the other branch moving on leaves that commit, and so the merge, unchanged. Nothing is sent: the merged branch goes to GitHub with Send. In a local-only project the branches that Git last fetched from `origin` stand in for GitHub's [15, Q5].

### Saves around Git operations

A save waits while a Git operation that changes the working copy or HEAD runs: commit, merge and merge abort, choosing a version of a whole file, checkout and branch creation, discard, the local steps of the one-sweep pull request, and the checkout done by opening a link. Each such operation checks for uncommitted changes while saves wait. A save never waits on the network: fetching, pushing, and calls to GitHub do not hold saves back.

With that ordering, a save arriving during a discard either lands before the discard checks its preview, so nothing is discarded, or lands afterwards and is rejected as stale with its text shown. A save arriving during View this version either lands first, so the move prompt appears, or is refused on the snapshot with its text kept.

Leaving a project for Home saves pending text first. A dialog whose action is running cannot be closed with Escape.

Text typed in one window while another window switches branch is saved onto the new branch as an uncommitted change, visible in the editor and in Changes & history. This matches how Git carries uncommitted edits across a switch, and is accepted [1, Q14].

### Local-only projects

A local-only project's identity comes from its folder, not from its `origin`. A remote that is not on GitHub has no shared link Revisions can open, so nothing needs to find the project by its remote, and a repository with no `origin` has nothing else to go by. Two folders holding copies of one remote are therefore two projects. The repository id is in `specs/architecture.md`.

Everything Revisions shows about `origin` in a local-only project comes from the copy: the remote-tracking branches as the author's last fetch or push outside Revisions left them. Unsent commits are counted the same way as in any project, so ↑ goes away once the author pushes with Git. Commits waiting on `origin` are not counted, because a count that only a fetch outside Revisions can update would look current when it is not [10, Q3].

## Requirements

### Requirement: Open a shared GitHub URL

Revisions SHALL accept a GitHub commit, branch, or pull-request URL and bring a local clone to the referenced commit. It SHALL clone the repository when no local clone exists. A commit URL whose commit is no longer the tip of exactly one GitHub branch SHALL open as a snapshot.

#### Scenario: First open

- WHEN a collaborator with no local clone opens a shared commit URL
- THEN Revisions clones the repository to the collaborator's machine and checks out that commit

#### Scenario: Existing clone

- WHEN a collaborator with a clean local clone opens a URL for a different commit
- THEN Revisions fetches and checks out the shared commit

#### Scenario: Commit link after newer pushes

- WHEN the author shares a commit URL and then pushes again to that branch, and the collaborator opens the URL
- THEN Revisions opens the commit as a snapshot, and the read-only indicator explains why and offers the way to edit

### Requirement: Link a folder on this computer

Home SHALL accept the path of a folder that already holds a Git repository outside the Revisions folder, so that a manuscript kept and used elsewhere opens without a second clone. A folder inside a repository SHALL link the whole repository. Linking SHALL need neither sign-in nor GitHub. When the repository's `origin` names a repository on GitHub, over HTTPS or SSH, it SHALL decide the repository it is. From then on Revisions SHALL treat the folder as that repository's clone everywhere, including when a link to the repository is opened, and Home SHALL list it with its folder. Revisions SHALL reach an SSH `origin` over HTTPS with the signed-in account, as it does every clone, and SHALL leave the repository's Git configuration unchanged. Any other repository, whose `origin` is on another host or is a path, or which has no `origin`, SHALL be linked as a local-only project, as Local-only projects describes [10, Q2]. A folder that does not exist or is not a Git repository SHALL be refused with a plain explanation that it is not set up correctly, and nothing SHALL be linked. A GitHub repository that already has a copy in another folder on this computer SHALL be refused, naming that folder [6].

#### Scenario: Link a folder

- WHEN the user links a folder inside a clone kept outside the Revisions folder, then opens a link to the same repository
- THEN the project opens on that folder, edits save there, Home lists it with its folder, and no second clone is made

#### Scenario: Folder with an SSH remote

- WHEN a linked repository's `origin` is `git@github.com:<owner>/<name>.git` and the user gets the latest changes
- THEN Revisions fetches with the signed-in account, and `origin` is unchanged

#### Scenario: Folder not set up correctly

- WHEN the user links a folder that is missing or is not a Git repository
- THEN Revisions says the folder is not set up correctly and why, and links nothing

#### Scenario: Repository already on this computer

- WHEN the user links a folder whose GitHub repository Revisions already holds in another folder
- THEN Revisions refuses and names the folder that holds it

### Requirement: Choose a folder to link

Beside the path box for linking a folder, Home SHALL show a Choose folder… button that opens the operating system's folder dialog, starting in the user's home folder: `choose folder` through `osascript` on macOS, PowerShell's `FolderBrowserDialog` on Windows, and `zenity`, or else `kdialog`, on Linux. Choosing a folder SHALL put its absolute path in the path box and SHALL NOT link it; the user then presses Link. Closing the dialog without choosing SHALL change nothing. While the dialog is open the button SHALL be disabled, and at most one dialog SHALL be open. When no dialog program is found, Home SHALL NOT show the button, and the path box SHALL work as before [10, Q1, Q4].

#### Scenario: Choose a folder

- WHEN the user presses Choose folder… and picks a folder in the dialog
- THEN the path box holds the folder's absolute path, and nothing is linked until the user presses Link

#### Scenario: Close the dialog

- WHEN the user presses Choose folder… and closes the dialog without choosing
- THEN the path box is as it was, and nothing is linked

#### Scenario: No dialog program

- WHEN Revisions runs on Linux without `zenity` or `kdialog`
- THEN Home shows no Choose folder… button, and linking by typed path works as before

### Requirement: Local-only projects

A local-only project SHALL be identified by its folder, so that two folders holding copies of one remote link as two projects, and linking a folder already linked SHALL open the project it already is. Revisions SHALL NOT contact any remote for a local-only project: it SHALL run no Git command that uses the network and make no call to GitHub on its behalf. It SHALL keep everything that works on the copy alone: editing, saving, building, SyncTeX, comments and tracked changes, the spell checker, Commit… and its review, creating, switching, and deleting branches, View this version, discarding changes, and committing or undoing a merge already in progress. It SHALL show what Git already knows about `origin`: its branches in the commit graph, which can be checked out as any branch that exists only on the remote can, and ↑N on the top bar's chip for unsent commits, whose tooltip SHALL say that N commits are not pushed to `origin` [10, Q3].

In a local-only project Revisions SHALL NOT offer Send, Get latest, Pull request…, Force-push…, or the removal of finished branches. It SHALL NOT check for changes on opening, on focus, or periodically. It SHALL NOT show ↓, the crossed-out cloud, when GitHub was last reached, open pull requests in the history, the note that sharing needs write access, or a sign-in or reconnect notice. In their place Changes & history SHALL say: "Local only: Revisions doesn't send or receive changes for this project. Push and pull with Git." Home SHALL mark the project Local only. Commits SHALL use Git's own identity; when Git has none, Revisions SHALL refuse the commit with a plain explanation of how to set `user.name` and `user.email` and SHALL NOT use a GitHub address [10, Q4]. A local-only project SHALL stay local-only when its `origin` changes; unlinking and linking it again decides afresh. Where this requirement and Check GitHub for changes, Where the work stands, Send and open a pull request, Tidy finished branches, or Git operations differ, this requirement SHALL apply.

#### Scenario: Link a repository on another host

- WHEN the user links a folder whose `origin` is `ssh://git@git.example.org:2222/ada/thesis.git`
- THEN Home lists it as Local only with its folder, and the project opens without sign-in

#### Scenario: Link a repository with no remote

- WHEN the user links a folder whose repository has no `origin`
- THEN the project opens as a local-only project, and editing, building, and committing work

#### Scenario: Nothing reaches the network

- WHEN a local-only project is open, signed in or signed out, and the page regains focus or 5 minutes pass
- THEN Send, Get latest, Pull request…, and Force-push… are absent, the chip shows neither ↓ nor the cloud, Changes & history says Revisions doesn't send or receive changes for this project, and Revisions runs no Git network command and makes no call to GitHub

#### Scenario: Commits not pushed

- WHEN the user commits twice in a local-only project whose branch tracks `origin/main`, and then pushes with Git outside Revisions
- THEN the chip shows ↑2 with a tooltip saying 2 commits are not pushed to `origin`, and after the push the chip shows no ↑

#### Scenario: A branch fetched outside Revisions

- WHEN the user fetched `origin/draft` with Git and checks it out from the commit graph of a local-only project
- THEN Revisions creates a local `draft` that tracks `origin/draft`, without contacting `origin`

#### Scenario: No Git identity

- WHEN the user commits in a local-only project and Git has no `user.name` or `user.email`
- THEN Revisions commits nothing and explains how to set them

#### Scenario: Two copies of one remote

- WHEN the user links two folders that hold copies of the same repository on another host
- THEN Home lists both as separate local-only projects, each with its folder

### Requirement: Manage a repository from Home

Each repository Home lists SHALL have a menu with Show in folder, Copy path, Properties, and either Remove, for a copy in the Revisions folder, or Unlink, for a linked folder. Show in folder SHALL open the repository's folder in the system file manager. Copy path SHALL put the folder's absolute path on the clipboard. Properties SHALL show the repository with a link to it on GitHub, except for a local-only project, whether it is a copy in the Revisions folder, a linked folder, or a local-only project, the folder, the `origin` remote as Git stores it, the current branch or the snapshot on screen, the latest commit with its short id, subject, and date, the default branch, and how many files have uncommitted changes and how many commits on the current branch are not on GitHub, or for a local-only project not pushed to `origin`. Remove and Unlink SHALL each say exactly what they will do and require one confirmation. Remove SHALL delete the copy's folder and SHALL list, before confirmation, every file with uncommitted changes and every commit on a local branch or HEAD that no GitHub branch or pull-request reference holds, because those are lost. Unlink SHALL only stop Revisions using the folder and SHALL leave the folder, its files, and its Git history as they are. Neither SHALL change GitHub. Revisions SHALL delete only a folder inside the Revisions folder, reached without symbolic links, and SHALL do nothing when what the confirmation showed has changed since. Both SHALL forget the repository's last PDF [7].

#### Scenario: Show in folder and copy path

- WHEN the user chooses Show in folder or Copy path in a repository's menu on Home
- THEN the file manager opens on the repository's folder, or the folder's path is on the clipboard

#### Scenario: Properties

- WHEN the user chooses Properties in a repository's menu on Home
- THEN Revisions shows the repository, its kind, folder, `origin`, branch, latest commit, default branch, and the work that is not on GitHub

#### Scenario: Remove a copy

- WHEN the user removes a copy in the Revisions folder that has no work missing from GitHub, and confirms
- THEN the confirmation names the folder it deletes and says nothing on GitHub changes, and afterwards the folder is gone and Home no longer lists the repository

#### Scenario: Remove a copy with work not on GitHub

- WHEN the user removes a copy that has uncommitted changes or commits no GitHub branch holds
- THEN the confirmation lists those files and commits as lost, and nothing is deleted if they change before the user confirms

#### Scenario: Unlink a folder

- WHEN the user unlinks a linked folder and confirms
- THEN Home no longer lists the repository, and the folder, its files, and its Git history are unchanged

### Requirement: Uncommitted work before a move

Before a move, Revisions SHALL save pending editor text and SHALL do nothing more if that fails, except that text refused on a snapshot SHALL NOT block a move from it and SHALL stay shown for copying without being saved anywhere. With uncommitted changes, it SHALL show one prompt that names the destination, lists the changed files, shows their diff, and offers Commit, Discard, and Cancel. The prompt SHALL name the commit the changes are measured from by its subject and age, and SHALL leave that out before the first commit and when the commit cannot be read. The list and the diff SHALL scroll by themselves, so that a long diff does not move the description or the buttons out of view. When the diff cannot be loaded, the prompt SHALL say so and SHALL still offer the same choices [21]. It SHALL complete the move only after the chosen commit or confirmed discard succeeds. Commit SHALL require a description and SHALL NOT prefill one. Commit SHALL NOT be offered on a snapshot. During an unfinished merge, Revisions SHALL refuse the move without a prompt. When the commit or discard succeeds and the move fails, Revisions SHALL report both outcomes, stay where it is, and SHALL NOT retry on its own. Any uncommitted change SHALL block a move, including changes Git would carry across [1, Q2, Q7].

#### Scenario: Dirty clone

- WHEN the local clone has uncommitted edits and the collaborator opens a URL for another commit from Home
- THEN Revisions leaves the working tree unchanged and shows the prompt for that clone, with Open this copy as it is still available

#### Scenario: View with uncommitted changes

- WHEN the clone has uncommitted changes and the user chooses View this version
- THEN Revisions lists the changes, offers Commit, Discard, and Cancel, and leaves the checkout unchanged until one of the first two succeeds

#### Scenario: See the changes in the prompt

- WHEN the prompt opens over uncommitted changes
- THEN it shows their diff with the changed words marked, names the commit they are measured from, and keeps the description and the buttons in view however long the diff is

#### Scenario: Changes cannot be loaded

- WHEN the diff and the last commit cannot be loaded for the prompt
- THEN the prompt says so for the diff, leaves out the commit, and still completes the move after a commit or a confirmed discard

#### Scenario: Commit and move

- WHEN the user chooses Commit in the prompt, enters a description, and confirms
- THEN Revisions commits every change on the current branch and then completes the move

#### Scenario: Discard and move

- WHEN the user chooses Discard in the prompt and confirms the diff
- THEN Revisions discards the changes and then completes the move

#### Scenario: Cancel

- WHEN the user chooses Cancel in the prompt
- THEN nothing is committed, discarded, or moved

#### Scenario: Move fails after a commit

- WHEN the commit in the prompt succeeds and the move then fails
- THEN Revisions says that the work was committed and that the move did not happen, with the reason, stays on the current version, and does not retry

#### Scenario: Refused text on a snapshot

- WHEN a snapshot refused a save of the user's text and the user chooses Return
- THEN Revisions returns to the branch, keeps the refused text shown for copying, and saves it nowhere

#### Scenario: Unfinished merge

- WHEN a merge is unfinished and the user attempts a move
- THEN Revisions refuses without a prompt and says to finish or undo the merge first

### Requirement: View an earlier version

A commit selected in the history SHALL offer View this version, which puts the clone on that commit as a snapshot, so the editor shows the files as they were and a build compiles that version. The editor SHALL be read-only on a snapshot and the server SHALL refuse saves there, whether the snapshot came from the history or from a commit URL. On a snapshot, the header text that names the branch SHALL read "Read-only: earlier version" and SHALL open a dialog that names the version by its date and subject, explains in plain language why it cannot be changed, and offers Return to the branch most recently left (or the default branch when there is none), Start a branch here, and Close. Start a branch here SHALL ask for the branch name. No full-width banner SHALL be shown. A file that is read-only because it is not UTF-8 SHALL show its own reason beside its name, without offering a branch. A branch SHALL stay editable whatever its age and whether a pull advanced it. A PDF built from another version SHALL be marked out of date. Revisions SHALL NOT restore an earlier version onto a branch or rewrite history [1, Q3, Q4, Q15; 3].

#### Scenario: View an earlier version

- WHEN the user selects an earlier commit in the history and chooses View this version
- THEN the editor shows the files as they were at that commit, refuses edits, and the header reads Read-only: earlier version

#### Scenario: Read-only reason

- WHEN the user clicks Read-only: earlier version in the header
- THEN a dialog names the version by date and subject, explains why it cannot be changed, and offers Return to the branch and Start a branch here

#### Scenario: Back to the branch

- WHEN the user chooses Return to the branch in that dialog
- THEN the clone is on that branch again and the editor accepts edits

#### Scenario: Branch from an earlier version

- WHEN the user chooses Start a branch here and names the branch
- THEN a new branch starts at that commit and the editor accepts edits

#### Scenario: Branch age does not lock editing

- WHEN the user opens an old branch, or Get latest advances the current branch
- THEN the editor stays editable

#### Scenario: Encoding read-only reason

- WHEN a file is not valid UTF-8
- THEN its read-only label explains the encoding and does not offer a branch

#### Scenario: PDF from another version

- WHEN the PDF was built from one version and the user moves to another
- THEN the PDF view shows the out-of-date warning

### Requirement: Switch to a branch from the history

A commit selected in the history that is the latest commit of a branch other than the current one SHALL offer Switch to `<branch>` for each such branch, before View this version. A branch only on GitHub SHALL be offered, and switching to it SHALL create a local branch that tracks it, as Branch… does. A GitHub branch whose copy on this computer is at another commit SHALL NOT be offered there, because switching to it would not reach the selected commit. On a snapshot at such a commit, the Read-only: earlier version dialog SHALL offer the same, leaving out the branch that Return names. Switching SHALL be a move. Branch… SHALL keep offering every branch [17].

#### Scenario: Switch from the history

- WHEN the user on `main` selects the commit at the tip of `notes` and chooses Switch to notes
- THEN the clone is on `notes`, the header names it, and the editor accepts edits

#### Scenario: Only a branch's latest commit offers a switch

- WHEN the user selects a commit that is no branch's latest commit
- THEN the commit offers View this version and no Switch

#### Scenario: Switch from a snapshot

- WHEN the user has viewed the commit at the tip of `notes` with View this version and chooses Switch to notes in the Read-only: earlier version dialog
- THEN the clone is on `notes` and the editor accepts edits

#### Scenario: Switch to a branch only on GitHub

- WHEN the user selects the tip of a branch that exists only on GitHub and chooses Switch to that branch
- THEN Revisions creates a local branch that tracks it, switches to it, and the editor accepts edits

### Requirement: Get latest

Get latest SHALL fetch and then merge the current branch's GitHub branch. It is a move, so uncommitted changes SHALL bring up the move prompt, and the server SHALL refuse to merge while any uncommitted change exists. When Git reports a conflict, Revisions SHALL merge each conflicted text file again word by word, as Combining changes describes, SHALL stop before the merge commit even when every passage combines, and SHALL open the Combine changes window. It SHALL stop on every figure that both sides changed, even where Git would merge the two. Undo this merge SHALL restore the copy as it was before Get latest, except that a whole file changed on disk during the merge SHALL stay as an uncommitted change [1, Q7; 12, Q1; 19, Q7, Q8].

#### Scenario: Get latest with uncommitted changes

- WHEN the user has uncommitted changes in a file the incoming commits do not touch and chooses Get latest
- THEN Revisions shows the move prompt and merges only after a commit or confirmed discard

#### Scenario: Conflict

- WHEN Get latest finds that the user's commits and the incoming commits change the same words
- THEN Revisions opens Combine changes with that passage needing a choice, accepts a commit only once no conflict block is left, and offers Undo this merge

#### Scenario: Edits to different words combine

- WHEN the user and a co-author change different words of one paragraph kept on one line, and the user chooses Get latest
- THEN the file holds both edits without markers, the merge waits for a commit, and Combine changes shows the paragraph as combined

#### Scenario: Comment resolved on one side

- WHEN the user replied to a comment on a passage of several words, a co-author resolved that comment, and the user chooses Get latest
- THEN the passage needs a choice, Mine holds the whole comment with the reply and its closing brace, GitHub's holds the text without the comment, and both hold the edits made elsewhere in the passage

#### Scenario: Edits to a figure that Git would blend

- WHEN the user and a co-author change different lines of one SVG and the user chooses Get latest
- THEN the merge stops, the copy holds the user's version unmixed, and the figure needs a choice

#### Scenario: Branch removed on GitHub

- WHEN the collaborator's branch was deleted on GitHub, for example after its pull request was closed, and they choose Get latest
- THEN Revisions leaves the working tree unchanged, says in plain language that the branch was removed from GitHub, and offers Send to put it back

### Requirement: Combine changes

During an unfinished merge from Get latest or Merge…, Revisions SHALL offer the Combine changes window, and SHALL open it when either stops on a conflict. It SHALL show one card per passage both sides changed and one per whole file, name the authors of the incoming commits or, after Merge…, the branch they come from, and count the passages and files that need a choice. Above the cards it SHALL show the merge's description with Edit, which SHALL become Save, and SHALL offer Commit and, after Get latest only, Save mine on a new branch, use GitHub's…. After Merge…, the conflict markers and the options Mine and GitHub's SHALL use the two branch names instead. Each passage's card SHALL offer its versions as one set of options, with the option for the text the file holds selected: Auto-merged, Mine, and GitHub's on an auto-merged card, and Unresolved, Mine, GitHub's, and Both on a card that needs a choice, with Auto-merged or Unresolved selected at first. A card that needs a choice SHALL show Git's conflict block in an editable box with plain instructions, and SHALL count as resolved once its box holds no marker line. Once the box is edited, the card SHALL offer Your edit, which SHALL bring back the last text typed. Every passage's card SHALL offer Edit in the editor, which SHALL leave the merge unfinished. Each choice and edit SHALL be saved to the file with the editor's protection against stale writes. A whole file's card SHALL show both sides' versions, or that a side deleted the file, with who changed each and when, SHALL start with nothing chosen, SHALL choose a version on a click anywhere on it, and SHALL offer Download on each version and a magnifying glass on each picture, neither of which chooses. Choosing SHALL put exactly that side's bytes in the copy and in the merge commit, or remove the file, and SHALL survive a reload of the page. Revisions SHALL NOT write to a whole file that changed on disk during the merge, and the card SHALL say that the file changed. Commit SHALL finish the merge, SHALL be disabled while a passage or file needs a choice, SHALL be refused by the server until then wherever it is chosen, and once none does SHALL be highlighted under a line saying that everything is resolved. Closing the window in any other way SHALL undo the merge, SHALL ask first when any passage holds text other than what the merge wrote or any file has a version chosen, and SHALL be the window's only way to undo it [12, Q2, Q5; 14; 15, Q4, Q5; 19].

#### Scenario: Choose GitHub's

- WHEN the user chooses GitHub's on a passage that needs a choice
- THEN GitHub's is selected, the box and the file hold GitHub's version of the passage, including the user's edits in it that did not overlap, and the count of passages that need a choice drops by one

#### Scenario: Choose both

- WHEN the user chooses Both on a passage that needs a choice
- THEN the box and the file hold the user's version followed by GitHub's

#### Scenario: Resolve in the card

- WHEN the user edits the box to keep the text they want and deletes the three marker lines
- THEN Your edit is selected, the passage counts as resolved, and the file holds the box's text

#### Scenario: Back to your edit

- WHEN the user has edited the box, chooses GitHub's, and then chooses Your edit
- THEN the box and the file hold the text the user typed

#### Scenario: Back to unresolved

- WHEN the user has chosen Mine and then chooses Unresolved
- THEN the box and the file hold the conflict block again and the passage needs a choice

#### Scenario: Change an auto-merged passage

- WHEN the user chooses Mine on an auto-merged passage
- THEN the file holds the user's version of that passage, and choosing Auto-merged puts the combined text back

#### Scenario: Edit in the editor

- WHEN the user chooses Edit in the editor on a card
- THEN the window closes, the merge stays unfinished, the cursor is on that passage in Source, and the merge banner counts the passages that need a choice and reopens the window

#### Scenario: Finish in the window

- WHEN no passage needs a choice
- THEN the window says that everything is resolved, Commit at its top is enabled and highlighted, and choosing it commits the merge with the user's commit and GitHub's as parents, after which the merge banner goes away

#### Scenario: Close the window

- WHEN Get latest has opened Combine changes and the user closes it without choosing anything
- THEN the merge is undone and the copy is as it was before Get latest

#### Scenario: Close after a choice

- WHEN the user has chosen GitHub's on a passage and closes the window
- THEN Revisions asks before undoing the merge; Cancel keeps the window open with the choice in place, and confirming undoes the merge

#### Scenario: Edit the description

- WHEN no passage needs a choice and the user chooses Edit at the top of Combine changes, changes the description, chooses Save, and then chooses Commit
- THEN the merge commit has the changed description

#### Scenario: Both sides changed a figure

- WHEN Get latest finds that the user and a co-author both changed a figure and changed the same words elsewhere
- THEN Combine changes counts one passage and one file that need a choice, the figure's card shows both versions with who changed each and nothing chosen, and once GitHub's is chosen the copy and the merge commit hold GitHub's figure byte for byte

#### Scenario: Choose by clicking a version

- WHEN the user moves the pointer over GitHub's picture on a figure's card, chooses the magnifying glass, closes the enlarged figure, and then clicks the picture itself
- THEN the magnifying glass shows only while the pointer is over the picture, enlarging chooses nothing, and the click on the picture chooses GitHub's

#### Scenario: One side deleted a file

- WHEN the user deleted a file that a co-author changed and chooses Get latest
- THEN the card says that the user deleted it and the co-author changed it, the changed version is in the copy until a choice, Keep the file keeps it, and Delete the file removes it from the copy and the merge commit

#### Scenario: A text file that is not UTF-8

- WHEN both sides changed a Latin-1 `.tex` file
- THEN its card shows both texts with their accents, warns that one version drops every change the other side made to the file, and suggests UTF-8

#### Scenario: A file Revisions cannot show

- WHEN both sides changed an `.eps` figure
- THEN its card gives the type and size of each version, says that Revisions can't show it, and offers the same choice

#### Scenario: Download a version

- WHEN the user chooses Download on the other side's version of a file
- THEN the browser saves exactly that side's bytes, under the file's name with the side added

#### Scenario: Commit without a choice

- WHEN a figure has no version chosen and the user commits from the commit form in Changes & history
- THEN the server refuses, names the file, and the message points to Combine changes; no commit is made

#### Scenario: Choices after a reload

- WHEN the user has chosen versions of some files and reloads the page
- THEN Combine changes shows those choices and counts only what still needs one

#### Scenario: Close after choosing a file

- WHEN the user has chosen a version of a file and closes the window
- THEN Revisions asks before undoing the merge, as after a choice in a passage

#### Scenario: A file changed during the merge

- WHEN a script writes a conflicted figure again during the merge, and the user chooses GitHub's and commits
- THEN the card says that the file changed, the merge commit holds GitHub's version, and the script's version is still on disk as an uncommitted change; undoing the merge keeps it too

### Requirement: Save mine on a new branch

While a merge from Get latest is unfinished, Revisions SHALL offer Save mine on a new branch, use GitHub's… in the merge banner and at the top of Combine changes. Its dialog SHALL say that the user's commits GitHub lacks are kept on a new branch on this computer, that choices made in the merge are dropped, and that nothing is sent, and SHALL ask for the branch name, suggesting `my-changes-<YYYY-MM-DD>` with `-2`, `-3`, and so on when that name exists here or on GitHub. After confirmation Revisions SHALL undo the merge, create the branch at the current commit, and move the current branch to its GitHub branch, staying on it. It SHALL NOT lose any file or change that is not part of the merge, SHALL NOT send anything, and SHALL NOT change GitHub. When a step fails, it SHALL report which steps were done and SHALL NOT retry on its own [12, Q3, Q5].

#### Scenario: Save mine on a new branch

- WHEN Get latest stops on a conflict and the user chooses Save mine on a new branch, use GitHub's… and confirms the suggested name
- THEN the merge is over, the current branch and the files match GitHub's version, the user's commits are on the new branch on this computer, and nothing on GitHub changed

#### Scenario: Suggested name taken

- WHEN a branch named `my-changes-<today>` already exists and the user chooses Save mine on a new branch, use GitHub's…
- THEN the dialog suggests `my-changes-<today>-2`

#### Scenario: A figure changed during the merge

- WHEN a script wrote a conflicted figure again during the merge and the user confirms Save mine on a new branch, use GitHub's…
- THEN Revisions names the figure and changes nothing, so the user can keep it elsewhere or undo the merge first

### Requirement: Merge branches

Revisions SHALL offer Merge… in Changes & history, except on a snapshot and during an unfinished merge. Its window SHALL let the user choose between merging another branch into the current one and merging the current one into another, and SHALL let them pick the other branch, on this computer or on GitHub, by clicking its row on the history graph, condensed to the commits that the chosen direction could move, with branch tips and split points always shown. When merging into the current branch, it SHALL also let them pick an earlier commit that the current branch lacks, to merge the other branch only up to it. Once a branch or commit is picked, the window SHALL preview the outcome without changing any file, branch, or index: nothing to merge, a move forward with no merge commit, or the files that change, each with its result and its diff, counting the passages that combine and those that need a choice, and naming every whole file that needs a choice. It SHALL say when the merge switches to another branch, and when GitHub has commits on the target that this computer lacks. The window SHALL NOT show a description. The merge's description SHALL be "Merge `<source>` into `<target>`", editable only in Combine changes. Merge SHALL be a move. A merge into another branch SHALL switch to it first and stay on it. A merge that Git completes SHALL be committed at once with the description, and a conflict SHALL open Combine changes with the sides named by their branches. Revisions SHALL merge nothing when either branch moved after the preview, except the branch that holds a picked earlier commit, and SHALL NOT send anything [15; 17].

#### Scenario: Merge a branch into this one

- WHEN the user on `main` opens Merge…, picks `notes`, whose commits change a file that `main`'s do not, and chooses Merge
- THEN the preview listed that file as changing cleanly, the merge is committed with the description "Merge notes into main", the user is still on `main`, and nothing was sent

#### Scenario: Merge this branch into another

- WHEN the user on `notes` chooses Merge notes into another branch, picks `main`, and chooses Merge
- THEN the preview said "You'll be switched to main", and the user is on `main` with the merge committed there

#### Scenario: Preview a conflict

- WHEN the user picks a branch whose commits change the same words as the current branch's in one passage, and different words in another passage
- THEN the preview says that one passage combines automatically and one needs a choice, lists the file with those counts, shows its diff on a click, and no file, branch, or index has changed

#### Scenario: Preview a file that needs a choice

- WHEN the user picks a branch that changed a figure the current branch also changed, and changed a file that the current branch deleted
- THEN the preview counts two files that need a choice and lists both as needing one, and no file, branch, or index has changed

#### Scenario: Merge with a conflict

- WHEN the user chooses Merge after a preview that counted a passage needing a choice
- THEN Combine changes opens with the description "Merge `<other branch>` into `<current branch>`", the passage's conflict block marked `<<<<<<< <current branch>` and `>>>>>>> <other branch>`, options named by the two branches, and no Save mine on a new branch

#### Scenario: Undo a merge into another branch

- WHEN a merge into another branch stopped on a conflict and the user closes Combine changes, confirming if asked
- THEN the merge is undone and the user stays on the target branch

#### Scenario: Nothing to merge

- WHEN the user picks a branch whose commits the target already has
- THEN the preview says there is nothing to merge and Merge is disabled

#### Scenario: Move forward only

- WHEN the target has no commit that the picked source lacks
- THEN the preview says the target moves forward with no merge commit, and Merge moves it there without one

#### Scenario: Condensed graph

- WHEN the user opens Merge… on `main`, which has earlier commits that every branch has
- THEN those commits show as one "N earlier commits" row, while `main`'s tip, every branch tip, and every split point still show

#### Scenario: Merge into a branch only on GitHub

- WHEN the user merges the current branch into a branch that exists only on GitHub
- THEN Revisions creates a local branch that tracks it, switches to it, and merges there, sending nothing

#### Scenario: Merge with uncommitted changes

- WHEN the user has uncommitted changes and chooses Merge
- THEN Revisions shows the move prompt and merges only after a commit or a confirmed discard

#### Scenario: Target behind GitHub

- WHEN GitHub has commits on the target that this computer lacks
- THEN the preview says to use Get latest on the target before sending

#### Scenario: Changed since the preview

- WHEN either branch moves after the preview and the user chooses Merge
- THEN Revisions merges nothing, says that a branch changed, and shows the new preview

#### Scenario: Pick a branch by its row

- WHEN the user clicks the row at the tip of `notes` away from its chip
- THEN `notes` is picked and the preview shows

#### Scenario: Merge up to an earlier commit

- WHEN the user on `main` picks the older of the two commits that `notes` has and `main` lacks, and chooses Merge
- THEN only that commit's changes are merged, the merge commit's description is "Merge notes up to `<its short hash>` into main", and `notes` is unchanged

#### Scenario: Edit the description of a merge between branches

- WHEN a merge between branches stops on a conflict, and the user chooses Edit at the top of Combine changes, changes the description, chooses Save, resolves the passage, and chooses Commit
- THEN the Merge window showed no description, and the merge commit has the changed description

### Requirement: Check GitHub for changes

While signed in, Revisions SHALL fetch from GitHub when a project opens, when Changes & history opens, when the page regains focus, and every 5 minutes while a project is open, skipping a check while another Git operation runs. A check SHALL NOT change the working copy or the current branch. Changes & history SHALL show the number of commits waiting for the current branch and when GitHub was last reached. When a check cannot reach GitHub, the panel SHALL say so with the time of the last successful check. A failed check SHALL NOT block editing, committing, or building [1, Q12, Q13].

#### Scenario: Check on opening

- WHEN a co-author pushed to the current branch since the collaborator last opened the project, and the collaborator opens it
- THEN Changes & history shows the waiting commits without the collaborator pressing anything

#### Scenario: Periodic check

- WHEN a co-author pushes to the current branch while the project is open
- THEN the waiting commits appear in Changes & history within 5 minutes

#### Scenario: Check on returning to the page

- WHEN a co-author pushes to the current branch while the collaborator is in another window, and the collaborator returns to Revisions
- THEN the top bar counts the waiting commit without waiting for the 5-minute check

#### Scenario: GitHub unreachable

- WHEN a check cannot reach GitHub
- THEN Changes & history says that GitHub has not been reached since the last successful check, and editing, committing, and building continue

### Requirement: Where the work stands

With Changes & history closed, the top bar SHALL signal uncommitted changes, unsent commits, commits waiting on GitHub, and a check that could not reach GitHub. The count on Send SHALL be the number of unsent commits [1, Q9]. The top bar SHALL have two rows: where you are (the project, its branch or snapshot, and the main document) above what you do (the files, the panes in the middle of the bar, Changes & history, and the build) [1, Q17]. Nothing SHALL cover the panes at any width. When Changes & history and the build, or a build in progress, need more than their half of the bar, the panes SHALL move toward the files only as far as that needs, after the chip has shortened. When they cannot share a row with the files and the panes, they SHALL take a third row beneath them, and the panes SHALL return to the middle [18]. A chip beside Changes & history SHALL read "Not committed" while there are uncommitted changes, followed by " · " and the counts that apply: "↑N" for N unsent commits and "↓M" for M commits on the current branch's GitHub branch that the branch lacks, as of the last fetch, side by side, as in "Not committed · ↑2 ↓3". ↓ SHALL NOT appear on a snapshot, on a branch never sent, or on a branch removed from GitHub. While the last check could not reach GitHub, the chip SHALL end with a crossed-out cloud, shown even when no other part applies, until a check, Get latest, or Send reaches GitHub. Signed out, the chip SHALL show neither ↓ nor the cloud. The chip's tooltip and the accessible name of Changes & history SHALL say the same in words, including when GitHub was last reached [1, Q17; 8, Q6–Q7].

#### Scenario: Uncommitted changes

- WHEN the user edits a file and the edit is saved
- THEN the top bar signals uncommitted changes

#### Scenario: Unsent commits

- WHEN the user commits on a branch that has never been sent
- THEN the top bar signals unsent commits with their number, and the signal clears after Send

#### Scenario: Commits waiting on GitHub

- WHEN a co-author pushes to the current branch and Revisions next checks GitHub
- THEN the top bar shows ↓1 without Changes & history being opened, and the signal clears after Get latest

#### Scenario: GitHub unreachable on the top bar

- WHEN a check cannot reach GitHub
- THEN the chip shows a crossed-out cloud and says when GitHub was last reached, and the cloud clears once a check reaches GitHub

#### Scenario: Narrow window

- WHEN the window narrows to half a laptop screen or a phone's width, with or without a build in progress
- THEN nothing covers the panes, which stay in the middle of the bar until what you do needs the room, and Changes & history and the build take a third row only when they cannot fit beside the panes

### Requirement: Send and open a pull request

Revisions SHALL push the current branch on Send. Pull request… SHALL send the current branch when needed and open the pull request in one action. On the base branch it SHALL ask for a new branch name, create that branch at the current commit with any uncommitted changes, move the local base branch back to its GitHub branch, send the new branch, and open the pull request, stating that uncommitted changes are not part of it. It SHALL refuse before any step when there is nothing to propose, during an unfinished merge, or without push permission. When a step fails, it SHALL report which steps were done and SHALL NOT retry on its own. Send and Force-push… SHALL also refuse during an unfinished merge and say to finish or undo the merge first, because the branch is then still where it was before Get latest: GitHub would reject it, and forcing it would erase the commits the merge is taking in [11]. A collaborator without push permission SHALL see, when the project opens and beside the commit box, that sharing needs write access the author grants on GitHub [1, Q10, Q11].

#### Scenario: Open a pull request

- WHEN a collaborator with push access commits on their own branch and chooses Pull request… without sending first
- THEN Revisions sends the branch, creates the pull request on GitHub, and shows it in the commit graph

#### Scenario: Pull request from the shared branch

- WHEN a collaborator has unsent commits on the base branch and chooses Pull request…
- THEN Revisions asks for a branch name, moves the unsent commits to that branch, leaves the base branch matching GitHub, sends the new branch, and opens the pull request

#### Scenario: Send during a merge

- WHEN Get latest stopped on a conflict and the user chooses Send or Force-push…
- THEN Revisions sends nothing, says to finish or undo the merge first, and offers neither Get latest nor Force-push… as the way out

#### Scenario: Nothing to propose

- WHEN the current branch has no commits missing from the base's GitHub branch and the user chooses Pull request…
- THEN Revisions changes nothing and says there is nothing to propose yet

#### Scenario: Pull request step fails

- WHEN the new branch is created but sending it fails
- THEN Revisions says that the branch was created and the base moved, that nothing was sent, and why, and does not retry

#### Scenario: No write access

- WHEN a signed-in collaborator without push permission opens a project
- THEN Revisions explains that sharing needs write access the author grants on GitHub, and repeats it beside the commit box

### Requirement: Delete a local branch

Revisions SHALL offer deletion of any local branch except the current one, after one confirmation. The confirmation SHALL list the commits on that branch that no other local branch, remote-tracking branch, or pull-request reference holds, or say that every commit is kept elsewhere. Confirmation SHALL be refused when the branch or that list changed since the preview. Deletion SHALL NOT change GitHub [1, Q5].

#### Scenario: Delete a branch with unique commits

- WHEN the user previews deletion of a local branch holding commits found nowhere else, and confirms
- THEN the preview lists those commits, and Revisions deletes only the local branch

#### Scenario: Delete a squash-merged branch

- WHEN the user previews deletion of a branch whose pull request was squash-merged
- THEN the preview says that every commit is kept on GitHub

#### Scenario: Changed deletion preview

- WHEN the branch gains a commit after the preview and the user confirms
- THEN Revisions deletes nothing and shows a fresh preview

### Requirement: Tidy finished branches

After a check, Revisions SHALL list each finished branch in Changes & history with an explanation that everything on it is kept on GitHub, naming the pull request that holds it when there is one, and a button that removes it. Removal SHALL require that click every time and SHALL NOT change GitHub. When the finished branch is the current one, removal SHALL switch to the default branch first. A branch with an unsent commit, or with uncommitted changes while current, SHALL NOT be listed [1, Q5, Q6].

#### Scenario: Finished after a squash merge

- WHEN the author squash-merges the collaborator's pull request and deletes its branch on GitHub, and Revisions next checks GitHub
- THEN Changes & history lists the branch as finished and kept in that pull request, and removes the local branch only when the collaborator clicks

#### Scenario: Unsent work keeps a branch

- WHEN a branch removed from GitHub holds one commit that was never sent
- THEN Revisions does not list it as finished

#### Scenario: Finished current branch

- WHEN the collaborator removes the finished branch they are on
- THEN Revisions switches to the default branch and then deletes the finished branch

### Requirement: Saves around Git operations

A save SHALL wait while a Git operation that changes the working copy or HEAD runs, and each such operation SHALL check for uncommitted changes while saves wait. A save SHALL NOT wait on a network operation. Leaving a project SHALL save pending text first. A dialog SHALL NOT close on Escape while its action runs. Text saved by another window after a branch switch MAY land on the new branch as a visible uncommitted change [1, Q14].

#### Scenario: Discard while another window types

- WHEN one window confirms Discard while another window's save arrives
- THEN either nothing is discarded and the preview is refreshed, or the save is rejected as stale with its text shown; the text is never lost silently

#### Scenario: Save during View this version

- WHEN a save arrives while View this version runs
- THEN the save lands before the move, which then shows the move prompt, or it is refused on the snapshot with its text kept; nothing is written into the snapshot

#### Scenario: Leave with pending text

- WHEN the user goes to Home less than a second after typing
- THEN the text is saved on the version where it was typed before Home appears

#### Scenario: Escape while working

- WHEN the user presses Escape while a dialog's switch is running
- THEN the dialog stays open until the switch finishes

#### Scenario: Save during a slow fetch

- WHEN a fetch is waiting on GitHub and the editor saves
- THEN the save completes without waiting for the fetch

### Requirement: Git operations

Revisions SHALL offer viewing changes and diffs, commit, Get latest, Send, create or switch branch, View this version, open a pull request, force-push, discard changes, and delete a local branch, each within the collaborator's GitHub permissions. It SHALL present history as a GitKraken-style commit graph [2, Q28]. Commit SHALL include every change.

#### Scenario: Commit

- WHEN the user enters a description and commits
- THEN every change is in the commit and the top bar signals an unsent commit

### Requirement: Review changes before committing

Changes & history SHALL offer Commit… to the right of Get latest. It SHALL open a window of about tablet width and most of the screen's height that holds the changed files, their diff, the description, Commit, and Discard changes…. Commit… SHALL be disabled when nothing has changed, and on a snapshot, where its tooltip says to create a branch first. The description SHALL be the one in the commit form below the graph, prefilled during a merge as there, so it survives closing the window. After a commit the window SHALL close and the panel SHALL report as after any commit. The detail pane below the graph SHALL offer a button that opens the same window for the uncommitted changes, or, for an earlier commit, a window with that commit's diff, read-only. In a diff of uncommitted changes, choosing a line or a hunk's line heading SHALL close the window and put the editor's cursor on that line, showing the editor when it is hidden; a removed line leads to where it was. A diff of an earlier commit SHALL NOT offer that, because the file may have changed since [8, Q1–Q4].

#### Scenario: Commit opens the review

- WHEN the user has uncommitted changes and chooses Commit…
- THEN a window shows the changed files, their diff, and the description, and committing from it commits every change and closes the window

#### Scenario: Jump to a changed line

- WHEN the user types a description in the window and then chooses a changed line in its diff
- THEN the window closes, the editor shows that file with the cursor on that line, and Commit… opens the window again with the description kept

#### Scenario: An earlier commit's changes

- WHEN the user selects an earlier commit in the history and opens it in the larger window
- THEN the window shows that commit's diff, read-only, with no description and no jump to the editor

#### Scenario: Nothing to commit

- WHEN nothing has changed since the last commit
- THEN Commit… is disabled

### Requirement: Show changed words

Every diff SHALL show a changed line as the removed line followed by the added line, and SHALL mark within them the words removed and the words added. A run of removed lines followed by a run of added lines SHALL be compared as a whole, so that a split, joined, or rewrapped paragraph lines up. A word is a run of letters and digits, a LaTeX command, or one other character other than a space. A line that keeps less than half of its words SHALL NOT be marked [9, Q1].

#### Scenario: A one-word edit

- WHEN the user changes one word in a paragraph and views the diff
- THEN the removed line marks only the old word and the added line marks only the new one

### Requirement: Destructive-operation confirmation

Force-push SHALL list the remote commits it will erase and SHALL use `--force-with-lease`. Discard SHALL show the diff it will remove. Each SHALL require one explicit confirmation [2, Q29].

#### Scenario: Force-push

- WHEN the user chooses force-push
- THEN Revisions lists the remote commits that will be erased and pushes with `--force-with-lease` only after confirmation

#### Scenario: Discard

- WHEN the user chooses discard
- THEN Revisions shows the diff to be removed and discards it only after confirmation

## Alternatives considered

**Native Git stashes.** Built in an earlier attempt and rejected. `git stash drop` deletes by list position, which another Git process can shift between validation and deletion, and stashes are a second store of work outside the history [1, Q1].

**Saved work under custom references.** Would allow safe deletion, but Revisions would own capture, restore, cleanup, and interoperability with other Git tools. Rejected with stashes [1, Q1].

**Refusing to move over uncommitted work.** The released behaviour, chosen first [2, Q27]. Replaced by the move prompt so that the user completes the intended action in one sweep [1, Q2].

**Merging over uncommitted changes on Get latest.** Git allows it when the incoming commits touch other files. Rejected because it is a second rule beside the move rule, and Git's manual warns that it may leave a state that is hard to back out of after a conflict [1, Q7; 5].

**An editable snapshot, with a branch named at commit time.** Ordinary Git supports it, and most read-only states would disappear. Rejected because someone can edit an old version believing it is current, and the move prompt would need a second form [1, Q3].

**Reading history without a checkout.** The working copy would stay put while an earlier version is shown, so viewing would never need the prompt. Deferred: it needs the server to serve and build a second file tree, and with commit-only the rule stays simple [1, Q1].

**More exits from a snapshot.** "Edit from this version" in the history, and a chooser among branches at that commit. Dropped to keep the snapshot dialog to two exits [1, Q4]. In the Merge… walkthroughs the owner viewed branches read-only from the history and found no way into editing them, because switching was only under Branch…. Switch to `<branch>` was then added for a branch's latest commit only, where switching shows the same files that were being viewed. An earlier commit is still edited only through Start a branch here [17].

**Deleting only branches whose commits exist elsewhere.** Safe by construction, but after a squash merge Git sees the commits nowhere else, so finished branches could not be deleted [1, Q5].

**Removing finished branches automatically.** Rejected. Removal always takes a click [1, Q6].

**Full Forgejo support.** Sign-in, sending, receiving, and pull requests against a self-hosted Forgejo server, as a second host behind the host seam. Deferred: the server and the UI assume one host and one account, the owner's Forgejo offers no device flow, and a server reachable only on a private network cannot serve a collaborator opening a shared link, so local-only linking covers the need [10].

**A local-only project that sends and receives with the user's own Git credentials.** Would give Send and Get latest without sign-in, but every network command now uses only the signed-in account's token. Not taken up; the author pushes and pulls with Git [10].

**A local-only project's identity from its `origin`.** Reads `<host>/<owner>/<name>` from a URL on any host. Rejected because a repository with no `origin`, or with a path as its `origin`, would need a second rule [10, Q4].

**Hiding the remote entirely in a local-only project.** No ↑ and no `origin` branches. Rejected because the author would lose the reminder that commits are not pushed [10, Q3].

**Searching the home folder for manuscripts, or a folder browser in the page.** Both work alike on every platform without extra programs. The search can be slow, misses deeper folders, and can set off macOS's permission prompts; the browser means building a file dialog. The system's own dialog was chosen [10, Q1].

**Editing Git's markers in the raw editor only.** The released way. Rejected after the first real conflict: the collaborator never reached the markers, and a paragraph kept on one line conflicted whole over a one-word difference [11].

**Finishing a merge that the word merge resolved, as Git finishes a clean merge.** Rejected so that edits combined inside a sentence are read before they are committed, while Undo this merge still works [12, Q1].

**Buttons above each conflict in the editor.** Rejected because the markers stay in view, and Rich text would need its own version [12, Q2].

**Choices in the window with hand edits in the editor.** Replaced by editing inside the card, so that nobody is returned to the editor with conflicts left unexplained [12, Q5].

**Separate Keep buttons on each card, and a window that stays open when closed.** Built first. Rejected after the sandbox walkthroughs: it was unclear that Commit came next, Use GitHub's version… went unnoticed at the bottom of the window, a choice replaced what had been typed in the box, and closing left the merge waiting. The owner expects collaborators to commit the merge whenever the window offers no plain way to keep their own version aside [14].

**Sending the set-aside commits, or opening a pull request from them.** Rejected: nothing reaches GitHub unless the collaborator sends it, and Pull request… from the set-aside branch does that in one step [12, Q3].

**Bringing set-aside commits back through a pull request.** The only way before Merge…. GitHub reports the same conflict as Get latest did and resolves it in its own marker editor [15].

**A simplified branch map in the Merge window.** Each branch on one line, with where it split off and its tip. It reads more easily for someone new to Git, but it is a second drawing of the history beside the graph. The condensed graph was chosen [15, Q1].

**Returning to the starting branch after merging into another, or merging into another without switching when nothing conflicts.** The first still leaves the collaborator on the target during a conflict. The second makes where they end up depend on whether the merge conflicted [15, Q2].

**A preview with counts only, or with read-only Combine changes cards.** Counts hide the other differences, and cards repeat the window that opens next [15, Q3].

**"This branch" and "Incoming" as the side names in a merge between branches.** Short and always fitting, but the collaborator has to remember which branch is which [15, Q4].

**Undo this merge beside ✕ in Combine changes.** Built with the window and dropped, because both undo the merge [15].

**An editable description in the Merge window.** Built with Merge… and dropped, because Combine changes repeats it and a merge that Git completes needs no other description than the branches' names [17].

**Picking a commit in both directions.** Merging the current branch into another only up to one of its commits needs a second pick, of the target, in the same window. Left out until someone asks for it [17].

**A checkout identity on every save.** Built in the earlier attempt to stop a late save from crossing a switch. Dropped to keep the save contract. A stress test then found the cases that the save ordering in this spec closes [1, Q8, Q14].

**Pausing typing while a switch runs.** Would help only slow switches in one window, and none of the cases the stress test found at normal speed [1, Q14].

**Keeping the collaborator's version of a figure until they choose otherwise.** A card that starts on Mine, or shows a notice only. Rejected: it is what the merge did before, and a co-author's figure was dropped by anyone who committed without looking [19, Q1].

**One version at a time, with a switch between them.** Gives each picture the full width. Rejected because two versions side by side show the difference at a glance, and either can be enlarged [19, Q3].

**Small options under the two versions, and a click on a picture to enlarge it.** Built first, as on a passage's card. Replaced after the owner's walkthrough: with the versions side by side, each looks like the thing to click. A lasting Enlarge button was passed over for the magnifying glass, which stays out of the way until it is needed [20].

**Naming the options after the sides when one deleted the file.** Mine and GitHub's would not say which of them deletes it, so the options say what happens to the file [19, Q4].

**Both, for a whole file.** Would keep the second version under another name. Rejected because Revisions would have to invent the name and the manuscript would not use the file; Download covers it [19, Q6].

**A third option for a file changed during the merge.** Its version would be offered beside the two sides', from a copy Revisions stored, and an earlier form asked before writing over the file. Rejected as overhead: leaving the file alone loses nothing and needs no copy [19, Q7].

**A figure as a conflict only when Git stops.** Git merges two edits to different lines of an SVG or a PDF without a word, which gives a figure nobody made or a broken file [19, Q8].

**A fork path for collaborators without write access.** Deferred until needed. Sharing requires write access, which the author grants on GitHub [1, Q10].

**GitHub's side only inside the panel.** Chosen first, because the top bar has little room [1, Q13]. Reversed so that waiting commits show without opening the panel; arrows keep the chip as short as the words it replaced [8, Q6].

**A changed paragraph as one line, like tracked changes.** Removed words struck through and added words beside them, in half the height. Rejected because it suits prose but not the preamble or other code, and telling them apart is hard [9, Q1].

**Dimming a count that may be out of date.** Rejected in favour of a crossed-out cloud, so that a failed check is shown rather than only implied [8, Q7].

**A phrase on the Changes & history button, or a compact mark with a count.** The phrase replaced the button's label ("Changes not committed", then "2 commits not sent"); the mark kept the label and added a dot and an unsent count. Both were built and compared in the running app beside the chip, and rejected for the chip [1, Q17].

**A full-width banner or a strip above the editor on a snapshot.** Replaced by the header indicator, which adds nothing to the top bar [1, Q15].

**The panes midway between the files and Changes & history.** Rejected because the panes would move whenever the chip appears or a build starts, even in a wide window [18].

**A third row below a fixed width, a row that scrolls sideways, or icons on a phone.** A third row below 800px would keep the panes still while a build runs, but would add a row at half a laptop screen; a scrolling row starts with Build PDF off the screen; icons need a redesign. Rejected for a third row only when what you do cannot fit [18].

## Prior art

**Git** refuses `git branch -d` for a branch it judges unmerged, by reachability. After a squash merge it judges a taken-in branch unmerged, which is the gap the pull-request references close here.

**`git merge-file`** merges three versions of one file by line. Given the versions one word per line, it merges by word [13].

**`git merge-tree --write-tree`** merges two commits without touching the working tree or the index, and names the conflicted files [16]. The Merge window's preview is built on it.

**VS Code** offers Accept Current Change, Accept Incoming Change, and Accept Both Changes above each conflict in its editor, the choices the cards here offer as Mine, GitHub's, and Both.

**The earlier attempt** [1] contributed the compact read-only indicator, the reason dialog, and confirmed branch deletion, all carried forward in reduced form.

## Unresolved questions

- Whether the folder dialog opens in front of the browser on macOS and Windows is unchecked. On Linux, with GNOME and `zenity`, it does [10].
- A text file that is not UTF-8 could be merged by words in its own encoding, which would keep both sides' edits, instead of choosing one version of the whole file [19, Q2].
- A symbolic link or submodule that both sides changed keeps the collaborator's version without saying so.

## Sources

- [1] `notes/grill-git-workflow-01.md`. Interview, Git workflow session 01, 2026-11-16 to 2026-11-17, including the pull-request reference check and the save race stress test. Q numbers refer to its questions.
- [2] `notes/grill-rewrite-overview-01.md`. Interview, session 01, 2026-11-09. Q numbers refer to its questions.
- [3] `notes/feedback-demo-02.md`. Feedback that introduced View this version and the removed-branch message, 2026-11-11.
- [4] GitHub Docs, "Checking out pull requests locally": https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/reviewing-changes-in-pull-requests/checking-out-pull-requests-locally.
- [5] `git-merge(1)`, Git 2.53.0.
- [6] The owner's request of 2026-11-20 to open repositories kept and used outside the Revisions folder, with an error saying a repository is not set up correctly when it is not a Git repository or not linked to GitHub, and the owner's choice to reach SSH remotes over HTTPS with the signed-in account.
- [7] The owner's request of 2026-11-22 for a menu on each repository on Home with Show in folder, Copy path, Properties, and Remove or Unlink, with a confirmation that says exactly what removing or unlinking will do.
- [8] `notes/grill-commit-review-01.md`. Interview on the commit review window and the top bar's ↑ and ↓, 2026-11-26 to 2026-11-27. Q numbers refer to its questions.
- [9] `notes/grill-word-diff-01.md`. Follow-up on marking changed words in a diff, 2026-11-27. Q numbers refer to its questions.
- [10] `notes/grill-local-projects-01.md`. Interview on local-only projects and Choose folder…, 2026-12-08. Q numbers refer to its questions.
- [11] `notes/feedback-release-02.md`. The first real merge conflict, its four causes, and the fixes chosen, 2026-12-09.
- [12] `notes/grill-merge-conflicts-01.md`. Interview on combining changes after a conflict, 2026-12-09. Q numbers refer to its questions.
- [13] `git-merge-file(1)`, Git 2.53.0.
- [14] `notes/feedback-sandbox-01.md`. The owner's walkthroughs of combining changes against a fake GitHub, and the five changes approved, 2026-12-10.
- [15] `notes/grill-merge-branches-01.md`. Interview on merging branches with Merge…, and on the description and ✕ in Combine changes, 2026-12-10. Q numbers refer to its questions.
- [16] `git-merge-tree(1)`, Git 2.53.0.
- [17] `notes/feedback-sandbox-02.md`. The owner's walkthroughs of Merge… against a fake GitHub, and the four changes approved, 2026-12-11.
- [18] The owner's report of 2026-12-11 that Changes & history covered the panes in a window half a screen wide and on a phone, and the owner's choices: the panes in the middle of the bar, moving aside only as far as needed, over the panes midway between the files and Changes & history; and a third row only when what you do cannot fit, over a third row below a fixed width, a row that scrolls sideways, or icons.
- [19] `notes/grill-whole-file-conflicts-01.md`. Interview on conflicts over figures and other files that cannot be merged by words, 2026-12-28. Q numbers refer to its questions.
- [20] `notes/feedback-sandbox-03.md`. The owner's walkthroughs of conflicts on whole files against a fake GitHub, and the change to how a version is chosen, 2026-12-28.
- [21] GitHub issue #3, "I wonder what changes I made?": https://github.com/ryan-ressmeyer/revisions/issues/3. A co-author met the move prompt, thought everything was committed, and could not tell whether to commit or discard. The owner's request of 2026-12-29 to show the changes in the prompt.
- [22] The owner's request of 2026-12-29 to fix a merge fault found while building replies to comments: when one side edited a comment and the other resolved it, Mine kept the comment without its closing brace, which breaks the build.
