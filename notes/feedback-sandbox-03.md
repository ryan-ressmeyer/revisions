# Feedback: Whole-File Conflicts in a Sandbox
format: structured-notes
date: 2026-12-28
source: conversation (Ryan Ressmeyer with Claude Code, branch whole-file-conflicts, 2026-12-28), a hands-on test of the whole-file cards in Combine changes against a fake GitHub

## Summary
Ryan tested the cards for conflicted figures in three walkthroughs. Each one ended with a clean merge commit that held the versions chosen. The one snag was how to choose: with the two pictures side by side, Ryan wanted to click a version itself, not a small button beneath it. A click anywhere on a version now chooses it, and a magnifying glass that appears over the picture on hover enlarges it. This replaces click-to-enlarge from the interview, Q3 [1]. Ryan's messages are verbatim in their own section.

## Setup
A fake GitHub, a second clone for the co-author, and Revisions with its home, configuration, and cache in a sandbox. Claude Code made both sides' edits and commits. Ryan chose Get latest, picked versions, and committed. Nothing was sent.

## Walkthroughs
The outcomes were read from the merge commits afterwards.

1. **A figure changed on both sides.** Ryan kept their own `figures/trace.png`.
2. **A figure deleted on one side.** Ryan's copy had deleted `figures/trace.png` and the co-author had redrawn it. Ryan kept the file.
3. **A figure conflict beside a text conflict.** Ryan took the co-author's `figures/rates.pdf` and kept their own wording of the sentence both had edited.

## Observations
- The options sat under the pictures as two small buttons, as on a passage's card. Beside two large pictures that was counter-intuitive.
- A click on a picture enlarged it, so the largest target on the card did something other than choose.

## Decisions
1. Each version is one large option, and a click anywhere on it chooses it, the picture included.
2. A magnifying glass at the picture's bottom right, shown on hover, enlarges it. Ryan preferred it to a lasting Enlarge button, which Claude Code had proposed, and to choosing only by a click around the picture.
3. Claude Code's additions: the magnifying glass also shows when the keyboard reaches it, and always on a touch screen, which has no hover. The small options are gone.

## Ryan's messages (verbatim)
After the walkthroughs:

> Nice. That worked well, but the side by side nature of the images made me want to be able to click a large card surrounding each option instead of a small button at the bottom. Does that make sense? It was a little counter intuitive.

On the plan, which offered an Enlarge button beside Download, or a click on the picture to enlarge and around it to choose:

> I prefer clicking the image to still enlarge, but clicking around it choose. Alternatively a nice middle ground (that I actually think is preferable) is to have a + / magnifying glass button show up over the bottom right of the image on hover, which clicking enlarges the image. That way there isn't a persistent extra button, but you can still enlarge if you need to.

## References
- [1] `notes/grill-whole-file-conflicts-01.md`. The interview that designed the cards.
- [2] `notes/feedback-sandbox-02.md`. The earlier walkthroughs, of merging branches.
- [3] `specs/git-workflow.md`. The spec this change updates.
