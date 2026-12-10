# Interview: Merging Branches
format: structured-notes
date: 2026-12-10
source: conversation (Ryan Ressmeyer with Claude Code, branch merge-conflicts, 2026-12-10), after the second round of sandbox walkthroughs in `notes/feedback-sandbox-01.md`

## Summary
Interview that designed Merge…, which merges one branch into another on this computer, and settled two changes to the Combine changes window. A Merge window chooses the direction, picks the other branch on a condensed copy of the history graph, and previews the outcome before anything changes. A conflict then continues in Combine changes, where the two sides are named by their branches. The commit description becomes editable at the top of both windows, and ✕ replaces Undo this merge inside Combine changes. Ryan's answers are quoted verbatim in their own section.

## Background
In the second round of walkthroughs, Save mine on a new branch, use GitHub's… left Ryan's commit on a local branch, and Ryan saw no way to bring it back into `main` later [1]. Revisions merges branches only through a pull request. GitHub would then report the same conflict and resolve it in its own marker editor, which the Combine changes window was built to replace [2]. An earlier interview had deferred a local merge between branches [3, Q4].

## Decisions
- **Merge….** A button in the Changes & history row, after Branch… and before Pull request…, opening a window that chooses between merging another branch into this one and merging this one into another. Once the direction and the other branch are chosen, the merge follows the workflow of Get latest.
- **Picker (Q1).** The history graph, with branch chips that pick the other branch, the two lanes and the moving commits highlighted, and an arrow showing the direction. Commits that the chosen direction cannot carry anywhere are condensed into "N earlier commits" rows. Branch tips and the points where branches split always show.
- **Into another branch (Q2).** Revisions switches to the target first and stays there afterwards.
- **Preview (Q3).** An outcome line, the incoming commits highlighted in the graph, and each changed file with its result, opening the file's diff on a click. Nothing changes until the user confirms, since Git can merge two commits without touching the working tree [4].
- **Side names (Q4).** In a merge between branches, the conflict markers and the card options use the branch names. Get latest merges keep Mine and GitHub's.
- **Defaults (Q5).** All nine listed under Q5 were accepted, including an editable description in both windows and ✕ replacing Undo this merge in Combine changes.

## Interview (verbatim answers)
Ryan's messages that opened the interview:

> Great. Looks good. Maybe worth having the commit message be editable at the top of the merge card. (locked by default, with an edit button that turns into a save button). Otherwise I liked this a lot.

> Great that all worked. it seemed like the undo merge button on the right is redundant with the close "x" in the upper right now, though. If it is then we should just have the upper right "x". I like having the merge handled completely from the pop up card. One other thing is that it's not obvious to me how I would merge the new branch into main from this point if I wanted to.

> It probably should be a "Merge" button, and we should be able to select merge into this branch vs merge this branch into another branch on a popup. One the direction is settled it can go into the normal merge workflow we've been working on. In the merge specification selector it should also preview what will happen during the merge (i.e. conflicts, other differences, etc). Having a visual picker that mirrors the git flow chart would probably be best for picking the target / source of the merge (depending on direction). Let's spec this out then we'll build it and preview it

**Q1. Should the Merge window pick the other branch on (a) the history graph itself, with branch chips to click, the two lanes and incoming commits highlighted, and the rest dimmed, or (b) a simplified branch map showing only where each branch split off and its tip?**
> a) is good, although it's probably best to simplify the tree to condense the commits that literally can't be merged (like previous commits on the same branch).

Claude Code proposed a rule from this answer, and Ryan did not change it. When merging into this branch, a commit shows only if this branch lacks it. When merging this branch into another, a commit shows only if it is on this branch and at least one other branch lacks it. Branch tips and split points always show, and other runs of commits are condensed into "N earlier commits".

**Q2. When merging this branch into another, Revisions must switch to the target first. Afterwards should it (a) stay on the target, (b) return to the starting branch after the commit, or (c) skip the switch when nothing conflicts?**
> (a), stay on the target

**Q3. Should the preview show (a) an outcome line, the incoming commits, and each changed file with its result and its diff on a click, (b) counts only, or (c) read-only Combine changes cards?**
> Yep, a summary is good.

Claude Code took this as (a), said so, and Ryan did not correct it.

**Q4. In a merge between two branches, should the conflict markers and card options (a) use the branch names, or (b) say "This branch" and "Incoming"?**
> Yep, the branch names is better.

**Q5. Keep these defaults? (1) Merge… after Branch… and before Pull request…, also in local-only projects, disabled on a snapshot and during a merge. (2) Any branch in the graph can be picked, and a target only on GitHub first gets a local branch that tracks it. (3) Uncommitted changes bring up the move prompt first. (4) The description "Merge `<branch>` into `<target>`" is locked with Edit, which becomes Save, in the Merge window, and the same control tops Combine changes. (5) After confirming, a clean merge commits at once, a target that is only behind moves forward, and a conflict opens Combine changes, where ✕ undoes the merge and leaves the user on the target. (6) Nothing is sent, and the preview says to use Get latest before sending when GitHub has commits on the target that this copy lacks. (7) Save mine on a new branch stays a Get latest option only. (8) No extra fetch: the preview uses GitHub's branches as of the last check. (9) Undo this merge leaves Combine changes, and ✕ undoes the merge, titled "Close and undo this merge".**
> Great. Keep them all and continue.

## References
- [1] `notes/feedback-sandbox-01.md`. The first round of sandbox walkthroughs; the second round, on 2026-12-10, is recorded here.
- [2] `specs/git-workflow.md`, "Combining changes", and its alternative "Editing Git's markers in the raw editor only".
- [3] `notes/grill-merge-conflicts-01.md`. Interview on combining changes after a conflict, 2026-12-09. Q numbers refer to its questions.
- [4] `git-merge-tree(1)`, Git 2.53.0. Merges two commits without touching the working tree or the index, which the preview relies on.
