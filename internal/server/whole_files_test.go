package server

import (
	"fmt"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
)

type wholeSide struct {
	Deleted      bool
	Blob         string
	Size         int
	Author, Date string
}

type wholeFile struct {
	Path, Kind   string
	Mine, Theirs wholeSide
	Chosen       string
	Changed      bool
}

// whole is the merge's whole files by path, as Combine changes reads them.
func (h *hosted) whole(t *testing.T) map[string]wholeFile {
	t.Helper()
	files := map[string]wholeFile{}
	for _, f := range ok[struct{ Whole []wholeFile }](t, h.call(t, "GET", testRepo+"/git/merge", nil)).Whole {
		files[f.Path] = f
	}
	return files
}

func (h *hosted) version(t *testing.T, path, version string) *httptest.ResponseRecorder {
	t.Helper()
	return h.call(t, "GET", testRepo+"/git/merge/file?"+url.Values{"path": {path}, "version": {version}}.Encode(), nil)
}

func (h *hosted) choose(t *testing.T, path, version string) *httptest.ResponseRecorder {
	t.Helper()
	return h.call(t, "POST", testRepo+"/git/merge/choose", map[string]string{"path": path, "version": version})
}

func (h *hosted) pull(t *testing.T) statusBody {
	t.Helper()
	return ok[statusBody](t, h.call(t, "POST", testRepo+"/git/pull", nil))
}

func (h *hosted) undo(t *testing.T) statusBody {
	t.Helper()
	return ok[statusBody](t, h.call(t, "POST", testRepo+"/git/merge/abort", nil))
}

// set writes each file in dir, removing those with no text, and commits.
func set(t *testing.T, dir string, files map[string]string) {
	t.Helper()
	for path, text := range files {
		if text == "" {
			os.Remove(filepath.Join(dir, filepath.FromSlash(path)))
		} else {
			write(t, dir, path, text)
		}
	}
	gitIn(t, dir, "add", "-A")
	gitIn(t, dir, "commit", "--quiet", "-m", "Edit")
}

// divergeAll gives both sides the files base, commits ours here and pushes
// theirs from the author's copy, and answers Get latest. A file with no text
// is deleted on that side.
func (h *hosted) divergeAll(t *testing.T, base, ours, theirs map[string]string) statusBody {
	t.Helper()
	author := h.authorClone(t)
	set(t, author, base)
	gitIn(t, author, "push", "--quiet", "origin", "HEAD")
	h.pull(t)
	set(t, author, theirs)
	gitIn(t, author, "push", "--quiet", "origin", "HEAD")
	set(t, h.clone, ours)
	return h.pull(t)
}

const (
	basePNG   = "\x89PNG\x00base"
	oursPNG   = "\x89PNG\x00ours, longer"
	theirsPNG = "\x89PNG\x00theirs"
)

// onDisk is a file of the copy, or "" when there is none.
func (h *hosted) onDisk(path string) string {
	data, _ := os.ReadFile(filepath.Join(h.clone, filepath.FromSlash(path)))
	return string(data)
}

// The files that cannot be merged by words, each with both versions: figures,
// text that is not UTF-8, and any file one side deleted. A text conflict in
// the same merge stays in files.
func TestMergeDescribesEachWholeFile(t *testing.T) {
	h := newOpened(t)
	wantError(t, h.version(t, "fig.png", "mine"), 409, "not_merging")
	wantError(t, h.choose(t, "fig.png", "mine"), 409, "not_merging")
	st := h.divergeAll(t,
		map[string]string{"fig.png": basePNG, "drawing.SVG": "<svg>\n<a/>\n</svg>\n", "old.tex": "caf\xe9\n", "data.bin": "\x00base", "gone.bib": "% base\n", "cut.png": basePNG, "para.tex": "One two three.\n"},
		map[string]string{"fig.png": oursPNG, "drawing.SVG": "<svg>\n<b/>\n</svg>\n", "old.tex": "caf\xe9 mine\n", "data.bin": "\x00ours", "gone.bib": "% mine\n", "cut.png": "", "para.tex": "One TWO three.\n"},
		map[string]string{"fig.png": theirsPNG, "drawing.SVG": "<svg>\n<c/>\n</svg>\n", "old.tex": "caf\xe9 theirs\n", "data.bin": "\x00theirs", "gone.bib": "", "cut.png": theirsPNG, "para.tex": "One deux three.\n"})
	if !st.Merging {
		t.Fatalf("status: %+v", st)
	}

	files := h.whole(t)
	kinds := map[string]string{"fig.png": "figure", "drawing.SVG": "figure", "old.tex": "text", "data.bin": "other", "gone.bib": "text", "cut.png": "figure"}
	if len(files) != len(kinds) {
		t.Fatalf("whole files: %+v", files)
	}
	for path, kind := range kinds {
		if f := files[path]; f.Kind != kind || f.Chosen != "" || f.Changed {
			t.Errorf("%s: %+v, want kind %s with nothing chosen", path, f, kind)
		}
	}
	mine, theirs := files["fig.png"].Mine, files["fig.png"].Theirs
	if mine.Size != len(oursPNG) || theirs.Size != len(theirsPNG) || mine.Blob == theirs.Blob || theirs.Author != "Ada Author" ||
		theirs.Date != gitIn(t, h.clone, "log", "-1", "--format=%aI", "MERGE_HEAD") {
		t.Errorf("fig.png: mine %+v, theirs %+v", mine, theirs)
	}
	if f := files["gone.bib"]; f.Mine.Deleted || !f.Theirs.Deleted || f.Theirs.Author != "Ada Author" || f.Theirs.Date == "" {
		t.Errorf("gone.bib: %+v", f)
	}
	if f := files["cut.png"]; !f.Mine.Deleted || f.Theirs.Deleted {
		t.Errorf("cut.png: %+v", f)
	}
	if m := ok[mergeBody](t, h.call(t, "GET", testRepo+"/git/merge", nil)); len(m.Files) != 1 || m.Files[0].Path != "para.tex" {
		t.Errorf("files merged by words: %+v", m.Files)
	}
	if got := h.onDisk("drawing.SVG"); got != "<svg>\n<b/>\n</svg>\n" {
		t.Errorf("the SVG was written to: %q", got)
	}

	// Each side's bytes, served as untrusted as any file of the repository.
	for _, c := range []struct{ path, version, want, contentType string }{
		{"fig.png", "mine", oursPNG, "image/png"},
		{"fig.png", "theirs", theirsPNG, "image/png"},
		{"drawing.SVG", "theirs", "<svg>\n<c/>\n</svg>\n", "application/octet-stream"},
		{"old.tex", "theirs", "caf\xe9 theirs\n", "text/plain; charset=utf-8"},
		{"cut.png", "theirs", theirsPNG, "image/png"},
	} {
		rec := h.version(t, c.path, c.version)
		if rec.Code != 200 || rec.Body.String() != c.want {
			t.Errorf("%s of %s: %d %q", c.version, c.path, rec.Code, rec.Body)
		}
		if got := rec.Header(); got.Get("Content-Type") != c.contentType || got.Get("X-Content-Type-Options") != "nosniff" ||
			got.Get("Content-Security-Policy") != "sandbox" || got.Get("X-Revisions-Hash") != sha([]byte(c.want)) {
			t.Errorf("%s of %s: headers %v", c.version, c.path, got)
		}
	}
	// Only the merge's whole files, and only versions that exist.
	for _, path := range []string{"main.tex", "para.tex", "../secret", ".git/config", "/etc/passwd", ""} {
		wantError(t, h.version(t, path, "mine"), 404, "not_found")
		wantError(t, h.choose(t, path, "mine"), 404, "not_found")
	}
	wantError(t, h.version(t, "gone.bib", "theirs"), 404, "not_found")
	wantError(t, h.version(t, "fig.png", "base"), 400, "bad_request")
	wantError(t, h.choose(t, "fig.png", "base"), 400, "bad_request")
}

// A choice puts that side's version in the folder, can be switched, is still
// there when the page asks again, and is what the merge commit holds.
func TestChooseAVersionOfAWholeFile(t *testing.T) {
	h := newOpened(t)
	h.divergeAll(t,
		map[string]string{"fig.png": basePNG, "kept.bib": "% base\n", "dropped.bib": "% base\n", "cut.png": basePNG, "back.png": basePNG},
		map[string]string{"fig.png": oursPNG, "kept.bib": "% mine\n", "dropped.bib": "% mine\n", "cut.png": "", "back.png": ""},
		map[string]string{"fig.png": theirsPNG, "kept.bib": "", "dropped.bib": "", "cut.png": theirsPNG, "back.png": theirsPNG})

	ok[statusBody](t, h.choose(t, "fig.png", "theirs"))
	if h.onDisk("fig.png") != theirsPNG || h.whole(t)["fig.png"].Chosen != "theirs" {
		t.Fatalf("after choosing theirs: %q, %+v", h.onDisk("fig.png"), h.whole(t)["fig.png"])
	}
	ok[statusBody](t, h.choose(t, "fig.png", "mine"))
	if h.onDisk("fig.png") != oursPNG || h.whole(t)["fig.png"].Chosen != "mine" {
		t.Fatalf("after choosing mine: %q, %+v", h.onDisk("fig.png"), h.whole(t)["fig.png"])
	}
	ok[statusBody](t, h.choose(t, "fig.png", "theirs"))
	ok[statusBody](t, h.choose(t, "kept.bib", "mine"))
	ok[statusBody](t, h.choose(t, "cut.png", "mine"))
	// Deleting and then keeping brings the file back.
	ok[statusBody](t, h.choose(t, "back.png", "mine"))
	if h.onDisk("back.png") != "" {
		t.Fatal("back.png is still there after choosing the side that deleted it")
	}
	ok[statusBody](t, h.choose(t, "back.png", "theirs"))
	ok[statusBody](t, h.choose(t, "dropped.bib", "theirs"))

	if st := h.commit(t, "Combine"); st.Merging || len(st.Files) != 0 {
		t.Fatalf("after the commit: %+v", st)
	}
	if got := tree(t, h.clone); got["fig.png"] != theirsPNG || got["kept.bib"] != "% mine\n" || got["back.png"] != theirsPNG {
		t.Fatalf("files after the commit: %q", got)
	}
	names := strings.Fields(gitIn(t, h.clone, "ls-tree", "--name-only", "HEAD"))
	if slices.Contains(names, "cut.png") || slices.Contains(names, "dropped.bib") || !slices.Contains(names, "back.png") {
		t.Fatalf("committed files: %v", names)
	}
}

// Undoing the merge drops its choices, so the same merge starts afresh.
func TestUndoDropsTheChoices(t *testing.T) {
	h := newOpened(t)
	h.divergeAll(t, map[string]string{"fig.png": basePNG}, map[string]string{"fig.png": oursPNG}, map[string]string{"fig.png": theirsPNG})
	ok[statusBody](t, h.choose(t, "fig.png", "theirs"))
	if st := h.undo(t); st.Merging || len(st.Files) != 0 || h.onDisk("fig.png") != oursPNG {
		t.Fatalf("after undoing: %+v, %q", st, h.onDisk("fig.png"))
	}
	// Outside Revisions, which cannot clear anything then.
	gitIn(t, h.clone, "config", "user.name", "Cora")
	gitIn(t, h.clone, "config", "user.email", "cora@example.com")
	exec.Command("git", "-C", h.clone, "merge", "origin/main").Run() // it stops on the conflict
	if f := h.whole(t)["fig.png"]; f.Mine.Blob == "" || f.Chosen != "" {
		t.Fatalf("the same merge again: %+v", f)
	}
}

// The commit holds the chosen side's bytes and mode even where Git would
// convert line endings on the way in.
func TestChosenVersionIsCommittedByteForByte(t *testing.T) {
	h := newOpened(t)
	gitIn(t, h.clone, "config", "core.autocrlf", "true")
	author := h.authorClone(t)
	authorCommit(t, author, "fig.eps", "%!PS\nbase\n")
	h.pull(t)
	write(t, author, "fig.eps", "%!PS\r\ntheirs\r\n")
	gitIn(t, author, "add", "-A")
	gitIn(t, author, "update-index", "--chmod=+x", "fig.eps")
	gitIn(t, author, "commit", "--quiet", "-m", "Edit")
	gitIn(t, author, "push", "--quiet", "origin", "HEAD")
	set(t, h.clone, map[string]string{"fig.eps": "%!PS\nours\n"})
	h.pull(t)
	want := gitIn(t, h.clone, "ls-tree", "MERGE_HEAD", "fig.eps")

	ok[statusBody](t, h.choose(t, "fig.eps", "theirs"))
	h.commit(t, "Combine")
	if got := gitIn(t, h.clone, "ls-tree", "HEAD", "fig.eps"); got != want {
		t.Fatalf("committed %s, want %s", got, want)
	}
}

// Scenarios: A file changed during the merge, A figure changed during the
// merge. It is never written to: whatever is chosen, it is an uncommitted
// change once the merge is over.
func TestFileChangedDuringAMerge(t *testing.T) {
	const redrawn = "\x89PNG\x00redrawn by a script"
	h := newOpened(t)
	base := map[string]string{"after.png": basePNG, "before.png": basePNG, "cut.png": basePNG, "moved.png": basePNG + strings.Repeat("x", 500)}
	h.divergeAll(t, base,
		map[string]string{"after.png": oursPNG, "before.png": oursPNG, "cut.png": "", "moved.png": "", "renamed.png": basePNG + strings.Repeat("x", 500) + "ours"},
		map[string]string{"after.png": theirsPNG, "before.png": theirsPNG, "cut.png": theirsPNG, "moved.png": basePNG + strings.Repeat("x", 500) + "theirs"})
	mine := h.head(t)
	redraw := func() {
		for _, path := range []string{"after.png", "before.png", "cut.png", "renamed.png"} {
			write(t, h.clone, path, redrawn)
		}
	}
	untouched := func(when string) {
		t.Helper()
		for _, path := range []string{"after.png", "before.png", "cut.png", "renamed.png"} {
			if got := h.onDisk(path); got != redrawn {
				t.Errorf("%s: %s = %q", when, path, got)
			}
		}
	}

	redraw()
	if e := errorBody(t, h.useGitHub(t, "aside"), 409, "dirty"); len(e["files"].([]any)) != 4 {
		t.Errorf("Save mine names %v", e["files"])
	}
	st := h.undo(t)
	untouched("after undoing")
	if st.Merging || st.Head != mine || st.files() != "modified after.png, modified before.png, untracked cut.png, modified renamed.png" {
		t.Fatalf("after undoing: %+v", st)
	}

	gitIn(t, h.clone, "reset", "--quiet", "--hard")
	os.Remove(filepath.Join(h.clone, "cut.png"))
	h.pull(t)
	ok[statusBody](t, h.choose(t, "after.png", "theirs"))
	redraw()
	files := h.whole(t)
	if f := files["after.png"]; !f.Changed || f.Chosen != "theirs" {
		t.Errorf("a file changed after the choice: %+v", f)
	}
	if f := files["before.png"]; !f.Changed || f.Chosen != "" {
		t.Errorf("a file changed before the choice: %+v", f)
	}
	ok[statusBody](t, h.choose(t, "before.png", "theirs"))
	ok[statusBody](t, h.choose(t, "cut.png", "mine"))
	ok[statusBody](t, h.choose(t, "renamed.png", "mine"))
	untouched("after choosing")
	st = h.commit(t, "Combine")
	untouched("after the commit")
	if st.Merging || st.files() != "modified after.png, modified before.png, untracked cut.png, modified renamed.png" {
		t.Fatalf("after the commit: %+v", st)
	}
	if got := gitIn(t, h.clone, "rev-parse", "HEAD:after.png", "HEAD:before.png"); got != gitIn(t, h.clone, "rev-parse", "HEAD^2:after.png", "HEAD^2:before.png") {
		t.Fatalf("the merge commit does not hold the chosen versions: %s", got)
	}
}

// After Merge…, choices are kept beside the branches' names.
func TestChooseAfterMergingABranch(t *testing.T) {
	h := newOpened(t)
	set(t, h.clone, map[string]string{"fig.png": basePNG})
	sideBranch(t, h.clone, "notes", "fig.png", theirsPNG)
	set(t, h.clone, map[string]string{"fig.png": oursPNG})
	p := h.mergePreview(t, "notes", "into")
	ok[statusBody](t, h.mergeBranch(t, testRepo, p, "notes", "into", "Merge notes into main"))

	ok[statusBody](t, h.choose(t, "fig.png", "theirs"))
	m := ok[branchMergeBody](t, h.call(t, "GET", testRepo+"/git/merge", nil))
	if m.BranchMerge == nil || m.BranchMerge.From != "notes" || h.whole(t)["fig.png"].Chosen != "theirs" {
		t.Fatalf("after choosing: %+v, %+v", m.BranchMerge, h.whole(t))
	}
	h.commit(t, "Merge notes into main")
	if h.onDisk("fig.png") != theirsPNG {
		t.Fatalf("fig.png = %q", h.onDisk("fig.png"))
	}
}

// Removing a file cannot follow a folder that became a link out of the copy.
func TestChoosingADeletionStaysInTheCopy(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("needs symbolic links")
	}
	h := newOpened(t)
	h.divergeAll(t, map[string]string{"figs/cut.png": basePNG}, map[string]string{"figs/cut.png": oursPNG}, map[string]string{"figs/cut.png": ""})
	outside := t.TempDir()
	write(t, outside, "cut.png", oursPNG)
	os.RemoveAll(filepath.Join(h.clone, "figs"))
	os.Symlink(outside, filepath.Join(h.clone, "figs"))
	h.choose(t, "figs/cut.png", "theirs")
	if data, _ := os.ReadFile(filepath.Join(outside, "cut.png")); string(data) != oursPNG {
		t.Fatal("a file outside the copy was removed")
	}
}

// Scenario: Preview a file that needs a choice. The preview names each whole
// file, even one that would stay as the target has it, and changes nothing.
func TestPreviewNamesTheFilesThatNeedAChoice(t *testing.T) {
	h := newOpened(t)
	set(t, h.clone, map[string]string{"fig.png": basePNG, "cut.png": basePNG, "gone.bib": "% base\n"})
	gitIn(t, h.clone, "switch", "--quiet", "-c", "notes")
	set(t, h.clone, map[string]string{"fig.png": theirsPNG, "cut.png": theirsPNG, "gone.bib": "", "notes.tex": "my notes\n"})
	gitIn(t, h.clone, "switch", "--quiet", "main")
	set(t, h.clone, map[string]string{"fig.png": oursPNG, "cut.png": "", "gone.bib": "% main's\n"})
	before := copyState(t, h.clone)

	p := ok[struct {
		Files []struct {
			Path, Diff          string
			Choice              bool
			Combined, Conflicts int
		}
	}](t, h.previewMerge(t, testRepo, "notes", "into"))
	var got []string
	for _, f := range p.Files {
		got = append(got, fmt.Sprint(f.Path, " ", f.Choice, " ", f.Diff != "", " ", f.Combined+f.Conflicts))
	}
	if want := []string{"cut.png true false 0", "fig.png true false 0", "gone.bib true false 0", "notes.tex false true 0"}; !slices.Equal(got, want) {
		t.Fatalf("files (path, choice, has a diff, passages) = %q, want %q", got, want)
	}
	if copyState(t, h.clone) != before {
		t.Fatal("the preview changed the copy")
	}
}

// Scenarios: Both sides changed a figure, Commit without a choice. The merge
// waits for a choice of each whole file, whatever the disk holds meanwhile:
// the collaborator's version, or the changed one of a file one side deleted.
func TestCommitWaitsForAChoiceOfEachWholeFile(t *testing.T) {
	h := newOpened(t)
	st := h.divergeAll(t,
		map[string]string{"fig.png": basePNG, "latin1.tex": "caf\xe9 one\n", "gone.bib": "% base\n", "cut.png": basePNG, "para.tex": "One two three.\n"},
		map[string]string{"fig.png": oursPNG, "latin1.tex": "caf\xe9 two\n", "gone.bib": "% mine\n", "cut.png": "", "para.tex": "One TWO three.\n"},
		map[string]string{"fig.png": theirsPNG, "latin1.tex": "caf\xe9 three\n", "gone.bib": "", "cut.png": theirsPNG, "para.tex": "One deux three.\n"})
	if want := []string{"cut.png", "fig.png", "gone.bib", "latin1.tex", "para.tex"}; !st.Merging || !slices.Equal(*st.Conflicts, want) {
		t.Fatalf("status: %+v, conflicts %v, want %v", st, *st.Conflicts, want)
	}
	if h.onDisk("fig.png") != oursPNG || h.onDisk("latin1.tex") != "caf\xe9 two\n" || h.onDisk("gone.bib") != "% mine\n" || h.onDisk("cut.png") != theirsPNG {
		t.Fatalf("files before a choice: %q", tree(t, h.clone))
	}

	refused := func(files ...string) {
		t.Helper()
		e := errorBody(t, h.call(t, "POST", testRepo+"/git/commit", map[string]string{"message": "Combine"}), 409, "conflicts")
		if fmt.Sprint(e["files"]) != fmt.Sprint(files) || !strings.Contains(e["message"].(string), "Combine changes") {
			t.Fatalf("refused with %v, want it for %v", e, files)
		}
	}
	refused("cut.png", "fig.png", "gone.bib", "latin1.tex", "para.tex")
	write(t, h.clone, "para.tex", "One 2 three.\n")
	refused("cut.png", "fig.png", "gone.bib", "latin1.tex")
	ok[statusBody](t, h.choose(t, "fig.png", "mine"))
	ok[statusBody](t, h.choose(t, "cut.png", "mine"))
	ok[statusBody](t, h.choose(t, "latin1.tex", "theirs"))
	refused("gone.bib")
	if st := ok[statusBody](t, h.choose(t, "gone.bib", "theirs")); len(*st.Conflicts) != 0 {
		t.Fatalf("conflicts after every choice: %v", *st.Conflicts)
	}
	if st := h.commit(t, "Combine"); st.Merging || len(st.Files) != 0 {
		t.Fatalf("after the commit: %+v", st)
	}
}

// Scenario: Edits to a figure that Git would blend. Git merges two edits to different lines
// of an SVG or a text-like PDF into a figure nobody made; the merge stops
// instead, after Get latest and Merge…, and the preview says so. The user's own
// global attributes still hold.
func TestFiguresAreNeverBlended(t *testing.T) {
	h := newOpened(t)
	attributes := filepath.Join(t.TempDir(), "attributes")
	os.WriteFile(attributes, []byte("list.txt merge=union"), 0o644) // no line break at the end
	gitIn(t, "", "config", "--global", "core.attributesFile", attributes)
	figure := func(a, b string) string { return "%PDF-1.4\n" + a + "\n%\n%\n%\n" + b + "\n%%EOF\n" }
	base := map[string]string{"fig.pdf": figure("a", "b"), "fig.SVG": figure("a", "b"), "list.txt": "one\n"}
	ours := map[string]string{"fig.pdf": figure("OURS", "b"), "fig.SVG": figure("OURS", "b"), "list.txt": "one\nours\n"}
	theirs := map[string]string{"fig.pdf": figure("a", "THEIRS"), "fig.SVG": figure("a", "THEIRS"), "list.txt": "one\ntheirs\n"}
	want := []string{"fig.SVG", "fig.pdf"}

	st := h.divergeAll(t, base, ours, theirs)
	if !st.Merging || !slices.Equal(*st.Conflicts, want) {
		t.Fatalf("after Get latest: %+v, conflicts %v", st, *st.Conflicts)
	}
	if h.onDisk("fig.pdf") != ours["fig.pdf"] || h.onDisk("list.txt") != "one\nours\ntheirs\n" {
		t.Fatalf("fig.pdf = %q, list.txt = %q", h.onDisk("fig.pdf"), h.onDisk("list.txt"))
	}
	h.undo(t)

	gitIn(t, h.clone, "branch", "notes", "origin/main")
	p := h.mergePreview(t, "notes", "into")
	var choices []string
	for _, f := range p.Files {
		if f.Choice {
			choices = append(choices, f.Path)
		}
	}
	if !slices.Equal(choices, want) {
		t.Fatalf("the preview names %v, want %v", choices, want)
	}
	if st := ok[statusBody](t, h.mergeBranch(t, testRepo, p, "notes", "into", "Merge notes into main")); !st.Merging || !slices.Equal(*st.Conflicts, want) {
		t.Fatalf("after Merge…: %+v, conflicts %v", st, *st.Conflicts)
	}
}
