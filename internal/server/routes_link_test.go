package server

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/ryan-ressmeyer/revisions/internal/build"
	"github.com/ryan-ressmeyer/revisions/internal/host/githubfake"
)

type repoBody struct {
	ID, Path, Head, Origin string
	Branch                 *string
	Linked                 bool
}

// cloneURL is how the fake GitHub's owner/name is spelled in a remote.
func (h *hosted) cloneURL() string {
	return githubfake.FileURL(filepath.Dir(filepath.Dir(h.bare))) + "/owner/name.git"
}

// ownCopy is a clone of owner/name that the user keeps outside the Revisions
// folder, with origin set to the given URL.
func (h *hosted) ownCopy(t *testing.T, origin string) string {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "papers", "name")
	gitIn(t, "", "clone", "--quiet", h.bare, dir)
	gitIn(t, dir, "remote", "set-url", "origin", origin)
	return dir
}

func (h *hosted) link(t *testing.T, path string) string {
	t.Helper()
	return ok[struct{ Repo string }](t, h.call(t, "POST", "/api/link", map[string]string{"path": path})).Repo
}

// Scenario: Link a folder.
func TestLinkAFolder(t *testing.T) {
	h := newHosted(t) // signed out: linking reads only the folder
	dir := h.ownCopy(t, h.cloneURL())

	// A folder inside the repository links the whole repository.
	if repo := h.link(t, filepath.Join(dir, "sections")); repo != "github.com/owner/name" {
		t.Fatalf("linked %q", repo)
	}
	real, _ := filepath.EvalSymlinks(dir)
	repos := ok[[]repoBody](t, h.call(t, "GET", "/api/repos", nil))
	if len(repos) != 1 || repos[0].ID != "github.com/owner/name" || repos[0].Path != real || repos[0].Branch == nil {
		t.Fatalf("repos %+v, want owner/name at %s", repos, real)
	}

	// The project and saves work on the folder itself.
	file := h.call(t, "GET", testRepo+"/file?path=main.tex", nil)
	saved := h.call(t, "PUT", testRepo+"/file?path=main.tex", map[string]string{
		"baseHash": file.Header().Get("X-Revisions-Hash"), "text": "edited\n"})
	if saved.Code != 200 {
		t.Fatalf("save: %d %s", saved.Code, saved.Body)
	}
	if disk, _ := os.ReadFile(filepath.Join(dir, "main.tex")); string(disk) != "edited\n" {
		t.Fatalf("main.tex holds %q", disk)
	}
	gitIn(t, dir, "commit", "--quiet", "-am", "Edit")

	// Opening a link to the repository uses the folder, not a new clone.
	t.Setenv("REVISIONS_GITHUB_TOKEN", githubfake.Token)
	h.open(t, repoURL)
	if _, err := os.Stat(h.clone); !os.IsNotExist(err) {
		t.Fatalf("open cloned into %s: %v", h.clone, err)
	}
	if got := gitIn(t, dir, "rev-parse", "--abbrev-ref", "HEAD"); got != "main" {
		t.Fatalf("folder on %q", got)
	}
}

// Scenario: Folder with an SSH remote.
func TestLinkedSSHRemoteUsesTheSignedInAccount(t *testing.T) {
	h := newSignedIn(t)
	t.Setenv("GIT_SSH_COMMAND", "false") // any attempt to use SSH fails
	dir := h.ownCopy(t, "git@github.com:owner/name.git")
	h.link(t, dir)

	author := h.authorClone(t)
	sha := authorCommit(t, author, "main.tex", "news\n")
	if rec := h.call(t, "POST", testRepo+"/git/fetch", nil); rec.Code != 200 {
		t.Fatalf("fetch: %d %s", rec.Code, rec.Body)
	}
	if got := gitIn(t, dir, "rev-parse", "origin/main"); got != sha {
		t.Fatalf("origin/main at %s, want %s", got, sha)
	}
	if got := gitIn(t, dir, "config", "--get-all", "remote.origin.url"); got != "git@github.com:owner/name.git" {
		t.Fatalf("origin changed to %q", got)
	}
}

// Scenario: Folder not set up correctly.
func TestLinkRefusesAFolderNotSetUp(t *testing.T) {
	h := newHosted(t)
	plain := t.TempDir()
	for name, path := range map[string]string{
		"plain folder": plain, "missing folder": filepath.Join(plain, "absent"),
	} {
		rec := h.call(t, "POST", "/api/link", map[string]string{"path": path})
		if rec.Code != 422 {
			t.Errorf("%s: got %d %s", name, rec.Code, rec.Body)
			continue
		}
		wantError(t, rec, 422, "bad_repo")
	}
	wantError(t, h.call(t, "POST", "/api/link", map[string]string{"path": ""}), 400, "bad_request")
	wantError(t, h.call(t, "POST", "/api/link", map[string]string{"path": "papers/name"}), 400, "bad_request")
	if repos := ok[[]repoBody](t, h.call(t, "GET", "/api/repos", nil)); len(repos) != 0 {
		t.Fatalf("repos %+v", repos)
	}
}

// Scenario: Repository already on this computer.
func TestLinkRefusesARepositoryAlreadyHere(t *testing.T) {
	h := newSignedIn(t)
	h.open(t, repoURL)
	wantError(t, h.call(t, "POST", "/api/link", map[string]string{"path": h.ownCopy(t, h.cloneURL())}), 409, "repo_exists")

	// Linking the same folder again is not a conflict.
	h2 := newHosted(t)
	dir := h2.ownCopy(t, h2.cloneURL())
	h2.link(t, dir)
	h2.link(t, dir)
	wantError(t, h2.call(t, "POST", "/api/link", map[string]string{"path": h2.ownCopy(t, h2.cloneURL())}), 409, "repo_exists")
}

// localID is the id a local-only project gets for the folder dir, whose
// name is folder once made safe.
func localID(t *testing.T, dir, folder string) string {
	t.Helper()
	real, err := filepath.EvalSymlinks(dir)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256([]byte(real))
	return "local/" + hex.EncodeToString(sum[:4]) + "/" + folder
}

// newLocal is a signed-in server with a local-only project linked: a copy of
// owner/name whose origin is the bare repository's path, which is not GitHub.
// It returns the project's route prefix and its folder.
func newLocal(t *testing.T) (*hosted, string, string) {
	t.Helper()
	h := newSignedIn(t)
	dir := h.ownCopy(t, h.bare)
	return h, "/api/repos/" + h.link(t, dir), dir
}

// Scenario: Link a repository on another host.
func TestLinkARepositoryOnAnotherHost(t *testing.T) {
	h := newHosted(t) // signed out
	dir := h.ownCopy(t, "ssh://git@git.example.org:2222/ada/thesis.git")
	repo := h.link(t, filepath.Join(dir, "sections"))
	if want := localID(t, dir, "name"); repo != want {
		t.Fatalf("linked %q, want %q", repo, want)
	}
	real, _ := filepath.EvalSymlinks(dir)
	repos := ok[[]repoBody](t, h.call(t, "GET", "/api/repos", nil))
	if len(repos) != 1 || repos[0].ID != repo || repos[0].Path != real || !repos[0].Linked {
		t.Fatalf("repos %+v, want %s linked at %s", repos, repo, real)
	}
	ok[map[string]any](t, h.call(t, "GET", "/api/repos/"+repo+"/project", nil))

	// Linking it again opens the project it already is.
	if again := h.link(t, dir); again != repo {
		t.Fatalf("linked again as %q", again)
	}
}

// Scenario: Link a repository with no remote.
func TestLinkARepositoryWithNoRemote(t *testing.T) {
	h := newHosted(t)
	write(t, os.Getenv("GIT_CONFIG_GLOBAL"), "", "[user]\n\tname = Ada Author\n\temail = ada@example.com\n")
	dir := filepath.Join(t.TempDir(), "My Thesis (v2).")
	write(t, dir, "main.tex", texDoc("Hello."))
	gitIn(t, dir, "init", "--quiet", "--initial-branch=main")
	gitIn(t, dir, "add", "-A")
	gitIn(t, dir, "commit", "--quiet", "-m", "Start")

	repo := h.link(t, dir)
	if want := localID(t, dir, "My-Thesis--v2-"); repo != want {
		t.Fatalf("linked %q, want %q", repo, want)
	}
	r := "/api/repos/" + repo
	file := h.call(t, "GET", r+"/file?path=main.tex", nil)
	if rec := h.call(t, "PUT", r+"/file?path=main.tex", map[string]string{
		"baseHash": file.Header().Get("X-Revisions-Hash"), "text": texDoc("Edited.")}); rec.Code != 200 {
		t.Fatalf("save: %d %s", rec.Code, rec.Body)
	}
	if st := ok[statusBody](t, h.call(t, "POST", r+"/git/commit", map[string]string{"message": "Edit"})); len(st.Files) != 0 {
		t.Fatalf("after commit: %+v", st)
	}
	if got := gitIn(t, dir, "log", "-1", "--format=%an <%ae> %s"); got != "Ada Author <ada@example.com> Edit" {
		t.Fatalf("commit %q", got)
	}

	if build.FindTool("latexmk") == "" {
		t.Log("latexmk is not installed; the build is not checked")
		return
	}
	if rec := h.call(t, "POST", r+"/build", nil); rec.Code != 202 {
		t.Fatalf("build: %d %s", rec.Code, rec.Body)
	}
	for deadline := time.Now().Add(3 * time.Minute); ; time.Sleep(20 * time.Millisecond) {
		b := ok[buildBody](t, h.call(t, "GET", r+"/build", nil))
		if b.State != "running" {
			if b.State != "succeeded" {
				t.Fatalf("build %s:\n%s", b.State, b.Log)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the build did not finish")
		}
	}
}

// Scenario: Nothing reaches the network.
func TestLocalOnlyContactsNoRemote(t *testing.T) {
	h, r, dir := newLocal(t)
	write(t, os.Getenv("GIT_CONFIG_GLOBAL"), "", "[user]\n\tname = Ada Author\n\temail = ada@example.com\n")
	before := gitIn(t, dir, "rev-parse", "refs/remotes/origin/main")
	authorCommit(t, h.authorClone(t), "main.tex", "news\n") // a fetch would bring this
	for _, route := range []string{"/git/fetch", "/git/pull", "/git/push", "/git/force-push", "/pulls"} {
		wantError(t, h.call(t, "POST", r+route, map[string]string{"title": "T", "remoteSha": ""}), 409, "local_only")
	}
	wantError(t, h.call(t, "GET", r+"/git/force-push/preview", nil), 409, "local_only")

	write(t, dir, "main.tex", "mine\n")
	h.call(t, "POST", r+"/git/commit", map[string]string{"message": "Mine"})
	st := ok[map[string]any](t, h.call(t, "GET", r+"/git/status", nil))
	if st["permissions"].(map[string]any)["push"] != false || st["authError"] != nil || len(st["finished"].([]any)) != 0 {
		t.Fatalf("status %v", st)
	}
	log := ok[map[string]any](t, h.call(t, "GET", r+"/git/log", nil))
	if len(log["pulls"].([]any)) != 0 || log["authError"] != nil {
		t.Fatalf("log %v", log)
	}
	if n := h.fake.Total(); n != 0 {
		t.Fatalf("%d calls to GitHub", n)
	}
	if got := gitIn(t, dir, "rev-parse", "refs/remotes/origin/main"); got != before {
		t.Fatalf("origin/main moved from %s to %s", before, got)
	}
}

// Scenario: Commits not pushed.
func TestLocalOnlyCountsCommitsNotPushed(t *testing.T) {
	h, r, dir := newLocal(t)
	write(t, os.Getenv("GIT_CONFIG_GLOBAL"), "", "[user]\n\tname = Ada Author\n\temail = ada@example.com\n")
	for _, text := range []string{"one\n", "two\n"} {
		write(t, dir, "main.tex", text)
		ok[statusBody](t, h.call(t, "POST", r+"/git/commit", map[string]string{"message": text}))
	}
	if st := ok[statusBody](t, h.call(t, "GET", r+"/git/status", nil)); *st.Unsent != 2 || st.Ahead != 2 {
		t.Fatalf("before the push: unsent %d, ahead %d", *st.Unsent, st.Ahead)
	}
	gitIn(t, dir, "push", "--quiet", "origin", "main")
	if st := ok[statusBody](t, h.call(t, "GET", r+"/git/status", nil)); *st.Unsent != 0 || st.Ahead != 0 {
		t.Fatalf("after the push: unsent %d, ahead %d", *st.Unsent, st.Ahead)
	}
}

// Scenario: A branch fetched outside Revisions.
func TestLocalOnlyChecksOutAFetchedBranch(t *testing.T) {
	h, r, dir := newLocal(t)
	author := h.authorClone(t)
	gitIn(t, author, "switch", "--quiet", "-c", "draft")
	authorCommit(t, author, "main.tex", "draft\n")
	gitIn(t, dir, "fetch", "--quiet", "origin")

	st := ok[statusBody](t, h.call(t, "POST", r+"/git/checkout", map[string]string{"branch": "draft"}))
	if st.Branch == nil || *st.Branch != "draft" || st.Upstream == nil || *st.Upstream != "origin/draft" {
		t.Fatalf("after checkout: %+v", st)
	}
}

// Scenario: No Git identity.
func TestLocalOnlyCommitNeedsGitIdentity(t *testing.T) {
	h, r, dir := newLocal(t) // signed in, so a GitHub address is at hand
	head := gitIn(t, dir, "rev-parse", "HEAD")
	write(t, dir, "main.tex", "mine\n")
	e := errorBody(t, h.call(t, "POST", r+"/git/commit", map[string]string{"message": "Mine"}), 409, "no_identity")
	if msg := e["message"].(string); !strings.Contains(msg, "user.name") || !strings.Contains(msg, "user.email") {
		t.Fatalf("message %q", msg)
	}
	if got := gitIn(t, dir, "rev-parse", "HEAD"); got != head {
		t.Fatal("committed without an identity")
	}
}

// Scenario: Two copies of one remote.
func TestLinkTwoCopiesOfOneRemote(t *testing.T) {
	h := newHosted(t)
	const origin = "ssh://git@git.example.org:2222/ada/thesis.git"
	a, b := h.link(t, h.ownCopy(t, origin)), h.link(t, h.ownCopy(t, origin))
	repos := ok[[]repoBody](t, h.call(t, "GET", "/api/repos", nil))
	if a == b || len(repos) != 2 {
		t.Fatalf("linked %s and %s; repos %+v", a, b, repos)
	}
}
