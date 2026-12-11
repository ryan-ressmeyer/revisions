# Feedback: Merging Branches in a Sandbox
format: structured-notes
date: 2026-12-11
source: conversation (Ryan Ressmeyer with Claude Code, branch merge-conflicts, 2026-12-10 to 2026-12-11), a hands-on test of Merge… against a fake GitHub

## Summary
Ryan tested Merge… in three walkthroughs, in the sandbox of the earlier Combine changes walkthroughs [1]. Each one ended with the intended files and history. The feedback had four parts: picking a branch by its chip alone was too small a target, an earlier commit could not be picked, the description in the Merge window repeated the one in Combine changes, and the only way from a read-only version into editing a branch was Branch…, which Ryan did not find. Ryan approved four changes. Ryan's messages are quoted verbatim in their own section.

## Setup
The sandbox of the first walkthroughs was reused [1]: a fake GitHub, a second clone for the co-author, and Revisions with its home, configuration, and cache in the sandbox. Claude Code made the branches and commits; Ryan opened Merge…, picked, previewed, and merged. Nothing was sent.

## Walkthroughs
1. **Move forward only.** On `main`, Ryan picked `typo-fix`, which only extended `main`. The preview said that `main` would move forward by one commit with no merge commit, and Merge did that.
2. **A conflict between branches.** On `main`, Ryan picked `my-changes-2026-12-10-2`, the branch that Save mine on a new branch had made in the earlier walkthroughs. It said "extra" where `main` said "stronger". The preview counted one passage needing a choice. Ryan edited the description in the Merge window, merged, kept "extra" in Combine changes, and committed. The commit had the edited description and both branches as parents.
3. **Merging this branch into another.** Ryan switched to `methods-note` with Branch…, chose to merge it into another branch, and picked `main`. The preview said Ryan would be switched to `main`. Git finished the merge, so no card opened, and Ryan ended on `main` with the merge commit.

## Observations
- A branch could be picked only by its chip, a small target. Ryan expected a click anywhere on the row to pick it.
- Only branch tips could be picked, so a branch could not be merged up to an earlier commit.
- The Merge window and Combine changes each showed an editable description. Ryan wanted it only in Combine changes.
- Before walkthrough 3, Ryan selected branches in the history and chose View this version, which gave a read-only version with no way into editing that branch. Switching to a branch was only under Branch….

## Decisions
1. Clicking anywhere on a row of the Merge window's graph picks that row's branch.
2. When merging another branch into the current one, any commit the graph shows can be picked. A branch's latest commit picks the branch; an earlier one merges the branch up to that commit, and the description says so. When merging the current branch into another, rows pick only the target branch. Ryan did not answer which directions should allow it; this was Claude Code's recommendation, stated twice, and Ryan approved the list that held it.
3. The Merge window has no description. A merge that Git completes is committed with "Merge `<source>` into `<target>`", and a conflict starts Combine changes with that description, editable there.
4. A commit selected in the history that is the latest commit of a branch offers Switch to that branch beside View this version. A read-only version at a branch's latest commit offers the same in its dialog.

## Ryan's messages (verbatim)
After walkthrough 1:

> I did it. A snag I hit was that the was the branch button was actually quite small and I wanted to be able to click anywhere in the whole row. Also, could I have merged a previous commit on the other branch? I didn't try, but it might have been nice to for full optionality.

After walkthrough 2:

> Nice. That worked quite well. I think there' a bit of redundancy though. We don't need the commit message in the merge route picker. Only in the card after I press merge. Otherwise it was great though.

After walkthrough 3:

> Great. That worked well. One thing is that I didn't realize we had to press branch to activate other branches. I had been clicking on branches and viewing in read only and wasn't able to switch into edit mode. We should be able to edit commits that are at the head of branches in the picker as an additional option to view only. Does that make sense? I think right now having the ability to activate a branch hidden only behind the branch button means users might not find it.

Approving the four changes:

> Yes, go ahead and spec and build those four as described.

## References
- [1] `notes/feedback-sandbox-01.md`. The first walkthroughs, of combining changes, in the same sandbox.
- [2] `notes/grill-merge-branches-01.md`. The interview that designed Merge….
- [3] `specs/git-workflow.md`. The spec the four changes update.
