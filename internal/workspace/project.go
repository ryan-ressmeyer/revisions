package workspace

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

// MaxTextSize is the largest file the editor loads as text.
const MaxTextSize = 2 << 20

// ErrBadEntry reports a chosen entry file that is not a detected candidate.
var ErrBadEntry = errors.New("not an entry-file candidate")

// File is one regular file of the working tree.
type File struct {
	Path     string `json:"path"` // relative to the repository root, forward slashes
	Kind     string `json:"kind"` // "text", "image", or "other"
	Size     int64  `json:"size"`
	Modified int64  `json:"modified"` // modification time in ms since 1970
	modTime  time.Time
}

// Project describes a clone: its files, the document to build, and the engine.
type Project struct {
	Entry           string   `json:"entry"` // empty when there is nothing to build
	EntryCandidates []string `json:"entryCandidates"`
	EntryFromConfig bool     `json:"entryFromConfig"`
	Engine          string   `json:"engine"`
	Words           []string `json:"words"` // the words list of .revisions.toml, in file order
	Files           []File   `json:"files"`
}

var textExts = map[string]bool{
	".tex": true, ".bib": true, ".sty": true, ".cls": true, ".bst": true, ".bbx": true, ".cbx": true,
	".lbx": true, ".dbx": true, ".def": true, ".cfg": true, ".clo": true, ".ltx": true, ".tikz": true,
	".txt": true, ".md": true, ".toml": true, ".yaml": true, ".yml": true, ".json": true, ".csv": true,
	".gitignore": true, ".gitattributes": true,
}

// Formats the UI shows as a picture: a browser draws the rasters, and pdf.js
// draws the first page of a PDF.
var imageExts = map[string]bool{".png": true, ".jpg": true, ".jpeg": true, ".gif": true, ".pdf": true}

// Kind classifies a file by extension and size as "text", "image", or "other".
func Kind(name string, size int64) string {
	ext := strings.ToLower(path.Ext(name))
	switch {
	case textExts[ext] && size <= MaxTextSize:
		return "text"
	case imageExts[ext]:
		return "image"
	}
	return "other"
}

// lsFiles runs git ls-files and returns the slash paths it prints.
func lsFiles(root string, args ...string) ([]string, error) {
	out, err := runGit(root, append([]string{"ls-files", "-z"}, args...)...)
	if err != nil {
		return nil, err
	}
	names := strings.Split(strings.TrimSuffix(string(out), "\x00"), "\x00")
	slices.Sort(names)
	return slices.Compact(names), nil // a conflicted file is listed once per stage
}

// listFiles returns every tracked or untracked, non-ignored regular file.
// Symbolic links, submodules, and tracked files that are gone are left out.
func listFiles(root string) ([]File, error) {
	names, err := lsFiles(root, "--cached", "--others", "--exclude-standard")
	if err != nil {
		return nil, err
	}
	files := []File{}
	for _, name := range names {
		info, err := os.Lstat(filepath.Join(root, filepath.FromSlash(name)))
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		files = append(files, File{Path: name, Kind: Kind(name, info.Size()), Size: info.Size(), Modified: info.ModTime().UnixMilli(), modTime: info.ModTime()})
	}
	return files, nil
}

// LoadProject reads the state of a clone from disk. See the "Entry-file
// selection" requirement in specs/overview.md.
func (p Paths) LoadProject(id RepoID) (Project, error) {
	root := p.CloneDir(id)
	files, err := listFiles(root)
	if err != nil {
		return Project{}, err
	}
	proj := Project{Engine: "pdflatex", EntryCandidates: []string{}, Words: []string{}, Files: files}

	config := readConfig(root)
	if config.words != nil {
		proj.Words = config.words.words
	}
	if e := config.values["engine"]; e == "xelatex" || e == "lualatex" {
		proj.Engine = e
	}
	if entry, ok := config.values["entry"]; ok {
		proj.EntryFromConfig = true
		if _, err := Resolve(root, entry); err == nil && safeEntryName(entry) {
			proj.Entry = entry
		}
		return proj, nil
	}

	if proj.EntryCandidates, err = entryCandidates(root); err != nil {
		return Project{}, err
	}
	if chosen := p.chosenEntry(id); slices.Contains(proj.EntryCandidates, chosen) {
		proj.Entry = chosen
	} else if len(proj.EntryCandidates) > 0 {
		proj.Entry = proj.EntryCandidates[0]
	}
	return proj, nil
}

// entryCandidates returns the tracked .tex files that contain an uncommented
// \documentclass, sorted by path.
func entryCandidates(root string) ([]string, error) {
	names, err := lsFiles(root, "--cached", "--", "*.tex")
	if err != nil {
		return nil, err
	}
	candidates := []string{}
	for _, name := range names {
		path, err := Resolve(root, name)
		if err != nil || !safeEntryName(name) {
			continue
		}
		if info, err := os.Lstat(path); err != nil || info.Size() > MaxTextSize {
			continue
		} else if f, err := readFacts(path, info); err == nil && f.documentclass {
			candidates = append(candidates, name)
		}
	}
	return candidates, nil
}

// latexmk hands the entry file's name to a shell inside double quotes, where
// a backtick or $ still runs a command, a " or \ ends or escapes the quoting,
// and on Windows a % expands a variable. A file whose name holds one of those,
// or a control character, is never built. Its directories are entered with
// chdir and never reach a command line.
func safeEntryName(rel string) bool {
	return !strings.ContainsFunc(path.Base(rel), func(r rune) bool {
		return r < 0x20 || r == 0x7f || strings.ContainsRune("`$\"\\%", r)
	})
}

// hasDocumentclass reports whether src has a \documentclass that no % on the
// same line comments out. This is the only LaTeX the server reads.
func hasDocumentclass(src string) bool {
	const cmd = `\documentclass`
	for line := range strings.FieldsFuncSeq(src, func(r rune) bool { return r == '\n' || r == '\r' }) {
		for i := 0; i < len(line); i++ {
			if line[i] == '%' {
				break
			}
			if strings.HasPrefix(line[i:], cmd) {
				return true
			}
			if line[i] == '\\' {
				i++ // \% is a literal percent sign, \\ a line break
			}
		}
	}
	return false
}

// config is what Revisions reads of .revisions.toml.
type config struct {
	values map[string]string // top-level `key = "string"` lines
	words  *wordsArray       // the top-level words array, nil when there is none
	bad    bool              // words is present but is not an array of strings
	header int               // offset of the first table header, or -1
	engine [2]int            // the top-level engine line, without its line break; {-1, -1} when none
}

// wordsArray is the words array as the file spells it.
type wordsArray struct {
	key, end int      // from the key to just past the closing bracket
	words    []string // in file order
	tokens   []string // each word as written, quotes included
	lines    []int    // offset of the start of each word's line
	after    int      // where the line of a word that sorts after every other goes
	comma    int      // just past the last word when no comma follows it, else -1
	perLine  bool     // written one word per line
}

// readConfig reads .revisions.toml, or nothing when the file is absent or
// unusable.
func readConfig(root string) config {
	data, _, _ := ReadFile(root, ".revisions.toml") // nil on any failure
	return parseConfig(string(data))
}

// parseConfig reads the top-level string keys and the words array of a
// .revisions.toml. See "The words list" in specs/architecture.md.
//
// ponytail: reads only `key = "value"` and `key = 'value'` lines and the
// `words` array of basic or literal strings, with bare keys, before the first
// line that starts with `[`; other TOML (multi-line strings, other arrays,
// inline tables, quoted or dotted keys, escapes Go does not share) is ignored
// or makes `words` unreadable. Swap in a real TOML parser when the file needs
// more than strings and one list of them.
func parseConfig(text string) config {
	c := config{values: map[string]string{}, header: -1, engine: [2]int{-1, -1}}
	off := 0
	if strings.HasPrefix(text, utf8BOM) {
		off = len(utf8BOM)
	}
	for off < len(text) {
		line := text[off:]
		if nl := strings.IndexByte(line, '\n'); nl >= 0 {
			line = line[:nl+1]
		}
		next := off + len(line)
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "[") {
			c.header = off
			break
		}
		key, rest, ok := strings.Cut(trimmed, "=")
		key, rest = strings.TrimSpace(key), strings.TrimSpace(rest)
		switch {
		case !ok || key == "" || strings.HasPrefix(key, "#"):
		case key == "words":
			// The value starts on the key's line, after spaces and tabs.
			at := off + strings.IndexByte(line, '=') + 1
			for at < len(text) && (text[at] == ' ' || text[at] == '\t') {
				at++
			}
			c.words = parseWords(text, next-len(strings.TrimLeft(line, " \t")), at)
			if c.bad = c.words == nil; !c.bad {
				next = c.words.end
			}
		default:
			if _, value, ok := stringAt(rest); ok {
				c.values[key] = value
			}
			if key == "engine" && c.engine[0] < 0 {
				c.engine = [2]int{off, off + len(strings.TrimRight(line, "\r\n"))}
			}
		}
		off = next
	}
	return c
}

// parseWords reads the array of strings that starts at text[i] for the key at
// text[key], or returns nil when there is none.
func parseWords(text string, key, i int) *wordsArray {
	if i >= len(text) || text[i] != '[' {
		return nil
	}
	a := &wordsArray{key: key, comma: -1, perLine: true}
	prev := lineStart(text, i) // the line of the last word, or of the bracket
	for i = skipBlank(text, i+1); i < len(text) && text[i] != ']'; {
		token, word, ok := stringAt(text[i:])
		if !ok {
			return nil
		}
		a.perLine = a.perLine && lineStart(text, i) != prev
		prev = lineStart(text, i)
		a.words, a.tokens, a.lines = append(a.words, word), append(a.tokens, token), append(a.lines, prev)
		a.after = i + len(token)
		a.comma = a.after
		if i = skipBlank(text, a.after); i < len(text) && text[i] == ',' {
			a.perLine = a.perLine && !strings.Contains(text[a.after:i], "\n")
			a.comma = -1
			i = skipBlank(text, i+1)
		} else if i >= len(text) || text[i] != ']' {
			return nil
		}
	}
	if i >= len(text) {
		return nil
	}
	a.perLine = a.perLine && lineStart(text, i) != prev
	a.end = i + 1
	if a.words == nil {
		a.words, a.after = []string{}, lineStart(text, i)
	} else {
		a.after += strings.IndexByte(text[a.after:], '\n') + 1 // the start of the next line
	}
	return a
}

// skipBlank returns the offset of the first byte at or after i that is not
// white space, a line break, or part of a # comment.
func skipBlank(text string, i int) int {
	for i < len(text) {
		switch text[i] {
		case ' ', '\t', '\r', '\n':
			i++
		case '#':
			if nl := strings.IndexByte(text[i:], '\n'); nl >= 0 {
				i += nl
			} else {
				i = len(text)
			}
		default:
			return i
		}
	}
	return i
}

func lineStart(text string, i int) int { return strings.LastIndexByte(text[:i], '\n') + 1 }

// stringAt reads the TOML basic or literal string at the start of s and
// returns it as written and its value.
func stringAt(s string) (token, value string, ok bool) {
	switch {
	case strings.HasPrefix(s, `"`):
		// QuotedPrefix finds the closing quote, so a trailing comment is left
		// behind. Go's escapes cover the TOML ones a path or a word needs.
		if token, err := strconv.QuotedPrefix(s); err == nil {
			value, err := strconv.Unquote(token)
			return token, value, err == nil
		}
	case strings.HasPrefix(s, "'"):
		if end := strings.IndexAny(s[1:], "'\n"); end >= 0 && s[1+end] == '\'' {
			return s[:end+2], s[1 : end+1], true
		}
	}
	return "", "", false
}

// The user's entry choice is per-machine state under the config directory. It
// never goes into the repository.
func (p Paths) repoStateFile(id RepoID) string {
	return filepath.Join(p.ConfigDir, "repos", id.Host, id.Owner, id.Name+".json")
}

type repoState struct {
	Entry string `json:"entry"`
}

func (p Paths) chosenEntry(id RepoID) string {
	var st repoState
	if data, err := os.ReadFile(p.repoStateFile(id)); err == nil {
		json.Unmarshal(data, &st)
	}
	return st.Entry
}

// SetEntry records the user's choice of entry file for a clone. The choice
// must be one of the detected candidates.
func (p Paths) SetEntry(id RepoID, entry string) error {
	candidates, err := entryCandidates(p.CloneDir(id))
	if err != nil {
		return err
	}
	if !slices.Contains(candidates, entry) {
		return ErrBadEntry
	}
	data, err := json.Marshal(repoState{Entry: entry})
	if err != nil {
		return err
	}
	file := p.repoStateFile(id)
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return err
	}
	return WriteFileAtomic(file, data, 0o600)
}

// Fingerprint identifies the working tree a build reads: the entry file, the
// engine, and the path, size, and modification time of every file.
func (p Project) Fingerprint() string {
	h := sha256.New()
	fmt.Fprintf(h, "%q %q\n", p.Entry, p.Engine)
	for _, f := range p.Files {
		fmt.Fprintf(h, "%q %d %d\n", f.Path, f.Size, f.modTime.UnixNano())
	}
	return hex.EncodeToString(h.Sum(nil))
}

// Tree identifies the file list: the path and kind of every file, and the
// size and modification time of every image, so that a figure replaced on disk
// changes it. Unlike the fingerprint, an edit to any other file leaves it
// unchanged.
func (p Project) Tree() string {
	h := sha256.New()
	for _, f := range p.Files {
		fmt.Fprintf(h, "%q %s", f.Path, f.Kind)
		if f.Kind == "image" {
			fmt.Fprintf(h, " %d %d", f.Size, f.Modified)
		}
		fmt.Fprintln(h)
	}
	return hex.EncodeToString(h.Sum(nil))
}
