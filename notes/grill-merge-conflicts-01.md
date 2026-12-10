# Grill: Combining Changes After a Conflict (Session 01)
format: structured-notes
date: 2026-12-09
source: conversation (Ryan Ressmeyer with Claude Code, branch merge-conflicts, 2026-12-09), following `notes/feedback-release-02.md`

## Summary
Interview that settled how Revisions combines a co-author's changes after Get latest meets a conflict. Conflicted prose is merged again word by word, and the merge always waits for the user's review before it finishes. A Combine changes window holds every passage both sides changed, and each unresolved passage is resolved inside its card, with the editor as a way out rather than the path. "Use GitHub's version" keeps the user's commits on a local branch. Merging a local branch without a pull request is deferred. Questions are condensed; answers are verbatim in their own section.

## Background
The first real merge conflict left a co-author unable to reach the author's version and looping between Send and Get latest [1]. Ryan approved four fixes in order: refuse Send and Force-push during a merge (A, built before this interview), a word-level merge (B), "use GitHub's version" with the user's commits set aside (D), and a Keep mine or Keep theirs control per conflict (C), to be built before his own testing on a throwaway repository [1].

## Decisions
- **Word merge waits for review (Q1).** When the word merge resolves every conflict, the merge still stops before its commit, so the user reads the combined passages first. Undo this merge stays available until the commit.
- **A Combine changes window (Q2).** One card per passage both sides changed, with the two versions and their differing words marked, and a count of passages left. It works the same in Rich text and Source, and it is where the word merge's results are reviewed.
- **Set-aside commits stay local (Q3).** "Use GitHub's version" undoes the merge, keeps the user's commits on a new local branch named from a suggestion such as `my-changes-2026-12-09`, and returns the current branch to GitHub's. Nothing is sent.
- **No local merge of a branch yet (Q4).** Revisions offers no way to merge one local branch into another without a pull request. Recorded as an unresolved question.
- **Resolve inside the card (Q5).** An unresolved card shows the Git conflict block with instructions for resolving it, and its choices resolve it there. Editing the raw text in the editor is a way out, not the path, so nobody is returned to the editor with conflicts left unexplained.
- **Defaults accepted (Q5).** Every card offers Keep mine and Keep theirs, including passages the word merge combined; unresolved cards also offer Keep both. The labels are "Yours" and "GitHub's", and the window names the authors of the incoming commits. "Use GitHub's version" appears only during an unfinished merge, in the merge banner and the window. A suggested branch name that is taken gets `-2`, `-3`, and so on. Conflicted figures and other binary files keep the user's version, and a file deleted on one side keeps today's handling.

## Interview (verbatim answers)

**Q1. When the word merge resolves every conflict, should Revisions (a) stop before committing, with a banner that lists the combined paragraphs and Commit… showing the diff, or (b) finish the merge automatically, as Git does for a clean merge, and report which paragraphs it combined?**
> Yes, previewing the merge for approval is a good thing.

**Q2. Where should the user choose between the two versions of a paragraph: (a) a Combine changes window like Commit…, with one card per paragraph, or (b) inline buttons above each conflict in Source?**
> Go with (a), the Combine changes window.

**Q3. Where should "use GitHub's version" put the user's set-aside commits: (a) on a local branch only, (b) also sent to GitHub automatically, or (c) with a checkbox, off by default, that also opens a pull request?**
> Go with (a), keep them local. Is there a way to merge to main without a pull request?

**Q4. Revisions has no way to merge a local branch into another without a pull request. Should it (a) add "Combine into this branch…" now, or (b) leave it out and record it as an unresolved question?**
> Let's leave it out for now.

**Q5. The remaining defaults (Keep mine and Keep theirs on every card, Keep both on unresolved ones, Edit by hand jumping to the editor; "Yours" and "GitHub's" with the incoming authors named; "use GitHub's version" only during a merge; `-2` for a taken name; binary and deleted files as today): anything to change, or is the interview done?**
> This is good, although I'd prefer actually resolving each unresolved merge in the card instead of in the raw code if possible. It can give the git merge >>> === >>> block and then have instructions for how to resolve the merge. Then they can go through each option to resolve. If they really want to edit the raw text, they can bail out at this point. I just don't wan them to be lost and confused if they were returned to the editor with merges left unresolved.

## References
- [1] `notes/feedback-release-02.md`. The first real merge conflict, its causes, and the fixes chosen, 2026-12-09.
