# Revisions Architecture

## Summary

Revisions is one Go binary that serves an embedded TypeScript web UI on a loopback port. The server owns bytes, processes, Git, and GitHub. The browser owns everything that understands LaTeX. This spec fixes the repository layout, the division of responsibility, the HTTP contract between the two halves, and the engineering rules that keep the codebase small. `specs/overview.md` defines what the product does; this spec defines how the code is arranged to do it.

## Motivation

Redraft accumulated cruft because nothing constrained where new behaviour went [1]. Revisions has two halves built by different agents at different times. A written contract lets each half be built and tested alone, and gives the author one document that explains where any behaviour lives.

## Reference-level explanation

### Division of responsibility

- **Server (Go).** File reads and hash-checked saves, path containment, entry-file detection, `latexmk` builds, SyncTeX queries, Git operations, GitHub sign-in and API calls, settings, and request hardening. The server never parses LaTeX beyond finding `\documentclass`.
- **Browser core (`web/src/core`, pure TypeScript).** The LaTeX scanner, the render plan for the inline view, `changes` markup operations, tracked-change transforms, bibliography and label indexing, and commit-graph layout. Core imports nothing from the DOM, React, or CodeMirror, so every rule in it is unit-tested as a pure function.
- **Browser UI (`web/src/ui`).** React components, the CodeMirror editor, the pdf.js viewer, and the API client. UI code holds no LaTeX rules; it asks core. Per-viewer conveniences, such as the colour scheme, pane layout, and file-tree state, live in `localStorage`; manuscript text never does. `web/public/theme.js`, a classic same-origin script in `index.html`, sets `<html data-theme>` before first paint, and the CSS variables follow that attribute.

### Stack

- Go, standard library only, with one exception: `github.com/zalando/go-keyring` for the operating-system keychain. HTTP routing uses `net/http` method-and-path patterns.
- TypeScript in strict mode, React, CodeMirror 6, pdf.js (`pdfjs-dist`), KaTeX, built with Vite. Tests use Vitest. Biome lints and formats.
- End-to-end tests use Playwright with the installed Chrome channel against the real binary.
- Git and TeX are external programs run as child processes. Revisions links no Git or TeX library.

### Repository layout

```
cmd/revisions/        main: flags, single-instance check, start server, open browser
internal/server/      routes, middleware (Host, Origin, token), JSON helpers
internal/workspace/   clone locations, path containment, file read and save, entry detection, .revisions.toml
internal/build/       tool discovery, latexmk runner, limits, last-good PDF, SyncTeX
internal/gitx/        Git CLI wrapper
internal/host/        Host interface; internal/host/github; internal/host/githubfake (tests)
internal/settings/    user settings and token storage
internal/update/      latest-release check, download, checksum, and replacing the program
web/                  package.json, Vite and Playwright config, embed.go (embeds web/dist)
web/src/core/         pure TypeScript domain logic
web/src/ui/           React UI
web/src/api/          typed client for the HTTP contract
web/e2e/              Playwright tests
testdata/manuscript/  small fixture manuscript used by Go and Playwright tests
docs/                 install instructions, scenario-tests.md
scripts/              install.sh, install.ps1
```

### Locations on disk

| Purpose | Default | Override |
|---|---|---|
| Clones | `~/Revisions/<host>/<owner>/<name>`, or a folder the user linked | `REVISIONS_HOME` |
| Settings and local state | `os.UserConfigDir()/revisions` | `REVISIONS_CONFIG_DIR` |
| Build output | `os.UserCacheDir()/revisions/build/<repo id hash>` | `REVISIONS_CACHE_DIR` |

The config directory holds `settings.json`, `links.json`, which maps a repository id to the absolute path, without symbolic links, of a linked folder that takes the place of `~/Revisions/<id>`, and, for each clone, `repos/<host>/<owner>/<name>.json` with the user's chosen entry file. Each override replaces the root of its row: `~/Revisions`, `os.UserConfigDir()/revisions`, or `os.UserCacheDir()/revisions`. Tests set all three overrides and never touch the real home directory. A repository id is `<host>/<owner>/<name>`, for example `github.com/ryan-ressmeyer/OpenIrisDPI`. Each segment becomes a directory name, so it holds only letters, digits, `.`, `_`, and `-`, and does not end in a dot. A host therefore carries no port.

### Process model

The binary binds `127.0.0.1` on port 4747, or the port given by `--port`. If the port is taken by another Revisions instance, which it tests with `GET /api/ping`, it opens the browser at that instance and exits. `--no-browser` suppresses opening the browser. The process runs until `POST /api/quit`, or until it is killed or the user logs out. `--version` prints `revisions <version>` and exits. The version is `dev` unless the build sets `main.version`, which the release build does from the tag; `GET /api/ping` reports the same value.

After `POST /api/update` has replaced the program, the server stops as it does on quit and the program starts the new one with the same arguments and environment, so it serves the same port with the same folders. On macOS and Linux it replaces itself with `execve`, keeping its process, its place under the launcher or terminal, and its output. Windows has no such call, so there the new program starts as a child in the same console window, and the old one exits. The environment variable `REVISIONS_RESTARTED=1` tells the new program that the browser tab is already open, so it opens none, and that the old one may still hold the port, so it retries binding for up to 30 s rather than handing over to it. The program removes the variable from its own environment at start.

### Request hardening

- The `Host` header must be `127.0.0.1:<port>` or `localhost:<port>`.
- A request that carries an `Origin` header must carry the server's own origin. Every request that is not `GET` or `HEAD` must carry it.
- Every `/api/` request except `GET /api/ping` must carry the per-process token in `X-Revisions-Token`. The server writes the token into `index.html` when it serves the page, as the content of `<meta name="revisions-token">`, and serves the page with `Cache-Control: no-store`. Images and the PDF are fetched with the header and shown through blob URLs, except SVG figures: an SVG can hold script, and a blob URL has the app's origin, so an SVG is shown through a `data:` URL, which opens in an opaque origin.
- A request that fails one of these checks is answered 403 with code `bad_host`, `bad_origin`, or `bad_token`.
- The server sends no CORS headers. The app shell is served with a Content-Security-Policy that allows only same-origin scripts. It also allows inline styles, `blob:` and `data:` images, `data:` fonts, `blob:` workers, and same-origin connections, and nothing else.
- Repository files are untrusted. They are served with `X-Content-Type-Options: nosniff`, a content type from a fixed allowlist, and `Content-Security-Policy: sandbox`. The UI never assigns manuscript text to `innerHTML`, and KaTeX runs with `trust` off.
- JSON bodies are capped at 8 MiB.

### HTTP contract

All bodies are JSON unless stated. An error response has the HTTP status and the body `{"error": {"code": "<code>", "message": "<text for the user>"}}`. Any extra fields named below sit inside the `error` object beside `code`. `R` stands for `/api/repos/{host}/{owner}/{name}`.

Every route can answer 404 `not_found` for an unknown route or a repository with no local clone, 400 `bad_json` for a body that does not parse, 413 `too_large` for a body over the cap, and 500 `internal` for a failure the server did not expect. A route under `R` that reads the working tree can answer 424 `git_missing`.

Names and semantics here are binding. An agent that must change the contract changes this section in the same commit and says so in its report.

#### Application

| Method and path | Result |
|---|---|
| `GET /api/ping` | `{app: "revisions", version}`. No token required. |
| `GET /api/env` | `{platform, git: {found, version}, latexmk: {found, version}, synctex: {found}}`. `platform` is `darwin`, `linux`, or `windows`. `version` is `""` when the program is not found. |
| `GET /api/settings` | `{authorId, authorName, buildTimeoutSeconds}`. |
| `PUT /api/settings` | Same shape, with every field required. Validates `authorId` as ASCII letters and digits, possibly empty, and `buildTimeoutSeconds` as 10 to 7200. Error: 400 `bad_settings`. |
| `GET /api/auth` | `{signedIn, user: {login, name, avatarUrl}, suggestedAuthorId, problem?}`. `user` is null when signed out, and when signed in while GitHub is unreachable. `problem` is `{code, message}`, distinguishing `auth_required`, `auth_override`, and host failures; it persists after proven rejection until reconnect or explicit sign-out. A first-use signed-out state has no problem. Credential read/write failures answer 500 `storage_failed`. Known expiry triggers serialized renewal before returning an account; a rejected account lookup can retry once with a newly rotated token. `suggestedAuthorId` is the initials of the account's name in upper case, or else its login, keeping ASCII letters and digits. |
| `POST /api/auth/device` | Starts the device flow. `{userCode, verificationUri, expiresIn, interval}`. Errors: 503 `not_configured` when the build has no OAuth client ID, 409 `auth_override` for an environment token override. |
| `POST /api/auth/device/poll` | `{status}` where status is `pending`, `ok`, `expired`, or `denied`. The page may poll at any rate: the server forwards a poll to GitHub only when GitHub's interval has passed and answers `pending` otherwise. With no sign-in in progress the status is `expired`. An issued complete pair is persisted before account validation. A failed identity lookup returns a host error rather than `ok`; transient failures retain the pair, clear old account and permission caches, and finish the device flow without exchanging its code again. A proven 401 disconnects. |
| `POST /api/auth/signout` | Deletes the stored credential and cancels a pending device flow, serialized with renewal and device completion. Answers like `GET /api/auth`. Error: 409 `auth_override` for an environment override. |
| `POST /api/auth/reconnect` | Attempts renewal when a refresh token exists, otherwise revalidates the current account without its cache. A newly saved pair still awaiting identity validation is revalidated first without minting another token. After a write error, explicit reconnect may unblock only the saved replacement token, never the consumed old token. Answers like `GET /api/auth`; signed out means the UI can start the existing device flow. Errors: 409 `auth_override` (replace/remove `REVISIONS_GITHUB_TOKEN` and restart), 500 `storage_failed`, or a host failure. Never replays an operation. |
| `POST /api/auth/device/cancel` | Cancels the pending device flow, serialized with poll completion, and answers `{}`. Later polls of that flow answer `expired`. |
| `POST /api/quit` | Cancels every running build, waiting until its processes are killed, and answers `{}`. The server then stops accepting connections, lets requests in flight finish for up to 30 s, and the program exits. |
| `GET /api/update` | `{version, available, notesUrl}`. `version` is the running version. `available` is the tag of a newer release, or `""`, and `notesUrl` is that release's page on GitHub, or `""`. |
| `POST /api/update/check` | Asks GitHub for the latest release at once, as the background check does, keeps the answer, and answers as `GET /api/update`. Errors: 409 `dev_build` from a build without a release version, which never asks; 502 `check_failed` when GitHub cannot be reached or does not answer with a release, keeping the last answer. |
| `POST /api/update` | Installs `available` over the running program and answers `{version}` with the new tag; then cancels running builds as quit does, stops the server as quit does, and restarts on the new program. Errors: 409 `no_update` when nothing newer is known, 409 `updating` while another update runs, 409 `not_writable` with `command` when the program's folder cannot be written, 502 `update_failed` with `command` when the download, the checksum, or the replacement fails. `command` is the platform's install command, the manual way to update. On any error the program is unchanged and keeps running. |
| `GET /api/repos` | Local clones, linked folders included, sorted by id: `[{id, path, linked, origin, branch, head}]`. `path` is the clone's folder. `linked` is true for a linked folder. `origin` is `remote.origin.url` as Git stores it, or `""`. `branch` is null on a detached HEAD. |
| `POST /api/link` | Body `{path}`, an absolute path or one starting with `~`. Links the Git repository that holds the folder (`git rev-parse --show-toplevel`) as the clone of the repository its `origin` names (`remote.origin.url`, read as Git stores it), and answers `{repo}`. Needs no sign-in and makes no call to GitHub. Linking the folder already linked is not an error. Errors: 400 `bad_request` for an empty or relative path, 422 `bad_repo` when the folder is missing, is not in a Git working tree, or has no `origin` on GitHub, 409 `repo_exists` when the repository has a clone in another folder, 424 `git_missing`. |
| `POST /api/open` | Body `{url}`. Brings a clone to the shared ref. `{repo, ref: {kind, name, sha}}` describes what is checked out afterwards: `kind` is `branch` with the local branch in `name`, or `commit` with an empty `name` on a detached HEAD. Errors: 400 `bad_url`, 401 `auth_required`, 404 `not_found`, 409 `auth_override` or `auth_changed`, 409 `dirty` with `files` as in `R/git/status`, 424 `git_missing`, 500 `storage_failed`, 502 `git_failed`, 502 `host_unreachable` when a fetch into an existing clone fails. |

#### Project and files

| Method and path | Result |
|---|---|
| `GET R/project` | `{entry, entryCandidates, entryFromConfig, engine, files: [{path, kind, size}]}`. `kind` is `text`, `image`, or `other`. `entry` is `""` when there is nothing to build. |
| `PUT R/entry` | Body `{path}`. Stores the chosen entry file in local state, not in the repository. Returns the project, as `GET R/project` does. Error: 400 `bad_entry` when the path is not one of `entryCandidates`. |
| `GET R/state` | One poll target: `{hashes: {<path>: <sha256>}, tree, build: {state, pdfVersion, stale}, git: {head, branch, dirty, unsent, behind}}`. `tree` is a hash of the path and kind of every file in `R/project`'s `files`: it changes when a file is added or removed, not when one is edited, and the UI then reloads the project. `hashes` covers text files up to 2 MiB; the server reads a file again only when its size or modification time changed, or its modification time is less than 2 s older than its last read, so a change that keeps both is not reported (a save still compares the bytes on disk). The first poll of a clone refreshes Git's index. `branch` is null on a detached HEAD. `dirty` counts untracked files. `unsent` and `behind` are those of `R/git/status`, so `behind` is as of the last fetch and is 0 on a detached HEAD and without an upstream. |
| `GET R/file?path=` | Raw bytes. `X-Revisions-Hash` holds the SHA-256 of the bytes and is also the `ETag`; a matching `If-None-Match` answers 304. Errors: 400 `bad_path`, 404 `not_found`. |
| `PUT R/file?path=` | Body `{baseHash, text}`. `{hash, written}`. Errors: 400 `bad_path`, 404 `not_found`, 409 `detached` on a detached HEAD, where the clone shows a snapshot that is never changed, 409 `stale` with the current `hash`, 422 `not_utf8`. A save never creates a file. |
| `POST R/reveal` | Opens the clone's folder in the system file manager (`open`, `xdg-open`, or `rundll32 url.dll,FileProtocolHandler`) and answers 204 without waiting for it. Error: 500 `open_failed` when the program cannot be started. |
| `GET R/remove/preview` | `{path, linked, files, commits, fingerprint}` for removing the clone from this computer. For a linked folder, `files` and `commits` are empty, because unlinking deletes nothing. Otherwise `files` is that of `R/git/status` and `commits` lists the commits reachable from HEAD or a local branch and from no remote-tracking branch or pull-request reference (`git log HEAD --branches --not --remotes --glob=refs/pull/*`), in the shape of the log's commits. `fingerprint` is a hash of all four. Error: 409 `not_removable` when the clone's folder, with symbolic links resolved, is not `<home>/<host>/<owner>/<name>`. |
| `POST R/remove` | Body `{fingerprint}`, that of the preview the user confirmed. While saves wait, recomputes the preview and answers 409 `changed` when its fingerprint differs, removing nothing. Otherwise cancels a running build, deletes the repository's build output, and either removes the entry from `links.json` or deletes the clone's folder. Answers 204. GitHub is never changed. Errors: those of the preview and 400 `bad_request` without a fingerprint. |

`text` in a save uses `\n` line breaks. The server maps it onto the bytes on disk as described under Byte-preserving saves.

`files` lists every tracked or untracked, non-ignored regular file, sorted by path. Symbolic links and submodules are left out. `text` is a file with a known text extension, such as `.tex` or `.bib`, of at most 2 MiB. `image` is PNG, JPEG, GIF, or PDF; the UI shows the first page of a PDF. Everything else is `other`.

`entryCandidates` holds the tracked `.tex` files with an uncommented `\documentclass`, sorted by path. An entry file, detected or configured, must have a name without a backtick, `$`, `"`, `\`, `%`, or control character; `latexmk` passes the name to a shell inside double quotes, where those would run a command, end the quoting, or expand a variable. When `.revisions.toml` names an entry, `entryFromConfig` is true and `entryCandidates` is empty; `entry` is then `""` if that file cannot be used. Otherwise `entry` is the user's stored choice while it is still a candidate, and the first candidate if not.

A file is served as `text/plain; charset=utf-8` when its kind is `text`, as its own type when it is a PNG, JPEG, GIF, or PDF, and as `application/octet-stream` otherwise.

#### Path containment

A `path` is relative to the repository root and uses forward slashes. The server answers 400 `bad_path` for an absolute path, a `.` or `..` component, a backslash, a colon, a NUL, a symbolic link as any component, and anything that is not a regular file. It also refuses every path inside a `.git` directory, because a write to hooks or configuration there would run code.

#### Build and SyncTeX

| Method and path | Result |
|---|---|
| `POST R/build` | Optional body `{final}`: `true` builds without comments (see Builds); no body builds with them. Starts a build, or returns the running one. 202 with the build status. Errors: 424 `latexmk_missing`, 409 `no_entry` when the project has no entry file, 400 `bad_json`. |
| `GET R/build` | `{state, startedAt, finishedAt, log, errors: [{path, line, message}], pdfVersion, stale, pdfFinal}`. `state` is `none`, `running`, `succeeded`, `failed`, `timeout`, or `canceled`. `pdfFinal` is true when the last good PDF was built without comments. |
| `DELETE R/build` | Cancels the running build, waits until its processes are killed, and returns the build status. With no build running it only returns the status. |
| `GET R/pdf` | The last good PDF. 404 `no_pdf` when no build has succeeded. |
| `GET R/pdf/log` | `{log, builtAt}`: the log of the build that made the last good PDF, capped at 1 MiB like `log`, and when that build finished. A later failed build does not change it. 404 `no_pdf` when no build has succeeded. |
| `GET R/synctex/forward?path=&line=&column=` | `{page, x, y, width, height}` in PDF points from the top-left of the page. `line` and `page` count from 1 and `column` from 0; `column` may be omitted. Errors: 400 `bad_path`, 400 `bad_query`, 404 `no_pdf`, 404 `no_match`, 424 `synctex_missing`. |
| `GET R/synctex/inverse?page=&x=&y=` | `{path, line, column}`. `path` is relative to the repository root. `column` is 0 when SyncTeX does not know it. Errors as for forward; 404 `no_match` also covers a location whose source lies outside the repository. |

`pdfVersion` is 0 until a build succeeds, increases by one on each successful build, and survives a restart. `stale` is true when the working tree differs from the tree the last good PDF was built from, and false while there is no PDF. `startedAt` and `finishedAt` are RFC 3339 times, or null when there is none. After a restart `state` is `none` until the next build. `log` holds the output so far while a build runs. An error in a file outside the repository has `path` `""`, `line` 0, and the whole output line as `message`.

#### Git and pull requests

| Method and path | Result |
|---|---|
| `GET R/git/status` | `{branch, head, upstream, upstreamGone, ahead, behind, unsent, files: [{path, status}], merging, conflicts, permissions: {push}, snapshot, finished, defaultBranch}`. `branch` is null on a detached HEAD, `upstream` is null when the branch has none, and `upstreamGone` is true when the branch tracked a GitHub branch that a fetch found removed, for example after its pull request was closed; `upstream` is then null and `ahead` and `behind` are 0. A branch that was never sent has `upstreamGone` false. `head` is empty before the first commit. `unsent` is the number of unsent commits: those reachable from the current branch and from no remote-tracking branch or pull-request reference (`git rev-list --count HEAD --not --remotes --glob=refs/pull/*`); it is 0 on a snapshot and before the first commit. `files` covers every change against HEAD, sorted by path; `status` is `modified`, `added`, `deleted`, `renamed`, `untracked`, or `conflicted`. `conflicts` lists the paths that are `conflicted`. `permissions.push` is false when signed out or when GitHub cannot be reached; the server asks GitHub at most every 30 s. An optional `authError: {code, message}` explains failure of the GitHub permission lookup without withholding local status; it is not inferred from `push:false`. Errors are cached for the same interval, and every auth transition invalidates the permission cache. `snapshot` is null on a branch; on a detached HEAD it is `{subject, date, returnTo}`: the subject and author date (ISO 8601) of the commit on screen, and the branch that going back switches to. `returnTo` is the branch most recently checked out that still exists locally (Git's `@{-n}`), else the remote's default branch (`origin/HEAD`), else null. `defaultBranch` is the remote's default branch (`refs/remotes/origin/HEAD`), or null when unknown. `finished: [{name, pull, fingerprint}]` lists the finished branches: local branches that tracked an `origin` branch a fetch found removed, whose commits are all kept on GitHub (`git rev-list <branch> --not --remotes --glob=refs/pull/*` lists nothing), leaving out the current branch while it has uncommitted changes. `pull` is the number of a pull request whose reference holds the branch tip, or 0. `fingerprint` is that of the branch's deletion preview, which for a finished branch lists no commits; the current branch has one too. |
| `GET R/git/diff?path=` | Unified diff of the working tree against HEAD, including untracked files and excluding ignored ones. `path` is optional and is taken literally, not as a pattern. Body is `{diff}`. Error: 400 `bad_path`. |
| `GET R/git/log?limit=` | `{commits: [{sha, parents, authorName, date, subject, refs}], pulls: [{number, title, state, headSha, headRef, url}]}`. Covers all local and remote branches, children before parents; pull-request references are left out. `limit` defaults to 200. `refs` holds `HEAD` and full ref names such as `refs/heads/main` and `refs/remotes/origin/main`. `date` is the author date in ISO 8601. `pulls` lists the open pull requests, and is empty when signed out or when GitHub cannot be reached. `authError` is null or `{code, message}` explaining the failed optional GitHub lookup, without withholding local commits. `state` is `open`, `closed`, or `merged`. |
| `GET R/git/commits/{sha}` | `{sha, message, authorName, date, diff}`. `sha` may be abbreviated. |
| `POST R/git/commit` | Body `{message}`. Stages every change and commits. Concludes a merge when one is in progress. Errors: 409 `detached`, 409 `conflicts` with `files`, 409 `nothing_to_commit`. |
| `POST R/git/fetch` | Fetches the branches and pull-request references of `origin`, pruning those removed on GitHub. Error: 502 `host_unreachable` when GitHub cannot be reached. |
| `POST R/git/pull` | Fetches, then merges the upstream branch. A conflict is not an error; `merging` and `conflicts` report it. Errors: 409 `detached`, 409 `no_upstream`, 409 `upstream_gone` when the fetch found the branch removed on GitHub, which leaves the working tree as it was, 409 `dirty` with `files` whenever there are uncommitted changes, checked before merging, so it refuses even when Git would merge. |
| `POST R/git/merge/abort` | Aborts the merge in progress. Error: 409 `not_merging`. |
| `POST R/git/push` | Pushes the current branch and sets its upstream. Errors: 403 `no_push_permission`, 409 `detached`, 409 `rejected` when the remote has new commits. |
| `GET R/git/force-push/preview` | Fetches, then `{remoteSha, commits}` listing the remote commits a force-push would erase, in the shape of the log's commits. `remoteSha` is empty when the remote has no such branch. Error: 409 `detached`. |
| `POST R/git/force-push` | Body `{expectedRemoteSha}`, the `remoteSha` of the preview. Pushes with `--force-with-lease=<branch>:<expectedRemoteSha>`. Errors: 403 `no_push_permission`, 409 `detached`, 409 `rejected` when the remote moved after the preview. |
| `POST R/git/branches` | Body `{name}`. Creates the branch at HEAD and switches to it. Uncommitted changes carry over. Errors: 400 `bad_branch`, 409 `branch_exists`. |
| `POST R/git/checkout` | Body `{branch}`, a branch name without `refs/` or `origin/`, or `{commit}`, a commit SHA that may be abbreviated. A branch that exists only on the remote gets a local branch that tracks it. A commit is checked out as a snapshot, on a detached HEAD; a clone already detached at it stays as it is. Errors: 400 `bad_request` when both are named, 404 `not_found`, 409 `dirty` with `files`. |
| `GET R/git/discard/preview` | `{diff, files, fingerprint}` for everything a discard would remove. `diff` is that of `R/git/diff` and `files` that of `R/git/status`. `fingerprint` is a hash of the diff, the files, and whether a merge is in progress. |
| `GET R/git/branches/delete/preview?name=` | `{name, head, commits, fingerprint}` for deleting the local branch `name`. `commits` lists the branch's commits reachable from no other local branch, remote-tracking branch, or pull-request reference (`git log <head> --not --exclude=<name> --branches --remotes --glob=refs/pull/*`), in the shape of the log's commits. `fingerprint` is a hash of `head` and those commits. Errors: 400 `bad_branch`, 404 `not_found`, 409 `current` for the current branch. |
| `POST R/git/branches/delete` | Body `{name, fingerprint}`, that of the preview the user confirmed. Recomputes the preview and answers 409 `changed` when its fingerprint differs, deleting nothing. Otherwise deletes the branch only if it still points at `head` (`git update-ref -d refs/heads/<name> <head>`), removes its tracking configuration (`branch.<name>.*`), and answers with the new status. It changes neither the working copy nor HEAD, so saves do not wait for it. GitHub is never changed. Errors: those of the preview, 400 `bad_request` without a fingerprint, and 409 `changed` when the branch moved before the deletion. |
| `POST R/git/discard` | Body `{fingerprint}`, that of the preview the user confirmed. Restores tracked files to HEAD and deletes untracked, non-ignored files. Also ends a merge in progress. Errors: 400 `bad_request` without a fingerprint, 409 `changed` when the preview would now differ, which discards nothing. |
| `POST R/pulls` | Body `{title, body, base, branch?}`. Opens a pull request from the current branch in one sweep. `base` defaults to the repository's default branch. On a branch other than the base, the branch is first sent as by `R/git/push` when it has no GitHub branch or commits its GitHub branch lacks. On the base branch, `branch` is required: the request creates `branch` at the current commit and switches to it, carrying uncommitted changes; moves the local base to `origin/<base>` only while it still points at that commit (`git update-ref` with the old value), so a base that moved meanwhile is left alone; sends `branch`; and opens the pull request with `branch` as its head. Returns the pull-request object, shaped as in the log. Refusals come before any step: 409 `detached`, 409 `merging`, 403 `no_push_permission` (asked afresh), 422 `pull_rejected` when the clone has no `origin/<base>`, 409 `nothing_to_propose` when no commit on the current branch is missing from `origin/<base>`, 409 `needs_branch` on the base without `branch`, 400 `bad_branch`, and 409 `branch_exists` when `branch` exists here or as `origin/<branch>`. A step can fail with 409 `base_moved` when the base moved meanwhile, after the branch was created; with the errors of push, `rejected` carrying Git's reason; or with 422 `pull_rejected` carrying GitHub's reason. An error after a completed step carries `done`, the completed steps among `branch`, `base`, and `sent`, in order. Nothing is retried. |

Every `POST` under `R/git/` answers with the new status, in the shape of `GET R/git/status`.

Routes that talk to GitHub (`fetch`, `pull`, `push`, both force-push routes, and `R/pulls`) answer 401 `auth_required` when signed out or after proven rejection. They answer 409 `auth_override` for a rejected environment override. All authenticated routes obtain credentials through the same serialized on-demand renewal path. A REST 401 invalidates only the credential used by that request, not a newer one. A failed network Git command is classified as auth loss only when an uncached `/user` lookup with that exact operation token also returns 401. A recovered or superseded credential answers 409 `auth_changed` with explicit retry guidance, rather than claiming the new sign-in is disconnected. It does not cause replay of Open, Git mutations, or PR creation; the user retries explicitly. Optional GitHub reads can carry the same `auth_changed` in `authError`. A route that runs Git answers 424 `git_missing` when Git is not installed and 502 `git_failed` when Git fails; the message carries Git's own. A failed call to GitHub is 502 `host_failed` with GitHub's reason, or 502 `host_unreachable`. A failed fetch of `origin` (in `R/git/fetch`, `R/git/pull`, the force-push preview, and `POST /api/open` with an existing clone or a fork's pull request) that is not proven auth loss and not a missing Git is 502 `host_unreachable`, because Git's error text cannot reliably tell an unreachable GitHub from other remote failures. A body that parses but lacks a required value is 400 `bad_request`. The token store failing is 500 `storage_failed`.

A path is `conflicted` when Git left it unmerged and the file still has a line that starts with `<<<<<<<` or `>>>>>>>`. The user resolves a conflict by editing the markers out in the raw editor; nothing is staged by hand. An unmerged path with no markers counts as resolved to what is in the working tree, so a conflicted binary file keeps the local version. `POST R/git/commit` is refused with `conflicts` while any path is `conflicted`.

### Opening a shared URL

The host parses the URL into a repository and a ref. Accepted forms are the repository root, `/tree/<branch>`, `/commit/<sha>`, and `/pull/<number>`. The repository root means the default branch. Everything after `/tree/` is the branch name, so a branch may contain slashes and a URL of a folder inside a branch is not accepted. Segments after the pull-request number are ignored.

1. Sign-in is required first. Without a token the server answers 401 `auth_required`. Then come 400 `bad_url`, 424 `git_missing`, and 404 `not_found` when GitHub does not show the repository or pull request to the account.
2. With no clone, the server clones into the clone location.
3. With a clone, the server fetches. If the clone already sits at the target commit, nothing changes. If the working tree is dirty and the target differs, the server answers 409 `dirty` and leaves the tree untouched. Dirty means changed or untracked files, or a merge in progress.
4. A branch URL checks out that branch, creating a tracking branch when needed, and fast-forwards it when possible. A local branch with unpushed commits cannot fast-forward and stays where it is, so the target commit of a branch URL is the commit that branch ends on. 404 `not_found` when the remote has no such branch.
5. A commit URL checks out the branch whose remote tip is that commit when exactly one exists and the local branch of that name is absent or can fast-forward to it. Otherwise it checks out the commit detached, as a snapshot, the same state as viewing an earlier version from the history: saves are refused and the editor is read-only until the user goes back to a branch or starts one. A clone that already sits at the commit stays on its branch. 404 `not_found` when the fetch did not bring the commit.
6. A pull-request URL checks out the head branch when the head is in the same repository. A pull request from a fork fetches `refs/pull/<n>/head` into `refs/remotes/pull/<n>` and checks it out as local branch `pr-<n>`, which has no upstream.

### Git execution

Every Git call goes through one function in `internal/gitx` that sets `GIT_TERMINAL_PROMPT=0` and, for network commands, supplies the token as an `http.<host url>.extraHeader` setting through `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_n`, and `GIT_CONFIG_VALUE_n`. The token never appears in arguments, in `.git/config`, or in logs. Commits use the user's Git identity when one is configured and otherwise the name and no-reply address of the signed-in GitHub account.

- The same function sets `LC_ALL=C`, an empty `GIT_ASKPASS`, and `GIT_OPTIONAL_LOCKS=0`, and runs Git directly, never through a shell. A network command also empties `credential.helper`, so only the signed-in account's token is used, and sets `url.<host url>.insteadOf` to each of the host's SSH spellings (`git@github.com:` and `ssh://git@github.com/`), so a linked repository whose `origin` uses SSH goes over HTTPS with the token, and `.git/config` is left as it is.
- Output is read only in machine formats: `status --porcelain=v2 -z`, `push --porcelain`, and `--format` strings with unit separators.
- The diff against HEAD is computed through a scratch copy of the index, so reading a diff stages nothing in the clone.
- Every fetch of `origin` names its refspecs on the command line, `+refs/heads/*:refs/remotes/origin/*` and `+refs/pull/*/head:refs/pull/*/head`, with `--prune`, so the clone keeps GitHub's pull-request references as of the last fetch and `.git/config` is left as cloned. The log leaves `refs/pull/*` out. The fork fetch of `POST /api/open` step 6 names only its own refspec.
- The server serializes requests that change a clone. A save waits while a Git operation that changes the working copy or HEAD runs: commit, merge and merge abort, checkout and branch creation, discard, the local steps of `R/pulls` (creating the new branch and moving the base), and the checkout done by `POST /api/open`. Each such operation checks for uncommitted changes while saves wait, and a save checks for a snapshot and writes in one step, never in the middle of such an operation. A save never waits on the network: fetches, pushes, and calls to GitHub run outside that wait, so `R/git/pull` and `POST /api/open` fetch first and then check and change the clone while saves wait.
- The complete credential record (access token, optional refresh token, and optional absolute access/refresh expiry times) is stored in the operating-system keychain. When keychain writes are unavailable, or `REVISIONS_TOKEN_STORE=file`, it is stored by atomic temporary-file replacement in a mode-0600 file in the settings directory. Reads accept legacy plain tokens. A fallback file takes precedence over the keychain; sign-out leaves an empty non-secret file marker so a stale keychain entry cannot resurrect credentials. Keychain read errors without an authoritative file, corrupt records, and failed persistence are surfaced. Deleting an authoritative file sign-in does not require its inactive keychain; failure to delete an active keychain sign-in is surfaced, with a marker preventing resurrection. Every write atomically stages the full new record as the authoritative private file before attempting keychain migration. Only a successful keychain Set allows removal of that file; failed cleanup returns a storage error while leaving the new record recoverable across restart. A failed or ambiguous credential write blocks automatic use in that process. Explicit reconnect can re-read and validate the saved replacement without another rotation; an absent, unreadable, or old record stays blocked until a new sign-in or successful sign-out.
- Renewal uses `grant_type=refresh_token` and the device-flow OAuth client ID, never a client secret. A returned replacement pair is stored together, and its identity is checked before reporting successful renewal. A transient identity-check failure keeps the newly persisted pair for the next lookup. No `offline_access`, artificial expiry, background keepalive, or periodic forced sign-in is added [7].

### Host seam

`internal/host` defines one interface: parse a URL, parse a clone's `origin` URL (HTTPS, SSH, or a clone URL of the configured web base), run the device flow, describe the user, report repository permissions, read, list, and create pull requests, and give the clone URL, the Git authentication header, and the SSH prefixes Git rewrites to the web base. `internal/host/github` is the only implementation. Its web and API base URLs come from `REVISIONS_GITHUB_URL` and `REVISIONS_GITHUB_API_URL` when set, which is how tests point it at `githubfake` and at local bare repositories. The OAuth client ID is the variable `ClientID` in `internal/host/github/github.go`, its one home, which the release build compiles in as it stands. It is public, not a secret. `REVISIONS_GITHUB_CLIENT_ID` overrides it when set, and an empty value turns sign-in off. `REVISIONS_GITHUB_TOKEN` bypasses sign-in; device sign-in, sign-out, and reconnect report an explicit configuration error while it is set.

- The host segment of a repository id is always `github.com`, and shared URLs are always `github.com` URLs, whatever the base URLs are.
- The device-flow endpoints are served from the web base URL. When that is not an HTTP URL, as in tests where it is a `file://` directory of bare repositories, they are served from the API base URL.
- `internal/host/githubfake` fakes exactly the endpoints the GitHub implementation calls. `internal/host/githubfake/cmd/githubfake` runs it as a process for the end-to-end tests; its usage is at the top of that file.

### Byte-preserving saves

The server holds one lock per file and performs each save as follows.

1. Read the file and compare its SHA-256 with `baseHash`. A mismatch answers 409 `stale`.
2. View the disk bytes as lines, treating `\r\n`, `\n`, and `\r` each as one line break.
3. Find the longest common prefix and suffix between that view and the incoming text.
4. Keep the original bytes of the prefix and suffix. Encode the changed middle with the file's majority line ending.
5. If nothing changed, do not write. Otherwise write a temporary file in the same directory and rename it over the original, keeping the file mode.

A leading UTF-8 byte-order mark is not part of the text: the one on disk is kept whether or not `text` carries it. A `\r\n` or `\r` in `text` counts as one line break. On a tie the majority line ending is `\n`, then `\r\n`.

A file that is not valid UTF-8 is served for reading and refuses saves with 422 `not_utf8`.

### Builds

- The command is `latexmk -norc` with the engine flag, `-interaction=nonstopmode`, `-file-line-error`, `-synctex=1`, `-no-shell-escape`, and `-outdir` in the build cache. The working directory is the entry file's directory. `-norc` matters because a `latexmkrc` is executable Perl.
- The output directory mirrors the source directories below the entry file's directory, because TeX writes the `.aux` file of `\include{sub/chapter}` into `sub/` there and does not create it.
- A build empties the output directory first unless the empty file `.revisions-ok` there says the previous build succeeded; a successful build writes it, and every build removes it before running. `latexmk` records a failed step and, until one of its sources changes, skips it and reports only "gave an error in previous invocation". A `.bcf` or `.aux` that a failed run left malformed can also keep a later build failing after the source is fixed. Neither `-g` nor `-gt` recovers from a malformed `.bcf`. The cost is that the first build after a failure is a full build.
- The UI explains a failed build's `errors` with core's `marginNoteTrouble`, which reads the project's `.tex` files. When the errors include `Float(s) lost` or `Not in outer par mode` and the files hold comments (a `\comment`, or a changes macro with `comment=`), it returns an explanation and the comments that sit inside a figure, table, tabular, minipage or other box, caption, footnote, abstract, or `frontmatter`, with their file and line. It knows only these standard names. Comments inside a template's own boxes get the explanation but are not named. When the entry file lacks a current inline-notes block (core's `needsInlineNotes`), the panel offers one button that asks for, and on approval applies, `ensurePreamble`'s edits without an author, as below, and starts a build.
- Comments are todonotes margin notes, which LaTeX cannot place inside floats, boxes, table cells, footnotes, or boxed abstracts. Core's `ensurePreamble` writes, once, a block of whole lines marked `% Added by Revisions` on the line after the `\usepackage` that loads `changes` (or just before `\begin{document}` with a new `\usepackage{changes}`), in the line endings of the line before. Guarded by `\ifdefined\setuptodonotes\ifdefined\AddToHook`, it sets todonotes to `inline` locally: in inner mode on `cmd/todo/before` (with `inlinewidth=10em`), after `\@arrayparboxrestore` (floats, minipages, `\parbox`, p columns, footnotes), and in `abstract` and `frontmatter`. Each setting ends with the group of its place, so later body comments stay margin notes. `web/src/core/changes/compile.test.ts` checks each place with every installed engine by printing, from test-only hooks on todonotes' two drawing commands, whether each comment was drawn inline or in the margin.
- `ensurePreamble` also writes, once and just before that block, a second block marked `% Added by Revisions` that lays comments out. `changes` draws a highlight as `\colorbox`, which cannot break across lines. When `highlightmarkup` is the default `background`, LaTeX has hooks, and tikzmark's highlighting library is installed, the block redefines the markup with `\sethighlightmarkup`: the text is typeset as it is between tikzmark's `\StartHighlighting` and `\StopHighlighting`, and on the next run the library draws the band behind it from the recorded positions, in the `shipout/background` hook, across line and page breaks. The colour is copied to a global colour per highlight, since `authorcolor` is local and the band is drawn at shipout, and the band's height and depth are fixed from that place's `\baselineskip`. Highlighters that split the text into words, such as ulem, stop the build on `\SI`, natbib or `cite` citations with options, and on plain `\cite` with hyperref; this one never reads the text. Otherwise highlights stay `\colorbox`. Guarded like the first block, the rest sets notes in `\footnotesize` and, from a hook on todonotes' `\@todonotes@drawMarginNoteWithLine`, writes `\RevisionsMarginNotes` to the `.aux` the first time a margin note is drawn. At `\begin{document}` of the next run, when it is defined, `\marginparwidth` becomes at least 2in and `\paperwidth`, with `\pdfpagewidth` or LuaTeX's `\pagewidth`, grows so that the text, `\marginparsep`, the notes and a quarter inch fit. `latexmk` reruns because the `.aux` changed. Without margin notes, as with the `final` option, the line is not written and the page keeps its size. The width is measured from `\oddsidemargin`, so in two-sided and two-column layouts notes in the left margin stay narrow, and the middle lines of a band span the text width, past a minipage or column. The compile tests print the page and note widths from a test-only `\AtEndDocument` probe, and the page of each band from a hook on the library's `\hl@draw`.
- Revisions writes none of its preamble lines without the user's approval. `ensurePreamble` returns an `Outcome`: the edits for the whole set, or a refusal. The UI's `prepareEntry` shows the edits in `PreambleDialog` and continues only on approval: when the entry file is open, the edits go into the editor in the same transaction as the comment or tracked change, so one Undo takes both back; otherwise the file is saved with `PUT R/file` and the hash it was loaded with, before the change. A block counts as current when the code after its marker line, up to the next block's marker or `\begin{document}`, begins with the block's own code, both compared with `%` remarks removed, every run of white space as one space, and no space after a command word. A block that differs is replaced from its marker line to its first line whose code is `\fi\fi`, each block's last; with no such line, `ensurePreamble` refuses, naming the marker's line.
- A build without comments adds `-usepretex=` with fixed TeX code that gives `changes` its `final` option through `\PassOptionsToPackage`, and, with LaTeX's hooks, also clears `changes`' draft flag after the package loads, so that an explicit `\usepackage[draft]{changes}` does not win. `changes` reads that flag as it typesets each change, so the text appears with every tracked change accepted and no notes or highlights, and the layout block keeps the paper's width. This line is the server's only TeX: it belongs to the command, like `-no-shell-escape`, and the browser never sends TeX to run. The build writes to its own output directory, `final` beside `out`, because `latexmk` does not rerun when only the code before the entry file changes. Its PDF is promoted to `good` like any other, and `good`'s metadata records that it was built without comments.
- The engine is `pdflatex` unless `.revisions.toml` sets `engine` to `xelatex` or `lualatex`.
- One build runs per repository. The timeout is read from settings when the build starts. On timeout or cancel, the whole process group is killed.
- The server keeps the last 1 MiB of output and extracts `file:line: message` errors from it.
- On success the PDF, its `.synctex.gz`, and the build's log are copied to a `good` directory, and the working-tree fingerprint and finish time are recorded. A failed build never touches `good`.
- The fingerprint is a hash over the entry file, the engine, and the path, size, and modification time of every tracked or untracked non-ignored file.
- Tool discovery searches `PATH`, then `/Library/TeX/texbin`, `/usr/local/texlive/*/bin/*`, `~/Library/TinyTeX/bin/*`, and the MiKTeX install directories. The directory found is prepended to the build's `PATH`.
- SyncTeX uses the `synctex` command-line tool from the same directory, run in the entry file's directory against the `good` PDF.

Compilation is a trusted-local operation. Disabling shell escape and `latexmkrc` removes the direct code-execution paths, but TeX can still read files the user can read.

### Editor model

- The editor is one CodeMirror instance per open file. The document is always the exact source text. Rich mode adds decorations computed by core; Source mode shows the same document without them. No second representation of the document exists.
- Core's scanner is tolerant: it never throws, and the source ranges of its nodes tile the input exactly. Anything it does not recognize is plain text, which the editor shows as raw source.
- A rendered construct is revealed as source when the selection touches its range. `changes` markup is the exception: its macro syntax stays hidden and atomic in Rich mode, and core's `guardEdit` redirects plain edits that would delete part of it. With Markup off, `buildPlan`'s `markup: false` also hides deleted text, old text, and notes, and `guardEdit(…, markup = false)` protects them the same way.
- Core's plan marks each single line break inside running prose as a `softbreak` widget, which never reveals, so CodeMirror joins the two lines into one visual line. Deleting it arrives as the deletion of that `\n`; core's `joinSoftBreak` turns that into one space. Document line numbers are unchanged, so SyncTeX and go-to-line keep working; Rich mode shows no line-number gutter.
- Tracked changes are a transaction filter. Core maps each user edit plus the author ID to the edit that should be applied instead.
- Authentication never replaces a mounted Home or Project view. Reconnect reuses the device-flow content in a native modal, which can be stacked above a retained PR form. Cancellation stops polling and cancels the server flow. A persistent connection notice does not block local work. Auth loss from an optional GitHub lookup is delivered through `authError`; the API client notifies the app without rejecting the successful local response. Successful reconnect/sign-out, and `auth_changed` after automatic renewal, refresh read-only identity, permissions, and history and invalidate open destructive previews, without replaying network operations or changing author settings.
- Autosave sends the whole document text with the base hash 1 s after the last change, and before any build or Git operation. The UI polls `GET R/state` every 2 s and on focus, and reloads any file whose hash changed and that has no pending edits.
- The open file loads first. Every other `.tex` and `.bib` text file then loads in parallel, so labels and citation keys resolve across files without a build; their status re-renders when the files arrive.
- Core's `definedMacros` replays the macro definitions of the open file's document, which is the entry file when that includes the open file and otherwise the open file alone, in the order TeX reads them, so a later definition wins. Definitions inside a group or a command's argument are skipped, as are bodies over 10 000 characters. `buildPlan` gives each formula the macros it uses, directly or through other macros, as KaTeX's `macros` option (`mathMacros`); a formula whose macros refer to themselves or would expand past 20 000 characters gets none and fails as an unknown macro does. A use of a parameter-free macro whose body is plain text becomes a `value` widget in prose and table cells. Definitions in the body are left undecorated.
- KaTeX runs once per distinct formula and set of macro definitions it uses, so a changed definition redraws only the formulas that use it, and figures are rasterised once per path; a widget scrolled back into view reuses that output. Widgets compare equal when their data is equal, so a re-plan with nothing changed keeps every widget's DOM. CodeMirror draws only about 1000 px beyond the visible area and offers no supported setting to draw more, so the cost of drawing a new line is what keeps scrolling smooth.

### Updates

A build whose version is a release version, `vX.Y.Z`, asks GitHub for the latest release when it starts and every 6 hours after that, in the background, so no request and not the start waits for it. It also asks when the user presses Check for updates, through `POST /api/update/check`, which waits for the answer and reports a failure as `check_failed`. A `dev` build, or one stamped with anything else, never asks. The request is `GET https://api.github.com/repos/ryan-ressmeyer/revisions/releases/latest`, the documented latest-release API, which answers with the newest release that is neither a draft nor a prerelease [6]. It goes out with `User-Agent: revisions`, `Accept: application/vnd.github+json`, and Go's `Accept-Encoding: gzip`, through its own HTTP client: no token, no cookie, no query, nothing about the user or their manuscripts. Only `tag_name` is read. A failed check keeps the last answer, and in the background it is silent. A tag is offered only when it has the form `vX.Y.Z` and is higher, field by field as numbers, than the running version, so `v0.10.0` is newer than `v0.9.0`, and a pre-release or a lower version is never offered.

An update downloads `revisions-<os>-<arch>` (with `.exe` on Windows) and `SHA256SUMS` from `https://github.com/ryan-ressmeyer/revisions/releases/download/<tag>/`, following redirects only while they stay on HTTPS, and accepts at most 200 MiB. It writes the program to a temporary file in the folder of the running program (the real path, with symbolic links resolved), checks its SHA-256 against the line for its name, gives it the mode of the old program, and renames it over the old one. A rename makes a new file, so macOS does not reuse the code signature it cached for the old one. Windows can neither overwrite nor delete a running program but can rename it, so there the old program is first renamed to `revisions.exe.old` and the new one moved in; if that fails the old name is restored. On Windows every start tries to remove `revisions.exe.old` beside the program for a few seconds, which succeeds once the old process has exited. When the folder cannot be written, which is checked first by creating the temporary file, the update stops with `not_writable` and the install command.

`REVISIONS_RELEASES_URL` replaces both addresses, for tests only: the latest release is then read from `<it>/latest` and the files from `<it>/download/<tag>/`. Tests that run a program stamped with a release version set it, so no test contacts GitHub.

### Releases and installation

Pushing a tag that starts with `v` runs `.github/workflows/release.yml` [3]. It builds the web UI once, then cross-compiles with `CGO_ENABLED=0` for `darwin/arm64`, `darwin/amd64`, `linux/amd64`, `linux/arm64`, and `windows/amd64`, setting `main.version` to the tag. Every dependency builds without cgo: go-keyring uses `/usr/bin/security` on macOS, D-Bus in pure Go on Linux, and system calls on Windows. The Go linker ad-hoc signs the `darwin/arm64` binary, which Apple silicon requires. The workflow publishes a GitHub Release with `gh`, holding `revisions-<os>-<arch>` (with `.exe` on Windows), `install.sh`, `install.ps1`, and `SHA256SUMS` in `sha256sum` format. It uses only GitHub's own actions.

The install scripts download from `https://github.com/ryan-ressmeyer/revisions/releases/latest/download`, which GitHub redirects to the newest release that is neither a draft nor a prerelease. `REVISIONS_DOWNLOAD_URL` replaces that address, which is how `cmd/revisions/install_test.go` runs them against a local file server. Each script checks the program against `SHA256SUMS` before replacing anything, stops a running copy started from the launcher, moves the new program into place, and reports whether Git and `latexmk` were found.

| Platform | Script | Program | Launcher |
|---|---|---|---|
| macOS | `install.sh` | `~/Applications/Revisions.app/Contents/MacOS/revisions` | the `Revisions.app` bundle, with `LSUIElement` so it has no Dock icon |
| Linux | `install.sh` | `~/.local/bin/revisions` | `$XDG_DATA_HOME/applications/revisions.desktop` |
| Windows | `install.ps1` | `%LOCALAPPDATA%\Programs\Revisions\revisions.exe` | `Revisions.lnk` in the user's Start menu, opening a minimized console window that quits Revisions when closed |

The programs are not signed by a developer. `curl` does not set the `com.apple.quarantine` attribute, so Gatekeeper does not assess the app [4], and `Invoke-WebRequest` does not add the Mark of the Web, so SmartScreen does not stop the program [5]. The installer test checks both on CI's macOS and Windows runners. A program downloaded through a browser does carry those marks, which is why the instructions use the scripts.


- Behaviour is written test-first. Each Scenario in `specs/overview.md` maps to at least one automated test, recorded in `docs/scenario-tests.md`.
- Go tests use real Git repositories in temporary directories and the real `latexmk` when it is installed. Tests that need TeX skip when it is absent.
- No abstraction has a single caller-facing purpose it does not yet serve. The host seam is the one deliberate exception, because the overview requires it.
- A deliberate shortcut carries a `ponytail:` comment that names its ceiling and the upgrade path.
- `make test` runs every unit test, `make e2e` runs Playwright, `make lint` runs `gofmt`, `go vet`, `tsc`, and Biome, and `make build` produces `bin/revisions`.

## Alternatives considered

**All-TypeScript on Node.** One language and shared types, but the collaborator would need a Node runtime, or the project would depend on single-executable packaging that is still unstable. Rejected by the user in favour of Go [2].

**A Git library instead of the Git program.** Pure-Go and JavaScript Git libraries do not perform three-way merges, which pull requires. Detecting and guiding a Git install matches the TeX approach [2].

**A GitHub App instead of an OAuth App.** Its tokens reach only repositories where the app is installed, which is narrower. It also requires the author to install the app on every manuscript repository and on any fork a collaborator pushes to. The OAuth App with the device flow needs no per-repository setup [2].

**Parsing `.synctex.gz` in the browser.** It would remove the dependency on the `synctex` tool. Every supported TeX distribution ships the tool, so the parser is not needed yet.

**A LaTeX parsing library.** Available parsers build a full syntax tree and are not designed to tolerate half-typed input on every keystroke. The inline view needs only a shallow structure with exact offsets.

## Unresolved questions

None.

## Sources

- [1] `notes/grill-rewrite-overview-01.md`. Interview, session 01, 2026-11-09. Q1 gives the motivation for the rewrite.
- [2] `notes/decisions-v1-kickoff.md`. Stack choice, delegated decisions, and the build spike, 2026-11-10.
- [3] `notes/feedback-demo-02.md`. Publication decisions: GitHub Releases on the public repository under the MIT licence, 2026-11-11.
- [4] Apple Developer Forums, threads 706442 and 127175: tools such as `curl` do not quarantine what they download, so Gatekeeper is not invoked. https://developer.apple.com/forums/thread/706442
- [5] Microsoft, about_Execution_Policies (PowerShell 5.1): `Invoke-WebRequest` and `Invoke-RestMethod` may not add the Mark of the Web. https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_execution_policies?view=powershell-5.1
- [6] GitHub REST API, "Get the latest release": the most recent non-prerelease, non-draft release. https://docs.github.com/en/rest/releases/releases#get-the-latest-release
- [7] Owner's approved auth recovery plan, 2026-11-13, and GitHub's OAuth App expiring-token/device-flow renewal contract: https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#expiring-access-tokens.
