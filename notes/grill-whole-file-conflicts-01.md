# Grill: Conflicts on Whole Files (Session 01)
format: structured-notes
date: 2026-12-28
source: conversation (Ryan Ressmeyer with Claude Code, on main at 772559c, 2026-12-28), before building whole-file cards in Combine changes

## Summary
Interview that settled how Combine changes handles a conflicted file that cannot be merged by words: a figure, a text file that is not UTF-8, or any file that one side deleted. Each gets a card that starts with nothing chosen and blocks Commit. The two versions show side by side with who changed them and when, and Download on each. Figure files always count as whole files, even where Git would blend them. A file that changes on disk during the merge is never touched and is left as an uncommitted change. This reverses the handling of binary and deleted files accepted in `notes/grill-merge-conflicts-01.md`, Q5 [1]. Questions are condensed; answers are verbatim in their own section.

## Background
Ryan asked for this work after finding that a merge settles conflicts on whole files without saying so, and leaned towards blocking Commit from the start. Checks before and during the interview, in a scratch copy at 772559c with Git 2.53.0, found:

- Both sides changing a `.png` keeps the collaborator's version. `R/git/status` lists no conflict, `R/git/merge` lists no file, and the commit succeeds without a choice.
- When one side deletes a file and the other changes it, the changed version stays, whichever side deleted it. This covers text files as well as figures.
- `R/git/merge/preview` lists no file for a conflict on a `.png`.
- An SVG, or a PDF that is valid UTF-8, gets conflict markers written into it.
- When both sides change a text file that is not UTF-8, Revisions replaces the whole file with the collaborator's version, so the co-author's edits elsewhere in the file are lost too. Git alone merges the same file by lines and keeps them.
- When both sides change different lines of an SVG or a text-like PDF, Git does not stop. It commits a blend that neither side made. A `-merge` attribute given through `core.attributesFile` for one command makes `git merge` and `git merge-tree` stop on it instead.
- Git's index stages stay when the file on disk is rewritten or removed.
- A file regenerated during the merge survives as an uncommitted change when the chosen side's blob is put in the index before the commit, or the collaborator's version is put there before `git merge --abort`. A plain `git merge --abort` erases it.

## Decisions
- **Nothing chosen at first, and Commit is blocked (Q1).**
- **A text file that is not UTF-8 is a whole-file card (Q2),** warning that picking one version drops every change the other side made to the file. Merging such files passage by passage is recorded as an open question.
- **Side by side (Q3).** Both pictures at the same size, each with who last changed it and when; a click enlarges. After Merge…, the branch names replace Mine and GitHub's.
- **A deletion is a choice between Keep the file and Delete the file (Q4),** under a line saying who changed it and who deleted it. The changed version stays on disk until the choice.
- **Files that cannot be drawn (Q5).** Text shows in a scrolling box. Anything else shows its type, its size, who changed it and when, a line saying that Revisions cannot show it, and Download for each version.
- **No Both option (Q6).** Download is on every card, pictures included, so the other version can be saved and added by hand.
- **A file changed during the merge is left alone (Q7).** The merge decides only between the two committed versions. A file that matches neither stays on disk, and is an uncommitted change once the merge is committed or undone. The card says so in one line, and the choice stands. Save mine on a new branch refuses while there is such a file, naming it. This replaced a third version on the card with a copy kept by Revisions.
- **Figure files are always whole files (Q8):** PNG, JPEG, GIF, SVG, PDF, EPS, and PS. When both sides changed one, the merge stops for a choice even where Git would have blended them. TikZ and PGF files stay text.

## Interview (verbatim answers)

**Q1. When a figure conflicts, should its card (a) start with nothing chosen and block Commit until the user picks a version, or (b) start on Mine, clearly marked, with Commit available straight away?**
> Yes, (a) is the way to go. Reading what you said earlier, I'm surprised that we can't address individual changes in text files the same as in code. Is that a git issue, or a revisions issue?

Claude Code answered that changes in text files are settled passage by passage, with two exceptions: a file that one side deleted, where there is no second text to compare, and a file that is not UTF-8, which is a Revisions limit. The second became Q2.

**Q2. When both sides changed a text file that is not UTF-8, should Revisions (a) show it as a whole-file card, warning that picking one version drops every change the other side made to that file, or (b) merge it passage by passage, like other text?**
> Yes, (a) is good to go for now.

**Q3. How should a figure's card show the two versions: (a) side by side at the same size, each labelled with who last changed it and when, with a click opening the enlarged view, or (b) one at a time in the same spot, switching with the choice?**
> (a) is great.

**Q4. When one side deleted the file and the other changed it, should the choices be called (a) by what happens, Keep the file and Delete the file, or (b) by side, Mine and GitHub's?**
> (a) is good

**Q5. For a file that Revisions can neither draw nor show as text, should a panel show (a) the type and size, who changed it and when, a line saying Revisions cannot show it, and a Download button for each version, or (b) the same without Download? Text files show their text in a scrolling box.**
> Yep, (a) is good.

**Q6. Should a card offer to keep both figures: (a) not now, with Download on every card, or (b) a Both option that saves GitHub's version beside the collaborator's under a new name?**
> Yes, (a) is good for this.

**Q7. When a script regenerates the figure during the merge, so that the file on disk matches neither side, the card needs a choice again. Should it offer (a) a third version, Changed during merge, of which Revisions keeps a copy, or (b) the same without a copy, asking before Mine or GitHub's overwrites it?**
> (a) is fine, but I wonder if there's a more elegant solution. Like could we force a commit first of the branch so that there's no uncommitted work during the merge. Is that standard?

Claude Code answered that this is standard and that Get latest and Merge… already refuse to start while anything is uncommitted, but that the script runs after the merge has stopped, when any commit would finish the merge. It took (a) as settled and put it in the plan.

> Wait, we never resolved the issue of a changed file during the merge. How should we deal with that without adding overhead.

Claude Code proposed the rule recorded in the decisions: never touch a file that changed during the merge, and leave it as an uncommitted change afterwards, at the cost of a second commit when the new file is the one wanted.

> Yes, this is a better stance. Give me the full detailed plan again and I'll review it then we can continue.

**Q8. Should figure files count as whole files by their type: (a) yes, always stopping for a choice when both sides changed one, or (b) only when Git itself stops on a conflict?**
> Yes, figure files should always count as whole files.

## References
- [1] `notes/grill-merge-conflicts-01.md`. The interview that designed Combine changes and kept the collaborator's version of binary files.
- [2] `specs/git-workflow.md`, Combining changes and Unresolved questions. The behaviour these decisions change.
