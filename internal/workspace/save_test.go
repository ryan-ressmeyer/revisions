package workspace

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"testing"
)

func sha(data string) string {
	sum := sha256.Sum256([]byte(data))
	return hex.EncodeToString(sum[:])
}

const bom = "\xEF\xBB\xBF"

// Each case saves text over a file holding disk and names the exact bytes the
// file must hold afterwards.
var saveCases = []struct{ name, disk, text, want string }{
	{"one word in an LF file", "alpha\nbeta gamma\ndelta\n", "alpha\nbeta GAMMA\ndelta\n", "alpha\nbeta GAMMA\ndelta\n"},
	{"one word in a CRLF file", "a\r\nb c\r\nd\r\n", "a\nb C\nd\n", "a\r\nb C\r\nd\r\n"},
	{"one line in a lone-CR file", "a\rb\rc\r", "a\nB\nc\n", "a\rB\rc\r"},

	// Scenario: Mixed line endings. Majority CRLF.
	{"mixed, edit one line", "one\r\ntwo\nthree\r\nfour\nfive\r\nsix\r\n", "one\ntwo\nTHREE\nfour\nfive\nsix\n", "one\r\ntwo\nTHREE\r\nfour\nfive\r\nsix\r\n"},
	{"mixed, edit an LF line", "one\r\ntwo\nthree\r\nfour\nfive\r\nsix\r\n", "one\nTWO\nthree\nfour\nfive\nsix\n", "one\r\nTWO\nthree\r\nfour\nfive\r\nsix\r\n"},
	{"mixed, new lines take the majority CRLF", "one\r\ntwo\nthree\r\nfour\nfive\r\nsix\r\n", "one\ntwo\nnew1\nnew2\nthree\nfour\nfive\nsix\n", "one\r\ntwo\nnew1\r\nnew2\r\nthree\r\nfour\nfive\r\nsix\r\n"},
	{"mixed, new lines take the majority LF", "one\ntwo\r\nthree\nfour\n", "one\ntwo\nnew\nthree\nfour\n", "one\ntwo\r\nnew\nthree\nfour\n"},
	{"mixed with lone CR, new lines take the majority CR", "a\rb\r\nc\rd\r", "a\nb\nnew\nc\nd\n", "a\rb\r\nnew\rc\rd\r"},
	{"CR directly before CRLF", "a\r\r\nb\n", "a\n\nB\n", "a\r\r\nB\n"},

	{"edit at the start", "first\r\nsecond\nthird\r\n", "FIRST\nsecond\nthird\n", "FIRST\r\nsecond\nthird\r\n"},
	{"insert at the very start", "first\r\nsecond\r\n", "zero\nfirst\nsecond\n", "zero\r\nfirst\r\nsecond\r\n"},
	{"edit at the end", "a\r\nb\nlast\r\n", "a\nb\nLAST\n", "a\r\nb\nLAST\r\n"},
	{"append a line", "a\r\nb\r\n", "a\nb\nc\n", "a\r\nb\r\nc\r\n"},

	{"no trailing newline, edit the last line", "a\nb", "a\nbb", "a\nbb"},
	{"no trailing newline, append a line", "a\r\nb", "a\nb\nc", "a\r\nb\r\nc"},
	{"no trailing newline, add one", "a\r\nb", "a\nb\n", "a\r\nb\r\n"},
	{"remove the trailing newline", "a\r\nb\n", "a\nb", "a\r\nb"},

	{"delete a middle line", "a\r\nb\nc\r\nd\n", "a\nc\nd\n", "a\r\nc\r\nd\n"},
	{"delete several lines", "a\r\nb\nc\r\nd\ne\r\n", "a\ne\n", "a\r\ne\r\n"},
	{"delete the last line", "a\r\nb\n", "a\n", "a\r\n"},
	{"delete the first line", "a\r\nb\nc\r\n", "b\nc\n", "b\nc\r\n"},
	{"join two lines", "a\r\nb\nc\r\n", "ab\nc\n", "ab\nc\r\n"},
	{"split a line", "ab\nc\r\nd\r\n", "a\nb\nc\nd\n", "a\r\nb\nc\r\nd\r\n"},
	{"delete everything", "a\r\nb\r\n", "", ""},
	{"fill an empty file", "", "hello\nworld\n", "hello\nworld\n"},

	{"BOM kept when the text omits it", bom + "a\r\nb\r\n", "a\nB\n", bom + "a\r\nB\r\n"},
	{"BOM kept when the text carries it", bom + "a\r\nb\r\n", bom + "a\nB\n", bom + "a\r\nB\r\n"},
	{"BOM kept on an edit at the start", bom + "a\nb\n", "A\nb\n", bom + "A\nb\n"},
	{"BOM kept when everything is deleted", bom + "a\n", "", bom},

	// é and è share their first byte, so the changed range starts and ends
	// inside a character.
	{"multi-byte change sharing a lead byte", "naïve café\r\nüber\n", "naïve cafè\nüber\n", "naïve cafè\r\nüber\n"},
	{"multi-byte change sharing a trail byte", "x\r\naé\n", "x\naĩ\n", "x\r\naĩ\n"},
	{"multi-byte to ASCII", "naïve café\r\nüber\n", "naive café\nüber\n", "naive café\r\nüber\n"},
	{"insert between multi-byte characters", "日本語\r\n한국어\n", "日本猫語\n한국어\n", "日本猫語\r\n한국어\n"},
	{"four-byte characters", "a😀b\r\nc\n", "a😃b\nc\n", "a😃b\r\nc\n"},
	{"multi-byte at both file edges", "é\r\nmiddle\r\nü", "è\nmiddle\nû", "è\r\nmiddle\r\nû"},

	// The contract says text uses \n; CRLF in it must not leak into the file.
	{"CRLF in the incoming text is a line break", "a\nb\nc\n", "a\r\nB\r\nc\r\n", "a\nB\nc\n"},
}

func TestSaveWritesExactBytes(t *testing.T) {
	for _, c := range saveCases {
		t.Run(c.name, func(t *testing.T) {
			root := t.TempDir()
			path := filepath.Join(root, "main.tex")
			if err := os.WriteFile(path, []byte(c.disk), 0o644); err != nil {
				t.Fatal(err)
			}

			hash, written, err := Save(root, "main.tex", sha(c.disk), c.text)
			if err != nil {
				t.Fatal(err)
			}
			got, _ := os.ReadFile(path)
			if string(got) != c.want {
				t.Fatalf("file holds %q, want %q", got, c.want)
			}
			if hash != sha(c.want) {
				t.Errorf("returned hash %s is not the hash of the file", hash)
			}
			if written != (c.disk != c.want) {
				t.Errorf("written = %v", written)
			}

			// Saving what the editor now shows changes nothing.
			if _, written, err := Save(root, "main.tex", hash, c.text); err != nil || written {
				t.Errorf("second save: written=%v err=%v", written, err)
			}
			if got, _ := os.ReadFile(path); string(got) != c.want {
				t.Errorf("second save changed the file to %q", got)
			}
		})
	}
}

// Scenario: No-op save.
func TestSaveWithoutChangeDoesNotWrite(t *testing.T) {
	for _, disk := range []string{"a\r\nb\nc\r", bom + "a\r\nb", "plain\n", ""} {
		root := t.TempDir()
		path := filepath.Join(root, "main.tex")
		if err := os.WriteFile(path, []byte(disk), 0o644); err != nil {
			t.Fatal(err)
		}
		before, _ := os.Stat(path)

		text, _, err := ReadFile(root, "main.tex")
		if err != nil {
			t.Fatal(err)
		}
		// What an editor shows for these bytes: every line break as \n.
		view := lineView(text)
		hash, written, err := Save(root, "main.tex", sha(disk), view)
		if err != nil || written || hash != sha(disk) {
			t.Fatalf("%q: hash=%s written=%v err=%v", disk, hash, written, err)
		}
		after, _ := os.Stat(path)
		// A rename would give the path a new file even with equal bytes.
		if !os.SameFile(before, after) || !after.ModTime().Equal(before.ModTime()) {
			t.Errorf("%q: the file was rewritten", disk)
		}
	}
}

func lineView(data []byte) string {
	var out []byte
	for i := 0; i < len(data); i++ {
		switch {
		case data[i] == '\r' && i+1 < len(data) && data[i+1] == '\n':
			out = append(out, '\n')
			i++
		case data[i] == '\r':
			out = append(out, '\n')
		default:
			out = append(out, data[i])
		}
	}
	return string(out)
}

// Scenario: External change.
func TestSaveRejectsAStaleBase(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "main.tex")
	os.WriteFile(path, []byte("loaded\n"), 0o644)
	base := sha("loaded\n")
	os.WriteFile(path, []byte("changed elsewhere\n"), 0o644)

	_, written, err := Save(root, "main.tex", base, "my edit\n")
	var stale *StaleError
	if !errors.As(err, &stale) || written {
		t.Fatalf("written=%v err=%v, want a StaleError", written, err)
	}
	if stale.Hash != sha("changed elsewhere\n") {
		t.Errorf("StaleError carries %s, want the hash of the disk file", stale.Hash)
	}
	if got, _ := os.ReadFile(path); string(got) != "changed elsewhere\n" {
		t.Errorf("the disk file was changed to %q", got)
	}
}

func TestSaveRefusesFilesThatAreNotUTF8(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "latin1.tex")
	disk := "caf\xe9\n"
	os.WriteFile(path, []byte(disk), 0o644)

	data, hash, err := ReadFile(root, "latin1.tex")
	if err != nil || string(data) != disk || hash != sha(disk) {
		t.Fatalf("ReadFile = %q, %s, %v; the file must stay readable", data, hash, err)
	}
	if _, written, err := Save(root, "latin1.tex", hash, "café\n"); !errors.Is(err, ErrNotUTF8) || written {
		t.Fatalf("written=%v err=%v, want ErrNotUTF8", written, err)
	}
	if got, _ := os.ReadFile(path); string(got) != disk {
		t.Errorf("the file was changed to %q", got)
	}
}

func TestSaveKeepsTheFileModeAndLeavesNoTemporaryFiles(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "run.sh")
	os.WriteFile(path, []byte("echo a\n"), 0o755)

	if _, written, err := Save(root, "run.sh", sha("echo a\n"), "echo b\n"); err != nil || !written {
		t.Fatalf("written=%v err=%v", written, err)
	}
	info, _ := os.Stat(path)
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o755 {
		t.Errorf("mode is %v, want 0755", info.Mode().Perm())
	}
	entries, _ := os.ReadDir(root)
	if len(entries) != 1 {
		t.Errorf("directory holds %d entries after the save, want only the file", len(entries))
	}
}

func TestSaveNeverCreatesOrEscapes(t *testing.T) {
	parent := t.TempDir()
	root := filepath.Join(parent, "repo")
	writeTree(t, parent, map[string]string{"outside.tex": "out\n", "repo/main.tex": "in\n"})

	if _, _, err := Save(root, "new.tex", sha(""), "x\n"); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("saving a missing file: %v, want a not-exist error", err)
	}
	if _, err := os.Stat(filepath.Join(root, "new.tex")); err == nil {
		t.Error("the save created a file")
	}
	if _, _, err := Save(root, "../outside.tex", sha("out\n"), "x\n"); !errors.Is(err, ErrBadPath) {
		t.Errorf("saving outside the root: %v, want ErrBadPath", err)
	}
	if got, _ := os.ReadFile(filepath.Join(parent, "outside.tex")); string(got) != "out\n" {
		t.Errorf("the outside file was changed to %q", got)
	}
}

// Two editors that loaded the same version race to save. The per-file lock
// lets exactly one win; the other is told its base is stale.
func TestConcurrentSavesFromOneBaseLetOneWin(t *testing.T) {
	root := t.TempDir()
	os.WriteFile(filepath.Join(root, "main.tex"), []byte("base\n"), 0o644)

	var wg sync.WaitGroup
	results := make([]error, 16)
	for i := range results {
		wg.Go(func() {
			_, _, results[i] = Save(root, "main.tex", sha("base\n"), fmt.Sprintf("edit %d\n", i))
		})
	}
	wg.Wait()

	won := 0
	for _, err := range results {
		var stale *StaleError
		switch {
		case err == nil:
			won++
		case !errors.As(err, &stale):
			t.Errorf("unexpected error: %v", err)
		}
	}
	if won != 1 {
		t.Errorf("%d saves succeeded, want exactly 1", won)
	}
}

// Each case adds word to a .revisions.toml holding disk and names the exact
// bytes the file must hold afterwards. See "The words list" in
// specs/architecture.md.
var addWordCases = []struct{ name, disk, word, want string }{
	{"between two words, keeping the entry", "entry = \"main.tex\"\nwords = [\n  \"alpha\",\n  \"gamma\",\n]\n", "beta",
		"entry = \"main.tex\"\nwords = [\n  \"alpha\",\n  \"beta\",\n  \"gamma\",\n]\n"},
	{"first", "words = [\n  \"alpha\",\n]\n", "Aardvark", "words = [\n  \"Aardvark\",\n  \"alpha\",\n]\n"},
	{"last", "words = [\n  \"alpha\",\n]\n", "zeta", "words = [\n  \"alpha\",\n  \"zeta\",\n]\n"},
	{"lower-case form first", "words = [\n  \"Zebra\",\n]\n", "apple", "words = [\n  \"apple\",\n  \"Zebra\",\n]\n"},
	{"case tie: capital before lower case", "words = [\n  \"apple\",\n  \"cherry\",\n]\n", "Apple", "words = [\n  \"Apple\",\n  \"apple\",\n  \"cherry\",\n]\n"},
	{"case tie: lower case after capital", "words = [\n  \"Banana\",\n  \"cherry\",\n]\n", "banana", "words = [\n  \"Banana\",\n  \"banana\",\n  \"cherry\",\n]\n"},
	{"unsorted list: before the first word that sorts after", "words = [\n  \"delta\",\n  \"alpha\",\n]\n", "beta", "words = [\n  \"beta\",\n  \"delta\",\n  \"alpha\",\n]\n"},
	{"comments and a missing trailing comma kept, word goes last",
		"words = [ # mine\n  \"alpha\", # first\n  # gone: \"beta\",\n  'gamma' # last\n  # end\n]\n", "zulu",
		"words = [ # mine\n  \"alpha\", # first\n  # gone: \"beta\",\n  'gamma', # last\n  \"zulu\",\n  # end\n]\n"},
	{"comments and a missing trailing comma kept, word goes before",
		"words = [ # mine\n  \"alpha\", # first\n  # gone: \"beta\",\n  'gamma' # last\n]\n", "beta",
		"words = [ # mine\n  \"alpha\", # first\n  # gone: \"beta\",\n  \"beta\",\n  'gamma' # last\n]\n"},
	{"inline array rewritten one word per line, from key to bracket",
		"entry = 'main.tex'\n  words = [\"b\", 'a', \"caf\\u00e9\"] # inline\n[other]\nx = 1\n", "c",
		"entry = 'main.tex'\n  words = [\n  \"b\",\n  'a',\n  \"c\",\n  \"caf\\u00e9\",\n] # inline\n[other]\nx = 1\n"},
	{"two words on one line rewritten", "words = [\n  \"a\", \"c\", # two\n]\n", "b", "words = [\n  \"a\",\n  \"b\",\n  \"c\",\n]\n"},
	{"comma on its own line rewritten", "words = [\n  \"a\"\n  , \"c\"\n]\n", "b", "words = [\n  \"a\",\n  \"b\",\n  \"c\",\n]\n"},
	{"closing bracket after a word rewritten", "words = [\n  \"a\" ]\n", "b", "words = [\n  \"a\",\n  \"b\",\n]\n"},
	{"empty inline array", "words = []\n", "w", "words = [\n  \"w\",\n]\n"},
	{"empty array written one word per line", "words = [\n]\n", "w", "words = [\n  \"w\",\n]\n"},
	{"CRLF file", "entry = \"main.tex\"\r\nwords = [\r\n  \"alpha\",\r\n]\r\n", "beta", "entry = \"main.tex\"\r\nwords = [\r\n  \"alpha\",\r\n  \"beta\",\r\n]\r\n"},
	{"CRLF inline array", "words = [\"a\"]\r\n", "b", "words = [\r\n  \"a\",\r\n  \"b\",\r\n]\r\n"},
	{"no words: before the first table header", "entry = \"main.tex\"\n\n[other]\nwords = [\"x\"]\n", "w",
		"entry = \"main.tex\"\n\nwords = [\n  \"w\",\n]\n[other]\nwords = [\"x\"]\n"},
	{"no words: at the end", "entry = \"main.tex\"\n", "w", "entry = \"main.tex\"\nwords = [\n  \"w\",\n]\n"},
	{"no words: after a line break when the last line has none", "entry = \"main.tex\"", "w", "entry = \"main.tex\"\nwords = [\n  \"w\",\n]\n"},
	{"no words: CRLF majority", "# settings\r\nentry = \"main.tex\"", "w", "# settings\r\nentry = \"main.tex\"\r\nwords = [\r\n  \"w\",\r\n]\r\n"},
	{"no words: a header first", "[other]\n", "w", "words = [\n  \"w\",\n]\n[other]\n"},
	{"empty file", "", "w", "words = [\n  \"w\",\n]\n"},
	{"BOM kept", bom + "words = [\n  \"a\",\n]\n", "b", bom + "words = [\n  \"a\",\n  \"b\",\n]\n"},
}

func TestAddWordWritesExactBytes(t *testing.T) {
	for _, c := range addWordCases {
		t.Run(c.name, func(t *testing.T) {
			root := t.TempDir()
			path := filepath.Join(root, ".revisions.toml")
			if err := os.WriteFile(path, []byte(c.disk), 0o644); err != nil {
				t.Fatal(err)
			}
			words, err := AddWord(root, c.word)
			if err != nil {
				t.Fatal(err)
			}
			if got, _ := os.ReadFile(path); string(got) != c.want {
				t.Fatalf("file holds\n%q, want\n%q", got, c.want)
			}
			// The answer is the list as the file now spells it.
			if a := parseConfig(c.want).words; a == nil || !slices.Equal(words, a.words) || !slices.Contains(words, c.word) {
				t.Errorf("answered %q", words)
			}
		})
	}
}

// Scenario: Add to dictionary (the file is created), and a write keeps the
// mode of a file that exists.
func TestAddWordCreatesTheFileOrKeepsItsMode(t *testing.T) {
	root := t.TempDir()
	words, err := AddWord(root, "saccadic")
	if err != nil || !slices.Equal(words, []string{"saccadic"}) {
		t.Fatalf("words=%q err=%v", words, err)
	}
	path := filepath.Join(root, ".revisions.toml")
	if got, _ := os.ReadFile(path); string(got) != "words = [\n  \"saccadic\",\n]\n" {
		t.Fatalf("created file holds %q", got)
	}
	info, _ := os.Stat(path)
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o644 {
		t.Errorf("created with mode %v, want 0644", info.Mode().Perm())
	}

	os.Chmod(path, 0o600)
	if _, err := AddWord(root, "foveal"); err != nil {
		t.Fatal(err)
	}
	info, _ = os.Stat(path)
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Errorf("mode is %v after a write, want 0600", info.Mode().Perm())
	}
	if entries, _ := os.ReadDir(root); len(entries) != 1 {
		t.Errorf("directory holds %d entries, want only the file", len(entries))
	}
}

// A word already listed changes nothing, even in an array that a new word
// would rewrite.
func TestAddWordAlreadyListedDoesNotWrite(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, ".revisions.toml")
	disk := "words = ['V1', \"saccadic\"]\n"
	os.WriteFile(path, []byte(disk), 0o644)
	before, _ := os.Stat(path)

	words, err := AddWord(root, "saccadic")
	if err != nil || !slices.Equal(words, []string{"V1", "saccadic"}) {
		t.Fatalf("words=%q err=%v", words, err)
	}
	after, _ := os.Stat(path)
	if got, _ := os.ReadFile(path); string(got) != disk || !os.SameFile(before, after) || !after.ModTime().Equal(before.ModTime()) {
		t.Errorf("the file was rewritten: %q", got)
	}
}

func TestAddWordRefuses(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, ".revisions.toml")
	for _, word := range []string{"", strings.Repeat("é", 101), "two words", "tab\there", "line\nbreak", "nb sp", `say"`, `back\slash`, "bell\x07", "del\x7f", "c1\u0085"} {
		if _, err := AddWord(root, word); !errors.Is(err, ErrBadWord) {
			t.Errorf("%q: %v, want ErrBadWord", word, err)
		}
	}
	if _, err := os.Stat(path); err == nil {
		t.Error("a refused word created the file")
	}
	if _, err := AddWord(root, strings.Repeat("é", 100)); err != nil {
		t.Errorf("a word of 100 characters: %v", err)
	}

	for disk, want := range map[string]error{
		"words = \"saccadic\"\n":    ErrBadConfig,
		"words = [1]\n":             ErrBadConfig,
		"words = [\"a\"\n":          ErrBadConfig,
		"entry = \"caf\xe9.tex\"\n": ErrNotUTF8,
	} {
		os.WriteFile(path, []byte(disk), 0o644)
		if _, err := AddWord(root, "saccadic"); !errors.Is(err, want) {
			t.Errorf("%q: %v, want %v", disk, err, want)
		}
		if got, _ := os.ReadFile(path); string(got) != disk {
			t.Errorf("%q: the file was changed to %q", disk, got)
		}
	}

	// A link or a directory in its place is refused, and the link's target
	// keeps its bytes.
	os.Remove(path)
	target := filepath.Join(t.TempDir(), "target.toml")
	os.WriteFile(target, []byte("entry = \"main.tex\"\n"), 0o644)
	symlink(t, target, path)
	if _, err := AddWord(root, "saccadic"); !errors.Is(err, ErrBadPath) {
		t.Errorf("a symbolic link: %v, want ErrBadPath", err)
	}
	if got, _ := os.ReadFile(target); string(got) != "entry = \"main.tex\"\n" {
		t.Errorf("the link's target was changed to %q", got)
	}
	os.Remove(path)
	os.Mkdir(path, 0o755)
	if _, err := AddWord(root, "saccadic"); !errors.Is(err, ErrBadPath) {
		t.Errorf("a directory: %v, want ErrBadPath", err)
	}
}

// Words added at once all land: each write holds the file's lock.
func TestConcurrentAddWordsAllLand(t *testing.T) {
	root := t.TempDir()
	var wg sync.WaitGroup
	want := []string{}
	for i := range 16 {
		word := fmt.Sprintf("word%02d", i)
		want = append(want, word)
		wg.Go(func() {
			if _, err := AddWord(root, word); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	data, _ := os.ReadFile(filepath.Join(root, ".revisions.toml"))
	if a := parseConfig(string(data)).words; a == nil || !slices.Equal(a.words, want) {
		t.Errorf("file holds %q", data)
	}
}

var setEngineCases = []struct{ name, disk, engine, want string }{
	{"absent", "", "xelatex", "engine = \"xelatex\"\n"},
	{"replaced", "entry = \"a.tex\"\nengine = \"pdflatex\"\nwords = [\n  \"a\",\n]\n", "xelatex", "entry = \"a.tex\"\nengine = \"xelatex\"\nwords = [\n  \"a\",\n]\n"},
	{"unquoted value replaced, CRLF kept", "engine = xelatex\r\nentry = \"a.tex\"\r\n", "lualatex", "engine = \"lualatex\"\r\nentry = \"a.tex\"\r\n"},
	{"last line without a break", "engine='xelatex'", "lualatex", "engine = \"lualatex\""},
	{"before the first table", "entry = \"a.tex\"\n[tool]\nengine = \"x\"\n", "xelatex", "entry = \"a.tex\"\nengine = \"xelatex\"\n[tool]\nengine = \"x\"\n"},
	{"appended after a line break", "entry = \"a.tex\"", "xelatex", "entry = \"a.tex\"\nengine = \"xelatex\"\n"},
	{"appended in the majority line ending", "words = [\r\n  \"a\",\r\n]\r\n# engine = \"x\"\r\n", "xelatex", "words = [\r\n  \"a\",\r\n]\r\n# engine = \"x\"\r\nengine = \"xelatex\"\r\n"},
	{"BOM kept", bom + "engine = \"pdflatex\"\n", "xelatex", bom + "engine = \"xelatex\"\n"},
}

// Scenario: Package that needs another engine. See "The engine key" in
// specs/architecture.md.
func TestSetEngineWritesExactBytes(t *testing.T) {
	for _, c := range setEngineCases {
		t.Run(c.name, func(t *testing.T) {
			root := t.TempDir()
			path := filepath.Join(root, ".revisions.toml")
			if c.disk != "" {
				if err := os.WriteFile(path, []byte(c.disk), 0o644); err != nil {
					t.Fatal(err)
				}
			}
			if err := SetEngine(root, c.engine); err != nil {
				t.Fatal(err)
			}
			if got, _ := os.ReadFile(path); string(got) != c.want {
				t.Fatalf("file holds\n%q, want\n%q", got, c.want)
			}
			if got := parseConfig(c.want).values["engine"]; got != c.engine {
				t.Errorf("the file reads back as engine %q", got)
			}
		})
	}
}

func TestSetEngineRefuses(t *testing.T) {
	root := t.TempDir()
	for _, engine := range []string{"", "pdflatex", "sh -c x", "XeLaTeX"} {
		if err := SetEngine(root, engine); !errors.Is(err, ErrBadEngine) {
			t.Errorf("%q: err=%v, want ErrBadEngine", engine, err)
		}
	}
	if entries, _ := os.ReadDir(root); len(entries) != 0 {
		t.Error("a refused engine created .revisions.toml")
	}
}
