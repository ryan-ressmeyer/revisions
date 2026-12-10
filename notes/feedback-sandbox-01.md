# Feedback: Combining Changes in a Sandbox
format: structured-notes
date: 2026-12-10
source: conversation (Ryan Ressmeyer with Claude Code, branch merge-conflicts, 2026-12-10), a hands-on test of the Combine changes window against a fake GitHub

## Summary
Ryan tested the word merge, the Combine changes window, and Use GitHub's version in four walkthroughs, in a sandboxed Revisions talking to a fake GitHub. Claude Code made both sides' edits and commits; Ryan pressed Get latest and resolved. Every walkthrough ended with the intended files and history. The feedback was about wording and layout: the merge description, Commit hidden at the bottom, buttons instead of one selection per card, typing lost on a choice, the set-aside option going unnoticed, and what closing the window should do. Ryan approved five changes. Ryan's messages are quoted verbatim in their own section.

## Setup
A fake GitHub served a fictional paper kept one paragraph per line. A second clone stood for the co-author, Ada Author. Revisions ran with its home, configuration, and cache in the sandbox, signed in to the fake GitHub, so nothing reached the real GitHub or the real Revisions folders.

## Walkthroughs
1. **Edits to different words.** Ryan's edit and the co-author's were in one paragraph and touched different words. The word merge combined them without markers, and Ryan committed and sent the merge from the window.
2. **One word changed on both sides, beside a change on one side.** Both versions in the conflict block already carried the change that did not overlap. Ryan resolved the passage in the editor with new wording and committed, but had not been sure that Commit was the next step.
3. **A combined passage and a conflict.** Edit in the editor took Ryan to the conflict, and the merge banner reopened the window. Ryan switched between Keep mine, Keep theirs, and Keep both, kept the local word, and committed.
4. **The co-author's original case.** Both sides changed one number, and Ryan wanted GitHub's version. On the first attempt Ryan kept the local version by mistake. On the second, Ryan used Use GitHub's version from the merge banner: the shared branch matched GitHub, the local commit stayed on `my-changes-2026-12-10` on this computer, and nothing was sent. Ryan had not noticed the same option in the window.

## Observations
- The merge description "Combine my changes with the latest from GitHub" read poorly.
- Commit sat at the bottom left, below every card, even when no passage needed a choice. After resolving in the editor, nothing said that a commit would finish the merge.
- Keep mine, Keep theirs, and Keep combined read as separate actions. Ryan wanted one selection per card with the merged text first, on the left, so that it reads as the default.
- Ryan asked whether choosing Keep mine, Keep theirs, or Keep both after typing in the box would replace the typing. It would: each choice replaces the box and saves at once.
- Use GitHub's version… sat at the bottom right of the window, and Ryan did not see it there. Ryan expects collaborators to commit the merge whenever the window offers no plain way to keep their own changes on a new branch.
- Closing the window left the merge open. Ryan expects closing to cancel it.

## Decisions
1. The merge description becomes "Combine local changes with GitHub latest".
2. Commit moves to the top of the window, beside the count. Once nothing needs a choice, the window says "Everything is resolved. Commit to finish combining." and Commit is highlighted.
3. Each card offers its versions as one selection, and "theirs" becomes GitHub's. An auto-merged card offers Auto-merged, Mine, and GitHub's, with Auto-merged on the left and selected at first. A card that needs a choice offers Unresolved (the conflict block), Mine, GitHub's, Both, and Your edit. Your edit appears once the box is edited and brings back the last text typed, so switching versions loses no typing.
4. Use GitHub's version… becomes "Save mine on a new branch, use GitHub's…" and moves to the top of the window, beside Commit and Undo this merge. The merge banner uses the same name.
5. Closing the window undoes the merge. When a passage differs from what Get latest wrote, the window asks first: "Close and undo this merge? Your choices will be lost." Edit in the editor stays the way to leave the window with the merge unfinished.

## Ryan's messages (verbatim)
> Great. "Combine my changes with the latest from GitHub" should be Combine local changes with Github latest. Was there the option during the card to create a branch with my local changes? Also I'd like to review what the text at the top was. We should maybe move commit to the top since there's nothing to do. Also, the keep github vs keep mine, vs keep merge should maybe be a selection, with keep merge first on the left so it's clear that that is the default.

> Yes, Github's is prefered. I sent chanages, but having me make the changes is not necessary for these walkthroughs. You make the local changes and the commit and just have me preview the merge. The editing is a waste of my time.

> Nice. I resolved in the editor. It was unclear though that I was supposed to click the commit button at the end. If I had clicked the "keep mine" "keep theirs" or "keep both" would it have reverted to the other versions?

> That worked pretty well. I tried moving switching between keep mine, keep theirs, and keep both, which worked well. I still like the idea of the auto merged cells to be a selection between auto-merged, ours, and github's.

> Sorry, I did it wrong and just saved mine. Set it up again. I think that users will almost always go through the merge unless there's an option in the card to save my changes on a new branch in the card. Closing should just cancel the merge.

> That worked well as an escape hatch. Like I said it would be nice to have this option from the popup though.

> Those changes look good. Make them, then let's go through walkthroughs again to get my feedback.

## References
- [1] `notes/feedback-release-02.md`. The first real merge conflict and the fixes chosen.
- [2] `notes/grill-merge-conflicts-01.md`. Interview that designed the word merge, the Combine changes window, and Use GitHub's version.
- [3] `specs/git-workflow.md`, "Combining changes", as built at commit `1bb9459`.
