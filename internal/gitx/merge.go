package gitx

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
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

// Labels name the two sides of a conflict block: the current branch's, on the
// <<<<<<< line, and the incoming one's, on the >>>>>>> line.
type Labels struct{ Ours, Theirs string }

// GetLatest labels the sides of a merge that Get latest started.
var GetLatest = Labels{"Yours", "GitHub's"}

// unmerged is one path that Git could not merge.
type unmerged struct {
	path string
	// At stages 1 to 3: the common ancestor, ours, and theirs.
	modes, blobs [4]string
}

// unmergedPaths reads records "<mode> <blob> <stage>\t<path>", as
// `ls-files -u` and `merge-tree` print them, by path in order. Only regular
// files are kept.
func unmergedPaths(records []string) []*unmerged {
	byPath := map[string]*unmerged{}
	var paths []*unmerged
	for _, record := range records {
		meta, path, found := strings.Cut(record, "\t")
		f := strings.Fields(meta) // mode, blob, stage
		if !found || len(f) != 3 || (f[0] != "100644" && f[0] != "100755") || (f[2] != "1" && f[2] != "2" && f[2] != "3") {
			continue
		}
		u := byPath[path]
		if u == nil {
			u = &unmerged{path: path}
			byPath[path] = u
			paths = append(paths, u)
		}
		stage := f[2][0] - '0'
		u.modes[stage], u.blobs[stage] = f[0], f[1]
	}
	return paths
}

// bothSides reports whether both sides have the path.
func (u *unmerged) bothSides() bool { return u.blobs[2] != "" && u.blobs[3] != "" }

// wordMerge merges the path again by words from its three versions. text is
// false, and nothing is merged, for a figure and when a version is not UTF-8
// without a NUL byte.
//
// ponytail: stages are read as Git stores them, so a working tree that
// converts line endings (core.autocrlf on Windows) gets the stored ones in the
// merged files, which Git converts back on commit. Read them with
// `git cat-file --filters` if that shows up as noise; it also runs smudge
// filters, which may reach the network.
func (u *unmerged) wordMerge(ctx context.Context, dir string, labels Labels) (f MergedFile, text bool, err error) {
	if isFigure(u.path) {
		return f, false, nil
	}
	v, err := u.versions(ctx, dir)
	if err != nil || !areText(v) {
		return f, false, err
	}
	f, err = mergeFile(ctx, u.path, v[1], v[2], v[3], labels)
	return f, err == nil, err
}

// WordMerge merges every unmerged file that both sides changed again from its
// index stages, with conflict blocks labelled with labels. Text files are
// merged by words; the other paths are returned as they are. A path deleted
// on one side is left out.
func WordMerge(ctx context.Context, dir string, labels Labels) (files []MergedFile, other []string, err error) {
	out, err := git(ctx, dir, "ls-files", "-u", "-z")
	if err != nil {
		return nil, nil, err
	}
	files = []MergedFile{}
	for _, u := range unmergedPaths(strings.Split(out, "\x00")) {
		if !u.bothSides() {
			continue
		}
		f, text, err := u.wordMerge(ctx, dir, labels)
		switch {
		case err != nil:
			return nil, nil, err
		case text:
			files = append(files, f)
		default:
			other = append(other, u.path)
		}
	}
	return files, other, nil
}

// CombineWords writes the word merge of every conflicted text file, and gives
// every other conflicted file the collaborator's version. Run it while saves
// wait, after a merge stopped on conflicts.
func CombineWords(ctx context.Context, dir string, labels Labels) error {
	files, other, err := WordMerge(ctx, dir, labels)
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
// the merge outside its conflicts, whole files changed on disk during it, and
// files outside Git that target adds.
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
	lost, err := changedWhole(ctx, dir)
	if err != nil {
		return nil, err
	}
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

// PreviewFile is a file that a merge would change.
type PreviewFile struct {
	Path      string `json:"path"`
	Combined  int    `json:"combined"`  // passages whose edits all combine
	Conflicts int    `json:"conflicts"` // passages that need a choice
	Choice    bool   `json:"choice"`    // a whole file, of which one side is chosen
	Diff      string `json:"diff"`      // from the target's version to the merged one; "" for a choice
}

// PreviewMerge works out what merging the commit source into the commit target
// would change, as Merge… does it: Git's merge, and then the word merge of each
// conflicted text file with its blocks labelled with labels. Only Git's
// objects are read and written, through a scratch index, so no file, branch,
// or index changes. The files come in path order.
func PreviewMerge(ctx context.Context, dir, target, source string, labels Labels) ([]PreviewFile, error) {
	scratch, err := os.MkdirTemp("", "revisions-preview-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(scratch)
	attributes, err := stopOnFigures(ctx, dir, scratch)
	if err != nil {
		return nil, err
	}
	out, err := run(ctx, dir, Auth{}, attributes, "merge-tree", "--write-tree", "-z", target, source)
	if e := (*Error)(nil); errors.As(err, &e) && e.Code == 1 { // it merged, with conflicts
		out, err = e.Stdout, nil
	}
	if err != nil {
		return nil, err
	}
	// The merged tree, each conflicted path's stages, an empty record, and
	// then Git's messages.
	records := strings.Split(out, "\x00")
	tree, records := records[0], records[1:]
	if end := slices.Index(records, ""); end >= 0 {
		records = records[:end]
	}
	index := []string{"GIT_INDEX_FILE=" + filepath.Join(scratch, "index")}
	if _, err := run(ctx, dir, Auth{}, index, "read-tree", tree); err != nil {
		return nil, err
	}
	counted := map[string]PreviewFile{}
	for _, u := range unmergedPaths(records) {
		whole, err := u.whole(ctx, dir)
		if err != nil {
			return nil, err
		}
		if whole {
			counted[u.path] = PreviewFile{Path: u.path, Choice: true}
		}
		if whole || !u.bothSides() {
			continue
		}
		f, _, err := u.wordMerge(ctx, dir, labels)
		if err != nil {
			return nil, err
		}
		c := PreviewFile{Path: u.path}
		for _, p := range f.Passages {
			if p.Yours == p.GitHub {
				c.Combined++
			} else {
				c.Conflicts++
			}
		}
		counted[u.path] = c
		merged := filepath.Join(scratch, "merged")
		if err := os.WriteFile(merged, []byte(f.Text()), 0o600); err != nil {
			return nil, err
		}
		blob, err := git(ctx, dir, "hash-object", "-w", "--no-filters", "--", merged)
		if err != nil {
			return nil, err
		}
		if _, err := run(ctx, dir, Auth{}, index, "update-index", "--add", "--cacheinfo", u.modes[2]+","+strings.TrimSpace(blob)+","+u.path); err != nil {
			return nil, err
		}
	}
	if tree, err = run(ctx, dir, Auth{}, index, "write-tree"); err != nil {
		return nil, err
	}
	tree = strings.TrimSpace(tree)
	names, err := git(ctx, dir, "diff", "--name-only", "-z", "--no-renames", target, tree)
	if err != nil {
		return nil, err
	}
	// A whole file is listed even where Git's tree has it as the target does.
	paths := strings.Split(names, "\x00")
	for path, f := range counted {
		if f.Choice {
			paths = append(paths, path)
		}
	}
	slices.Sort(paths)
	files := []PreviewFile{}
	for _, path := range slices.Compact(paths) {
		if path == "" {
			continue
		}
		f, ok := counted[path]
		if f.Choice {
			files = append(files, f)
			continue
		}
		if !ok {
			f = PreviewFile{Path: path}
		}
		if f.Diff, err = git(ctx, dir, "--literal-pathspecs", "diff", "--no-color", "--no-ext-diff", "--no-renames", target, tree, "--", path); err != nil {
			return nil, err
		}
		files = append(files, f)
	}
	return files, nil
}

// MergeNote is what Revisions keeps about a merge in progress, since Git keeps
// neither branch names nor choices for one. From, Into, and Message are "" for
// a merge that Merge… did not start.
type MergeNote struct {
	From    string `json:"from"`    // the branch it takes in
	Into    string `json:"into"`    // the current branch
	Message string `json:"message"` // the description given to Merge…
	// The side chosen, "mine" or "theirs", for each whole file by its path.
	Choices map[string]string `json:"choices,omitempty"`
	// HEAD and MERGE_HEAD when it stopped, so that the note of an earlier
	// merge is ignored.
	Head      string `json:"head"`
	MergeHead string `json:"mergeHead"`
}

// notePath is where the note of a merge is kept, in the Git directory.
func notePath(ctx context.Context, dir string) (string, error) {
	out, err := git(ctx, dir, "rev-parse", "--git-path", "revisions-merge.json")
	path := strings.TrimSpace(out)
	if err == nil && !filepath.IsAbs(path) {
		path = filepath.Join(dir, path)
	}
	return path, err
}

// NoteMerge keeps note for the merge in progress.
func NoteMerge(ctx context.Context, dir string, note MergeNote) error {
	note.Head, _, _ = Resolve(ctx, dir, "HEAD")
	note.MergeHead, _, _ = Resolve(ctx, dir, "MERGE_HEAD")
	path, err := notePath(ctx, dir)
	if err != nil {
		return err
	}
	data, _ := json.Marshal(note)
	return os.WriteFile(path, data, 0o644)
}

// MergeNoted returns the note of the merge in progress, and false when the
// merge is not one that Merge… started.
func MergeNoted(ctx context.Context, dir string) (MergeNote, bool) {
	note, ok := mergeNote(ctx, dir)
	return note, ok && note.From != ""
}

// mergeNote returns the note of the merge in progress, or an empty one and
// false when there is none.
//
// ponytail: a merge undone outside Revisions leaves its note, which the same
// merge started again outside Revisions would take for its own. Undoing and
// starting a merge here remove it.
func mergeNote(ctx context.Context, dir string) (MergeNote, bool) {
	var note MergeNote
	path, err := notePath(ctx, dir)
	if err != nil {
		return MergeNote{}, false
	}
	data, err := os.ReadFile(path)
	if err != nil || json.Unmarshal(data, &note) != nil {
		return MergeNote{}, false
	}
	head, _, _ := Resolve(ctx, dir, "HEAD")
	merging, inMerge, _ := Resolve(ctx, dir, "MERGE_HEAD")
	if !inMerge || note.Head != head || note.MergeHead != merging {
		return MergeNote{}, false
	}
	return note, true
}

// dropNote removes the note of a merge that is over.
func dropNote(ctx context.Context, dir string) {
	if path, err := notePath(ctx, dir); err == nil {
		os.Remove(path)
	}
}

// mergeFile merges by lines, as Git groups a conflict's lines, and then merges
// each conflict's lines again by words.
func mergeFile(ctx context.Context, path, base, ours, theirs string, labels Labels) (MergedFile, error) {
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
			p.Merged = conflictBlock(p.Yours, p.GitHub, labels)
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
//
// Taking off or adding a macro edits two places, its opening brace and its
// closing one. When only one of them overlaps an edit of the other side, the
// merge by words has a brace without its partner. The texts are then merged
// again with everything between two braces as part of one word.
// ponytail: braces are counted, not paired, and those in % comments count too,
// so two such edits in one passage that miss opposite braces go unnoticed.
// Pair the braces if that ever happens.
func mergeWords(ctx context.Context, side, base, ours, theirs string) (string, error) {
	merge := func(split func(string) []string) (string, error) {
		lines := func(s string) string {
			var b strings.Builder
			for _, w := range split(s) {
				b.WriteString(escape.Replace(w) + "\n")
			}
			return b.String()
		}
		out, err := mergeTexts(ctx, side, lines(ours), lines(base), lines(theirs))
		return unescape.Replace(strings.ReplaceAll(out, "\n", "")), err
	}
	merged, err := merge(words)
	open := openBraces(base)
	if err != nil || openBraces(ours) != open || openBraces(theirs) != open || openBraces(merged) == open {
		return merged, err
	}
	return merge(bracedWords)
}

func words(s string) []string { return token.FindAllString(s, -1) }

// bracedWords splits s as words does, but never between two braces.
func bracedWords(s string) []string {
	var out []string
	open := 0
	for _, w := range words(s) {
		if open > 0 {
			out[len(out)-1] += w
		} else {
			out = append(out, w)
		}
		open = max(0, open+openBraces(w))
	}
	return out
}

// openBraces is how many more braces s opens than it closes, leaving out \{
// and \}.
func openBraces(s string) int {
	n := 0
	for i := 0; i < len(s); i++ {
		switch s[i] {
		case '\\':
			i++
		case '{':
			n++
		case '}':
			n--
		}
	}
	return n
}

// conflictBlock is Git's conflict block for a passage both sides changed in
// the same words, with every marker on a line of its own.
func conflictBlock(yours, github string, labels Labels) string {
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
	return "<<<<<<< " + labels.Ours + eol + lines(yours) + "=======" + eol + lines(github) + ">>>>>>> " + labels.Theirs + eol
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
