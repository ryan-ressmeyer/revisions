package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

// R is the route prefix of the fixture repository.
const R = "/api/repos/github.com/owner/paper"

func sha(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func writeFiles(t *testing.T, root string, files map[string]string) {
	t.Helper()
	for name, content := range files {
		p := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

// fixtureRepo puts a committed copy of testdata/manuscript, plus extra files,
// where the server keeps the clone of github.com/owner/paper.
func fixtureRepo(t *testing.T, s *Server, extra map[string]string) string {
	t.Helper()
	root := filepath.Join(s.paths.Home, "github.com", "owner", "paper")
	if err := os.CopyFS(root, os.DirFS(filepath.Join("..", "..", "testdata", "manuscript"))); err != nil {
		t.Fatal(err)
	}
	return plainRepo(t, s, extra)
}

// plainRepo commits files, on top of whatever the clone directory already
// holds, as the clone of github.com/owner/paper.
func plainRepo(t *testing.T, s *Server, files map[string]string) string {
	t.Helper()
	root := filepath.Join(s.paths.Home, "github.com", "owner", "paper")
	writeFiles(t, root, files)
	gitIn(t, root, "init", "-q", "-b", "main")
	gitIn(t, root, "add", "-A")
	gitIn(t, root, "commit", "-q", "-m", "fixture")
	return root
}

// api sends a request the way the UI does: with the page token, the page
// origin, and a JSON body when body is not nil. Extra headers are name, value
// pairs.
func api(t *testing.T, s *Server, method, path string, body any, headers ...string) *httptest.ResponseRecorder {
	t.Helper()
	var reader *bytes.Reader
	switch b := body.(type) {
	case nil:
		reader = bytes.NewReader(nil)
	case string:
		reader = bytes.NewReader([]byte(b))
	default:
		data, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		reader = bytes.NewReader(data)
	}
	req := httptest.NewRequest(method, path, reader)
	req.Host = testHost
	req.Header.Set("Origin", testOrigin)
	req.Header.Set("X-Revisions-Token", pageToken(t, s))
	for i := 0; i < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	return rec
}

// decode reads a 200-class JSON response into T.
func decode[T any](t *testing.T, rec *httptest.ResponseRecorder) T {
	t.Helper()
	var v T
	if rec.Code < 200 || rec.Code > 299 {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &v); err != nil {
		t.Fatalf("body %q: %v", rec.Body, err)
	}
	return v
}

func filePath(path string) string { return R + "/file?path=" + url.QueryEscape(path) }

type saveResult struct {
	Hash    string
	Written bool
}

type projectBody struct {
	Entry           string
	EntryCandidates []string
	EntryFromConfig bool
	Engine          string
	Words           []string
	Files           []struct {
		Path, Kind     string
		Size, Modified int64
	}
}

// Scenario: Several candidates.
func TestProjectOffersEveryEntryCandidate(t *testing.T) {
	s := newTestServer(t)
	root := fixtureRepo(t, s, nil)

	rec := api(t, s, "GET", R+"/project", nil)
	p := decode[projectBody](t, rec)
	if p.Entry != "main.tex" || p.EntryFromConfig || p.Engine != "pdflatex" || p.Words == nil || len(p.Words) != 0 ||
		!reflect.DeepEqual(p.EntryCandidates, []string{"main.tex", "supplement.tex"}) {
		t.Errorf("project = %+v", p)
	}
	kinds := map[string]string{}
	for _, f := range p.Files {
		kinds[f.Path] = f.Kind
		if info, err := os.Stat(filepath.Join(root, filepath.FromSlash(f.Path))); err != nil || info.Size() != f.Size {
			t.Errorf("%s: size %d does not match the file", f.Path, f.Size)
		}
	}
	want := map[string]string{"main.tex": "text", "supplement.tex": "text", "refs.bib": "text", "sections/methods.tex": "text", "stats.tex": "text", "figures/trace.png": "image"}
	if !reflect.DeepEqual(kinds, want) {
		t.Errorf("files = %v, want %v", kinds, want)
	}

	// The body has exactly the fields of the contract.
	keys := decode[map[string]json.RawMessage](t, rec)
	for _, k := range []string{"entry", "entryCandidates", "entryFromConfig", "engine", "words", "files"} {
		if _, ok := keys[k]; !ok {
			t.Errorf("project lacks %q", k)
		}
		delete(keys, k)
	}
	if len(keys) != 0 {
		t.Errorf("project has fields outside the contract: %v", keys)
	}
}

// Scenario: Several candidates (selecting the other one).
func TestChoosingAnotherEntry(t *testing.T) {
	s := newTestServer(t)
	root := fixtureRepo(t, s, nil)

	p := decode[projectBody](t, api(t, s, "PUT", R+"/entry", map[string]string{"path": "supplement.tex"}))
	if p.Entry != "supplement.tex" {
		t.Errorf("PUT entry answered entry %q", p.Entry)
	}
	if p := decode[projectBody](t, api(t, s, "GET", R+"/project", nil)); p.Entry != "supplement.tex" || p.EntryFromConfig {
		t.Errorf("project after the choice = %+v", p)
	}
	if status := gitIn(t, root, "status", "--porcelain", "--ignored"); status != "" {
		t.Errorf("the choice was written into the repository:\n%s", status)
	}

	wantError(t, api(t, s, "PUT", R+"/entry", map[string]string{"path": "sections/methods.tex"}), 400, "bad_entry")
	wantError(t, api(t, s, "PUT", R+"/entry", map[string]string{"path": "../../x.tex"}), 400, "bad_entry")
	wantError(t, api(t, s, "PUT", R+"/entry", "{"), 400, "bad_json")
}

// Scenario: Config override.
func TestConfigEntryOverridesDetection(t *testing.T) {
	s := newTestServer(t)
	fixtureRepo(t, s, map[string]string{".revisions.toml": "entry = \"supplement.tex\"\nengine = \"lualatex\"\n"})

	p := decode[projectBody](t, api(t, s, "GET", R+"/project", nil))
	if p.Entry != "supplement.tex" || !p.EntryFromConfig || p.Engine != "lualatex" {
		t.Errorf("project = %+v", p)
	}
}

func TestRepoRoutesNeedAClone(t *testing.T) {
	s := newTestServer(t)
	for _, path := range []string{"/project", "/state", "/file?path=main.tex"} {
		wantError(t, api(t, s, "GET", R+path, nil), 404, "not_found")
	}
	wantError(t, api(t, s, "PUT", R+"/file?path=main.tex", map[string]string{"baseHash": "", "text": ""}), 404, "not_found")
	wantError(t, api(t, s, "PUT", R+"/entry", map[string]string{"path": "main.tex"}), 404, "not_found")
}

func TestFileIsServedAsUntrustedBytes(t *testing.T) {
	s := newTestServer(t)
	root := fixtureRepo(t, s, map[string]string{
		"page.html":   "<script>alert(1)</script>",
		"drawing.svg": "<svg onload='alert(1)'/>",
		"latin1.tex":  "caf\xe9\r\n",
		"figure.pdf":  "%PDF-1.5",
		"photo.JPG":   "jpeg",
	})

	for path, contentType := range map[string]string{
		"main.tex":             "text/plain; charset=utf-8",
		"sections/methods.tex": "text/plain; charset=utf-8",
		"latin1.tex":           "text/plain; charset=utf-8",
		"refs.bib":             "text/plain; charset=utf-8",
		"figures/trace.png":    "image/png",
		"photo.JPG":            "image/jpeg",
		"figure.pdf":           "application/pdf",
		"page.html":            "application/octet-stream",
		"drawing.svg":          "application/octet-stream",
	} {
		disk, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(path)))
		if err != nil {
			t.Fatal(err)
		}
		rec := api(t, s, "GET", filePath(path), nil)
		if rec.Code != 200 || !bytes.Equal(rec.Body.Bytes(), disk) {
			t.Errorf("%s: status %d, body is not the bytes on disk", path, rec.Code)
		}
		h := rec.Header()
		if h.Get("Content-Type") != contentType {
			t.Errorf("%s: Content-Type %q, want %q", path, h.Get("Content-Type"), contentType)
		}
		if h.Get("X-Content-Type-Options") != "nosniff" || h.Get("Content-Security-Policy") != "sandbox" {
			t.Errorf("%s: nosniff=%q CSP=%q", path, h.Get("X-Content-Type-Options"), h.Get("Content-Security-Policy"))
		}
		if h.Get("X-Revisions-Hash") != sha(disk) || h.Get("ETag") != `"`+sha(disk)+`"` {
			t.Errorf("%s: hash %q, ETag %q, want %s", path, h.Get("X-Revisions-Hash"), h.Get("ETag"), sha(disk))
		}
	}
}

func TestFileNotModified(t *testing.T) {
	s := newTestServer(t)
	root := fixtureRepo(t, s, nil)
	etag := api(t, s, "GET", filePath("main.tex"), nil).Header().Get("ETag")

	rec := api(t, s, "GET", filePath("main.tex"), nil, "If-None-Match", etag)
	if rec.Code != 304 || rec.Body.Len() != 0 {
		t.Fatalf("matching ETag: status %d with %d body bytes, want 304 and none", rec.Code, rec.Body.Len())
	}
	writeFiles(t, root, map[string]string{"main.tex": "changed"})
	if rec := api(t, s, "GET", filePath("main.tex"), nil, "If-None-Match", etag); rec.Code != 200 || rec.Body.String() != "changed" {
		t.Fatalf("after a change: status %d body %q", rec.Code, rec.Body)
	}
}

// Scenario: Escaping path.
func TestEscapingPathIsRejected(t *testing.T) {
	s := newTestServer(t)
	root := fixtureRepo(t, s, nil)
	outside := filepath.Join(filepath.Dir(root), "secret.tex")
	os.WriteFile(outside, []byte("secret\n"), 0o644)

	for _, path := range []string{
		"../secret.tex", "sections/../../secret.tex", "figures/../../../../../../../../etc/passwd",
		outside, "/etc/passwd", `..\secret.tex`, "C:/secret.tex", "", ".git/config", ".git/hooks/pre-commit", "sections",
	} {
		rec := api(t, s, "GET", filePath(path), nil)
		wantError(t, rec, 400, "bad_path")
		if strings.Contains(rec.Body.String(), "secret\n") {
			t.Errorf("%q: the response leaks the outside file", path)
		}
		body := map[string]string{"baseHash": sha([]byte("secret\n")), "text": "overwritten\n"}
		wantError(t, api(t, s, "PUT", filePath(path), body), 400, "bad_path")
	}
	wantError(t, api(t, s, "GET", R+"/file", nil), 400, "bad_path")
	if got, _ := os.ReadFile(outside); string(got) != "secret\n" {
		t.Errorf("the outside file was changed to %q", got)
	}
	if _, err := os.Stat(filepath.Join(root, ".git", "hooks", "pre-commit")); err == nil {
		t.Error("a hook was written into .git")
	}
}

// Scenario: Symlink.
func TestSymlinkIsRefused(t *testing.T) {
	s := newTestServer(t)
	root := fixtureRepo(t, s, nil)
	outside := filepath.Join(filepath.Dir(root), "secret.tex")
	os.WriteFile(outside, []byte("secret\n"), 0o644)
	for link, target := range map[string]string{"link-out.tex": outside, "link-in.tex": "main.tex", "linked-dir": "sections"} {
		if err := os.Symlink(target, filepath.Join(root, link)); err != nil {
			t.Skipf("cannot create symbolic links here: %v", err)
		}
	}

	for _, path := range []string{"link-out.tex", "link-in.tex", "linked-dir/methods.tex"} {
		rec := api(t, s, "GET", filePath(path), nil)
		wantError(t, rec, 400, "bad_path")
		body := map[string]string{"baseHash": sha([]byte("secret\n")), "text": "overwritten\n"}
		wantError(t, api(t, s, "PUT", filePath(path), body), 400, "bad_path")
	}
	if got, _ := os.ReadFile(outside); string(got) != "secret\n" {
		t.Errorf("the link target was changed to %q", got)
	}
	// Links are not offered in the file list either.
	for _, f := range decode[projectBody](t, api(t, s, "GET", R+"/project", nil)).Files {
		if strings.HasPrefix(f.Path, "link") {
			t.Errorf("the project lists the link %s", f.Path)
		}
	}
}

func TestMissingFile(t *testing.T) {
	s := newTestServer(t)
	root := fixtureRepo(t, s, nil)
	wantError(t, api(t, s, "GET", filePath("absent.tex"), nil), 404, "not_found")
	// v1 never creates files.
	wantError(t, api(t, s, "PUT", filePath("absent.tex"), map[string]string{"baseHash": sha(nil), "text": "new\n"}), 404, "not_found")
	if _, err := os.Stat(filepath.Join(root, "absent.tex")); err == nil {
		t.Error("the save created the file")
	}
}

// Scenario: One-word edit.
func TestOneWordEditTouchesOneLine(t *testing.T) {
	s := newTestServer(t)
	// The fixture is LF; the CRLF copy shows that line endings survive too.
	fixture, _ := os.ReadFile(filepath.Join("..", "..", "testdata", "manuscript", "main.tex"))
	root := fixtureRepo(t, s, map[string]string{"crlf.tex": strings.ReplaceAll(string(fixture), "\n", "\r\n")})

	for _, path := range []string{"main.tex", "crlf.tex"} {
		rec := api(t, s, "GET", filePath(path), nil)
		loaded := strings.ReplaceAll(rec.Body.String(), "\r\n", "\n") // what the editor holds
		edited := strings.Replace(loaded, "\\emph{larger} after", "\\emph{greater} after", 1)
		if edited == loaded {
			t.Fatal("the fixture no longer holds the sentence this test edits")
		}

		res := decode[saveResult](t, api(t, s, "PUT", filePath(path), map[string]string{"baseHash": rec.Header().Get("X-Revisions-Hash"), "text": edited}))
		disk, _ := os.ReadFile(filepath.Join(root, path))
		if !res.Written || res.Hash != sha(disk) {
			t.Errorf("%s: save answered %+v; the file hashes to %s", path, res, sha(disk))
		}
		// --numstat counts added and deleted lines.
		if got := gitIn(t, root, "diff", "--numstat", "--", path); got != "1\t1\t"+path {
			t.Errorf("%s: diff --numstat = %q, want one line changed", path, got)
		}
		if got := gitIn(t, root, "diff", "--", path); !strings.Contains(got, "-\\emph{larger} after") || !strings.Contains(got, "+\\emph{greater} after") {
			t.Errorf("%s: unexpected diff:\n%s", path, got)
		}
	}
}

// Scenario: No-op save.
func TestNoOpSaveDoesNotWrite(t *testing.T) {
	s := newTestServer(t)
	root := fixtureRepo(t, s, map[string]string{"mixed.tex": "one\r\ntwo\nthree\rfour"})
	path := filepath.Join(root, "mixed.tex")
	before, _ := os.Stat(path)

	rec := api(t, s, "GET", filePath("mixed.tex"), nil)
	hash := rec.Header().Get("X-Revisions-Hash")
	res := decode[saveResult](t, api(t, s, "PUT", filePath("mixed.tex"), map[string]string{"baseHash": hash, "text": "one\ntwo\nthree\nfour"}))
	if res.Written || res.Hash != hash {
		t.Errorf("save answered %+v, want written=false and the same hash", res)
	}
	after, _ := os.Stat(path)
	if !os.SameFile(before, after) || !after.ModTime().Equal(before.ModTime()) {
		t.Error("the file was rewritten")
	}
	if got := gitIn(t, root, "status", "--porcelain"); got != "" {
		t.Errorf("git status after a no-op save:\n%s", got)
	}
}

// Scenario: Mixed line endings.
func TestMixedLineEndingsSurviveAnEdit(t *testing.T) {
	s := newTestServer(t)
	disk := "one\r\ntwo\nthree\r\nfour\nfive\r\nsix\rseven\r\n"
	root := fixtureRepo(t, s, map[string]string{"mixed.tex": disk})

	hash := api(t, s, "GET", filePath("mixed.tex"), nil).Header().Get("X-Revisions-Hash")
	res := decode[saveResult](t, api(t, s, "PUT", filePath("mixed.tex"), map[string]string{"baseHash": hash, "text": "one\ntwo\nthree\nFOUR\nfive\nsix\nseven\n"}))
	got, _ := os.ReadFile(filepath.Join(root, "mixed.tex"))
	if want := "one\r\ntwo\nthree\r\nFOUR\nfive\r\nsix\rseven\r\n"; string(got) != want || !res.Written {
		t.Errorf("file holds %q, want %q (written=%v)", got, want, res.Written)
	}
}

// Scenario: External change.
func TestStaleSaveIsRejected(t *testing.T) {
	s := newTestServer(t)
	root := fixtureRepo(t, s, nil)
	path := filepath.Join(root, "main.tex")

	loaded := api(t, s, "GET", filePath("main.tex"), nil)
	external := []byte("rewritten by another program\n")
	os.WriteFile(path, external, 0o644)

	rec := api(t, s, "PUT", filePath("main.tex"), map[string]string{"baseHash": loaded.Header().Get("X-Revisions-Hash"), "text": loaded.Body.String() + "my edit\n"})
	wantError(t, rec, 409, "stale")
	var body struct{ Error struct{ Hash string } }
	json.Unmarshal(rec.Body.Bytes(), &body)
	if body.Error.Hash != sha(external) {
		t.Errorf("stale error carries hash %q, want the hash of the disk file", body.Error.Hash)
	}
	if got, _ := os.ReadFile(path); !bytes.Equal(got, external) {
		t.Errorf("the disk file was changed to %q", got)
	}
}

func TestSaveRefusesNonUTF8AndBadBodies(t *testing.T) {
	s := newTestServer(t)
	root := fixtureRepo(t, s, map[string]string{"latin1.tex": "caf\xe9\n"})

	hash := api(t, s, "GET", filePath("latin1.tex"), nil).Header().Get("X-Revisions-Hash")
	wantError(t, api(t, s, "PUT", filePath("latin1.tex"), map[string]string{"baseHash": hash, "text": "café\n"}), 422, "not_utf8")
	if got, _ := os.ReadFile(filepath.Join(root, "latin1.tex")); string(got) != "caf\xe9\n" {
		t.Errorf("the file was changed to %q", got)
	}
	wantError(t, api(t, s, "PUT", filePath("main.tex"), `{"baseHash":`), 400, "bad_json")
}

// age sets the modification time of every file in the clone an hour back, as
// for a manuscript that has not been touched recently, and brings Git's index
// up to date with that.
func age(t *testing.T, root string) {
	t.Helper()
	old := time.Now().Add(-time.Hour)
	filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err == nil && !d.IsDir() && !strings.Contains(path, string(filepath.Separator)+".git"+string(filepath.Separator)) {
			os.Chtimes(path, old, old)
		}
		return err
	})
	gitIn(t, root, "update-index", "-q", "--refresh")
}

// The UI polls R/state every 2 s. On a large repository reading every file
// each time costs real CPU, so an unchanged file is not read again; a file
// that cannot be read any more shows that.
func TestIdlePollDoesNotReReadUnchangedFiles(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root reads files whatever their mode")
	}
	s := newTestServer(t)
	root := fixtureRepo(t, s, nil)
	// chmod changes a file's ctime; Git must not take that as a change.
	gitIn(t, root, "config", "core.trustctime", "false")
	age(t, root)

	first := decode[stateBody](t, api(t, s, "GET", R+"/state", nil))
	project := decode[projectBody](t, api(t, s, "GET", R+"/project", nil))
	for path := range first.Hashes {
		p := filepath.Join(root, filepath.FromSlash(path))
		os.Chmod(p, 0)
		t.Cleanup(func() { os.Chmod(p, 0o644) })
	}

	if again := decode[stateBody](t, api(t, s, "GET", R+"/state", nil)); !reflect.DeepEqual(again.Hashes, first.Hashes) || again.Build.Stale {
		t.Errorf("an idle poll read the files again: hashes %v, want %v", again.Hashes, first.Hashes)
	}
	if p := decode[projectBody](t, api(t, s, "GET", R+"/project", nil)); !reflect.DeepEqual(p.EntryCandidates, project.EntryCandidates) {
		t.Errorf("entry candidates %v, want %v: the files were read again", p.EntryCandidates, project.EntryCandidates)
	}

	// A changed file is read, and a save still checks the bytes on disk.
	main := filepath.Join(root, "main.tex")
	os.Chmod(main, 0o644)
	loaded, _ := os.ReadFile(main)
	os.WriteFile(main, []byte("changed outside\n"), 0o644)
	if st := decode[stateBody](t, api(t, s, "GET", R+"/state", nil)); st.Hashes["main.tex"] != sha([]byte("changed outside\n")) {
		t.Errorf("main.tex hash %s after an outside change", st.Hashes["main.tex"])
	}
	wantError(t, api(t, s, "PUT", filePath("main.tex"), map[string]string{"baseHash": sha(loaded), "text": "mine\n"}), 409, "stale")
}

// A file rewritten within the file system's timestamp granularity can keep
// its size and modification time; such a recent file is always read.
func TestPollSeesASameSizeChangeToARecentFile(t *testing.T) {
	s := newTestServer(t)
	root := fixtureRepo(t, s, map[string]string{"notes.tex": "aaaa\n"})
	main := filepath.Join(root, "notes.tex")
	// Setting the repository up can take longer than the 2 s window on a slow
	// machine, so make the file recent again just before the first poll.
	now := time.Now()
	os.Chtimes(main, now, now)
	info, _ := os.Stat(main)
	decode[stateBody](t, api(t, s, "GET", R+"/state", nil))
	os.WriteFile(main, []byte("bbbb\n"), 0o644)
	os.Chtimes(main, info.ModTime(), info.ModTime())
	if st := decode[stateBody](t, api(t, s, "GET", R+"/state", nil)); st.Hashes["notes.tex"] != sha([]byte("bbbb\n")) {
		t.Errorf("notes.tex hash %s, want the new content's", st.Hashes["notes.tex"])
	}
}

// Git's status is fast only while its index knows each file's size and time.
// A clone that was copied or restored has a stale index, and a poll, which
// runs Git without taking its lock, would rehash every file every 2 s.
func TestPollRefreshesAStaleIndex(t *testing.T) {
	s := newTestServer(t)
	root := fixtureRepo(t, s, nil)
	later := time.Now().Add(-time.Minute)
	for _, f := range []string{"main.tex", "refs.bib", "figures/trace.png"} {
		os.Chtimes(filepath.Join(root, filepath.FromSlash(f)), later, later)
	}
	if stale := gitIn(t, root, "diff-files", "--name-only"); stale == "" {
		t.Fatal("the index is not stale; the test sets nothing up")
	}
	decode[stateBody](t, api(t, s, "GET", R+"/state", nil))
	if stale := gitIn(t, root, "diff-files", "--name-only"); stale != "" {
		t.Errorf("after a poll Git's index is still stale for:\n%s", stale)
	}
}

// The file tree follows files added and removed on disk through the poll,
// without reloading the project on every save.
func TestStateTreeChangesWhenFilesComeAndGo(t *testing.T) {
	s := newTestServer(t)
	root := fixtureRepo(t, s, nil)
	poll := func() string { return decode[stateBody](t, api(t, s, "GET", R+"/state", nil)).Tree }

	first := poll()
	if first == "" {
		t.Fatal("state has no tree")
	}
	writeFiles(t, root, map[string]string{"main.tex": "an edit changes no file names\n"})
	if poll() != first {
		t.Error("an edit changed the tree")
	}
	writeFiles(t, root, map[string]string{"figures/new.pdf": "%PDF"})
	added := poll()
	if added == first {
		t.Error("an added figure did not change the tree")
	}
	os.Remove(filepath.Join(root, "figures", "new.pdf"))
	if poll() != first {
		t.Error("removing the figure did not bring the tree back")
	}
}

// Scenario: Figure replaced on disk, the server's half. The poll reports a
// replaced image even when its size stays the same, and R/project tells the
// two versions apart.
func TestStateTreeChangesWhenAnImageIsReplaced(t *testing.T) {
	s := newTestServer(t)
	root := fixtureRepo(t, s, map[string]string{"figures/plot.pdf": "%PDF one"})
	age(t, root)
	look := func() (tree string, modified int64) {
		tree = decode[stateBody](t, api(t, s, "GET", R+"/state", nil)).Tree
		for _, f := range decode[projectBody](t, api(t, s, "GET", R+"/project", nil)).Files {
			if f.Path == "figures/plot.pdf" {
				modified = f.Modified
			}
		}
		return tree, modified
	}

	tree, modified := look()
	if again, _ := look(); again != tree {
		t.Error("the tree changed with nothing replaced")
	}
	if info, _ := os.Stat(filepath.Join(root, "figures", "plot.pdf")); modified != info.ModTime().UnixMilli() {
		t.Errorf("modified = %d, want %d", modified, info.ModTime().UnixMilli())
	}
	writeFiles(t, root, map[string]string{"figures/plot.pdf": "%PDF two"})
	newTree, newModified := look()
	if newTree == tree {
		t.Error("a replaced figure did not change the tree")
	}
	if newModified <= modified {
		t.Errorf("modified went from %d to %d", modified, newModified)
	}
}

type wordsBody struct{ Words []string }

// Scenario: Add to dictionary, the server's half. The file is created, shows
// as an uncommitted change, and comes back through R/project and R/state.
func TestAddWordCreatesTheConfigAndReadsBack(t *testing.T) {
	s := newTestServer(t)
	root := fixtureRepo(t, s, nil)
	add := func(word string) *httptest.ResponseRecorder {
		return api(t, s, "POST", R+"/words", map[string]string{"word": word})
	}

	if got := decode[wordsBody](t, add("saccadic")); !reflect.DeepEqual(got.Words, []string{"saccadic"}) {
		t.Fatalf("first word answered %q", got.Words)
	}
	want := []string{"foveal", "saccadic", "V1"}
	decode[wordsBody](t, add("V1"))
	if got := decode[wordsBody](t, add("foveal")); !reflect.DeepEqual(got.Words, want) {
		t.Fatalf("answered %q, want %q", got.Words, want)
	}
	disk, _ := os.ReadFile(filepath.Join(root, ".revisions.toml"))
	if string(disk) != "words = [\n  \"foveal\",\n  \"saccadic\",\n  \"V1\",\n]\n" {
		t.Errorf(".revisions.toml holds %q", disk)
	}
	if got := gitIn(t, root, "status", "--porcelain"); got != "?? .revisions.toml" {
		t.Errorf("git status:\n%s", got)
	}

	// A GET reads back what the POST wrote, and the poll reports the file's
	// hash, which is how the UI learns that the list changed.
	p := decode[projectBody](t, api(t, s, "GET", R+"/project", nil))
	if !reflect.DeepEqual(p.Words, want) {
		t.Errorf("project words %q, want %q", p.Words, want)
	}
	listed := false
	for _, f := range p.Files {
		listed = listed || f.Path == ".revisions.toml" && f.Kind == "text"
	}
	if !listed {
		t.Error("the project's files lack .revisions.toml as text")
	}
	if st := decode[stateBody](t, api(t, s, "GET", R+"/state", nil)); st.Hashes[".revisions.toml"] != sha(disk) {
		t.Errorf("state hash of .revisions.toml is %q, want %s", st.Hashes[".revisions.toml"], sha(disk))
	}

	// A word already listed changes nothing.
	if got := decode[wordsBody](t, add("saccadic")); !reflect.DeepEqual(got.Words, want) {
		t.Errorf("a listed word answered %q", got.Words)
	}
	if again, _ := os.ReadFile(filepath.Join(root, ".revisions.toml")); !bytes.Equal(again, disk) {
		t.Errorf("a listed word changed the file to %q", again)
	}
}

// Scenario: Add keeps the file, the server's half.
func TestAddWordKeepsTheConfig(t *testing.T) {
	s := newTestServer(t)
	root := fixtureRepo(t, s, map[string]string{".revisions.toml": "entry = \"supplement.tex\"\r\nwords = [\r\n  \"alpha\",\r\n  \"gamma\",\r\n]\r\n"})
	decode[wordsBody](t, api(t, s, "POST", R+"/words", map[string]string{"word": "beta"}))
	if got := gitIn(t, root, "diff", "--numstat"); got != "1\t0\t.revisions.toml" {
		t.Errorf("diff --numstat = %q, want one line added", got)
	}
	if got, _ := os.ReadFile(filepath.Join(root, ".revisions.toml")); string(got) != "entry = \"supplement.tex\"\r\nwords = [\r\n  \"alpha\",\r\n  \"beta\",\r\n  \"gamma\",\r\n]\r\n" {
		t.Errorf(".revisions.toml holds %q", got)
	}
	if p := decode[projectBody](t, api(t, s, "GET", R+"/project", nil)); p.Entry != "supplement.tex" || !p.EntryFromConfig {
		t.Errorf("after the add the project is %+v", p)
	}
}

func TestAddWordErrors(t *testing.T) {
	s := newTestServer(t)
	add := func(word string) *httptest.ResponseRecorder {
		return api(t, s, "POST", R+"/words", map[string]string{"word": word})
	}
	wantError(t, add("saccadic"), 404, "not_found")
	root := fixtureRepo(t, s, nil)
	config := filepath.Join(root, ".revisions.toml")

	for _, word := range []string{"", "two words", `say"`, `back\slash`, "bell\x07", strings.Repeat("x", 101)} {
		wantError(t, add(word), 400, "bad_word")
	}
	wantError(t, api(t, s, "POST", R+"/words", map[string]string{}), 400, "bad_word")
	wantError(t, api(t, s, "POST", R+"/words", `{"word":`), 400, "bad_json")
	if _, err := os.Stat(config); err == nil {
		t.Error("a refused word created .revisions.toml")
	}

	for disk, code := range map[string]string{"words = 'saccadic'\n": "bad_config", "entry = \"caf\xe9.tex\"\n": "not_utf8"} {
		writeFiles(t, root, map[string]string{".revisions.toml": disk})
		wantError(t, add("saccadic"), 422, code)
		if got, _ := os.ReadFile(config); string(got) != disk {
			t.Errorf("%s: the file was changed to %q", code, got)
		}
	}

	os.Remove(config)
	if err := os.Symlink("main.tex", config); err != nil {
		t.Skipf("cannot create symbolic links here: %v", err)
	}
	before, _ := os.ReadFile(filepath.Join(root, "main.tex"))
	wantError(t, add("saccadic"), 400, "bad_path")
	if got, _ := os.ReadFile(filepath.Join(root, "main.tex")); !bytes.Equal(got, before) {
		t.Error("the link's target was changed")
	}

	// A snapshot is never changed, and the request hardening of every other
	// change applies.
	os.Remove(config)
	gitIn(t, root, "checkout", "-q", "--detach")
	wantError(t, add("saccadic"), 409, "detached")
	gitIn(t, root, "checkout", "-q", "main")
	token := pageToken(t, s)
	wantError(t, do(s, "POST", R+"/words", "X-Revisions-Token", token), 403, "bad_origin")
	wantError(t, do(s, "POST", R+"/words", "Origin", "http://evil.example", "X-Revisions-Token", token), 403, "bad_origin")
	wantError(t, do(s, "POST", R+"/words", "Origin", testOrigin), 403, "bad_token")
	wantError(t, api(t, s, "POST", R+"/words", `{"word":"`+strings.Repeat("x", 9<<20)+`"}`), 413, "too_large")
	if _, err := os.Lstat(config); err == nil {
		t.Error("a refused request created .revisions.toml")
	}
}

// Scenario: Package that needs another engine. The engine is written into
// .revisions.toml, where the project and the next build read it, and the
// file shows among the uncommitted changes.
func TestPutEngine(t *testing.T) {
	s := newTestServer(t)
	set := func(body any) *httptest.ResponseRecorder {
		return api(t, s, "PUT", R+"/engine", body)
	}
	wantError(t, set(map[string]string{"engine": "xelatex"}), 404, "not_found")
	root := fixtureRepo(t, s, nil)
	config := filepath.Join(root, ".revisions.toml")

	for _, engine := range []string{"", "pdflatex", "sh -c x"} {
		wantError(t, set(map[string]string{"engine": engine}), 400, "bad_engine")
	}
	wantError(t, set(`{"engine":`), 400, "bad_json")
	if _, err := os.Stat(config); err == nil {
		t.Error("a refused engine created .revisions.toml")
	}

	if got := decode[struct{ Engine string }](t, set(map[string]string{"engine": "xelatex"})); got.Engine != "xelatex" {
		t.Fatalf("answered %+v", got)
	}
	if disk, _ := os.ReadFile(config); string(disk) != "engine = \"xelatex\"\n" {
		t.Errorf(".revisions.toml holds %q", disk)
	}
	if got := gitIn(t, root, "status", "--porcelain"); got != "?? .revisions.toml" {
		t.Errorf("git status:\n%s", got)
	}
	if p := decode[projectBody](t, api(t, s, "GET", R+"/project", nil)); p.Engine != "xelatex" {
		t.Errorf("project engine %q, want xelatex", p.Engine)
	}

	// A snapshot is never changed.
	gitIn(t, root, "add", ".revisions.toml")
	gitIn(t, root, "commit", "-qm", "engine")
	gitIn(t, root, "checkout", "-q", "--detach")
	wantError(t, set(map[string]string{"engine": "lualatex"}), 409, "detached")
	if disk, _ := os.ReadFile(config); string(disk) != "engine = \"xelatex\"\n" {
		t.Errorf("a snapshot's .revisions.toml was changed to %q", disk)
	}
}
