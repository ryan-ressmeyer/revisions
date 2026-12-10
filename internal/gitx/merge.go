package gitx

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"
)

// Passage is one run of whole lines that both sides changed, merged again with
// words as the unit. See "Combining changes" in specs/git-workflow.md.
type Passage struct {
	Before string `json:"before"` // the text since the previous passage, which the line merge settled
	Ours   string `json:"ours"`   // the collaborator's lines
	Theirs string `json:"theirs"` // GitHub's lines
	Yours  string `json:"yours"`  // the word merge, with the collaborator's words where edits overlap
	GitHub string `json:"github"` // the word merge, with GitHub's words where edits overlap
	Merged string `json:"merged"` // what Get latest writes: Yours when nothing overlaps, else the conflict block
}

// MergedFile is a conflicted text file merged again by words.
type MergedFile struct {
	Path     string    `json:"path"`
	Passages []Passage `json:"passages"`
	After    string    `json:"after"` // the text after the last passage
}

// Text is the file as the word merge writes it.
func (f MergedFile) Text() string {
	var b strings.Builder
	for _, p := range f.Passages {
		b.WriteString(p.Before + p.Merged)
	}
	return b.String() + f.After
}

// WordMerge merges every unmerged file that both sides changed again from its
// index stages (the common ancestor, ours, and theirs). Text files, which are
// UTF-8 without a NUL byte, are merged by words; the other paths are returned
// as they are. A path deleted on one side is left out.
//
// ponytail: stages are read as Git stores them, so a working tree that
// converts line endings (core.autocrlf on Windows) gets the stored ones in the
// merged files, which Git converts back on commit. Read them with
// `git cat-file --filters` if that shows up as noise; it also runs smudge
// filters, which may reach the network.
func WordMerge(ctx context.Context, dir string) (files []MergedFile, other []string, err error) {
	out, err := git(ctx, dir, "ls-files", "-u", "-z")
	if err != nil {
		return nil, nil, err
	}
	stages := map[string]*[4]string{} // path -> blob at stages 1 to 3
	var paths []string
	for record := range strings.SplitSeq(out, "\x00") {
		meta, path, found := strings.Cut(record, "\t")
		f := strings.Fields(meta) // mode, blob, stage
		if !found || len(f) != 3 || (f[0] != "100644" && f[0] != "100755") {
			continue
		}
		if stages[path] == nil {
			stages[path] = &[4]string{}
			paths = append(paths, path)
		}
		stages[path][f[2][0]-'0'] = f[1]
	}
	files = []MergedFile{}
	for _, path := range paths {
		s := stages[path]
		if s[2] == "" || s[3] == "" {
			continue
		}
		var text [4]string
		isText := true
		for i := 1; i <= 3; i++ {
			if s[i] != "" {
				if text[i], err = git(ctx, dir, "cat-file", "blob", s[i]); err != nil {
					return nil, nil, err
				}
			}
			isText = isText && utf8.ValidString(text[i]) && !strings.Contains(text[i], "\x00")
		}
		if !isText {
			other = append(other, path)
			continue
		}
		f, err := mergeFile(ctx, path, text[1], text[2], text[3])
		if err != nil {
			return nil, nil, err
		}
		files = append(files, f)
	}
	return files, other, nil
}

// CombineWords writes the word merge of every conflicted text file, and gives
// every other conflicted file the collaborator's version. Run it while saves
// wait, after a merge stopped on conflicts.
func CombineWords(ctx context.Context, dir string) error {
	files, other, err := WordMerge(ctx, dir)
	if err != nil {
		return err
	}
	for _, f := range files {
		path := filepath.Join(dir, filepath.FromSlash(f.Path))
		if info, err := os.Lstat(path); err != nil || !info.Mode().IsRegular() {
			continue // Git left no regular file here to merge into
		}
		if err := os.WriteFile(path, []byte(f.Text()), 0o644); err != nil {
			return err
		}
	}
	for _, path := range other {
		if _, err := git(ctx, dir, "--literal-pathspecs", "checkout", "--ours", "--", path); err != nil {
			return err
		}
	}
	return nil
}

// ChangesOutsideMerge lists what undoing the merge and then moving the files
// from the commit head to the commit target would lose: files changed during
// the merge outside its conflicts, and files outside Git that target adds.
//
// ponytail: every file changed during the merge outside its conflicts is
// listed, even one that neither side touched, which undoing the merge and
// moving the files would carry along. Leave out the paths that differ neither
// between HEAD and the index nor between head and target if that refusal
// ever gets in the way.
func ChangesOutsideMerge(ctx context.Context, dir, head, target string) ([]string, error) {
	paths := func(args ...string) (map[string]bool, error) {
		out, err := git(ctx, dir, args...)
		set := map[string]bool{}
		for p := range strings.SplitSeq(out, "\x00") {
			if _, path, found := strings.Cut(p, "\t"); found {
				p = path // ls-files -u: "<mode> <blob> <stage>\t<path>"
			}
			set[p] = p != ""
		}
		return set, err
	}
	unmerged, err := paths("ls-files", "-u", "-z")
	if err != nil {
		return nil, err
	}
	changed, err := paths("diff", "--name-only", "-z", "--no-renames")
	if err != nil {
		return nil, err
	}
	outside, err := paths("ls-files", "--others", "-z")
	if err != nil {
		return nil, err
	}
	added, err := paths("diff", "--name-only", "-z", "--no-renames", "--diff-filter=A", head, target, "--")
	if err != nil {
		return nil, err
	}
	lost := []string{}
	for p := range changed {
		if changed[p] && !unmerged[p] {
			lost = append(lost, p)
		}
	}
	for p := range added {
		if added[p] && outside[p] {
			lost = append(lost, p)
		}
	}
	slices.Sort(lost)
	return lost, nil
}

// UpdateFiles moves the index and the working tree from the commit from to the
// commit to, as switching branch does. It refuses before writing anything when
// it would overwrite a change or a file outside Git.
func UpdateFiles(ctx context.Context, dir, from, to string) error {
	_, err := git(ctx, dir, "read-tree", "-m", "-u", from, to)
	return err
}

// mergeFile merges by lines, as Git groups a conflict's lines, and then merges
// each conflict's lines again by words.
func mergeFile(ctx context.Context, path, base, ours, theirs string) (MergedFile, error) {
	// A space before every line keeps text from reading as a marker line.
	out, err := mergeTexts(ctx, "--diff3", indent(ours), indent(base), indent(theirs))
	if err != nil {
		return MergedFile{}, err
	}
	f := MergedFile{Path: path, Passages: []Passage{}}
	var bases []string
	clean := ""
	section := &clean
	for _, line := range strings.SplitAfter(out, "\n") {
		n := len(f.Passages)
		switch {
		case line == "":
		case strings.HasPrefix(line, "<<<<<<<"):
			f.Passages, bases = append(f.Passages, Passage{Before: clean}), append(bases, "")
			clean, section = "", &f.Passages[n].Ours
		case strings.HasPrefix(line, "|||||||"):
			section = &bases[n-1]
		case strings.HasPrefix(line, "======="):
			section = &f.Passages[n-1].Theirs
		case strings.HasPrefix(line, ">>>>>>>"):
			section = &clean
		default:
			*section += line[1:]
		}
	}
	f.After = clean
	if n := len(f.Passages); n > 0 && f.After == "" {
		// Git ends each section of a conflict with a line break. The last
		// conflict's sections end their files, so they come from the files,
		// whose last line may have none.
		p := &f.Passages[n-1]
		p.Ours, bases[n-1], p.Theirs = tail(ours, p.Ours), tail(base, bases[n-1]), tail(theirs, p.Theirs)
	}
	for i := range f.Passages {
		p := &f.Passages[i]
		if p.Yours, err = mergeWords(ctx, "--ours", bases[i], p.Ours, p.Theirs); err != nil {
			return MergedFile{}, err
		}
		if p.GitHub, err = mergeWords(ctx, "--theirs", bases[i], p.Ours, p.Theirs); err != nil {
			return MergedFile{}, err
		}
		p.Merged = p.Yours
		if p.Yours != p.GitHub {
			p.Merged = conflictBlock(p.Yours, p.GitHub)
		}
	}
	return f, nil
}

// tail is the end of s with as many lines as section has.
func tail(s, section string) string {
	lines := strings.SplitAfter(s, "\n")
	if lines[len(lines)-1] == "" {
		lines = lines[:len(lines)-1]
	}
	return strings.Join(lines[max(0, len(lines)-strings.Count(section, "\n")):], "")
}

// A word with the white space after it, or the white space a text starts with.
var token = regexp.MustCompile(`^\s+|\S+\s*`)

// A word file holds one word per line, its line breaks and backslashes escaped.
var (
	escape   = strings.NewReplacer(`\`, `\\`, "\n", `\n`)
	unescape = strings.NewReplacer(`\\`, `\`, `\n`, "\n")
)

// mergeWords merges the three texts with words as the unit. Edits combine when
// a word neither side changed lies between them; where they overlap, side
// (--ours or --theirs) says whose words to keep.
func mergeWords(ctx context.Context, side, base, ours, theirs string) (string, error) {
	words := func(s string) string {
		var b strings.Builder
		for _, w := range token.FindAllString(s, -1) {
			b.WriteString(escape.Replace(w) + "\n")
		}
		return b.String()
	}
	out, err := mergeTexts(ctx, side, words(ours), words(base), words(theirs))
	return unescape.Replace(strings.ReplaceAll(out, "\n", "")), err
}

// conflictBlock is Git's conflict block for a passage both sides changed in
// the same words, with every marker on a line of its own.
func conflictBlock(yours, github string) string {
	eol := "\n"
	if strings.Contains(yours+github, "\r\n") {
		eol = "\r\n"
	}
	lines := func(s string) string {
		if s != "" && !strings.HasSuffix(s, "\n") {
			return s + eol
		}
		return s
	}
	return "<<<<<<< Yours" + eol + lines(yours) + "=======" + eol + lines(github) + ">>>>>>> GitHub's" + eol
}

// indent puts a space before every line of s.
func indent(s string) string {
	var b strings.Builder
	for _, line := range strings.SplitAfter(s, "\n") {
		if line != "" {
			b.WriteString(" " + line)
		}
	}
	return b.String()
}

// mergeTexts runs git merge-file with option on the three texts, outside any
// repository, and returns the merge. A conflict is not an error.
func mergeTexts(ctx context.Context, option, ours, base, theirs string) (string, error) {
	tmp, err := os.MkdirTemp("", "revisions-merge-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(tmp)
	for name, text := range map[string]string{"ours": ours, "base": base, "theirs": theirs} {
		if err := os.WriteFile(filepath.Join(tmp, name), []byte(text), 0o600); err != nil {
			return "", err
		}
	}
	out, err := git(ctx, tmp, "merge-file", "-p", option, "ours", "base", "theirs")
	// It exits with the number of conflicts, up to 127.
	var e *Error
	if errors.As(err, &e) && e.Code > 0 && e.Code < 128 {
		return e.Stdout, nil
	}
	return out, err
}
