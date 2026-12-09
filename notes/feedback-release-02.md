# Feedback: A Merge Conflict on the Shared Branch
format: structured-notes
date: 2026-12-09
source: conversation (Ryan Ressmeyer with Claude Code, branch merge-conflicts, 2026-12-09), relaying a chat with a co-author

## Summary
A co-author committed on the shared branch, pressed Get latest after the author had pushed nine commits, and met the first merge conflict in real use. They wanted the author's version and planned to retype their own edits, but no control did that, and Send and Get latest sent them in a loop. Code reading and a plain-Git reproduction found four causes. Ryan chose to fix all four, in this order: guard Send and Force-push during a merge, merge conflicted prose word by word, offer GitHub's version with the user's commits set aside, and offer Keep mine or Keep theirs for each conflict. Ryan's own messages are quoted verbatim in their own section.

## What happened
The screenshots were not available, so this sequence is reconstructed from the code and a reproduction [1, 2].

1. The co-author had commits on the shared branch. The author had pushed nine commits to it that day. Get latest merged them and stopped on a conflict. The merge banner said to delete the marker lines and offered Undo this merge.
2. The co-author asked for the author's version instead. No control gives it. Undo this merge and Discard both return the copy to the co-author's own commits.
3. Switching branch during the merge is refused: "This copy is in the middle of a merge…".
4. Send during the merge pushes the branch as it was before the merge, and GitHub rejects it. Revisions then says "GitHub has commits that this copy does not have. Pull them, then push again." It offers Get latest, which refuses because the merge is unfinished, and Force-push…, which after its preview would have erased the author's nine commits from GitHub.

The author called the copy "totally wedged" and the co-author finished with Claude Code. Undo this merge was available throughout, so the copy was not stuck, but no visible path led where the co-author wanted to go.

## Causes
1. **Conflicts that need not happen.** The manuscript's main file keeps one paragraph per line: 391 non-empty lines with a mean length of 316 characters, 130 of them over 300 [3]. Git merges by line, so two people changing different words of one paragraph conflict, and the markers show the paragraph twice for the reader to find the difference. In the reproduction, Git reported a conflict when one side changed "strongly" to "robustly" and the other changed "sustained" to "sustained, linear" in one paragraph. `git merge-file` on the same three versions split one word per line merged them with no conflict [2].
2. **Send and Force-push run during a merge.** Pull request… refuses while a merge is unfinished, but `gitPush` and `gitForcePush` do not check [4]. Send's rejection points to Get latest, which refuses, and offers Force-push in the state where it does most harm.
3. **No way to take GitHub's version.** The steps exist in the one-sweep Pull request… on the base branch: put the unsent commits on a new branch, then move the base back to its GitHub branch. They are not offered during a conflict.
4. **Marker editing.** Ryan's own diagnosis. The co-author never reached it. With cause 1 fixed, the markers left would cover only words both sides changed.

A conflict UI reverses a recorded version 1 non-goal: "a merge-conflict UI beyond Git itself, so conflicts are resolved in the raw editor" [5].

## Decisions
- **A.** Refuse Send and Force-push during an unfinished merge, with the existing "finish or undo the merge first" wording.
- **B.** When Get latest leaves a text file conflicted, merge its three versions again word by word, and keep the result when that merge is clean. Commit… still shows the combined change before the merge finishes.
- **D.** Offer "use GitHub's version and set mine aside" during a conflict: undo the merge, move the user's commits to a named branch, and move the shared branch back to GitHub's. Nothing is lost.
- **C.** Offer Keep mine, Keep theirs, and Keep both for each remaining conflict, with the two versions compared word by word, instead of editing markers by hand. Built after A, B, and D, and before Ryan's own testing.
- Afterwards, Ryan tests the result himself on a throwaway repository, with Claude Code guiding him through conflict scenarios.
- Details of B, C, and D are settled in a separate interview.

## Ryan's messages (verbatim)
> I just hit an annoying issue with how merge conflicts are handled in revisions. We need to develop a better workflow for git non-savvy users if they are working on main and get overridden from github. Let's debrief on what happened here and how we can better guide people through it in the future. I think the problem is that editing source code with >>> delimitors is pretty cumbersome and non-intuitive for most people.

> Good to go with your recommendation. At the end, I'll want to make a dummy repo so that I can test the merge conflict resolution myself (with you guiding me through different scenarios). We will want to develop C before the testing. Do this in a new worktree.

## References
- [1] Chat between Ryan and the co-author, 2026-12-09, pasted into the conversation. Not reproduced because it names a collaborator.
- [2] Reproduction with plain Git in a scratch directory, 2026-12-09: a bare repository, two clones, one paragraph edited on each side, `git merge`, `git push --porcelain` (rejected, non-fast-forward), and `git merge-file -p` on the three versions split one word per line (exit 0).
- [3] Line lengths measured in the author's local copy of the manuscript at its commit of 2026-12-09.
- [4] `internal/server/routes_git.go` at `83f2c6f`: the `merging` refusal in the pull-request route, and `gitPush` and `gitForcePush` without one.
- [5] `specs/overview.md`, Non-goals.
