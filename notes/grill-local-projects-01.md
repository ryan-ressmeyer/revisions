# Grill: Local-Only Projects (Session 01)
format: structured-notes
date: 2026-12-08
source: conversation (Ryan Ressmeyer with Claude Code, local-only projects interview on branch feature/local-projects, 2026-12-08)

## Summary
The owner wanted to open a manuscript kept on a self-hosted Forgejo server. Full Forgejo support was estimated as large, so the owner chose a smaller change: any Git repository whose `origin` is not on GitHub, or which has none, links as a local-only project in which everything GitHub-specific is disabled. Revisions shows what Git already knows about `origin`, including ↑ for commits not pushed, but never contacts it. A Choose folder… button opens the system folder dialog so a path need not be pasted. Questions are condensed; answers are verbatim in their own section.

## Background
The owner asked how hard Forgejo support would be, for a manuscript whose `origin` is an SSH URL on their own Forgejo server, reachable only on their private network. The agent read the specs and the code at commit `d701f18` [1] and found:

- Linking refuses the folder outright: `POST /api/link` parses `origin` with the GitHub host, so a Forgejo `origin` is refused as not set up correctly before anything local can happen.
- `internal/host/host.go` fits Forgejo's API well (account, repository permissions, pull requests), so a Forgejo implementation would be about the size of `internal/host/github/github.go`.
- The server around the seam assumes one host and one account: `routes_auth.go` creates the GitHub host directly, its sign-in state holds one account, and the keychain holds one token. The UI names GitHub about 150 times.
- Forgejo's shared-link shapes differ from GitHub's (`/src/branch/<b>`, `/pulls/<n>`).

The agent then probed the owner's Forgejo server with read-only requests [2]:

- It runs Forgejo 15.0.11. Its OpenID configuration lists only the `authorization_code` and `refresh_token` grants, so the OAuth device flow Revisions uses for GitHub is not available. Sign-in would need a pasted access token or a loopback redirect.
- The repository had no pull requests, so `git ls-remote origin 'refs/pull/*'` listed nothing and the presence of pull-request references on Forgejo was not confirmed.
- Git over HTTP would use plain `http://` inside the private network.

Because the server is reachable only on the owner's private network, a collaborator could not open a shared link to it anyway, so full support would mostly serve the owner alone. The agent recommended linking such repositories as local-only projects, and the owner agreed.

## Decisions
- Any Git repository whose `origin` is not on GitHub links as a local-only project: an `origin` on another host, an `origin` that is a path, or no `origin` at all (Q2). A GitHub `origin` links exactly as before.
- In a local-only project, everything GitHub-specific is disabled (request).
- Revisions shows what Git already knows about `origin` without contacting it: `origin/*` branches in the graph, checking out such a branch, and ↑ for commits not pushed to origin. Hidden: ↓, the unreachable cloud, Send, Get latest, Pull request…, force-push, the periodic checks, and finished-branch tidying (Q3).
- A Choose folder… button beside the path box opens the operating system's folder dialog (Q1).

### Defaults accepted with the plan
The agent proposed these without a question, and the owner approved them with the plan (Q4):

- A local-only project's identity comes from its folder, not its `origin`: `local/<8 hex of the path's SHA-256>/<folder name>`. Two folders holding copies of one remote link as two projects.
- Choosing a folder fills in the path box; the user still presses Link.
- Commits in a local-only project use Git's own identity. Without one, the commit is refused with an explanation; the GitHub no-reply fallback is not used.
- A local-only project shows no sign-in or reconnect notice.

## Open questions
- The system folder dialog may open behind the browser, particularly on Windows. To be checked during implementation. On 2026-12-08 the owner found that on Linux, with GNOME and `zenity`, it opens in front of the browser [3]. macOS and Windows are unchecked; the Windows dialog is given a topmost owner window, the usual way to bring it forward.
- Full Forgejo support remains out of scope. The investigation above is its starting point.

## Interview (verbatim answers)
Questions are condensed from the session. Answers are reproduced verbatim; for a multiple-choice question the answer is the option the owner chose.

**Request.**
> Yes, we should allow generic non-github repos locally. (I'd also like to add a search button so that pasting a path isn't strictly necessary). Anything that is github specific gets disabled when editing a local only non-github project. Let's spec out exactly what this change will look like.

**Q1. Linking a folder on Home currently means pasting its path. What should the new button do: (a) Choose folder…, the operating system's own folder dialog, (b) search the home folder a few levels deep for Git repositories with a LaTeX main file, or (c) a folder browser inside the page?**
> Choose folder… (Recommended)

**Q2. Which folders should link as local-only projects: (a) any Git repository, including one with no `origin`, or (b) only one with an `origin`, on any host?**
> Any Git repository (Recommended)

**Q3. A local-only project never contacts its remote, but Git remembers the `origin/*` branches from the last terminal fetch or push. Should Revisions (a) show what Git knows: `origin/*` branches in the graph and ↑ for commits not pushed, with everything that contacts the remote hidden, or (b) hide the remote entirely?**
> Show what Git knows (Recommended)

**Q4. Is the interview done, and is the plan approved with its four defaults (identity from the folder, Choose folder… fills the path, Git's own commit identity, no sign-in notices)?**
> yes, interview's done, go ahead

## References
- [1] Revisions at commit `d701f18`: `specs/overview.md`, `specs/architecture.md`, `specs/git-workflow.md`, `internal/host/host.go`, `internal/server/routes_auth.go`.
- [2] Read-only probes of the owner's Forgejo server on 2026-12-08: `GET /api/v1/version`, `GET /.well-known/openid-configuration`, and `git ls-remote origin 'refs/pull/*'`.
- [3] The owner, after linking a repository with Choose folder… in the first build with it, 2026-12-08.
