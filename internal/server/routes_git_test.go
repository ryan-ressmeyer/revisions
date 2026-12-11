package server

import (
	"encoding/json"
	"fmt"
	"maps"
	"net"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

type statusBody struct {
	Branch   *string
	Head     string
	Upstream *string
	Ahead    int
	Behind   int
	Files    []struct{ Path, Status string }
	Merging  bool
	// Conflicts and Permissions are pointers so a missing field is noticed.
	Conflicts   *[]string
	Permissions *struct{ Push bool }
	Unsent      *int
}

func (st statusBody) files() string {
	var parts []string
	for _, f := range st.Files {
		parts = append(parts, f.Status+" "+f.Path)
	}
	return strings.Join(parts, ", ")
}

type commitBody struct {
	SHA        string
	Parents    []string
	AuthorName string
	Date       string
	Subject    string
	Refs       []string
}

type pullBody struct {
	Number  int
	Title   string
	State   string
	HeadSHA string `json:"headSha"`
	HeadRef string `json:"headRef"`
	URL     string
}

type logBody struct {
	Commits []commitBody
	Pulls   []pullBody
}

type previewBody struct {
	RemoteSHA *string `json:"remoteSha"`
	Commits   []commitBody
}

func shas(commits []commitBody) []string {
	out := []string{}
	for _, c := range commits {
		out = append(out, c.SHA)
	}
	return out
}

// newOpened is a signed-in server with owner/name cloned and on main.
func newOpened(t *testing.T) *hosted {
	t.Helper()
	h := newSignedIn(t)
	h.open(t, repoURL)
	return h
}

func (h *hosted) status(t *testing.T) statusBody {
	t.Helper()
	return ok[statusBody](t, h.call(t, "GET", testRepo+"/git/status", nil))
}

func (h *hosted) commit(t *testing.T, message string) statusBody {
	t.Helper()
	return ok[statusBody](t, h.call(t, "POST", testRepo+"/git/commit", map[string]string{"message": message}))
}

func (h *hosted) head(t *testing.T) string { t.Helper(); return gitIn(t, h.clone, "rev-parse", "HEAD") }

func TestGitStatus(t *testing.T) {
	h := newOpened(t)
	st := h.status(t)
	if st.Branch == nil || *st.Branch != "main" || st.Head != h.head(t) || st.Upstream == nil || *st.Upstream != "origin/main" ||
		st.Ahead != 0 || st.Behind != 0 || st.Files == nil || len(st.Files) != 0 || st.Merging ||
		st.Conflicts == nil || len(*st.Conflicts) != 0 || st.Permissions == nil || !st.Permissions.Push {
		t.Fatalf("clean clone: %+v", st)
	}

	write(t, h.clone, "main.tex", "changed\n")
	write(t, h.clone, "new section.tex", "a name with a space\n")
	write(t, h.clone, "sections/results.tex", "nested\n")
	os.Remove(filepath.Join(h.clone, "refs.bib"))
	if got := h.status(t).files(); got != "modified main.tex, untracked new section.tex, deleted refs.bib, untracked sections/results.tex" {
		t.Fatalf("files: %s", got)
	}

	// A local commit is ahead of the remote; a detached HEAD has no branch.
	if st := h.commit(t, "Local work"); st.Ahead != 1 || st.Behind != 0 || len(st.Files) != 0 {
		t.Fatalf("after a commit: %+v", st)
	}
	gitIn(t, h.clone, "switch", "--quiet", "--detach")
	if st := h.status(t); st.Branch != nil || st.Upstream != nil || st.Head != h.head(t) {
		t.Fatalf("detached: %+v", st)
	}

	wantError(t, h.call(t, "GET", "/api/repos/github.com/owner/absent/git/status", nil), 404, "not_found")
}

// Scenario: Read-only collaborator.
func TestReadOnlyCollaborator(t *testing.T) {
	h := newOpened(t)
	h.fake.SetPush("owner/name", false)
	remote := gitIn(t, h.bare, "rev-parse", "main")

	if st := h.status(t); st.Permissions == nil || st.Permissions.Push {
		t.Fatalf("status offers pushing to a read-only repository: %+v", st.Permissions)
	}
	// The status is polled every two seconds; GitHub is not asked each time.
	before := h.fake.Requests("GET /repos/owner/name")
	for range 5 {
		h.status(t)
	}
	if n := h.fake.Requests("GET /repos/owner/name") - before; n != 0 {
		t.Errorf("five status polls made %d permission requests", n)
	}

	write(t, h.clone, "main.tex", "a suggestion\n")
	h.commit(t, "Suggest")
	wantError(t, h.call(t, "POST", testRepo+"/git/push", nil), 403, "no_push_permission")
	wantError(t, h.call(t, "POST", testRepo+"/git/force-push", map[string]string{"expectedRemoteSha": remote}), 403, "no_push_permission")
	if got := gitIn(t, h.bare, "rev-parse", "main"); got != remote {
		t.Fatalf("the remote moved to %s", got)
	}

	// Push asks GitHub afresh, so access granted a moment ago counts.
	h.fake.SetPush("owner/name", true)
	if st := ok[statusBody](t, h.call(t, "POST", testRepo+"/git/push", nil)); st.Ahead != 0 || !st.Permissions.Push {
		t.Fatalf("after access was granted: %+v", st)
	}
	if got := gitIn(t, h.bare, "rev-parse", "main"); got != h.head(t) {
		t.Fatalf("remote main = %s, want %s", got, h.head(t))
	}
}

// Scenario: Open a pull request.
func TestOpenAPullRequest(t *testing.T) {
	h := newOpened(t)
	base := h.head(t)

	st := ok[statusBody](t, h.call(t, "POST", testRepo+"/git/branches", map[string]string{"name": "gale/intro-edits"}))
	if st.Branch == nil || *st.Branch != "gale/intro-edits" || st.Upstream != nil {
		t.Fatalf("new branch: %+v", st)
	}
	write(t, h.clone, "main.tex", "a clearer introduction\n")
	h.commit(t, "Clarify the introduction")
	head := h.head(t)

	// The branch was never sent: the pull request sends it first.
	pull := map[string]string{"title": "Clarify the introduction", "body": "See the first paragraph.", "base": "main"}
	created := ok[pullBody](t, h.call(t, "POST", testRepo+"/pulls", pull))
	if st := h.status(t); st.Upstream == nil || *st.Upstream != "origin/gale/intro-edits" || st.Ahead != 0 {
		t.Fatalf("after the pull request: %+v", st)
	}
	if got := gitIn(t, h.bare, "rev-parse", "gale/intro-edits"); got != head {
		t.Fatalf("GitHub's branch is at %s, want %s", got, head)
	}
	want := pullBody{Number: 1, Title: "Clarify the introduction", State: "open", HeadSHA: head, HeadRef: "gale/intro-edits", URL: "https://github.com/owner/name/pull/1"}
	if created != want {
		t.Fatalf("created %+v, want %+v", created, want)
	}

	// The commit graph lists the pull request against its head commit.
	log := ok[logBody](t, h.call(t, "GET", testRepo+"/git/log", nil))
	if len(log.Pulls) != 1 || log.Pulls[0] != want {
		t.Fatalf("log pulls = %+v", log.Pulls)
	}
	if got := shas(log.Commits); !slices.Equal(got, []string{head, base}) {
		t.Fatalf("log commits = %v, want %v", got, []string{head, base})
	}
	tip := log.Commits[0]
	if !slices.Equal(tip.Refs, []string{"HEAD", "refs/heads/gale/intro-edits", "refs/remotes/origin/gale/intro-edits"}) ||
		!slices.Equal(tip.Parents, []string{base}) || tip.Subject != "Clarify the introduction" || tip.AuthorName != "Gale Harper" || tip.Date == "" {
		t.Fatalf("head commit = %+v", tip)
	}
	if root := log.Commits[1]; !slices.Equal(root.Refs, []string{"refs/heads/main", "refs/remotes/origin/main"}) || root.Parents == nil || len(root.Parents) != 0 {
		t.Fatalf("root commit = %+v", root)
	}
}

// pullError is an error answer of R/pulls with the steps it completed.
type pullError struct {
	Code    string
	Message string
	Done    []string
}

func pullFailed(t *testing.T, h *hosted, body map[string]string, status int, code string) pullError {
	t.Helper()
	rec := h.call(t, "POST", testRepo+"/pulls", body)
	wantError(t, rec, status, code)
	var e struct{ Error pullError }
	json.Unmarshal(rec.Body.Bytes(), &e)
	return e.Error
}

// Scenario: Pull request from the shared branch.
func TestPullRequestFromTheSharedBranch(t *testing.T) {
	h := newOpened(t)
	sent := h.head(t)
	write(t, h.clone, "main.tex", "first revision\n")
	h.commit(t, "Revise the opening")
	write(t, h.clone, "refs.bib", "% second revision\n")
	h.commit(t, "Revise the references")
	unsent := h.head(t)
	write(t, h.clone, "notes.tex", "not part of the pull request\n")

	created := ok[pullBody](t, h.call(t, "POST", testRepo+"/pulls",
		map[string]string{"title": "Revisions", "body": "Two edits.", "base": "main", "branch": "gale/revisions"}))
	if created.HeadRef != "gale/revisions" || created.HeadSHA != unsent || created.Number != 1 {
		t.Fatalf("created %+v", created)
	}
	st := h.status(t)
	if st.Branch == nil || *st.Branch != "gale/revisions" || st.Head != unsent || st.Upstream == nil || *st.Upstream != "origin/gale/revisions" || st.Ahead != 0 {
		t.Fatalf("status after: %+v", st)
	}
	// The uncommitted change came along and is still uncommitted.
	if st.files() != "untracked notes.tex" {
		t.Fatalf("files after: %s", st.files())
	}
	// The base matches GitHub again; the new branch is on GitHub.
	if local, remote := gitIn(t, h.clone, "rev-parse", "main"), gitIn(t, h.clone, "rev-parse", "origin/main"); local != sent || remote != sent {
		t.Fatalf("main = %s, origin/main = %s, want both %s", local, remote, sent)
	}
	if got := gitIn(t, h.bare, "rev-parse", "gale/revisions"); got != unsent {
		t.Fatalf("GitHub's branch is at %s, want %s", got, unsent)
	}
	if got := gitIn(t, h.bare, "rev-parse", "main"); got != sent {
		t.Fatalf("GitHub's main moved to %s", got)
	}
}

// Scenario: Nothing to propose, and the other refusals that come before any step.
func TestPullRequestRefusesBeforeAnyStep(t *testing.T) {
	h := newOpened(t)
	// The clone's refs include where HEAD is.
	refsOf := func(t *testing.T, dir string) string {
		return refsOf(t, dir) + "\nHEAD " + gitIn(t, dir, "rev-parse", "--symbolic-full-name", "HEAD")
	}
	unchanged := func(before, bare string) {
		t.Helper()
		if refsOf(t, h.clone) != before || refsOf(t, h.bare) != bare {
			t.Fatalf("refs changed:\n%s\n%s", refsOf(t, h.clone), refsOf(t, h.bare))
		}
	}
	pull := func(branch string) map[string]string {
		return map[string]string{"title": "Revisions", "base": "main", "branch": branch}
	}
	before, bare := refsOf(t, h.clone), refsOf(t, h.bare)
	pullFailed(t, h, pull("gale/new"), 409, "nothing_to_propose")
	// A branch of its own with nothing new is nothing to propose either.
	gitIn(t, h.clone, "switch", "--quiet", "-c", "idle")
	before = refsOf(t, h.clone)
	pullFailed(t, h, pull(""), 409, "nothing_to_propose")
	unchanged(before, bare)
	gitIn(t, h.clone, "switch", "--quiet", "main")

	write(t, h.clone, "main.tex", "a revision\n")
	h.commit(t, "Revise")
	before = refsOf(t, h.clone)
	pullFailed(t, h, pull(""), 409, "needs_branch")
	pullFailed(t, h, pull("bad..name"), 400, "bad_branch")
	pullFailed(t, h, pull("idle"), 409, "branch_exists")
	h.fake.SetPush("owner/name", false)
	pullFailed(t, h, pull("gale/new"), 403, "no_push_permission")
	h.fake.SetPush("owner/name", true)
	unchanged(before, bare)

	gitIn(t, h.clone, "switch", "--quiet", "--detach")
	pullFailed(t, h, pull("gale/new"), 409, "detached")
	gitIn(t, h.clone, "switch", "--quiet", "main")

	// An unfinished merge.
	author := h.authorClone(t)
	authorCommit(t, author, "main.tex", "the author's line\n")
	if st := ok[statusBody](t, h.call(t, "POST", testRepo+"/git/pull", nil)); !st.Merging {
		t.Fatalf("no merge in progress: %+v", st)
	}
	before, bare = refsOf(t, h.clone), refsOf(t, h.bare)
	pullFailed(t, h, pull("gale/new"), 409, "merging")
	unchanged(before, bare)
	if h.fake.Requests("POST /repos/owner/name/pulls") != 0 {
		t.Fatal("a refused request reached GitHub's pull requests")
	}
}

// A base that moved while the branch was made is left alone and reported.
func TestPullRequestLeavesAMovedBaseAlone(t *testing.T) {
	h := newOpened(t)
	write(t, h.clone, "main.tex", "first revision\n")
	h.commit(t, "One")
	write(t, h.clone, "main.tex", "second revision\n")
	h.commit(t, "Two")
	head := h.head(t)
	// Another Git process moves main the moment the new branch is checked out.
	hook := filepath.Join(h.clone, ".git", "hooks", "post-checkout")
	if err := os.WriteFile(hook, []byte("#!/bin/sh\ngit update-ref refs/heads/main HEAD^\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	moved := gitIn(t, h.clone, "rev-parse", "HEAD^")

	e := pullFailed(t, h, map[string]string{"title": "Two", "base": "main", "branch": "gale/two"}, 409, "base_moved")
	if !slices.Equal(e.Done, []string{"branch"}) {
		t.Fatalf("done = %v", e.Done)
	}
	if got := gitIn(t, h.clone, "rev-parse", "main"); got != moved {
		t.Fatalf("main = %s, want it left at %s", got, moved)
	}
	if st := h.status(t); st.Branch == nil || *st.Branch != "gale/two" || st.Head != head {
		t.Fatalf("status: %+v", st)
	}
	if hasRef(h.bare, "refs/heads/gale/two") || h.fake.Requests("POST /repos/owner/name/pulls") != 0 {
		t.Fatal("it went on after the base moved")
	}
}

// Scenario: Pull request step fails.
func TestPullRequestStepFails(t *testing.T) {
	h := newOpened(t)
	sent := h.head(t)
	write(t, h.clone, "main.tex", "a revision\n")
	h.commit(t, "Revise")
	head := h.head(t)
	hook := filepath.Join(h.bare, "hooks", "pre-receive")
	if err := os.WriteFile(hook, []byte("#!/bin/sh\necho 'refused for the test' >&2\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}

	e := pullFailed(t, h, map[string]string{"title": "Revise", "base": "main", "branch": "gale/revise"}, 409, "rejected")
	if !slices.Equal(e.Done, []string{"branch", "base"}) || !strings.Contains(e.Message, "pre-receive hook declined") {
		t.Fatalf("error = %+v", e)
	}
	// The completed steps stay; nothing was retried or sent.
	if st := h.status(t); st.Branch == nil || *st.Branch != "gale/revise" || st.Head != head || st.Upstream != nil {
		t.Fatalf("status: %+v", st)
	}
	if got := gitIn(t, h.clone, "rev-parse", "main"); got != sent {
		t.Fatalf("main = %s, want %s", got, sent)
	}
	if hasRef(h.bare, "refs/heads/gale/revise") || h.fake.Requests("POST /repos/owner/name/pulls") != 0 {
		t.Fatal("the branch reached GitHub or a pull request was asked for")
	}
}

// Scenario: Force-push.
func TestForcePush(t *testing.T) {
	h := newOpened(t)
	author := h.authorClone(t)
	a1 := authorCommit(t, author, "refs.bib", "% one\n")
	a2 := authorCommit(t, author, "refs.bib", "% two\n")
	write(t, h.clone, "main.tex", "the collaborator's version\n")
	h.commit(t, "Rewrite")
	local := h.head(t)

	// An ordinary push is refused: it would lose the author's commits.
	wantError(t, h.call(t, "POST", testRepo+"/git/push", nil), 409, "rejected")

	// The preview lists exactly the remote commits a force-push erases.
	preview := ok[previewBody](t, h.call(t, "GET", testRepo+"/git/force-push/preview", nil))
	if preview.RemoteSHA == nil || *preview.RemoteSHA != a2 || !slices.Equal(shas(preview.Commits), []string{a2, a1}) {
		t.Fatalf("preview = %v %v, want %s erasing %v", preview.RemoteSHA, shas(preview.Commits), a2, []string{a2, a1})
	}
	if preview.Commits[0].Subject != "Edit refs.bib" || preview.Commits[0].AuthorName != "Ada Author" {
		t.Fatalf("preview commit = %+v", preview.Commits[0])
	}
	if got := gitIn(t, h.bare, "rev-parse", "main"); got != a2 {
		t.Fatalf("the preview moved the remote to %s", got)
	}

	// The remote moves after the preview: the lease fails and nothing is erased.
	a3 := authorCommit(t, author, "refs.bib", "% three\n")
	force := func(expected string) *httptest.ResponseRecorder {
		return h.call(t, "POST", testRepo+"/git/force-push", map[string]string{"expectedRemoteSha": expected})
	}
	wantError(t, force(a2), 409, "rejected")
	if got := gitIn(t, h.bare, "rev-parse", "main"); got != a3 {
		t.Fatalf("a stale force-push moved the remote to %s", got)
	}
	// The confirmation must name what the user saw.
	wantError(t, h.call(t, "POST", testRepo+"/git/force-push", map[string]string{}), 400, "bad_request")
	wantError(t, force("--force"), 400, "bad_request")

	// A fresh preview shows the new commit too, and confirming it pushes.
	preview = ok[previewBody](t, h.call(t, "GET", testRepo+"/git/force-push/preview", nil))
	if *preview.RemoteSHA != a3 || !slices.Equal(shas(preview.Commits), []string{a3, a2, a1}) {
		t.Fatalf("second preview = %v %v", *preview.RemoteSHA, shas(preview.Commits))
	}
	if st := ok[statusBody](t, force(a3)); st.Ahead != 0 || st.Behind != 0 {
		t.Fatalf("after the force-push: %+v", st)
	}
	if got := gitIn(t, h.bare, "rev-parse", "main"); got != local {
		t.Fatalf("remote main = %s, want %s", got, local)
	}
}

// Scenario: Discard.
func TestDiscard(t *testing.T) {
	h := newOpened(t)
	clean := tree(t, h.clone)
	write(t, h.clone, ".git/info/exclude", "*.aux\n")
	write(t, h.clone, "main.aux", "ignored build litter\n")
	write(t, h.clone, "main.tex", "a paragraph to throw away\n")
	write(t, h.clone, "notes/draft.tex", "an untracked draft\n")
	os.Remove(filepath.Join(h.clone, "refs.bib"))
	dirty := tree(t, h.clone)

	// The preview shows the diff that would be removed, and removes nothing.
	preview := ok[struct {
		Diff        string
		Files       []struct{ Path, Status string }
		Fingerprint string
	}](t, h.call(t, "GET", testRepo+"/git/discard/preview", nil))
	for _, want := range []string{"+a paragraph to throw away", "+an untracked draft", "+++ b/notes/draft.tex", "--- a/refs.bib"} {
		if !strings.Contains(preview.Diff, want) {
			t.Errorf("the preview diff lacks %q:\n%s", want, preview.Diff)
		}
	}
	if strings.Contains(preview.Diff, "main.aux") {
		t.Error("the preview lists an ignored file, which discard keeps")
	}
	if got := (statusBody{Files: preview.Files}).files(); got != "modified main.tex, untracked notes/draft.tex, deleted refs.bib" {
		t.Errorf("preview files: %s", got)
	}
	if !maps.Equal(tree(t, h.clone), dirty) {
		t.Fatal("the preview changed the working tree")
	}
	if got := h.status(t).files(); got != "modified main.tex, untracked notes/draft.tex, deleted refs.bib" {
		t.Fatalf("the preview changed what Git sees: %s", got)
	}

	// A discard must name what the user was shown. A change since the
	// preview, even to a file the preview listed, refuses it and keeps both.
	wantError(t, h.call(t, "POST", testRepo+"/git/discard", map[string]string{}), 400, "bad_request")
	write(t, h.clone, "notes/draft.tex", "an untracked draft, written after the preview\n")
	write(t, h.clone, "notes/late.tex", "a file made after the preview\n")
	late := tree(t, h.clone)
	wantError(t, h.call(t, "POST", testRepo+"/git/discard", map[string]string{"fingerprint": preview.Fingerprint}), 409, "changed")
	if !maps.Equal(tree(t, h.clone), late) {
		t.Fatal("a refused discard changed the working tree")
	}
	os.Remove(filepath.Join(h.clone, "notes", "late.tex"))
	write(t, h.clone, "notes/draft.tex", "an untracked draft\n")

	// Only the confirmed discard restores the tree. Ignored files stay.
	if st := ok[statusBody](t, h.call(t, "POST", testRepo+"/git/discard", map[string]string{"fingerprint": preview.Fingerprint})); len(st.Files) != 0 {
		t.Fatalf("after discard: %s", st.files())
	}
	clean["main.aux"] = "ignored build litter\n"
	if !maps.Equal(tree(t, h.clone), clean) {
		t.Fatalf("after discard the tree is %v", slices.Sorted(maps.Keys(tree(t, h.clone))))
	}
}

func TestDiff(t *testing.T) {
	h := newOpened(t)
	diff := func(query string) string {
		return ok[struct{ Diff string }](t, h.call(t, "GET", testRepo+"/git/diff"+query, nil)).Diff
	}
	if got := diff(""); got != "" {
		t.Fatalf("clean tree: %q", got)
	}
	write(t, h.clone, "main.tex", "changed\n")
	write(t, h.clone, "new [draft].tex", "untracked\n")

	all := diff("")
	if !strings.Contains(all, "+changed") || !strings.Contains(all, "+untracked") || !strings.Contains(all, "diff --git a/main.tex b/main.tex") {
		t.Fatalf("diff:\n%s", all)
	}
	// One path, taken literally even when it looks like a pattern.
	if one := diff("?path=new%20%5Bdraft%5D.tex"); !strings.Contains(one, "+untracked") || strings.Contains(one, "main.tex") {
		t.Fatalf("diff of one path:\n%s", one)
	}
	if got := diff("?path=*.tex"); got != "" {
		t.Fatalf("a path was read as a pattern:\n%s", got)
	}
	for _, path := range []string{"../outside.tex", "/etc/passwd", "sections/../../x"} {
		wantError(t, h.call(t, "GET", testRepo+"/git/diff?path="+path, nil), 400, "bad_path")
	}
	// Reading a diff stages nothing.
	if got := h.status(t).files(); got != "modified main.tex, untracked new [draft].tex" {
		t.Fatalf("after diff: %s", got)
	}
}

func TestCommit(t *testing.T) {
	h := newOpened(t)
	wantError(t, h.call(t, "POST", testRepo+"/git/commit", map[string]string{"message": "Nothing"}), 409, "nothing_to_commit")

	// Without a Git identity the commit is by the GitHub account, at its
	// no-reply address.
	write(t, h.clone, "main.tex", "first\n")
	write(t, h.clone, "sections/new.tex", "untracked files are committed too\n")
	wantError(t, h.call(t, "POST", testRepo+"/git/commit", map[string]string{"message": "  "}), 400, "bad_request")
	before := h.head(t)
	if st := h.commit(t, "First change"); len(st.Files) != 0 || st.Head == before {
		t.Fatalf("after commit: %+v", st)
	}
	const format = "--format=%an <%ae> | %cn <%ce> | %s"
	if got, want := gitIn(t, h.clone, "log", "-1", format), "Gale Harper <583231+gharper@users.noreply.github.com> | Gale Harper <583231+gharper@users.noreply.github.com> | First change"; got != want {
		t.Fatalf("commit by %q, want %q", got, want)
	}

	// A configured Git identity wins.
	write(t, os.Getenv("GIT_CONFIG_GLOBAL"), "", "[user]\n\tname = Galen H\n\temail = gale@lab.example\n")
	write(t, h.clone, "main.tex", "second\n")
	h.commit(t, "Second change")
	if got, want := gitIn(t, h.clone, "log", "-1", format), "Galen H <gale@lab.example> | Galen H <gale@lab.example> | Second change"; got != want {
		t.Fatalf("commit by %q, want %q", got, want)
	}

	// A detached HEAD needs a branch before the first commit.
	gitIn(t, h.clone, "switch", "--quiet", "--detach")
	write(t, h.clone, "main.tex", "third\n")
	wantError(t, h.call(t, "POST", testRepo+"/git/commit", map[string]string{"message": "Third"}), 409, "detached")
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/branches", map[string]string{"name": "rescue"}))
	if st := h.commit(t, "Third change"); st.Branch == nil || *st.Branch != "rescue" || len(st.Files) != 0 {
		t.Fatalf("commit on the new branch: %+v", st)
	}
}

func TestPullMergesAndReportsConflicts(t *testing.T) {
	h := newOpened(t)
	author := h.authorClone(t)

	// With nothing local, a pull fast-forwards.
	a1 := authorCommit(t, author, "main.tex", "the author's first line\n")
	if st := ok[statusBody](t, h.call(t, "POST", testRepo+"/git/fetch", nil)); st.Behind != 1 || st.Head == a1 {
		t.Fatalf("after fetch: %+v", st)
	}
	if st := ok[statusBody](t, h.call(t, "POST", testRepo+"/git/pull", nil)); st.Head != a1 || st.Behind != 0 || st.Merging {
		t.Fatalf("fast-forward pull: %+v", st)
	}

	// Both sides change the same line: the pull stops in a merge.
	authorCommit(t, author, "main.tex", "the author's second line\n")
	write(t, h.clone, "main.tex", "the collaborator's line\n")
	h.commit(t, "Collaborator edit")
	local := h.head(t)
	st := ok[statusBody](t, h.call(t, "POST", testRepo+"/git/pull", nil))
	if !st.Merging || !slices.Equal(*st.Conflicts, []string{"main.tex"}) || st.files() != "conflicted main.tex" {
		t.Fatalf("conflicting pull: %+v", st)
	}
	if data, _ := os.ReadFile(filepath.Join(h.clone, "main.tex")); !strings.Contains(string(data), "<<<<<<<") {
		t.Fatalf("main.tex has no conflict markers: %q", data)
	}
	// Committing with markers left in would publish them.
	e := errorBody(t, h.call(t, "POST", testRepo+"/git/commit", map[string]string{"message": "Merge"}), 409, "conflicts")
	if files, _ := json.Marshal(e["files"]); string(files) != `["main.tex"]` {
		t.Errorf("conflicts error files = %s", files)
	}

	// Aborting returns to the commit before the pull.
	if st := ok[statusBody](t, h.call(t, "POST", testRepo+"/git/merge/abort", nil)); st.Merging || st.Head != local || len(st.Files) != 0 {
		t.Fatalf("after abort: %+v", st)
	}
	wantError(t, h.call(t, "POST", testRepo+"/git/merge/abort", nil), 409, "not_merging")

	// Pull again, resolve in the editor, and the commit concludes the merge.
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/pull", nil))
	write(t, h.clone, "main.tex", "both lines, reconciled\n")
	if st := h.status(t); !st.Merging || len(*st.Conflicts) != 0 || st.files() != "modified main.tex" {
		t.Fatalf("after resolving: %+v", st)
	}
	st = h.commit(t, "Merge the author's changes")
	if st.Merging || len(st.Files) != 0 || st.Ahead != 2 || st.Behind != 0 {
		t.Fatalf("after the merge commit: %+v", st)
	}
	if parents := strings.Fields(gitIn(t, h.clone, "log", "-1", "--format=%P")); len(parents) != 2 || parents[0] != local {
		t.Fatalf("merge commit parents = %v", parents)
	}

	// A branch with no upstream has nothing to pull.
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/branches", map[string]string{"name": "side"}))
	wantError(t, h.call(t, "POST", testRepo+"/git/pull", nil), 409, "no_upstream")
}

// divergeOn gives path the text base on both sides, then commits ours here and
// pushes theirs from the author's copy, and answers Get latest.
func (h *hosted) divergeOn(t *testing.T, path, base, ours, theirs string) statusBody {
	t.Helper()
	author := h.authorClone(t)
	authorCommit(t, author, path, base)
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/pull", nil))
	authorCommit(t, author, path, theirs)
	write(t, h.clone, path, ours)
	h.commit(t, "Collaborator edit")
	return ok[statusBody](t, h.call(t, "POST", testRepo+"/git/pull", nil))
}

// Scenario: Edits to different words combine. The paragraph is one line, so Git
// conflicts on it; word by word the edits combine, byte for byte, and the merge
// still waits for a commit.
func TestPullCombinesEditsToDifferentWords(t *testing.T) {
	h := newOpened(t)
	st := h.divergeOn(t, "para.tex",
		"Intro\r\nThe cells\\newline responded \\emph{strongly} with sustained responses.  \r\nmiddle\r\nlast line without a break",
		"Intro\r\nThe cells\\newline responded \\emph{strongly} with sustained, linear responses.  \r\nmiddle\r\nlast line without any break",
		"Intro\r\nThe cells\\newline responded \\emph{robustly} with sustained responses.  \r\nmiddle\r\nfinal line without a break")
	want := "Intro\r\nThe cells\\newline responded \\emph{robustly} with sustained, linear responses.  \r\nmiddle\r\nfinal line without any break"
	if data, _ := os.ReadFile(filepath.Join(h.clone, "para.tex")); string(data) != want {
		t.Fatalf("para.tex = %q, want %q", data, want)
	}
	if !st.Merging || len(*st.Conflicts) != 0 || len(strings.Fields(gitIn(t, h.clone, "rev-list", "--parents", "-1", "HEAD"))) != 2 {
		t.Fatalf("the merge should wait for a commit: %+v", st)
	}
}

// Scenario: Conflict, the server's part. Where both sides change the same
// words the passage holds a conflict block, and each side of it already carries
// the other side's edits that did not overlap.
func TestPullLeavesOverlappingWordsInAConflictBlock(t *testing.T) {
	h := newOpened(t)
	st := h.divergeOn(t, "para.tex",
		"One two three four five six seven.\nkept\nalpha beta\n",
		"One TWO three four five six SEVEN.\nkept\nALPHA beta\n",
		"One deux three four FIVE six seven.\nkept\nalpha BETA\n")
	want := "<<<<<<< Yours\nOne TWO three four FIVE six SEVEN.\n=======\nOne deux three four FIVE six SEVEN.\n>>>>>>> GitHub's\n" +
		"kept\n" +
		// Edits to neighbouring words overlap: no unchanged word lies between them.
		"<<<<<<< Yours\nALPHA beta\n=======\nalpha BETA\n>>>>>>> GitHub's\n"
	if data, _ := os.ReadFile(filepath.Join(h.clone, "para.tex")); string(data) != want {
		t.Fatalf("para.tex = %q, want %q", data, want)
	}
	if !st.Merging || !slices.Equal(*st.Conflicts, []string{"para.tex"}) {
		t.Fatalf("status: %+v", st)
	}
}

// A conflicted file that is not UTF-8 text keeps the collaborator's version,
// and a file deleted on one side keeps Git's handling: the changed version,
// which counts as resolved.
func TestPullKeepsYourVersionOfFilesThatAreNotText(t *testing.T) {
	h := newOpened(t)
	author := h.authorClone(t)
	authorCommit(t, author, "latin1.tex", "caf\xe9 one\n")
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/pull", nil))
	authorCommit(t, author, "latin1.tex", "caf\xe9 three\n")
	gitIn(t, author, "rm", "--quiet", "refs.bib")
	gitIn(t, author, "commit", "--quiet", "-m", "Remove the bibliography")
	gitIn(t, author, "push", "--quiet", "origin", "HEAD")
	write(t, h.clone, "latin1.tex", "caf\xe9 two\n")
	write(t, h.clone, "refs.bib", "% the collaborator's references\n")
	h.commit(t, "Collaborator edit")

	st := ok[statusBody](t, h.call(t, "POST", testRepo+"/git/pull", nil))
	if data, _ := os.ReadFile(filepath.Join(h.clone, "latin1.tex")); string(data) != "caf\xe9 two\n" {
		t.Fatalf("latin1.tex = %q", data)
	}
	if data, _ := os.ReadFile(filepath.Join(h.clone, "refs.bib")); string(data) != "% the collaborator's references\n" {
		t.Fatalf("refs.bib = %q", data)
	}
	if !st.Merging || len(*st.Conflicts) != 0 {
		t.Fatalf("status: %+v", st)
	}
}

// Scenario: Send during a merge. Pushing would send the branch as it was before
// Get latest, which GitHub rejects, and a force-push would erase the commits
// the merge is taking in.
func TestSendRefusesDuringAMerge(t *testing.T) {
	h := newOpened(t)
	author := h.authorClone(t)
	theirs := authorCommit(t, author, "main.tex", "the author's line\n")
	write(t, h.clone, "main.tex", "the collaborator's line\n")
	h.commit(t, "Collaborator edit")
	if st := ok[statusBody](t, h.call(t, "POST", testRepo+"/git/pull", nil)); !st.Merging {
		t.Fatalf("the pull did not stop in a merge: %+v", st)
	}

	wantError(t, h.call(t, "POST", testRepo+"/git/push", nil), 409, "merging")
	wantError(t, h.call(t, "GET", testRepo+"/git/force-push/preview", nil), 409, "merging")
	wantError(t, h.call(t, "POST", testRepo+"/git/force-push", map[string]string{"expectedRemoteSha": theirs}), 409, "merging")
	if got := gitIn(t, h.bare, "rev-parse", "main"); got != theirs {
		t.Fatalf("GitHub's main moved to %s during the merge", got)
	}
	if st := h.status(t); !st.Merging {
		t.Fatalf("the refusals ended the merge: %+v", st)
	}
}

type mergeBody struct {
	SuggestedBranch string
	Authors         []string
	Files           []struct {
		Path     string
		Passages []struct{ Before, Ours, Theirs, Yours, GitHub, Merged string }
		After    string
	}
}

// The Combine changes window's view of a merge: who sent the incoming
// commits, and each passage of each conflicted text file with the texts its
// card offers. Joined up, the passages are the file as Get latest wrote it.
func TestMergeDescribesEachPassage(t *testing.T) {
	h := newOpened(t)
	h.divergeOn(t, "para.tex",
		"Intro\nThe eyes are never still during fixation.\nkept\nOne two three.\n",
		"Intro\nThe eyes are seldom still during fixation.\nkept\nOne TWO three.\n",
		"Intro\nThe eyes are never still during steady fixation.\nkept\nOne deux three.\n")

	m := ok[mergeBody](t, h.call(t, "GET", testRepo+"/git/merge", nil))
	if !slices.Equal(m.Authors, []string{"Ada Author"}) || len(m.Files) != 1 || m.Files[0].Path != "para.tex" {
		t.Fatalf("merge: %+v", m)
	}
	f := m.Files[0]
	if len(f.Passages) != 2 {
		t.Fatalf("passages: %+v", f.Passages)
	}
	combined, overlap := f.Passages[0], f.Passages[1]
	if combined.Before != "Intro\n" || combined.Ours != "The eyes are seldom still during fixation.\n" ||
		combined.Theirs != "The eyes are never still during steady fixation.\n" ||
		combined.Merged != "The eyes are seldom still during steady fixation.\n" || combined.Yours != combined.Merged || combined.GitHub != combined.Merged {
		t.Fatalf("combined passage: %+v", combined)
	}
	if overlap.Before != "kept\n" || overlap.Yours != "One TWO three.\n" || overlap.GitHub != "One deux three.\n" ||
		overlap.Merged != "<<<<<<< Yours\nOne TWO three.\n=======\nOne deux three.\n>>>>>>> GitHub's\n" {
		t.Fatalf("overlapping passage: %+v", overlap)
	}
	text := f.After
	for i := len(f.Passages) - 1; i >= 0; i-- {
		text = f.Passages[i].Before + f.Passages[i].Merged + text
	}
	if data, _ := os.ReadFile(filepath.Join(h.clone, "para.tex")); string(data) != text {
		t.Fatalf("para.tex = %q, the passages join to %q", data, text)
	}
}

func (h *hosted) useGitHub(t *testing.T, branch string) *httptest.ResponseRecorder {
	t.Helper()
	return h.call(t, "POST", testRepo+"/git/merge/use-github", map[string]string{"branch": branch})
}

// conflictOnMain commits a line here that the author changed on GitHub, gets
// the latest, and returns the collaborator's commit and the author's copy.
func (h *hosted) conflictOnMain(t *testing.T) (mine, author string) {
	t.Helper()
	author = h.authorClone(t)
	authorCommit(t, author, "main.tex", "the author's line\n")
	write(t, h.clone, "main.tex", "the collaborator's line\n")
	h.commit(t, "Collaborator edit")
	mine = h.head(t)
	if st := ok[statusBody](t, h.call(t, "POST", testRepo+"/git/pull", nil)); !st.Merging {
		t.Fatalf("the pull did not stop in a merge: %+v", st)
	}
	return mine, author
}

// Scenarios: Save mine on a new branch, Suggested name taken. The collaborator's
// commits stay on a new branch here, the current branch and its files become
// GitHub's, and nothing that is not part of the merge is lost.
func TestUseGitHubsVersion(t *testing.T) {
	h := newOpened(t)
	wantError(t, h.call(t, "GET", testRepo+"/git/merge", nil), 409, "not_merging")
	wantError(t, h.useGitHub(t, "aside"), 409, "not_merging")
	mine, author := h.conflictOnMain(t)

	// While the merge waits, GitHub moves on and adds a file that is also
	// here outside Git; another file is changed outside the conflicts.
	theirs := authorCommit(t, author, "notes.tex", "the author's notes\n")
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/fetch", nil))
	write(t, h.clone, "notes.tex", "my own notes\n")
	write(t, h.clone, "refs.bib", "% edited during the merge\n")
	write(t, h.clone, "scratch.txt", "GitHub has no such file\n")

	name := "my-changes-" + time.Now().Format("2006-01-02")
	gitIn(t, h.clone, "branch", name, "origin/main")
	gitIn(t, author, "push", "--quiet", "origin", "HEAD:refs/heads/"+name+"-2")
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/fetch", nil))
	if got := ok[mergeBody](t, h.call(t, "GET", testRepo+"/git/merge", nil)).SuggestedBranch; got != name+"-3" {
		t.Fatalf("suggested %q, want %q", got, name+"-3")
	}

	// Refusals come before any step.
	before := tree(t, h.clone)
	wantError(t, h.useGitHub(t, name), 409, "branch_exists")
	wantError(t, h.useGitHub(t, name+"-2"), 409, "branch_exists")
	wantError(t, h.useGitHub(t, "bad..name"), 400, "bad_branch")
	e := errorBody(t, h.useGitHub(t, name+"-3"), 409, "dirty")
	if files, _ := json.Marshal(e["files"]); string(files) != `["notes.tex","refs.bib"]` {
		t.Errorf("files that would be lost = %s", files)
	}
	if !maps.Equal(tree(t, h.clone), before) || !hasRef(h.clone, "MERGE_HEAD") || hasRef(h.clone, "refs/heads/"+name+"-3") {
		t.Fatal("a refusal changed the copy")
	}

	os.Remove(filepath.Join(h.clone, "notes.tex"))
	gitIn(t, h.clone, "checkout", "--", "refs.bib")
	st := ok[statusBody](t, h.useGitHub(t, name+"-3"))
	if st.Merging || st.Branch == nil || *st.Branch != "main" || st.Head != theirs || st.files() != "untracked scratch.txt" {
		t.Fatalf("status after: %+v", st)
	}
	if got := gitIn(t, h.clone, "rev-parse", name+"-3"); got != mine {
		t.Fatalf("the set-aside branch is at %s, want %s", got, mine)
	}
	if got := tree(t, h.clone); got["main.tex"] != "the author's line\n" || got["notes.tex"] != "the author's notes\n" {
		t.Fatalf("the files are not GitHub's: %q, %q", got["main.tex"], got["notes.tex"])
	}
	if hasRef(h.bare, "refs/heads/"+name+"-3") || gitIn(t, h.bare, "rev-parse", "main") != theirs {
		t.Fatal("GitHub changed")
	}
}

// A step that fails is reported with the steps done before it, and nothing is
// retried.
func TestUseGitHubsVersionStepFails(t *testing.T) {
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("needs a folder this user cannot write to")
	}
	h := newOpened(t)
	mine, author := h.conflictOnMain(t)
	// GitHub moves on in a folder that this copy cannot write to.
	authorCommit(t, author, "sections/methods.tex", "the author's methods\n")
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/fetch", nil))
	sections := filepath.Join(h.clone, "sections")
	os.Chmod(sections, 0o555)
	t.Cleanup(func() { os.Chmod(sections, 0o755) })

	e := errorBody(t, h.useGitHub(t, "aside"), 502, "git_failed")
	if done, _ := json.Marshal(e["done"]); string(done) != `["undone","branch"]` {
		t.Fatalf("done = %s", done)
	}
	if st := h.status(t); st.Merging || st.Branch == nil || *st.Branch != "main" || st.Head != mine {
		t.Fatalf("status after: %+v", st)
	}
	if got := gitIn(t, h.clone, "rev-parse", "aside"); got != mine {
		t.Fatalf("aside is at %s, want %s", got, mine)
	}
}

// Scenario: Get latest with uncommitted changes. Git would merge here, because
// the incoming commit touches another file; Revisions refuses all the same.
func TestPullRefusesAnyUncommittedChange(t *testing.T) {
	h := newOpened(t)
	author := h.authorClone(t)
	authorCommit(t, author, "refs.bib", "% the author's change\n")
	write(t, h.clone, "main.tex", "the collaborator's uncommitted line\n")
	before, head := tree(t, h.clone), h.head(t)

	e := errorBody(t, h.call(t, "POST", testRepo+"/git/pull", nil), 409, "dirty")
	if files, _ := json.Marshal(e["files"]); string(files) != `[{"path":"main.tex","status":"modified"}]` {
		t.Errorf("dirty files = %s", files)
	}
	if !maps.Equal(tree(t, h.clone), before) || h.head(t) != head {
		t.Fatal("Get latest merged over uncommitted changes")
	}
	// It still fetched, so the waiting commit is counted.
	if st := h.status(t); st.Behind != 1 {
		t.Fatalf("after the refused pull: %+v", st)
	}
}

// Scenario: Branch removed on GitHub.
func TestBranchRemovedOnGitHub(t *testing.T) {
	h := newOpened(t)
	author := h.authorClone(t)
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/branches", map[string]string{"name": "edits"}))
	write(t, h.clone, "main.tex", "the collaborator's edit\n")
	h.commit(t, "Edit")
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/push", nil))
	sent := h.head(t)

	// The pull request is closed and its branch deleted on GitHub, while main moves on.
	gitIn(t, h.bare, "branch", "-D", "edits")
	newMain := authorCommit(t, author, "refs.bib", "% moved on\n")
	before := tree(t, h.clone)

	e := errorBody(t, h.call(t, "POST", testRepo+"/git/pull", nil), 409, "upstream_gone")
	if msg, _ := e["message"].(string); strings.Contains(msg, "@{upstream}") {
		t.Errorf("the message is Git's own: %q", msg)
	}
	if !maps.Equal(tree(t, h.clone), before) || h.head(t) != sent {
		t.Fatal("Get latest changed the working tree")
	}
	// It still fetched, so main is up to date.
	if got := gitIn(t, h.clone, "rev-parse", "refs/remotes/origin/main"); got != newMain {
		t.Errorf("origin/main = %s, want %s", got, newMain)
	}

	var gone struct {
		statusBody
		UpstreamGone *bool `json:"upstreamGone"`
	}
	gone.statusBody = h.status(t)
	json.Unmarshal(h.call(t, "GET", testRepo+"/git/status", nil).Body.Bytes(), &gone)
	if gone.Upstream != nil || gone.UpstreamGone == nil || !*gone.UpstreamGone || gone.Ahead != 0 || gone.Behind != 0 {
		t.Fatalf("status after the branch was removed: %+v gone=%v", gone.statusBody, gone.UpstreamGone)
	}
	// The log no longer labels the removed remote branch, but keeps the local one.
	for _, c := range ok[logBody](t, h.call(t, "GET", testRepo+"/git/log", nil)).Commits {
		if c.SHA == sent && (!slices.Contains(c.Refs, "refs/heads/edits") || slices.Contains(c.Refs, "refs/remotes/origin/edits")) {
			t.Errorf("refs of the sent commit: %v", c.Refs)
		}
	}
	// The force-push preview has nothing to erase.
	if p := ok[previewBody](t, h.call(t, "GET", testRepo+"/git/force-push/preview", nil)); p.RemoteSHA == nil || *p.RemoteSHA != "" || len(p.Commits) != 0 {
		t.Errorf("force-push preview: %+v", p)
	}

	// Send puts the branch back and tracks it again.
	if st := ok[statusBody](t, h.call(t, "POST", testRepo+"/git/push", nil)); st.Upstream == nil || *st.Upstream != "origin/edits" || st.Ahead != 0 {
		t.Fatalf("after Send: %+v", st)
	}
	if got := gitIn(t, h.bare, "rev-parse", "edits"); got != sent {
		t.Fatalf("remote edits = %s, want %s", got, sent)
	}

	// Opening the shared link again from a clone on a removed branch moves to main.
	gitIn(t, h.bare, "branch", "-D", "edits")
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/fetch", nil))
	if o := h.open(t, repoURL); o.Ref.Name != "main" || o.Ref.SHA != newMain {
		t.Fatalf("open: %+v", o)
	}
}

func TestBranchesAndCheckout(t *testing.T) {
	h := newOpened(t)
	author := h.authorClone(t)
	gitIn(t, author, "switch", "--quiet", "-c", "remote-only")
	remoteOnly := authorCommit(t, author, "main.tex", "on the remote branch\n")
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/fetch", nil))

	branch := func(name string) *httptest.ResponseRecorder {
		return h.call(t, "POST", testRepo+"/git/branches", map[string]string{"name": name})
	}
	checkout := func(name string) *httptest.ResponseRecorder {
		return h.call(t, "POST", testRepo+"/git/checkout", map[string]string{"branch": name})
	}

	// A new branch starts at HEAD and carries uncommitted changes over.
	write(t, h.clone, "main.tex", "work in progress\n")
	if st := ok[statusBody](t, branch("draft")); *st.Branch != "draft" || st.files() != "modified main.tex" {
		t.Fatalf("new branch: %+v", st)
	}
	wantError(t, branch("draft"), 409, "branch_exists")
	for _, name := range []string{"", "-f", "has space", "a..b", "ends.lock"} {
		wantError(t, branch(name), 400, "bad_branch")
	}

	// Switching branches with uncommitted work is refused, and nothing moves.
	before := tree(t, h.clone)
	e := errorBody(t, checkout("main"), 409, "dirty")
	if files, _ := json.Marshal(e["files"]); string(files) != `[{"path":"main.tex","status":"modified"}]` {
		t.Errorf("dirty files = %s", files)
	}
	if !maps.Equal(tree(t, h.clone), before) || gitIn(t, h.clone, "branch", "--show-current") != "draft" {
		t.Fatal("a refused checkout changed the clone")
	}

	h.commit(t, "Draft")
	if st := ok[statusBody](t, checkout("main")); *st.Branch != "main" {
		t.Fatalf("checkout main: %+v", st)
	}
	// A branch that exists only on GitHub gets a local branch that tracks it.
	if st := ok[statusBody](t, checkout("remote-only")); *st.Branch != "remote-only" || st.Head != remoteOnly || st.Upstream == nil || *st.Upstream != "origin/remote-only" {
		t.Fatalf("checkout of a remote branch: %+v", st)
	}
	wantError(t, checkout("nowhere"), 404, "not_found")
	wantError(t, checkout("--detach"), 404, "not_found")
}

type snapshotStatus struct {
	statusBody
	Snapshot *struct {
		Subject  string
		Date     string
		ReturnTo *string `json:"returnTo"`
	}
}

// Scenarios: View an earlier version, Back to the branch, Branch from an
// earlier version, Uncommitted work blocks viewing.
func TestViewAnEarlierVersion(t *testing.T) {
	h := newOpened(t)
	first := h.head(t)
	firstText := tree(t, h.clone)["main.tex"]
	write(t, h.clone, "main.tex", "the later text\n")
	h.commit(t, "Later")
	later := h.head(t)

	view := func(body map[string]string) *httptest.ResponseRecorder {
		return h.call(t, "POST", testRepo+"/git/checkout", body)
	}
	status := func() snapshotStatus {
		return ok[snapshotStatus](t, h.call(t, "GET", testRepo+"/git/status", nil))
	}
	if !strings.Contains(h.call(t, "GET", testRepo+"/git/status", nil).Body.String(), `"snapshot":null`) {
		t.Fatal("on a branch the status lacks snapshot: null")
	}

	// Viewing an earlier version puts the clone on it, detached.
	st := ok[snapshotStatus](t, view(map[string]string{"commit": first[:10]}))
	if st.Branch != nil || st.Head != first || st.Snapshot == nil || st.Snapshot.Subject != "Initial manuscript" ||
		st.Snapshot.Date == "" || st.Snapshot.ReturnTo == nil || *st.Snapshot.ReturnTo != "main" {
		t.Fatalf("snapshot status: %+v %+v", st.statusBody, st.Snapshot)
	}
	if got := tree(t, h.clone)["main.tex"]; got != firstText {
		t.Fatalf("main.tex on the snapshot = %q, want %q", got, firstText)
	}

	// A snapshot cannot be changed: the save is refused and the disk keeps its bytes.
	file := h.call(t, "GET", testRepo+"/file?path=main.tex", nil)
	save := map[string]string{"baseHash": file.Header().Get("X-Revisions-Hash"), "text": "an edit to the past\n"}
	wantError(t, h.call(t, "PUT", testRepo+"/file?path=main.tex", save), 409, "detached")
	if got := tree(t, h.clone)["main.tex"]; got != firstText {
		t.Fatalf("a refused save changed main.tex to %q", got)
	}

	// Moving from one snapshot to another still knows the way back.
	if st := ok[snapshotStatus](t, view(map[string]string{"commit": later})); st.Head != later || st.Branch != nil ||
		st.Snapshot == nil || st.Snapshot.Subject != "Later" || *st.Snapshot.ReturnTo != "main" {
		t.Fatalf("second snapshot: %+v %+v", st.statusBody, st.Snapshot)
	}

	// Uncommitted work blocks viewing another version, and nothing moves.
	write(t, h.clone, "notes.txt", "made outside Revisions\n")
	before := tree(t, h.clone)
	e := errorBody(t, view(map[string]string{"commit": first}), 409, "dirty")
	if files, _ := json.Marshal(e["files"]); string(files) != `[{"path":"notes.txt","status":"untracked"}]` {
		t.Errorf("dirty files = %s", files)
	}
	if !maps.Equal(tree(t, h.clone), before) || h.head(t) != later {
		t.Fatal("a refused view changed the clone")
	}
	os.Remove(filepath.Join(h.clone, "notes.txt"))

	for _, sha := range []string{"0123456789abcdef0123456789abcdef01234567", "--all", "HEAD"} {
		wantError(t, view(map[string]string{"commit": sha}), 404, "not_found")
	}
	wantError(t, view(map[string]string{"commit": first, "branch": "main"}), 400, "bad_request")

	// Back to the branch.
	if st := ok[snapshotStatus](t, view(map[string]string{"branch": "main"})); st.Branch == nil || *st.Branch != "main" || st.Head != later || st.Snapshot != nil {
		t.Fatalf("back on main: %+v %+v", st.statusBody, st.Snapshot)
	}

	// A branch started from an earlier version can be edited.
	ok[snapshotStatus](t, view(map[string]string{"commit": first}))
	if st := ok[statusBody](t, h.call(t, "POST", testRepo+"/git/branches", map[string]string{"name": "from-first"})); st.Branch == nil || *st.Branch != "from-first" || st.Head != first {
		t.Fatalf("branch from the snapshot: %+v", st)
	}
	file = h.call(t, "GET", testRepo+"/file?path=main.tex", nil)
	save["baseHash"] = file.Header().Get("X-Revisions-Hash")
	ok[map[string]any](t, h.call(t, "PUT", testRepo+"/file?path=main.tex", save))

	// With no branch left to go back to, the way back is the default branch.
	h.commit(t, "Edit the past")
	ok[snapshotStatus](t, view(map[string]string{"commit": first}))
	gitIn(t, h.clone, "branch", "-D", "from-first", "main")
	if st := status(); st.Snapshot == nil || st.Snapshot.ReturnTo == nil || *st.Snapshot.ReturnTo != "main" {
		t.Fatalf("fallback: %+v", st.Snapshot)
	}
	// The local branch is gone, so it comes back from GitHub's copy.
	if st := ok[snapshotStatus](t, view(map[string]string{"branch": "main"})); *st.Branch != "main" || st.Head != gitIn(t, h.bare, "rev-parse", "main") {
		t.Fatalf("back to the default branch: %+v", st.statusBody)
	}
}

func TestLogAndCommitDetail(t *testing.T) {
	h := newOpened(t)
	root := h.head(t)
	author := h.authorClone(t)
	gitIn(t, author, "switch", "--quiet", "-c", "other")
	other := authorCommit(t, author, "refs.bib", "% on another branch\n")
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/fetch", nil))
	write(t, h.clone, "main.tex", "line one\nline two\n")
	h.commit(t, "Rewrite the opening\n\nA longer explanation.")
	local := h.head(t)

	// The log covers every local and remote branch, not only the current one.
	log := ok[logBody](t, h.call(t, "GET", testRepo+"/git/log", nil))
	got := shas(log.Commits)
	slices.Sort(got)
	want := []string{root, other, local}
	slices.Sort(want)
	if !slices.Equal(got, want) || log.Pulls == nil {
		t.Fatalf("log = %v (pulls %v), want %v", got, log.Pulls, want)
	}
	for _, c := range log.Commits {
		if c.SHA == other && !slices.Equal(c.Refs, []string{"refs/remotes/origin/other"}) {
			t.Errorf("remote-only commit refs = %v", c.Refs)
		}
		if c.SHA == local && c.Subject != "Rewrite the opening" {
			t.Errorf("subject = %q", c.Subject)
		}
	}
	if one := ok[logBody](t, h.call(t, "GET", testRepo+"/git/log?limit=1", nil)); len(one.Commits) != 1 {
		t.Fatalf("limit=1 returned %d commits", len(one.Commits))
	}

	detail := ok[struct{ SHA, Message, AuthorName, Date, Diff string }](t, h.call(t, "GET", testRepo+"/git/commits/"+local[:12], nil))
	if detail.SHA != local || detail.Message != "Rewrite the opening\n\nA longer explanation." || detail.AuthorName != "Gale Harper" || detail.Date == "" ||
		!strings.Contains(detail.Diff, "+line two") || !strings.HasPrefix(detail.Diff, "diff --git a/main.tex b/main.tex") {
		t.Fatalf("commit detail = %+v", detail)
	}
	for _, sha := range []string{"0123456789abcdef0123456789abcdef01234567", "--all", "HEAD"} {
		wantError(t, h.call(t, "GET", testRepo+"/git/commits/"+sha, nil), 404, "not_found")
	}
}

func TestNetworkGitRoutesNeedSignIn(t *testing.T) {
	h := newOpened(t)
	t.Setenv("REVISIONS_GITHUB_TOKEN", "")
	for _, route := range []string{"POST /git/fetch", "POST /git/pull", "POST /git/push", "GET /git/force-push/preview", "POST /pulls"} {
		method, path, _ := strings.Cut(route, " ")
		wantError(t, h.call(t, method, testRepo+path, map[string]string{"title": "x", "expectedRemoteSha": ""}), 401, "auth_required")
	}
	// Local work goes on signed out; pushing is simply not on offer.
	if st := h.status(t); st.Permissions == nil || st.Permissions.Push {
		t.Fatalf("signed-out status: %+v", st.Permissions)
	}
	if log := ok[logBody](t, h.call(t, "GET", testRepo+"/git/log", nil)); len(log.Commits) != 1 || log.Pulls == nil {
		t.Fatalf("signed-out log: %+v", log)
	}
}

// A commit message is the author's to write, and may hold the separator the
// log uses between fields. Such a commit must still be listed, above all in
// the force-push preview that says what will be erased.
func TestForcePushPreviewListsCommitsWithOddSubjects(t *testing.T) {
	h := newOpened(t)
	author := h.authorClone(t)
	write(t, author, "refs.bib", "% odd\n")
	gitIn(t, author, "add", "-A")
	gitIn(t, author, "commit", "--quiet", "-m", "Looks\x1fharmless")
	gitIn(t, author, "push", "--quiet", "origin", "HEAD")
	odd := gitIn(t, author, "rev-parse", "HEAD")
	write(t, h.clone, "main.tex", "the collaborator's version\n")
	h.commit(t, "Rewrite")

	preview := ok[previewBody](t, h.call(t, "GET", testRepo+"/git/force-push/preview", nil))
	if !slices.Equal(shas(preview.Commits), []string{odd}) || preview.Commits[0].Subject != "Looks\x1fharmless" {
		t.Fatalf("preview = %+v, want the commit %s", preview.Commits, odd)
	}
	found := false
	for _, c := range ok[logBody](t, h.call(t, "GET", testRepo+"/git/log", nil)).Commits {
		found = found || c.SHA == odd
	}
	if !found {
		t.Error("the log leaves the commit out")
	}
}

// hasRef reports whether the repository in dir has the ref.
func hasRef(dir, ref string) bool {
	return exec.Command("git", "-C", dir, "rev-parse", "--verify", "--quiet", ref).Run() == nil
}

// sendForReview puts a new branch "edits" with one commit on GitHub, opens a
// pull request for it, and returns the commit and the pull request's ref.
func (h *hosted) sendForReview(t *testing.T) (string, string) {
	t.Helper()
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/branches", map[string]string{"name": "edits"}))
	write(t, h.clone, "main.tex", "edited\n")
	h.commit(t, "Edit")
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/push", nil))
	pull := ok[pullBody](t, h.call(t, "POST", testRepo+"/pulls", map[string]string{"title": "Edit", "base": "main"}))
	return h.head(t), fmt.Sprintf("refs/pull/%d/head", pull.Number)
}

// Every fetch brings GitHub's pull-request references, which hold a pull
// request's head after its branch is gone, and prunes them as it prunes
// branches. The commit graph leaves them out.
func TestFetchBringsPullRequestRefs(t *testing.T) {
	h := newOpened(t)
	sent, ref := h.sendForReview(t)
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/fetch", nil))
	if !hasRef(h.clone, ref) || gitIn(t, h.clone, "rev-parse", ref) != sent {
		t.Fatalf("the fetch did not bring %s at %s", ref, sent)
	}

	// The branch is gone here and on GitHub: only the reference holds the commit.
	gitIn(t, h.bare, "branch", "-D", "edits")
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/checkout", map[string]string{"branch": "main"}))
	gitIn(t, h.clone, "branch", "-D", "edits")
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/fetch", nil))
	if !hasRef(h.clone, ref) {
		t.Fatalf("%s went away with its branch", ref)
	}
	for _, c := range ok[logBody](t, h.call(t, "GET", testRepo+"/git/log", nil)).Commits {
		if c.SHA == sent || slices.ContainsFunc(c.Refs, func(r string) bool { return strings.HasPrefix(r, "refs/pull/") }) {
			t.Errorf("the log lists %+v", c)
		}
	}

	gitIn(t, h.bare, "update-ref", "-d", ref)
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/fetch", nil))
	if hasRef(h.clone, ref) {
		t.Fatalf("the fetch kept %s after GitHub removed it", ref)
	}
	if cfg := gitIn(t, h.clone, "config", "--get-all", "remote.origin.fetch"); cfg != "+refs/heads/*:refs/remotes/origin/*" {
		t.Errorf("remote.origin.fetch = %q", cfg)
	}
}

// Unsent commits are on the current branch and kept nowhere on GitHub: in no
// remote branch and in no pull-request reference.
func TestUnsent(t *testing.T) {
	h := newOpened(t)
	unsent := func(want int, when string) {
		t.Helper()
		if st := h.status(t); st.Unsent == nil || *st.Unsent != want {
			t.Errorf("%s: R/git/status unsent = %v, want %d", when, st.Unsent, want)
		}
		state := ok[struct{ Git struct{ Unsent *int } }](t, h.call(t, "GET", testRepo+"/state", nil))
		if state.Git.Unsent == nil || *state.Git.Unsent != want {
			t.Errorf("%s: R/state git.unsent = %v, want %d", when, state.Git.Unsent, want)
		}
	}
	unsent(0, "clean clone")

	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/branches", map[string]string{"name": "draft"}))
	write(t, h.clone, "main.tex", "a draft\n")
	h.commit(t, "Draft")
	unsent(1, "a commit on a branch never sent")
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/push", nil))
	unsent(0, "after Send")

	// The pull request outlives its branch on GitHub, and keeps its commit.
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/checkout", map[string]string{"branch": "main"}))
	h.sendForReview(t)
	gitIn(t, h.bare, "branch", "-D", "edits")
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/fetch", nil))
	if hasRef(h.clone, "refs/remotes/origin/edits") {
		t.Fatal("the fetch did not prune origin/edits")
	}
	unsent(0, "a commit held only by its pull request")

	write(t, h.clone, "main.tex", "more\n")
	h.commit(t, "More")
	unsent(1, "a commit after the pull request")
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/checkout", map[string]string{"commit": h.head(t)}))
	unsent(0, "a snapshot")
}

// A fetch of origin that cannot reach GitHub says so, and changes nothing.
func TestFetchWhenGitHubIsUnreachable(t *testing.T) {
	h := newOpened(t)
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	closed := l.Addr().String()
	l.Close()
	gitIn(t, h.clone, "remote", "set-url", "origin", "http://"+closed+"/owner/name.git")
	before, head := tree(t, h.clone), h.head(t)

	for _, route := range []string{"POST /git/fetch", "POST /git/pull", "GET /git/force-push/preview"} {
		method, path, _ := strings.Cut(route, " ")
		wantError(t, h.call(t, method, testRepo+path, nil), 502, "host_unreachable")
	}
	wantError(t, h.call(t, "POST", "/api/open", map[string]string{"url": repoURL}), 502, "host_unreachable")
	if !maps.Equal(tree(t, h.clone), before) || h.head(t) != head || gitIn(t, h.clone, "branch", "--show-current") != "main" {
		t.Fatal("a failed fetch changed the working copy")
	}
}

// slowGit puts a git first on PATH that, for the named subcommands, creates
// the returned marker file and sleeps before running the real git, so a test
// can act while such a command is about to change the clone.
func slowGit(t *testing.T, subcommands ...string) (entered string) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("the slowing git is a shell script")
	}
	real, err := exec.LookPath("git")
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	entered = filepath.Join(dir, "entered")
	script := fmt.Sprintf("#!/bin/sh\ncase \"$1\" in %s) touch '%s'; sleep 0.4;; esac\nexec '%s' \"$@\"\n",
		strings.Join(subcommands, "|"), entered, real)
	if err := os.WriteFile(filepath.Join(dir, "git"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	return entered
}

// waitForFile waits until path exists.
func waitForFile(t *testing.T, path string) {
	t.Helper()
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(5 * time.Millisecond) {
		if _, err := os.Stat(path); err == nil {
			return
		}
	}
	t.Fatalf("%s never appeared", path)
}

// background sends a request on its own goroutine; the answer arrives on the channel.
func (h *hosted) background(t *testing.T, method, path string, body any) <-chan *httptest.ResponseRecorder {
	answer := make(chan *httptest.ResponseRecorder, 1)
	go func() { answer <- h.call(t, method, path, body) }()
	return answer
}

func (h *hosted) save(t *testing.T, path, base, text string) *httptest.ResponseRecorder {
	t.Helper()
	return h.call(t, "PUT", testRepo+"/file?path="+path, map[string]string{"baseHash": sha([]byte(base)), "text": text})
}

func (h *hosted) read(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(h.clone, path))
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

// Scenario: Discard while another window types.
func TestDiscardWhileAnotherWindowTypes(t *testing.T) {
	h := newOpened(t)
	unsaved := "a paragraph to throw away\n"
	write(t, h.clone, "main.tex", unsaved)
	preview := ok[struct{ Fingerprint string }](t, h.call(t, "GET", testRepo+"/git/discard/preview", nil))

	entered := slowGit(t, "reset")
	discard := h.background(t, "POST", testRepo+"/git/discard", map[string]string{"fingerprint": preview.Fingerprint})
	waitForFile(t, entered)
	typed := "typed in another window\n"
	saved := h.save(t, "main.tex", unsaved, typed)
	discarded := <-discard

	if saved.Code == 200 {
		if discarded.Code != 409 || h.read(t, "main.tex") != typed {
			t.Fatalf("the save was accepted, then the discard answered %d and main.tex no longer holds the typed text: it is lost", discarded.Code)
		}
		wantError(t, discarded, 409, "changed")
		return
	}
	wantError(t, saved, 409, "stale")
	if st := ok[statusBody](t, discarded); len(st.Files) != 0 {
		t.Fatalf("after the discard: %s", st.files())
	}
}

// Scenario: Save during View this version.
func TestSaveDuringViewThisVersion(t *testing.T) {
	h := newOpened(t)
	earlier := h.head(t)
	// A later commit leaves main.tex as it was, so Git would carry an
	// uncommitted change to it into the earlier version.
	write(t, h.clone, "later-notes.txt", "later\n")
	gitIn(t, h.clone, "add", "later-notes.txt")
	gitIn(t, h.clone, "commit", "--quiet", "-m", "Later notes")
	before := h.read(t, "main.tex")

	entered := slowGit(t, "switch")
	view := h.background(t, "POST", testRepo+"/git/checkout", map[string]string{"commit": earlier})
	waitForFile(t, entered)
	typed := "typed while the earlier version opens\n"
	saved := h.save(t, "main.tex", before, typed)
	viewed := <-view

	if saved.Code == 200 {
		if viewed.Code != 409 {
			t.Fatalf("the save was accepted, then View this version answered %d: the text went into the snapshot", viewed.Code)
		}
		wantError(t, viewed, 409, "dirty")
		if h.read(t, "main.tex") != typed || gitIn(t, h.clone, "branch", "--show-current") != "main" {
			t.Fatal("the save landed first, yet the clone left main or lost the text")
		}
		return
	}
	wantError(t, saved, 409, "detached")
	if st := ok[statusBody](t, viewed); st.Branch != nil || st.Head != earlier || len(st.Files) != 0 {
		t.Fatalf("the snapshot: %+v", st)
	}
	if h.read(t, "main.tex") != before {
		t.Fatal("the refused save changed the snapshot")
	}
}

// Adding a word to the dictionary waits, like a save, while a Git operation
// changes the clone, so it lands wholly before or after it.
func TestAddWordDuringViewThisVersion(t *testing.T) {
	h := newOpened(t)
	earlier := h.head(t)
	write(t, h.clone, "later-notes.txt", "later\n")
	gitIn(t, h.clone, "add", "later-notes.txt")
	gitIn(t, h.clone, "commit", "--quiet", "-m", "Later notes")

	entered := slowGit(t, "switch")
	view := h.background(t, "POST", testRepo+"/git/checkout", map[string]string{"commit": earlier})
	waitForFile(t, entered)
	added := h.call(t, "POST", testRepo+"/words", map[string]string{"word": "saccadic"})
	viewed := <-view

	if added.Code == 200 {
		// The new .revisions.toml is an uncommitted change.
		wantError(t, viewed, 409, "dirty")
		return
	}
	wantError(t, added, 409, "detached")
	if st := ok[statusBody](t, viewed); st.Branch != nil || st.Head != earlier || len(st.Files) != 0 {
		t.Fatalf("the snapshot: %+v", st)
	}
}

// Scenario: Save during a slow fetch.
func TestSaveDuringASlowFetch(t *testing.T) {
	h := newOpened(t)
	// "GitHub" accepts the connection and never answers.
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	conns := make(chan net.Conn, 8)
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			conns <- c
		}
	}()
	gitIn(t, h.clone, "remote", "set-url", "origin", "http://"+l.Addr().String()+"/owner/name.git")
	fetch := h.background(t, "POST", testRepo+"/git/fetch", nil)
	hung := <-conns

	before := h.read(t, "main.tex")
	saved := make(chan *httptest.ResponseRecorder, 1)
	go func() { saved <- h.save(t, "main.tex", before, "typed while GitHub is slow\n") }()
	var rec *httptest.ResponseRecorder
	select {
	case rec = <-saved:
	case <-time.After(2 * time.Second):
	}
	// Let the fetch fail, whatever the save did.
	l.Close()
	hung.Close()
	for len(conns) > 0 {
		(<-conns).Close()
	}
	if rec == nil {
		<-saved
		t.Fatal("the save waited for the fetch")
	}
	ok[saveResult](t, rec)
	if got := <-fetch; got.Code != 502 {
		t.Fatalf("the fetch answered %d %s", got.Code, got.Body)
	}
}

type deletePreviewBody struct {
	Name        string
	Head        string
	Commits     []commitBody
	Fingerprint string
}

type finishedStatus struct {
	statusBody
	Finished *[]struct {
		Name        string
		Pull        int
		Fingerprint string
	}
	DefaultBranch *string `json:"defaultBranch"`
}

func (h *hosted) deletePreview(t *testing.T, name string) *httptest.ResponseRecorder {
	t.Helper()
	return h.call(t, "GET", testRepo+"/git/branches/delete/preview?name="+url.QueryEscape(name), nil)
}

func (h *hosted) deleteBranch(t *testing.T, name, fingerprint string) *httptest.ResponseRecorder {
	t.Helper()
	return h.call(t, "POST", testRepo+"/git/branches/delete", map[string]string{"name": name, "fingerprint": fingerprint})
}

// refsOf lists every ref of the repository in dir with its object.
func refsOf(t *testing.T, dir string) string {
	t.Helper()
	return gitIn(t, dir, "for-each-ref", "--format=%(objectname) %(refname)")
}

// Scenarios: Delete a branch with unique commits, Changed deletion preview.
func TestDeleteALocalBranch(t *testing.T) {
	h := newOpened(t)
	checkout := func(name string) {
		t.Helper()
		ok[statusBody](t, h.call(t, "POST", testRepo+"/git/checkout", map[string]string{"branch": name}))
	}
	// side has two commits of its own and one it shares with the local branch keep.
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/branches", map[string]string{"name": "side"}))
	write(t, h.clone, "main.tex", "shared\n")
	h.commit(t, "Shared")
	gitIn(t, h.clone, "branch", "keep")
	write(t, h.clone, "main.tex", "first of its own\n")
	h.commit(t, "First of its own")
	first := h.head(t)
	write(t, h.clone, "main.tex", "second of its own\n")
	h.commit(t, "Second of its own")
	second := h.head(t)
	gitIn(t, h.clone, "config", "branch.side.remote", "origin")
	gitIn(t, h.clone, "config", "branch.side.merge", "refs/heads/side")

	wantError(t, h.deletePreview(t, "side"), 409, "current")
	checkout("main")
	for _, name := range []string{"", "-f", "has space", "a..b", "ends.lock"} {
		wantError(t, h.deletePreview(t, name), 400, "bad_branch")
		wantError(t, h.deleteBranch(t, name, "x"), 400, "bad_branch")
	}
	wantError(t, h.deletePreview(t, "nowhere"), 404, "not_found")
	wantError(t, h.deleteBranch(t, "nowhere", "x"), 404, "not_found")
	wantError(t, h.deletePreview(t, "main"), 409, "current")
	wantError(t, h.deleteBranch(t, "side", ""), 400, "bad_request")

	p := ok[deletePreviewBody](t, h.deletePreview(t, "side"))
	if p.Name != "side" || p.Head != second || !slices.Equal(shas(p.Commits), []string{second, first}) || p.Fingerprint == "" {
		t.Fatalf("preview: %+v", p)
	}
	if c := p.Commits[0]; c.Subject != "Second of its own" || c.Date == "" || c.AuthorName == "" || c.Parents == nil || c.Refs == nil {
		t.Errorf("a preview commit: %+v", c)
	}

	// The branch gains a commit after the preview: nothing is deleted.
	late := gitIn(t, h.clone, "commit-tree", "-p", second, "-m", "Late", second+"^{tree}")
	gitIn(t, h.clone, "update-ref", "refs/heads/side", late)
	wantError(t, h.deleteBranch(t, "side", p.Fingerprint), 409, "changed")
	if !hasRef(h.clone, "refs/heads/side") {
		t.Fatal("a changed preview deleted the branch")
	}
	fresh := ok[deletePreviewBody](t, h.deletePreview(t, "side"))
	if fresh.Head != late || len(fresh.Commits) != 3 || fresh.Fingerprint == p.Fingerprint {
		t.Fatalf("fresh preview: %+v", fresh)
	}

	github := refsOf(t, h.bare)
	st := ok[statusBody](t, h.deleteBranch(t, "side", fresh.Fingerprint))
	if st.Branch == nil || *st.Branch != "main" {
		t.Fatalf("status after the deletion: %+v", st)
	}
	if hasRef(h.clone, "refs/heads/side") || !hasRef(h.clone, "refs/heads/keep") {
		t.Fatal("the deletion removed the wrong branches")
	}
	if cfg, _ := exec.Command("git", "-C", h.clone, "config", "--get-regexp", `^branch\.side\.`).Output(); len(cfg) != 0 {
		t.Errorf("tracking configuration left behind: %s", cfg)
	}
	if refsOf(t, h.bare) != github {
		t.Error("the deletion changed GitHub")
	}
}

// squashMerge has the author squash-merge the pull request for branch on
// GitHub and delete the branch there, as the merge button does.
func (h *hosted) squashMerge(t *testing.T, branch string) {
	t.Helper()
	author := h.authorClone(t)
	gitIn(t, author, "merge", "--quiet", "--squash", "origin/"+branch)
	gitIn(t, author, "commit", "--quiet", "-m", "Squashed "+branch)
	gitIn(t, author, "push", "--quiet", "origin", "main")
	gitIn(t, author, "push", "--quiet", "origin", "--delete", branch)
}

// Scenarios: Delete a squash-merged branch, Finished after a squash merge,
// Unsent work keeps a branch, Finished current branch (the server's part).
func TestFinishedBranches(t *testing.T) {
	h := newOpened(t)
	finished := func(when string) finishedStatus {
		t.Helper()
		st := ok[finishedStatus](t, h.call(t, "GET", testRepo+"/git/status", nil))
		if st.Finished == nil || st.DefaultBranch == nil || *st.DefaultBranch != "main" {
			t.Fatalf("%s: finished %v, defaultBranch %v", when, st.Finished, st.DefaultBranch)
		}
		return st
	}
	if f := *finished("a clean clone").Finished; len(f) != 0 {
		t.Fatalf("finished on a clean clone: %+v", f)
	}

	sent, pullRef := h.sendForReview(t) // on branch edits
	h.squashMerge(t, "edits")
	if f := *finished("before the check").Finished; len(f) != 0 {
		t.Fatalf("finished before a check: %+v", f)
	}
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/fetch", nil))
	if !hasRef(h.clone, pullRef) || hasRef(h.clone, "refs/remotes/origin/edits") {
		t.Fatal("the check did not bring the pull request and prune the branch")
	}
	st := finished("the current branch, squash-merged")
	if f := *st.Finished; len(f) != 1 || f[0].Name != "edits" || f[0].Pull != 1 || f[0].Fingerprint == "" {
		t.Fatalf("finished: %+v", f)
	}
	fingerprint := (*st.Finished)[0].Fingerprint

	// Uncommitted changes keep the current branch off the list.
	write(t, h.clone, "notes.tex", "not committed\n")
	if f := *finished("with uncommitted changes").Finished; len(f) != 0 {
		t.Fatalf("finished with uncommitted changes: %+v", f)
	}
	os.Remove(filepath.Join(h.clone, "notes.tex"))

	// So does a commit that was never sent.
	write(t, h.clone, "main.tex", "unsent\n")
	h.commit(t, "Unsent")
	if f := *finished("with an unsent commit").Finished; len(f) != 0 {
		t.Fatalf("finished with an unsent commit: %+v", f)
	}
	wantError(t, h.deletePreview(t, "edits"), 409, "current")
	gitIn(t, h.clone, "reset", "--quiet", "--hard", sent)

	// The default branch, then the deletion with the fingerprint from status.
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/checkout", map[string]string{"branch": *st.DefaultBranch}))
	p := ok[deletePreviewBody](t, h.deletePreview(t, "edits"))
	if p.Head != sent || len(p.Commits) != 0 || p.Fingerprint != fingerprint {
		t.Fatalf("preview of the squash-merged branch: %+v, status fingerprint %s", p, fingerprint)
	}
	if f := *finished("on main").Finished; len(f) != 1 || f[0].Fingerprint != fingerprint {
		t.Fatalf("finished from main: %+v", f)
	}
	github := refsOf(t, h.bare)
	after := ok[finishedStatus](t, h.deleteBranch(t, "edits", fingerprint))
	if after.Finished == nil || len(*after.Finished) != 0 || hasRef(h.clone, "refs/heads/edits") {
		t.Fatalf("after removal: %+v", after.Finished)
	}
	if cfg, _ := exec.Command("git", "-C", h.clone, "config", "--get-regexp", `^branch\.edits\.`).Output(); len(cfg) != 0 {
		t.Errorf("tracking configuration left behind: %s", cfg)
	}
	if refsOf(t, h.bare) != github {
		t.Error("removing a finished branch changed GitHub")
	}

	// Without origin/HEAD the default branch is unknown.
	gitIn(t, h.clone, "remote", "set-head", "origin", "--delete")
	if st := ok[finishedStatus](t, h.call(t, "GET", testRepo+"/git/status", nil)); st.DefaultBranch != nil {
		t.Errorf("defaultBranch without origin/HEAD: %q", *st.DefaultBranch)
	}
}

type mergePreviewBody struct {
	Source, Target         string
	SourceHead, TargetHead string
	Outcome                string
	Commits, Behind        int
	Fingerprint            string
	Files                  []struct {
		Path                string
		Combined, Conflicts int
		Diff                string
	}
}

type branchMergeBody struct {
	mergeBody
	BranchMerge *struct{ From, Into, Message string } `json:"branchMerge"`
}

func (h *hosted) previewMerge(t *testing.T, r, branch, direction string) *httptest.ResponseRecorder {
	t.Helper()
	q := url.Values{"branch": {branch}, "direction": {direction}}
	return h.call(t, "GET", r+"/git/merge/preview?"+q.Encode(), nil)
}

// mergePreview previews merging branch in direction on owner/name.
func (h *hosted) mergePreview(t *testing.T, branch, direction string) mergePreviewBody {
	t.Helper()
	return ok[mergePreviewBody](t, h.previewMerge(t, testRepo, branch, direction))
}

func (h *hosted) mergeBranch(t *testing.T, r string, p mergePreviewBody, branch, direction, message string) *httptest.ResponseRecorder {
	t.Helper()
	return h.call(t, "POST", r+"/git/merge", map[string]string{"branch": branch, "direction": direction, "message": message, "fingerprint": p.Fingerprint})
}

// commitIn writes path in dir and commits it on the current branch, and
// returns the commit.
func commitIn(t *testing.T, dir, path, text string) string {
	t.Helper()
	write(t, dir, path, text)
	gitIn(t, dir, "add", "-A")
	gitIn(t, dir, "commit", "--quiet", "-m", "Edit "+path)
	return gitIn(t, dir, "rev-parse", "HEAD")
}

// sideBranch creates branch name at HEAD with path set to text, committed,
// switches back, and returns the branch's commit.
func sideBranch(t *testing.T, dir, name, path, text string) string {
	t.Helper()
	gitIn(t, dir, "switch", "--quiet", "-c", name)
	sha := commitIn(t, dir, path, text)
	gitIn(t, dir, "switch", "--quiet", "-")
	return sha
}

// copyState is everything a merge preview must leave as it is: the files, the
// index, the refs, HEAD, and whether a merge is in progress.
func copyState(t *testing.T, dir string) string {
	t.Helper()
	files, _ := json.Marshal(tree(t, dir))
	head, _ := exec.Command("git", "-C", dir, "symbolic-ref", "--quiet", "HEAD").Output()
	return strings.Join([]string{string(files), gitIn(t, dir, "ls-files", "--stage"), refsOf(t, dir),
		string(head), fmt.Sprint(hasRef(dir, "MERGE_HEAD"))}, "\n")
}

// Scenario: Merge a branch into this one.
func TestMergeABranchIntoThisOne(t *testing.T) {
	h := newOpened(t)
	notes := sideBranch(t, h.clone, "notes", "notes.tex", "my notes\n")
	main := commitIn(t, h.clone, "main.tex", "edited on main\n")
	sent, before := refsOf(t, h.bare), copyState(t, h.clone)

	p := h.mergePreview(t, "notes", "into")
	if p.Source != "notes" || p.Target != "main" || p.SourceHead != notes || p.TargetHead != main || p.Outcome != "merge" || p.Commits != 1 || p.Behind != 0 || p.Fingerprint == "" {
		t.Fatalf("preview: %+v", p)
	}
	if len(p.Files) != 1 || p.Files[0].Path != "notes.tex" || p.Files[0].Combined != 0 || p.Files[0].Conflicts != 0 || !strings.Contains(p.Files[0].Diff, "+my notes") {
		t.Fatalf("preview files: %+v", p.Files)
	}
	if copyState(t, h.clone) != before {
		t.Fatal("the preview changed the copy")
	}

	st := ok[statusBody](t, h.mergeBranch(t, testRepo, p, "notes", "into", "Merge notes into main"))
	if st.Merging || *st.Branch != "main" || len(st.Files) != 0 {
		t.Fatalf("after the merge: %+v", st)
	}
	if got := gitIn(t, h.clone, "log", "-1", "--format=%P %s"); got != main+" "+notes+" Merge notes into main" {
		t.Fatalf("merge commit: %q", got)
	}
	if refsOf(t, h.bare) != sent {
		t.Fatal("the merge sent something to GitHub")
	}
}

// Scenarios: Merge this branch into another, Edit the merge description.
func TestMergeThisBranchIntoAnother(t *testing.T) {
	h := newOpened(t)
	notes := sideBranch(t, h.clone, "notes", "notes.tex", "my notes\n")
	main := commitIn(t, h.clone, "main.tex", "edited on main\n")
	gitIn(t, h.clone, "switch", "--quiet", "notes")

	p := h.mergePreview(t, "main", "from")
	if p.Source != "notes" || p.Target != "main" || p.Outcome != "merge" || len(p.Files) != 1 || p.Files[0].Path != "notes.tex" {
		t.Fatalf("preview: %+v", p)
	}
	st := ok[statusBody](t, h.mergeBranch(t, testRepo, p, "main", "from", "Bring my notes into main"))
	if st.Merging || *st.Branch != "main" || len(st.Files) != 0 {
		t.Fatalf("after the merge: %+v", st)
	}
	if got := gitIn(t, h.clone, "log", "-1", "--format=%P %s"); got != main+" "+notes+" Bring my notes into main" {
		t.Fatalf("merge commit: %q", got)
	}
	if got := gitIn(t, h.clone, "rev-parse", "notes"); got != notes {
		t.Fatalf("notes moved to %s", got)
	}
}

// Scenarios: Preview a conflict, Merge with a conflict, Target behind GitHub.
// The other branch is GitHub's main as of the last fetch, which Get latest
// would merge too; the merge is still one that Merge… started.
func TestPreviewAndMergeAConflict(t *testing.T) {
	h := newOpened(t)
	author := h.authorClone(t)
	authorCommit(t, author, "para.tex", "One two three four five six seven.\nkept\nThe eyes are never still during fixation.\n")
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/pull", nil))
	authorCommit(t, author, "para.tex", "One deux three four five six seven.\nkept\nThe eyes are never still during steady fixation.\n")
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/fetch", nil))
	gitIn(t, h.clone, "branch", "notes", "origin/main")
	commitIn(t, h.clone, "para.tex", "One TWO three four five six seven.\nkept\nThe eyes are seldom still during fixation.\n")
	before := copyState(t, h.clone)

	p := h.mergePreview(t, "notes", "into")
	if p.Outcome != "merge" || p.Behind != 1 || len(p.Files) != 1 || p.Files[0].Path != "para.tex" || p.Files[0].Combined != 1 || p.Files[0].Conflicts != 1 {
		t.Fatalf("preview: %+v", p)
	}
	for _, line := range []string{"+<<<<<<< main\n", "+One deux three four five six seven.\n", "+>>>>>>> notes\n", "+The eyes are seldom still during steady fixation.\n"} {
		if !strings.Contains(p.Files[0].Diff, line) {
			t.Errorf("the diff lacks %q:\n%s", line, p.Files[0].Diff)
		}
	}
	if copyState(t, h.clone) != before {
		t.Fatal("the preview changed the copy")
	}

	st := ok[statusBody](t, h.mergeBranch(t, testRepo, p, "notes", "into", "Merge notes into main"))
	if !st.Merging || !slices.Equal(*st.Conflicts, []string{"para.tex"}) {
		t.Fatalf("after the merge: %+v", st)
	}
	block := "<<<<<<< main\nOne TWO three four five six seven.\n=======\nOne deux three four five six seven.\n>>>>>>> notes\n"
	if got := tree(t, h.clone)["para.tex"]; got != block+"kept\nThe eyes are seldom still during steady fixation.\n" {
		t.Fatalf("para.tex = %q", got)
	}
	m := ok[branchMergeBody](t, h.call(t, "GET", testRepo+"/git/merge", nil))
	if m.BranchMerge == nil || m.BranchMerge.From != "notes" || m.BranchMerge.Into != "main" || m.BranchMerge.Message != "Merge notes into main" {
		t.Fatalf("branchMerge: %+v", m.BranchMerge)
	}
	if len(m.Files) != 1 || len(m.Files[0].Passages) != 2 || m.Files[0].Passages[0].Merged != block {
		t.Fatalf("passages: %+v", m.Files)
	}
	// Save mine on a new branch is for Get latest only.
	wantError(t, h.useGitHub(t, "aside"), 409, "not_merging")

	// A merge Get latest started has no branches.
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/merge/abort", nil))
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/pull", nil))
	if m := ok[branchMergeBody](t, h.call(t, "GET", testRepo+"/git/merge", nil)); m.BranchMerge != nil || !strings.HasPrefix(m.Files[0].Passages[0].Merged, "<<<<<<< Yours\n") {
		t.Fatalf("Get latest's merge: %+v", m)
	}
}

// Scenario: Undo a merge into another branch.
func TestUndoAMergeIntoAnotherBranch(t *testing.T) {
	h := newOpened(t)
	sideBranch(t, h.clone, "notes", "main.tex", "the notes' line\n")
	main := commitIn(t, h.clone, "main.tex", "main's line\n")
	gitIn(t, h.clone, "switch", "--quiet", "notes")

	p := h.mergePreview(t, "main", "from")
	if st := ok[statusBody](t, h.mergeBranch(t, testRepo, p, "main", "from", "Merge notes into main")); !st.Merging || *st.Branch != "main" {
		t.Fatalf("after the merge: %+v", st)
	}
	if got := tree(t, h.clone)["main.tex"]; got != "<<<<<<< main\nmain's line\n=======\nthe notes' line\n>>>>>>> notes\n" {
		t.Fatalf("main.tex = %q", got)
	}
	st := ok[statusBody](t, h.call(t, "POST", testRepo+"/git/merge/abort", nil))
	if st.Merging || *st.Branch != "main" || st.Head != main || len(st.Files) != 0 {
		t.Fatalf("after undoing: %+v", st)
	}
}

// Scenarios: Nothing to merge, Move forward only.
func TestNothingToMergeAndMoveForwardOnly(t *testing.T) {
	h := newOpened(t)
	gitIn(t, h.clone, "branch", "notes")
	p := h.mergePreview(t, "notes", "into")
	if p.Outcome != "nothing" || p.Commits != 0 || len(p.Files) != 0 {
		t.Fatalf("preview: %+v", p)
	}
	wantError(t, h.mergeBranch(t, testRepo, p, "notes", "into", "Merge notes into main"), 409, "nothing_to_merge")

	gitIn(t, h.clone, "switch", "--quiet", "notes")
	commitIn(t, h.clone, "notes.tex", "one\n")
	notes := commitIn(t, h.clone, "main.tex", "two\n")
	gitIn(t, h.clone, "switch", "--quiet", "main")
	p = h.mergePreview(t, "notes", "into")
	if p.Outcome != "forward" || p.Commits != 2 || len(p.Files) != 2 {
		t.Fatalf("preview: %+v", p)
	}
	st := ok[statusBody](t, h.mergeBranch(t, testRepo, p, "notes", "into", "Merge notes into main"))
	if st.Head != notes || *st.Branch != "main" || st.Merging {
		t.Fatalf("after moving forward: %+v", st)
	}
}

// Scenario: Merge up to an earlier commit. The source keeps its branch's name,
// so the conflict blocks and Combine changes still name the branch.
func TestMergeUpToAnEarlierCommit(t *testing.T) {
	h := newOpened(t)
	gitIn(t, h.clone, "switch", "--quiet", "-c", "notes")
	first := commitIn(t, h.clone, "notes.tex", "my notes\n")
	notes := commitIn(t, h.clone, "later.tex", "later\n")
	gitIn(t, h.clone, "switch", "--quiet", "main")
	main := commitIn(t, h.clone, "main.tex", "edited on main\n")
	upTo := func(commit, direction string) *httptest.ResponseRecorder {
		q := url.Values{"branch": {"notes"}, "direction": {direction}, "commit": {commit}}
		return h.call(t, "GET", testRepo+"/git/merge/preview?"+q.Encode(), nil)
	}
	mergeUpTo := func(p mergePreviewBody, commit string) *httptest.ResponseRecorder {
		return h.call(t, "POST", testRepo+"/git/merge", map[string]string{"branch": "notes", "direction": "into", "commit": commit,
			"message": "Merge notes up to " + first[:7] + " into main", "fingerprint": p.Fingerprint})
	}

	wantError(t, upTo(first, "from"), 400, "bad_request")
	wantError(t, upTo(main, "into"), 400, "bad_commit")
	wantError(t, upTo("nowhere", "into"), 400, "bad_commit")
	p := ok[mergePreviewBody](t, upTo(first, "into"))
	if p.Source != "notes" || p.SourceHead != first || p.TargetHead != main || p.Outcome != "merge" || p.Commits != 1 || len(p.Files) != 1 || p.Files[0].Path != "notes.tex" {
		t.Fatalf("preview: %+v", p)
	}
	wantError(t, mergeUpTo(p, main), 400, "bad_commit")
	// The target moved after the preview.
	moved := commitIn(t, h.clone, "main.tex", "edited again\n")
	wantError(t, mergeUpTo(p, first), 409, "changed")

	p = ok[mergePreviewBody](t, upTo(first, "into"))
	ok[statusBody](t, mergeUpTo(p, first))
	if got := gitIn(t, h.clone, "log", "-1", "--format=%P %s"); got != moved+" "+first+" Merge notes up to "+first[:7]+" into main" {
		t.Fatalf("merge commit: %q", got)
	}
	if _, later := tree(t, h.clone)["later.tex"]; later || gitIn(t, h.clone, "rev-parse", "notes") != notes {
		t.Fatal("the merge went past the commit or moved notes")
	}
}

// Scenario: Merge into a branch only on GitHub.
func TestMergeIntoABranchOnlyOnGitHub(t *testing.T) {
	h := newOpened(t)
	author := h.authorClone(t)
	gitIn(t, author, "switch", "--quiet", "-c", "draft")
	draft := authorCommit(t, author, "main.tex", "the draft\n")
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/fetch", nil))
	gitIn(t, h.clone, "switch", "--quiet", "-c", "notes")
	notes := commitIn(t, h.clone, "notes.tex", "my notes\n")
	sent := refsOf(t, h.bare)

	p := h.mergePreview(t, "draft", "from")
	if p.Source != "notes" || p.Target != "draft" || p.TargetHead != draft || p.Outcome != "merge" || p.Behind != 0 {
		t.Fatalf("preview: %+v", p)
	}
	st := ok[statusBody](t, h.mergeBranch(t, testRepo, p, "draft", "from", "Merge notes into draft"))
	if *st.Branch != "draft" || st.Upstream == nil || *st.Upstream != "origin/draft" || st.Merging {
		t.Fatalf("after the merge: %+v", st)
	}
	if got := gitIn(t, h.clone, "log", "-1", "--format=%P"); got != draft+" "+notes {
		t.Fatalf("merge parents %q", got)
	}
	if refsOf(t, h.bare) != sent {
		t.Fatal("the merge sent something to GitHub")
	}
}

// Scenarios: Merge with uncommitted changes, Changed since the preview.
func TestMergeRefusesUncommittedChangesAndMovedBranches(t *testing.T) {
	h := newOpened(t)
	sideBranch(t, h.clone, "notes", "notes.tex", "my notes\n")
	commitIn(t, h.clone, "main.tex", "edited on main\n")
	p := h.mergePreview(t, "notes", "into")

	write(t, h.clone, "main.tex", "unfinished\n")
	before := copyState(t, h.clone)
	e := errorBody(t, h.mergeBranch(t, testRepo, p, "notes", "into", "Merge"), 409, "dirty")
	if files, _ := json.Marshal(e["files"]); string(files) != `[{"path":"main.tex","status":"modified"}]` {
		t.Errorf("dirty files = %s", files)
	}
	if copyState(t, h.clone) != before {
		t.Fatal("a refused merge changed the copy")
	}

	// The current branch moved, by a commit.
	h.commit(t, "Unfinished")
	before = copyState(t, h.clone)
	wantError(t, h.mergeBranch(t, testRepo, p, "notes", "into", "Merge"), 409, "changed")
	if copyState(t, h.clone) != before {
		t.Fatal("a refused merge changed the copy")
	}
	// The other branch moved.
	p = h.mergePreview(t, "notes", "into")
	gitIn(t, h.clone, "branch", "--force", "notes", "notes~1")
	before = copyState(t, h.clone)
	wantError(t, h.mergeBranch(t, testRepo, p, "notes", "into", "Merge"), 409, "changed")
	if copyState(t, h.clone) != before {
		t.Fatal("a refused merge changed the copy")
	}
}

// A merge needs a branch, no merge in progress, and another branch to take.
func TestMergeRefusals(t *testing.T) {
	h := newOpened(t)
	gitIn(t, h.clone, "branch", "notes")
	wantError(t, h.previewMerge(t, testRepo, "notes", "sideways"), 400, "bad_request")
	wantError(t, h.previewMerge(t, testRepo, "main", "into"), 400, "bad_request")
	wantError(t, h.previewMerge(t, testRepo, "a..b", "into"), 400, "bad_branch")
	wantError(t, h.previewMerge(t, testRepo, "nowhere", "into"), 404, "not_found")
	p := h.mergePreview(t, "notes", "into")
	wantError(t, h.mergeBranch(t, testRepo, p, "notes", "into", " "), 400, "bad_request")

	h.conflictOnMain(t)
	wantError(t, h.mergeBranch(t, testRepo, p, "notes", "into", "Merge"), 409, "merging")
	ok[statusBody](t, h.call(t, "POST", testRepo+"/git/merge/abort", nil))

	gitIn(t, h.clone, "switch", "--quiet", "--detach")
	wantError(t, h.previewMerge(t, testRepo, "notes", "into"), 409, "detached")
	wantError(t, h.mergeBranch(t, testRepo, p, "notes", "into", "Merge"), 409, "detached")
}

// In a local-only project, Merge… works from the copy alone.
func TestLocalOnlyMergesBranches(t *testing.T) {
	h, r, dir := newLocal(t)
	write(t, os.Getenv("GIT_CONFIG_GLOBAL"), "", "[user]\n\tname = Ada Author\n\temail = ada@example.com\n")
	notes := sideBranch(t, dir, "notes", "notes.tex", "my notes\n")
	main := commitIn(t, dir, "main.tex", "edited on main\n")
	calls, sent := h.fake.Total(), refsOf(t, h.bare)

	p := ok[mergePreviewBody](t, h.previewMerge(t, r, "notes", "into"))
	if p.Outcome != "merge" || len(p.Files) != 1 {
		t.Fatalf("preview: %+v", p)
	}
	ok[statusBody](t, h.mergeBranch(t, r, p, "notes", "into", "Merge notes into main"))
	if got := gitIn(t, dir, "log", "-1", "--format=%P %an"); got != main+" "+notes+" Ada Author" {
		t.Fatalf("merge commit %q", got)
	}
	if h.fake.Total() != calls || refsOf(t, h.bare) != sent {
		t.Fatal("the merge reached the remote")
	}
}
