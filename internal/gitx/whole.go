package gitx

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Side is one side's version of a whole file.
type Side struct {
	Deleted bool   `json:"deleted"`
	Blob    string `json:"blob"` // "" when deleted
	Size    int    `json:"size"`
	// Who last changed or deleted the file on this side, and when (ISO 8601).
	// Both are "" when no commit of this side names the path, as after the
	// other side renamed it.
	Author string `json:"author"`
	Date   string `json:"date"`
}

// WholeFile is a conflicted file that cannot be merged by words, so one side's
// version of it is chosen. See "Combining changes" in specs/git-workflow.md.
type WholeFile struct {
	Path   string `json:"path"`
	Kind   string `json:"kind"` // "figure", "text", or "other"
	Mine   Side   `json:"mine"`
	Theirs Side   `json:"theirs"`
	Chosen string `json:"chosen"` // "mine", "theirs", or "" before a choice
	// The file on disk is neither side's version, so something changed it
	// during the merge. Revisions never writes to it then.
	Changed bool `json:"changed"`
}

// ErrNotWhole reports a path that is not a whole file of the merge in
// progress, or a side that deleted it where its version is asked for.
var ErrNotWhole = errors.New("not a whole file of this merge")

// Figures are never merged by words or lines, whatever they hold: a blend of
// two is a figure that nobody made.
var figureExts = []string{".png", ".jpg", ".jpeg", ".gif", ".svg", ".pdf", ".eps", ".ps"}

func isFigure(name string) bool {
	return slices.Contains(figureExts, strings.ToLower(path.Ext(name)))
}

// stopOnFigures writes, into the folder scratch, an attributes file that has
// Git stop on a figure both sides changed, and returns the environment that has
// one command read it. It takes the place of the user's own global attributes,
// so it starts with those. The repository's .gitattributes still wins over it.
func stopOnFigures(ctx context.Context, dir, scratch string) ([]string, error) {
	own, err := git(ctx, dir, "config", "--type=path", "--get", "core.attributesFile")
	if err != nil && !exited(err, 1) { // 1 when it is not set
		return nil, err
	}
	// `git var GIT_ATTR_GLOBAL` names the default too, but only since Git 2.41.
	if own = strings.TrimSuffix(own, "\n"); own == "" {
		config := os.Getenv("XDG_CONFIG_HOME")
		if config == "" {
			home, _ := os.UserHomeDir()
			config = filepath.Join(home, ".config")
		}
		own = filepath.Join(config, "git", "attributes")
	}
	text, err := os.ReadFile(own)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	text = append(text, '\n')
	for _, ext := range figureExts {
		text = append(text, '*', '.')
		for _, c := range ext[1:] { // in either case, wherever Git heeds it
			text = fmt.Appendf(text, "[%c%c]", c, unicode.ToUpper(c))
		}
		text = append(text, " -merge\n"...)
	}
	file := filepath.Join(scratch, "attributes")
	if err := os.WriteFile(file, text, 0o600); err != nil {
		return nil, err
	}
	return []string{"GIT_CONFIG_COUNT=1", "GIT_CONFIG_KEY_0=core.attributesFile", "GIT_CONFIG_VALUE_0=" + file}, nil
}

// Larger text is not offered for reading in a card.
const maxTextSize = 2 << 20

// The index stages of the two sides, by the names the contract gives them.
var stages = map[string]int{"mine": 2, "theirs": 3}

// versions reads the path's three versions, "" for one it lacks.
func (u *unmerged) versions(ctx context.Context, dir string) (v [4]string, err error) {
	for i := 1; i <= 3 && err == nil; i++ {
		if u.blobs[i] != "" {
			v[i], err = git(ctx, dir, "cat-file", "blob", u.blobs[i])
		}
	}
	return v, err
}

// whole reports whether the path is settled by choosing a side: one side
// deleted it, or its versions cannot be merged by words. Where both sides
// renamed one file differently, Git keeps both, and nothing is to be chosen.
func (u *unmerged) whole(ctx context.Context, dir string) (bool, error) {
	if !u.bothSides() {
		return u.blobs[1] != "" && (u.blobs[2] != "" || u.blobs[3] != ""), nil
	}
	if isFigure(u.path) {
		return true, nil
	}
	v, err := u.versions(ctx, dir)
	return err == nil && !areText(v), err
}

// areText reports whether every version is UTF-8 without a NUL byte.
func areText(versions [4]string) bool {
	for _, v := range versions {
		if !utf8.ValidString(v) || strings.Contains(v, "\x00") {
			return false
		}
	}
	return true
}

// wholeFiles lists the whole files of the merge in progress, by path in order.
//
// ponytail: only regular files are listed, so a conflicted symbolic link or
// submodule keeps the collaborator's version without a word. Give them cards
// if a manuscript ever holds one that two people change.
func wholeFiles(ctx context.Context, dir string) ([]*unmerged, error) {
	out, err := git(ctx, dir, "ls-files", "-u", "-z")
	if err != nil {
		return nil, err
	}
	var files []*unmerged
	for _, u := range unmergedPaths(strings.Split(out, "\x00")) {
		whole, err := u.whole(ctx, dir)
		if err != nil {
			return nil, err
		}
		if whole {
			files = append(files, u)
		}
	}
	return files, nil
}

// changed reports whether the file on disk is neither side's version, as it
// is stored or as Git would store it. An absent file holds nothing to keep.
func (u *unmerged) changed(ctx context.Context, dir string) (bool, error) {
	info, err := os.Lstat(filepath.Join(dir, filepath.FromSlash(u.path)))
	switch {
	case err != nil:
		return false, nil
	case !info.Mode().IsRegular():
		return true, nil
	}
	for _, filters := range []string{"--no-filters", "--path=" + u.path} {
		blob, err := git(ctx, dir, "hash-object", filters, "--", u.path)
		if err != nil {
			return false, err
		}
		if blob = strings.TrimSpace(blob); blob == u.blobs[2] || blob == u.blobs[3] {
			return false, nil
		}
	}
	return true, nil
}

// Whole describes the whole files of the merge in progress, by path in order.
func Whole(ctx context.Context, dir string) ([]WholeFile, error) {
	unmerged, err := wholeFiles(ctx, dir)
	if err != nil {
		return nil, err
	}
	note, _ := mergeNote(ctx, dir)
	files := []WholeFile{}
	for _, u := range unmerged {
		f := WholeFile{Path: u.path, Kind: "text", Chosen: note.Choices[u.path]}
		if f.Changed, err = u.changed(ctx, dir); err != nil {
			return nil, err
		}
		v, err := u.versions(ctx, dir)
		if err != nil {
			return nil, err
		}
		for _, s := range []struct {
			side        *Side
			stage       int
			head, other string
		}{{&f.Mine, 2, "HEAD", "MERGE_HEAD"}, {&f.Theirs, 3, "MERGE_HEAD", "HEAD"}} {
			*s.side = Side{Deleted: u.blobs[s.stage] == "", Blob: u.blobs[s.stage], Size: len(v[s.stage])}
			last, err := git(ctx, dir, "--literal-pathspecs", "log", "-1", "--format=%an%x00%aI", s.head, "--not", s.other, "--", u.path)
			if err != nil {
				return nil, err
			}
			s.side.Author, s.side.Date, _ = strings.Cut(strings.TrimSpace(last), "\x00")
			if strings.Contains(v[s.stage], "\x00") || len(v[s.stage]) > maxTextSize {
				f.Kind = "other"
			}
		}
		if isFigure(u.path) {
			f.Kind = "figure"
		}
		files = append(files, f)
	}
	return files, nil
}

// wholeFile finds one whole file of the merge in progress, or ErrNotWhole.
func wholeFile(ctx context.Context, dir, path string) (*unmerged, error) {
	files, err := wholeFiles(ctx, dir)
	if err != nil {
		return nil, err
	}
	for _, u := range files {
		if u.path == path {
			return u, nil
		}
	}
	return nil, ErrNotWhole
}

// WholeVersion returns the bytes of a side's version, "mine" or "theirs", of a
// whole file, from Git's objects.
func WholeVersion(ctx context.Context, dir, path, version string) (string, error) {
	u, err := wholeFile(ctx, dir, path)
	if err != nil {
		return "", err
	}
	blob := u.blobs[stages[version]]
	if blob == "" {
		return "", ErrNotWhole
	}
	return git(ctx, dir, "cat-file", "blob", blob)
}

// Choose settles a whole file with a side's version, "mine" or "theirs", for
// the merge commit, and puts that version on disk, or removes the file when
// that side deleted it. A file changed during the merge is left as it is. Run
// it while saves wait.
func Choose(ctx context.Context, dir, path, version string) error {
	u, err := wholeFile(ctx, dir, path)
	if err != nil {
		return err
	}
	changed, err := u.changed(ctx, dir)
	switch {
	case err != nil:
		return err
	case changed:
	case u.blobs[stages[version]] == "":
		// Through a root, so no link in the path leads out of the copy.
		root, err := os.OpenRoot(dir)
		if err != nil {
			return err
		}
		defer root.Close()
		if err := root.Remove(filepath.FromSlash(path)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	default:
		side := map[string]string{"mine": "--ours", "theirs": "--theirs"}[version]
		if _, err := git(ctx, dir, "--literal-pathspecs", "checkout", side, "--", path); err != nil {
			return err
		}
	}
	note, _ := mergeNote(ctx, dir)
	if note.Choices == nil {
		note.Choices = map[string]string{}
	}
	note.Choices[path] = version
	return NoteMerge(ctx, dir, note)
}

// stageChoices returns the Git commands that put the chosen version of each
// whole file in the index exactly as its side stored it. Run them after
// staging the files on disk: Git may convert those on the way in, and a file
// changed during the merge is not the version chosen. Ask before staging,
// which drops the stages.
func stageChoices(ctx context.Context, dir string) ([][]string, error) {
	files, err := wholeFiles(ctx, dir)
	if err != nil || len(files) == 0 {
		return nil, err
	}
	note, _ := mergeNote(ctx, dir)
	var commands [][]string
	for _, u := range files {
		stage := stages[note.Choices[u.path]]
		switch {
		case stage == 0:
		case u.blobs[stage] == "":
			commands = append(commands, []string{"update-index", "--force-remove", "--", u.path})
		default:
			commands = append(commands, []string{"update-index", "--add", "--cacheinfo", u.modes[stage] + "," + u.blobs[stage] + "," + u.path})
		}
	}
	return commands, nil
}

// changedWhole lists the whole files changed on disk during the merge.
func changedWhole(ctx context.Context, dir string) ([]string, error) {
	files, err := wholeFiles(ctx, dir)
	if err != nil {
		return nil, err
	}
	var paths []string
	for _, u := range files {
		changed, err := u.changed(ctx, dir)
		if err != nil {
			return nil, err
		}
		if changed {
			paths = append(paths, u.path)
		}
	}
	return paths, nil
}
