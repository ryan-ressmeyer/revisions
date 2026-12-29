package server

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/ryan-ressmeyer/revisions/internal/gitx"
	"github.com/ryan-ressmeyer/revisions/internal/host"
	"github.com/ryan-ressmeyer/revisions/internal/workspace"
)

// gitDeps holds what these routes need. Add fields here and set them at the top
// of registerGit; no other file has to change.
type gitDeps struct {
	// mu serializes every request that changes a clone, so two of them never
	// race for Git's index lock.
	//
	// ponytail: one lock for all clones. Make it per repository if two
	// manuscripts are ever worked on at once and one blocks the other.
	mu sync.Mutex
	// worktree orders saves around the Git operations that change the working
	// copy or HEAD. A save holds it for reading; such an operation holds it,
	// through holdSaves, for its uncommitted-changes check and the change.
	// Fetches, pushes, and calls to GitHub stay outside it, so a save never
	// waits on the network. Take mu first.
	worktree sync.RWMutex

	permMu sync.Mutex
	perms  map[workspace.RepoID]pushPermission

	// reveal opens a folder in the file manager. Tests replace it.
	reveal func(dir string) error
}

// pushPermission is a remembered answer to "may this token push here?".
type pushPermission struct {
	push  bool
	token string
	at    time.Time
	err   error
	epoch uint64
}

// The status is polled every 2 s; the host is asked at most this often.
const permissionTTL = 30 * time.Second

// gitHandler is a route on one clone.
type gitHandler func(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string)

// registerGit registers R/git/*, R/pulls, R/reveal, and R/remove/*.
func (s *Server) registerGit(mux *http.ServeMux) {
	s.git.perms = map[workspace.RepoID]pushPermission{}
	s.git.reveal = Open

	const R = "/api/repos/{host}/{owner}/{name}"
	// read routes leave the clone as it is; change routes take the lock.
	read := func(h gitHandler) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if id, dir, ok := s.repo(w, r); ok {
				h(w, r, id, dir)
			}
		}
	}
	change := func(h gitHandler) http.HandlerFunc {
		return read(func(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
			s.git.mu.Lock()
			defer s.git.mu.Unlock()
			h(w, r, id, dir)
		})
	}
	// remote routes reach origin or GitHub, which a local-only project never does.
	remote := func(h gitHandler) gitHandler {
		return func(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
			if id.Local() {
				writeError(w, http.StatusConflict, "local_only", "Revisions doesn't send or receive changes for this project. Push and pull with Git.")
				return
			}
			h(w, r, id, dir)
		}
	}
	mux.HandleFunc("GET "+R+"/git/status", read(s.writeStatus))
	mux.HandleFunc("GET "+R+"/git/diff", read(s.gitDiff))
	mux.HandleFunc("GET "+R+"/git/log", read(s.gitLog))
	mux.HandleFunc("GET "+R+"/git/commits/{sha}", read(s.gitShow))
	mux.HandleFunc("POST "+R+"/git/commit", change(s.gitCommit))
	mux.HandleFunc("POST "+R+"/git/fetch", change(remote(s.gitFetch)))
	mux.HandleFunc("POST "+R+"/git/pull", change(remote(s.gitPull)))
	mux.HandleFunc("POST "+R+"/git/merge/abort", change(s.gitMergeAbort))
	mux.HandleFunc("GET "+R+"/git/merge", read(s.gitMergeInfo))
	mux.HandleFunc("GET "+R+"/git/merge/file", read(s.gitMergeFile))
	mux.HandleFunc("POST "+R+"/git/merge/choose", change(s.gitMergeChoose))
	mux.HandleFunc("GET "+R+"/git/merge/preview", read(s.gitMergePreview))
	mux.HandleFunc("POST "+R+"/git/merge", change(s.gitMergeBranch))
	mux.HandleFunc("POST "+R+"/git/merge/use-github", change(remote(s.gitUseGitHub)))
	mux.HandleFunc("POST "+R+"/git/push", change(remote(s.gitPush)))
	mux.HandleFunc("GET "+R+"/git/force-push/preview", change(remote(s.gitForcePreview))) // it fetches
	mux.HandleFunc("POST "+R+"/git/force-push", change(remote(s.gitForcePush)))
	mux.HandleFunc("POST "+R+"/git/branches", change(s.gitBranch))
	mux.HandleFunc("POST "+R+"/git/checkout", change(s.gitCheckout))
	mux.HandleFunc("GET "+R+"/git/discard/preview", read(s.gitDiscardPreview))
	mux.HandleFunc("POST "+R+"/git/discard", change(s.gitDiscard))
	mux.HandleFunc("GET "+R+"/git/branches/delete/preview", read(s.gitDeletePreview))
	mux.HandleFunc("POST "+R+"/git/branches/delete", change(s.gitDeleteBranch))
	mux.HandleFunc("POST "+R+"/pulls", change(remote(s.createPull)))
	mux.HandleFunc("POST "+R+"/reveal", read(s.revealFolder))
	mux.HandleFunc("GET "+R+"/remove/preview", read(s.removePreview))
	mux.HandleFunc("POST "+R+"/remove", change(s.removeRepo))
}

// canPush reports whether the signed-in account may push to the repository.
// The answer is remembered for permissionTTL unless fresh is set. An error is
// remembered as "no", so a status poll does not retry a failing lookup.
func (s *Server) canPush(ctx context.Context, id workspace.RepoID, token string, fresh bool) (bool, error) {
	g := &s.git
	g.permMu.Lock()
	defer g.permMu.Unlock()
	if p, ok := g.perms[id]; ok && !fresh && p.token == token && p.epoch == s.auth.epoch.Load() && time.Since(p.at) < permissionTTL {
		return p.push, p.err
	}
	epoch := s.auth.epoch.Load()
	info, err := s.auth.host.Repository(ctx, token, host.Repo{Owner: id.Owner, Name: id.Name})
	err = s.hostFailure(ctx, token, err)
	g.perms[id] = pushPermission{push: info.Push && err == nil, token: token, at: time.Now(), err: err, epoch: epoch}
	return info.Push && err == nil, err
}

// requireToken returns the GitHub token, or answers 401 auth_required.
func (s *Server) requireToken(w http.ResponseWriter, r *http.Request) (string, bool) {
	token, err := s.hostToken(r.Context())
	if err != nil {
		hostFailed(w, err)
	}
	return token, err == nil
}

// commitIdentity is who commits when Git has no identity configured: the
// GitHub account, at its no-reply address.
func (s *Server) commitIdentity(ctx context.Context) gitx.Identity {
	token, err := s.hostToken(ctx)
	if err != nil {
		return gitx.Identity{}
	}
	user, err := s.hostUser(ctx, token)
	if err != nil {
		s.hostFailure(ctx, token, err)
		return gitx.Identity{}
	}
	name := user.Name
	if name == "" {
		name = user.Login
	}
	return gitx.Identity{Name: name, Email: s.auth.host.CommitEmail(user)}
}

// identity is the fallback for who commits, as commitIdentity gives it. It may
// ask GitHub, so call it before saves wait. A local-only project has no GitHub
// account to stand in for Git's own identity, so there it answers 409
// no_identity when Git has none.
func (s *Server) identity(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) (gitx.Identity, bool) {
	if !id.Local() {
		return s.commitIdentity(r.Context()), true
	}
	name, _ := gitx.Run(r.Context(), dir, "config", "--get", "user.name")
	email, _ := gitx.Run(r.Context(), dir, "config", "--get", "user.email")
	if strings.TrimSpace(name) == "" || strings.TrimSpace(email) == "" {
		writeError(w, http.StatusConflict, "no_identity", `Git doesn't know who you are, so nothing was committed. In a terminal, run git config --global user.name "Your Name" and git config --global user.email you@example.com, then commit again.`)
		return gitx.Identity{}, false
	}
	return gitx.Identity{}, true
}

// holdSaves runs step while saves wait. step is a Git operation's check for
// uncommitted changes and the change itself; nothing in it may reach the
// network. It reports what step returns: true when the change was made.
func (s *Server) holdSaves(step func() bool) bool {
	s.git.worktree.Lock()
	defer s.git.worktree.Unlock()
	return step()
}

// status reads the clone's status, or answers with the failure.
func status(w http.ResponseWriter, r *http.Request, dir string) (gitx.Status, bool) {
	st, err := gitx.GetStatus(r.Context(), dir)
	if err != nil {
		gitFailed(w, err)
	}
	return st, err == nil
}

// onBranch is status for routes that need a branch: a detached HEAD is
// answered 409 detached.
func onBranch(w http.ResponseWriter, r *http.Request, dir string) (gitx.Status, bool) {
	st, ok := status(w, r, dir)
	if ok && st.Branch == "" {
		writeError(w, http.StatusConflict, "detached", "No branch is checked out. Create a branch first.")
		return st, false
	}
	return st, ok
}

// notMerging answers 409 merging during an unfinished merge. The branch is then
// still where it was before Get latest, so sending it would be rejected and
// force-sending it would erase the commits the merge is taking in.
func notMerging(w http.ResponseWriter, st gitx.Status) bool {
	if st.Merging {
		writeError(w, http.StatusConflict, "merging", "A merge is not finished. Commit it or undo it before sending.")
	}
	return !st.Merging
}

func dirty(w http.ResponseWriter, st gitx.Status, message string) {
	writeError(w, http.StatusConflict, "dirty", message, map[string]any{"files": st.Files})
}

func badRequest(w http.ResponseWriter, message string) {
	writeError(w, http.StatusBadRequest, "bad_request", message)
}

type statusResponse struct {
	Branch       *string           `json:"branch"`       // null on a detached HEAD
	Head         string            `json:"head"`         // "" before the first commit
	Upstream     *string           `json:"upstream"`     // null when the branch has none
	UpstreamGone bool              `json:"upstreamGone"` // the upstream was removed on GitHub
	Ahead        int               `json:"ahead"`
	Behind       int               `json:"behind"`
	Unsent       int               `json:"unsent"` // commits GitHub keeps nowhere; 0 on a detached HEAD
	Files        []gitx.FileStatus `json:"files"`
	Merging      bool              `json:"merging"`
	Conflicts    []string          `json:"conflicts"`
	Permissions  struct {
		Push bool `json:"push"`
	} `json:"permissions"`
	Snapshot      *snapshot        `json:"snapshot"` // null on a branch
	Finished      []finishedBranch `json:"finished"`
	DefaultBranch *string          `json:"defaultBranch"` // origin/HEAD; null when unknown
	AuthError     *authProblem     `json:"authError,omitempty"`
}

// finishedBranch is a local branch whose GitHub branch was removed and whose
// commits GitHub keeps.
type finishedBranch struct {
	Name        string `json:"name"`
	Pull        int    `json:"pull"`        // a pull request holding its tip, or 0
	Fingerprint string `json:"fingerprint"` // that of its deletion preview
}

// snapshot is the version a detached HEAD shows, and where "back" goes.
type snapshot struct {
	Subject  string  `json:"subject"`
	Date     string  `json:"date"`
	ReturnTo *string `json:"returnTo"` // null when there is no branch to go back to
}

// writeStatus answers GET R/git/status, and every route that changes the
// clone answers with it too.
func (s *Server) writeStatus(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	st, ok := status(w, r, dir)
	if !ok {
		return
	}
	body := statusResponse{
		Branch: branchOrNull(st.Branch), Head: st.Head, Upstream: branchOrNull(st.Upstream), UpstreamGone: st.UpstreamGone,
		Ahead: st.Ahead, Behind: st.Behind, Files: st.Files, Merging: st.Merging, Conflicts: st.Conflicts,
	}
	var err error
	if body.Unsent, err = gitx.Unsent(r.Context(), dir, st.Branch, st.Head); err != nil {
		gitFailed(w, err)
		return
	}
	if st.Branch == "" && st.Head != "" {
		c, err := gitx.HeadCommit(r.Context(), dir)
		if err != nil {
			gitFailed(w, err)
			return
		}
		body.Snapshot = &snapshot{Subject: c.Subject, Date: c.Date, ReturnTo: branchOrNull(gitx.ReturnBranch(r.Context(), dir))}
	}
	body.Finished = []finishedBranch{}
	body.DefaultBranch = branchOrNull(gitx.DefaultBranch(r.Context(), dir))
	if id.Local() {
		// Nothing is removed or pushed from here, so GitHub is not asked.
		writeJSON(w, http.StatusOK, body)
		return
	}
	skip := ""
	if st.Dirty() {
		skip = st.Branch
	}
	finished, err := gitx.FinishedBranches(r.Context(), dir, skip)
	if err != nil {
		gitFailed(w, err)
		return
	}
	for _, f := range finished {
		// Every commit of a finished branch is kept on GitHub, so its
		// deletion preview lists none.
		body.Finished = append(body.Finished, finishedBranch{Name: f.Name, Pull: f.Pull, Fingerprint: deletionFingerprint(f.Head, nil)})
	}
	// Signed out or offline, pushing is not on offer.
	token, err := s.hostToken(r.Context())
	if err == nil {
		body.Permissions.Push, err = s.canPush(r.Context(), id, token, false)
	}
	body.AuthError = problemFor(err)
	writeJSON(w, http.StatusOK, body)
}

func (s *Server) gitDiff(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	path := r.URL.Query().Get("path")
	if path != "" && !filepath.IsLocal(filepath.FromSlash(path)) {
		writeError(w, http.StatusBadRequest, "bad_path", "That path is not inside the repository.")
		return
	}
	diff, err := gitx.Diff(r.Context(), dir, path)
	if err != nil {
		gitFailed(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"diff": diff})
}

func (s *Server) gitLog(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	limit, err := strconv.Atoi(r.URL.Query().Get("limit"))
	if err != nil || limit < 1 {
		limit = 200
	}
	commits, err := gitx.Log(r.Context(), dir, min(limit, 2000))
	if err != nil {
		gitFailed(w, err)
		return
	}
	// The graph is still worth showing signed out or offline, without pull
	// requests. A local-only project has none to show.
	pulls := []host.PullRequest{}
	var authErr error
	if !id.Local() {
		var token string
		if token, authErr = s.hostToken(r.Context()); authErr == nil {
			list, err := s.auth.host.PullRequests(r.Context(), token, host.Repo{Owner: id.Owner, Name: id.Name})
			authErr = s.hostFailure(r.Context(), token, err)
			if authErr == nil {
				pulls = list
			}
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"commits": commits, "pulls": pulls, "authError": problemFor(authErr)})
}

var (
	shaPattern   = regexp.MustCompile(`^[0-9a-f]{4,64}$`)
	leasePattern = regexp.MustCompile(`^([0-9a-f]{40,64})?$`)
)

func (s *Server) gitShow(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	var detail gitx.CommitDetail
	found := shaPattern.MatchString(r.PathValue("sha"))
	if found {
		var err error
		if detail, found, err = gitx.Show(r.Context(), dir, r.PathValue("sha")); err != nil {
			gitFailed(w, err)
			return
		}
	}
	if !found {
		writeError(w, http.StatusNotFound, "not_found", "This copy of the repository has no such commit.")
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

func (s *Server) gitCommit(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	var body struct {
		Message string `json:"message"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if strings.TrimSpace(body.Message) == "" {
		badRequest(w, "Describe the change in a commit message.")
		return
	}
	who, ok := s.identity(w, r, id, dir)
	if ok && s.holdSaves(func() bool {
		st, ok := onBranch(w, r, dir)
		switch {
		case !ok:
		case len(st.Conflicts) > 0:
			writeError(w, http.StatusConflict, "conflicts",
				"Some files still need a choice. Make it in Combine changes, or, in a text file, edit out the conflict markers (<<<<<<< and >>>>>>>), then commit.",
				map[string]any{"files": st.Conflicts})
		case !st.Dirty():
			writeError(w, http.StatusConflict, "nothing_to_commit", "There are no changes to commit.")
		default:
			err := gitx.Commit(r.Context(), dir, body.Message, who)
			if err != nil {
				gitFailed(w, err)
			}
			return err == nil
		}
		return false
	}) {
		s.writeStatus(w, r, id, dir)
	}
}

func (s *Server) gitFetch(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	token, ok := s.requireToken(w, r)
	if !ok {
		return
	}
	if err := gitx.Fetch(r.Context(), dir, s.gitAuth(token)); err != nil {
		s.fetchFailed(w, r, token, err)
		return
	}
	s.writeStatus(w, r, id, dir)
}

func (s *Server) gitPull(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	token, ok := s.requireToken(w, r)
	if !ok {
		return
	}
	if _, ok := onBranch(w, r, dir); !ok {
		return
	}
	// Fetch first: other branches update even when this one has nothing to
	// get, and the fetch is what notices a branch removed on GitHub.
	ctx := r.Context()
	if err := gitx.Fetch(ctx, dir, s.gitAuth(token)); err != nil {
		s.fetchFailed(w, r, token, err)
		return
	}
	who := s.commitIdentity(ctx)
	if s.holdSaves(func() bool {
		st, ok := onBranch(w, r, dir)
		switch {
		case !ok:
			return false
		case st.UpstreamGone:
			writeError(w, http.StatusConflict, "upstream_gone", "This branch was removed from GitHub, probably because its pull request was closed or merged. Your copy still has it. Switch to another branch, or Send to put it back on GitHub.")
			return false
		case st.Upstream == "":
			writeError(w, http.StatusConflict, "no_upstream", "This branch is not on GitHub yet, so there is nothing to pull.")
			return false
		case st.Dirty():
			// Stricter than Git, which merges when the incoming commits touch other files.
			dirty(w, st, "You have changes that are not committed. Commit or discard them, then get the latest again.")
			return false
		}
		err := gitx.Merge(ctx, dir, "@{upstream}", "", who)
		if err == nil {
			// Where Git stopped on a conflict, edits to different words
			// combine; the merge still waits for the commit.
			err = gitx.CombineWords(ctx, dir, gitx.GetLatest)
		}
		if err != nil {
			gitFailed(w, err)
		}
		return err == nil
	}) {
		s.writeStatus(w, r, id, dir)
	}
}

func (s *Server) gitMergeAbort(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	if s.holdSaves(func() bool {
		st, ok := status(w, r, dir)
		switch {
		case !ok:
			return false
		case !st.Merging:
			writeError(w, http.StatusConflict, "not_merging", "No merge is in progress.")
			return false
		}
		err := gitx.MergeAbort(r.Context(), dir)
		if err != nil {
			gitFailed(w, err)
		}
		return err == nil
	}) {
		s.writeStatus(w, r, id, dir)
	}
}

// branchTaken reports whether a branch name exists here or on GitHub, as of the
// last fetch.
func branchTaken(ctx context.Context, dir, name string) bool {
	_, local, _ := gitx.Resolve(ctx, dir, "refs/heads/"+name)
	_, remote, _ := gitx.Resolve(ctx, dir, "refs/remotes/origin/"+name)
	return local || remote
}

// setAsideName suggests a branch for the collaborator's commits:
// my-changes-<today>, with -2, -3, and so on when that is taken.
func setAsideName(ctx context.Context, dir string) string {
	base := "my-changes-" + time.Now().Format("2006-01-02")
	name := base
	for n := 2; branchTaken(ctx, dir, name); n++ {
		name = base + "-" + strconv.Itoa(n)
	}
	return name
}

// gitMergeInfo answers GET R/git/merge: what the merge in progress needs.
func (s *Server) gitMergeInfo(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	ctx := r.Context()
	if _, merging, _ := gitx.Resolve(ctx, dir, "MERGE_HEAD"); !merging {
		writeError(w, http.StatusConflict, "not_merging", "No merge is in progress.")
		return
	}
	out, err := gitx.Run(ctx, dir, "log", "--format=%an", "HEAD..MERGE_HEAD")
	if err != nil {
		gitFailed(w, err)
		return
	}
	authors := []string{}
	for name := range strings.Lines(out) {
		if name = strings.TrimSpace(name); !slices.Contains(authors, name) {
			authors = append(authors, name)
		}
	}
	// The word merge again, from the stages, which stay until the commit, with
	// the sides named as they were.
	labels, branchMerge := gitx.GetLatest, map[string]string(nil)
	if note, ok := gitx.MergeNoted(ctx, dir); ok {
		labels = gitx.Labels{Ours: note.Into, Theirs: note.From}
		branchMerge = map[string]string{"from": note.From, "into": note.Into, "message": note.Message}
	}
	files, _, err := gitx.WordMerge(ctx, dir, labels)
	if err != nil {
		gitFailed(w, err)
		return
	}
	whole, err := gitx.Whole(ctx, dir)
	if err != nil {
		gitFailed(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"authors": authors, "suggestedBranch": setAsideName(ctx, dir), "files": files, "whole": whole, "branchMerge": branchMerge})
}

// wholeFailed answers a failure of a request that names a side's version of a
// whole file, or returns false when there is none.
func wholeFailed(w http.ResponseWriter, err error) bool {
	switch {
	case errors.Is(err, gitx.ErrNotWhole):
		writeError(w, http.StatusNotFound, "not_found", "This merge has no such version of that file to choose.")
	case err != nil:
		gitFailed(w, err)
	}
	return err != nil
}

// wholeRequest refuses a request for a version of a whole file outside a
// merge, and one that names neither side.
func wholeRequest(w http.ResponseWriter, r *http.Request, dir, version string) bool {
	_, merging, _ := gitx.Resolve(r.Context(), dir, "MERGE_HEAD")
	switch {
	case !merging:
		writeError(w, http.StatusConflict, "not_merging", "No merge is in progress.")
	case version != "mine" && version != "theirs":
		badRequest(w, `The version is "mine" or "theirs".`)
	default:
		return true
	}
	return false
}

// gitMergeFile answers GET R/git/merge/file: the bytes of one side's version
// of a whole file. path only picks among the merge's whole files, and the
// bytes come from Git's objects, so it reaches no other file.
func (s *Server) gitMergeFile(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	path, version := r.URL.Query().Get("path"), r.URL.Query().Get("version")
	if !wholeRequest(w, r, dir, version) {
		return
	}
	data, err := gitx.WholeVersion(r.Context(), dir, path, version)
	if !wholeFailed(w, err) {
		serveBytes(w, r, path, []byte(data), workspace.Hash([]byte(data)))
	}
}

// gitMergeChoose answers POST R/git/merge/choose.
func (s *Server) gitMergeChoose(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	var body struct {
		Path    string `json:"path"`
		Version string `json:"version"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if s.holdSaves(func() bool {
		return wholeRequest(w, r, dir, body.Version) && !wholeFailed(w, gitx.Choose(r.Context(), dir, body.Path, body.Version))
	}) {
		s.writeStatus(w, r, id, dir)
	}
}

// fromGetLatest returns the commit of the current branch's GitHub branch while
// the merge in progress is one Get latest started: of that branch, as of the
// last fetch or an earlier one, and not one Merge… started.
func fromGetLatest(ctx context.Context, dir string) (string, bool) {
	if _, fromMerge := gitx.MergeNoted(ctx, dir); fromMerge {
		return "", false
	}
	merging, inMerge, _ := gitx.Resolve(ctx, dir, "MERGE_HEAD")
	upstream, tracked, _ := gitx.Resolve(ctx, dir, "@{upstream}")
	if !inMerge || !tracked {
		return "", false
	}
	yes, _ := gitx.IsAncestor(ctx, dir, merging, upstream)
	return upstream, yes
}

// gitUseGitHub takes GitHub's version in place of the merge from Get latest:
// it undoes the merge, keeps the collaborator's commits on the new branch
// body.Branch, and moves the current branch and its files to its GitHub
// branch. It sends nothing. Every refusal comes before the first step; a later
// failure names the steps done.
func (s *Server) gitUseGitHub(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	var body struct {
		Branch string `json:"branch"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	ctx := r.Context()
	steps, done := httptest.NewRecorder(), []string{}
	defer func() { answerSteps(w, steps, done) }()
	if !s.holdSaves(func() bool {
		st, ok := onBranch(steps, r, dir)
		if !ok {
			return false
		}
		upstream, ok := fromGetLatest(ctx, dir)
		switch {
		case !ok:
			writeError(steps, http.StatusConflict, "not_merging", "No merge from Get latest is in progress.")
			return false
		case gitx.CheckBranchName(ctx, dir, body.Branch) != nil:
			writeError(steps, http.StatusBadRequest, "bad_branch", "That is not a valid branch name. Use letters, digits, hyphens, and slashes.")
			return false
		case branchTaken(ctx, dir, body.Branch):
			writeError(steps, http.StatusConflict, "branch_exists", "A branch with that name already exists here or on GitHub. Choose another name.")
			return false
		}
		lost, err := gitx.ChangesOutsideMerge(ctx, dir, st.Head, upstream)
		switch {
		case err != nil:
			gitFailed(steps, err)
			return false
		case len(lost) > 0:
			writeError(steps, http.StatusConflict, "dirty", "Using GitHub's version would lose these files, which are not part of the merge, so nothing was done. Move them out of the folder, or undo the merge and commit them first.", map[string]any{"files": lost})
			return false
		}
		if err := gitx.MergeAbort(ctx, dir); err != nil {
			gitFailed(steps, err)
			return false
		}
		done = append(done, "undone")
		// Only while no such branch exists.
		if err := gitx.MoveBranch(ctx, dir, body.Branch, st.Head, strings.Repeat("0", len(st.Head))); err != nil {
			gitFailed(steps, err)
			return false
		}
		done = append(done, "branch")
		if err := gitx.UpdateFiles(ctx, dir, st.Head, upstream); err != nil {
			gitFailed(steps, err)
			return false
		}
		done = append(done, "files")
		// Only while the branch is still where the merge began.
		if err := gitx.MoveBranch(ctx, dir, st.Branch, upstream, st.Head); err != nil {
			if now, _, _ := gitx.Resolve(ctx, dir, "refs/heads/"+st.Branch); now != st.Head {
				writeError(steps, http.StatusConflict, "branch_moved", "Branch "+st.Branch+" changed meanwhile, so it was left as it is.")
			} else {
				gitFailed(steps, err)
			}
			return false
		}
		return true
	}) {
		return
	}
	s.writeStatus(steps, r, id, dir)
}

// mergeSides are the branches of a merge between branches, as they are now.
type mergeSides struct {
	source, target         string
	sourceHead, targetHead string
	targetHere             bool // the target is a branch on this computer, not only on GitHub
}

func (m mergeSides) fingerprint() string {
	summary, _ := json.Marshal([]string{m.targetHead, m.sourceHead})
	return workspace.Hash(summary)
}

// sidesOf names the merge of branch into the current branch (direction
// "into") or of the current branch into branch ("from"), or answers with why
// it cannot. branch is the local branch of that name, else origin's. A commit
// on branch, only "into", stops the merge there; the source keeps branch's
// name.
func sidesOf(w http.ResponseWriter, r *http.Request, dir string, st gitx.Status, branch, direction, commit string) (mergeSides, bool) {
	ctx := r.Context()
	switch {
	case direction != "into" && direction != "from":
		badRequest(w, `The direction is "into" or "from".`)
		return mergeSides{}, false
	case commit != "" && direction != "into":
		badRequest(w, "Only a merge into the current branch can stop at an earlier commit.")
		return mergeSides{}, false
	case gitx.CheckBranchName(ctx, dir, branch) != nil:
		writeError(w, http.StatusBadRequest, "bad_branch", "That is not a valid branch name.")
		return mergeSides{}, false
	case branch == st.Branch:
		badRequest(w, "Pick a branch other than the one you are on.")
		return mergeSides{}, false
	}
	head, here, err := gitx.Resolve(ctx, dir, "refs/heads/"+branch)
	found := here
	if err == nil && !here {
		head, found, err = gitx.Resolve(ctx, dir, "refs/remotes/origin/"+branch)
	}
	switch {
	case err != nil:
		gitFailed(w, err)
		return mergeSides{}, false
	case !found:
		writeError(w, http.StatusNotFound, "not_found", "There is no branch with that name.")
		return mergeSides{}, false
	case direction == "from":
		return mergeSides{source: st.Branch, target: branch, sourceHead: st.Head, targetHead: head, targetHere: here}, true
	}
	if commit != "" {
		sha, found, err := gitx.Resolve(ctx, dir, commit+"^{commit}")
		on := false
		if found {
			on, err = gitx.IsAncestor(ctx, dir, sha, head)
		}
		switch {
		case err != nil:
			gitFailed(w, err)
			return mergeSides{}, false
		case !on:
			writeError(w, http.StatusBadRequest, "bad_commit", "That commit is not on "+branch+".")
			return mergeSides{}, false
		}
		head = sha
	}
	return mergeSides{source: branch, target: st.Branch, sourceHead: head, targetHead: st.Head, targetHere: true}, true
}

type mergePreview struct {
	Source     string `json:"source"`
	Target     string `json:"target"`
	SourceHead string `json:"sourceHead"`
	TargetHead string `json:"targetHead"`
	Outcome    string `json:"outcome"` // nothing, forward, or merge
	Commits    int    `json:"commits"` // on the source and not on the target
	// Commits that the target's GitHub branch has and the target lacks.
	Behind      int                `json:"behind"`
	Files       []gitx.PreviewFile `json:"files"`
	Fingerprint string             `json:"fingerprint"` // what POST R/git/merge must name
}

// gitMergePreview answers GET R/git/merge/preview: what Merge… would do, from
// Git's objects alone.
func (s *Server) gitMergePreview(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	st, ok := onBranch(w, r, dir)
	if !ok {
		return
	}
	q := r.URL.Query()
	m, ok := sidesOf(w, r, dir, st, q.Get("branch"), q.Get("direction"), q.Get("commit"))
	if !ok {
		return
	}
	ctx := r.Context()
	p := mergePreview{Source: m.source, Target: m.target, SourceHead: m.sourceHead, TargetHead: m.targetHead,
		Outcome: "nothing", Files: []gitx.PreviewFile{}, Fingerprint: m.fingerprint()}
	count := func(revs ...string) (int, error) {
		out, err := gitx.Run(ctx, dir, append([]string{"rev-list", "--count"}, revs...)...)
		n, _ := strconv.Atoi(strings.TrimSpace(out))
		return n, err
	}
	var err error
	if p.Commits, err = count(m.sourceHead, "--not", m.targetHead); err != nil {
		gitFailed(w, err)
		return
	}
	// As of the last fetch. A target only on GitHub becomes a branch at
	// GitHub's commit, which lacks none.
	if upstream, _ := gitx.Run(ctx, dir, "for-each-ref", "--format=%(upstream)", "refs/heads/"+m.target); m.targetHere && strings.TrimSpace(upstream) != "" {
		p.Behind, _ = count(strings.TrimSpace(upstream), "--not", m.targetHead)
	}
	if p.Commits > 0 {
		forward, err := gitx.IsAncestor(ctx, dir, m.targetHead, m.sourceHead)
		if err == nil {
			p.Outcome = map[bool]string{true: "forward", false: "merge"}[forward]
			p.Files, err = gitx.PreviewMerge(ctx, dir, m.targetHead, m.sourceHead, gitx.Labels{Ours: m.target, Theirs: m.source})
		}
		if err != nil {
			gitFailed(w, err)
			return
		}
	}
	writeJSON(w, http.StatusOK, p)
}

// gitMergeBranch answers POST R/git/merge: Merge…. It sends nothing.
func (s *Server) gitMergeBranch(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	var body struct {
		Branch      string `json:"branch"`
		Direction   string `json:"direction"`
		Commit      string `json:"commit"`
		Message     string `json:"message"`
		Fingerprint string `json:"fingerprint"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if strings.TrimSpace(body.Message) == "" || body.Fingerprint == "" {
		badRequest(w, "A merge must describe itself and name the preview it confirms.")
		return
	}
	who, ok := s.identity(w, r, id, dir)
	ctx := r.Context()
	if ok && s.holdSaves(func() bool {
		st, ok := onBranch(w, r, dir)
		switch {
		case !ok:
			return false
		case st.Merging:
			writeError(w, http.StatusConflict, "merging", "A merge is not finished. Commit it or undo it first.")
			return false
		case st.Dirty():
			dirty(w, st, "You have changes that are not committed. Commit or discard them, then merge.")
			return false
		}
		m, ok := sidesOf(w, r, dir, st, body.Branch, body.Direction, body.Commit)
		if !ok {
			return false
		}
		if m.fingerprint() != body.Fingerprint {
			writeError(w, http.StatusConflict, "changed", "A branch changed after the preview, so nothing was merged. Review the preview again.")
			return false
		}
		if done, err := gitx.IsAncestor(ctx, dir, m.sourceHead, m.targetHead); err != nil || done {
			if err != nil {
				gitFailed(w, err)
			} else {
				writeError(w, http.StatusConflict, "nothing_to_merge", m.target+" already has everything on "+m.source+". Nothing was merged.")
			}
			return false
		}
		var err error
		switch {
		case m.target == st.Branch:
		case m.targetHere:
			err = gitx.Switch(ctx, dir, m.target)
		default:
			err = gitx.CreateBranch(ctx, dir, m.target, "refs/remotes/origin/"+m.target, true)
		}
		if err == nil {
			if forward, _ := gitx.IsAncestor(ctx, dir, m.targetHead, m.sourceHead); forward {
				err = gitx.FastForward(ctx, dir, m.sourceHead)
			} else if err = gitx.Merge(ctx, dir, m.sourceHead, body.Message, who); err == nil {
				// Stopped on a conflict: as after Get latest, with the sides
				// named by their branches.
				if _, merging, _ := gitx.Resolve(ctx, dir, "MERGE_HEAD"); merging {
					err = gitx.NoteMerge(ctx, dir, gitx.MergeNote{From: m.source, Into: m.target, Message: body.Message})
				}
				if err == nil {
					err = gitx.CombineWords(ctx, dir, gitx.Labels{Ours: m.target, Theirs: m.source})
				}
			}
		}
		if err != nil {
			gitFailed(w, err)
		}
		return err == nil
	}) {
		s.writeStatus(w, r, id, dir)
	}
}

// push is the shared tail of push and force-push: it checks the account's
// permission afresh, pushes the current branch, and answers.
func (s *Server) push(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string, lease *string, rejected func(string) string) {
	token, ok := s.requireToken(w, r)
	if !ok {
		return
	}
	st, ok := onBranch(w, r, dir)
	if ok && notMerging(w, st) && s.mayPush(w, r, id, token) && s.send(w, r, token, dir, st.Branch, lease, rejected) {
		s.writeStatus(w, r, id, dir)
	}
}

// mayPush asks GitHub afresh whether the account may push here, and answers
// 403 no_push_permission when it may not.
func (s *Server) mayPush(w http.ResponseWriter, r *http.Request, id workspace.RepoID, token string) bool {
	allowed, err := s.canPush(r.Context(), id, token, true)
	switch {
	case err != nil:
		hostFailed(w, err)
	case !allowed:
		writeError(w, http.StatusForbidden, "no_push_permission", "Your GitHub account cannot push to this repository. Ask its owner for write access.")
	}
	return allowed && err == nil
}

// send pushes branch and sets its upstream, or answers with why it could not.
// rejected words GitHub's refusal, given Git's reason for it.
func (s *Server) send(w http.ResponseWriter, r *http.Request, token, dir, branch string, lease *string, rejected func(reason string) string) bool {
	err := gitx.Push(r.Context(), dir, s.gitAuth(token), branch, lease)
	switch {
	case errors.Is(err, gitx.ErrRejected):
		writeError(w, http.StatusConflict, "rejected", rejected(strings.TrimPrefix(err.Error(), gitx.ErrRejected.Error()+": ")))
	case err != nil:
		s.networkGitFailed(w, r, token, err)
	}
	return err == nil
}

// says is a rejected wording for send that ignores Git's reason.
func says(message string) func(string) string {
	return func(string) string { return message }
}

func (s *Server) gitPush(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	s.push(w, r, id, dir, nil, says("GitHub has commits that this copy does not have. Pull them, then push again."))
}

func (s *Server) gitForcePreview(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	token, ok := s.requireToken(w, r)
	if !ok {
		return
	}
	st, ok := onBranch(w, r, dir)
	if !ok || !notMerging(w, st) {
		return
	}
	if err := gitx.Fetch(r.Context(), dir, s.gitAuth(token)); err != nil {
		s.fetchFailed(w, r, token, err)
		return
	}
	remote, erased, err := gitx.ForcePushPreview(r.Context(), dir, st.Branch)
	if err != nil {
		gitFailed(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"remoteSha": remote, "commits": erased})
}

func (s *Server) gitForcePush(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	var body struct {
		// The remote commit the preview showed; "" when it showed no remote branch.
		ExpectedRemoteSHA *string `json:"expectedRemoteSha"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if body.ExpectedRemoteSHA == nil || !leasePattern.MatchString(*body.ExpectedRemoteSHA) {
		badRequest(w, "A force-push must name the remote commit shown in its preview.")
		return
	}
	s.push(w, r, id, dir, body.ExpectedRemoteSHA, says("The branch on GitHub changed after the preview, so nothing was pushed. Review the preview again."))
}

func (s *Server) gitBranch(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	var body struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	ctx := r.Context()
	if s.holdSaves(func() bool {
		if _, exists, _ := gitx.Resolve(ctx, dir, "refs/heads/"+body.Name); exists {
			writeError(w, http.StatusConflict, "branch_exists", "A branch with that name already exists.")
			return false
		}
		err := gitx.CreateBranch(ctx, dir, body.Name, "", false)
		switch {
		case errors.Is(err, gitx.ErrBadBranch):
			writeError(w, http.StatusBadRequest, "bad_branch", "That is not a valid branch name. Use letters, digits, hyphens, and slashes.")
		case err != nil:
			gitFailed(w, err)
		}
		return err == nil
	}) {
		s.writeStatus(w, r, id, dir)
	}
}

func (s *Server) gitCheckout(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	var body struct {
		Branch string `json:"branch"`
		Commit string `json:"commit"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if body.Branch != "" && body.Commit != "" {
		badRequest(w, "Name a branch or a commit, not both.")
		return
	}
	ctx := r.Context()
	if s.holdSaves(func() bool {
		st, ok := status(w, r, dir)
		if !ok {
			return false
		}
		if body.Commit != "" {
			// A snapshot: the commit checked out with no branch (detached HEAD).
			sha, found := "", shaPattern.MatchString(body.Commit)
			if found {
				var err error
				if sha, found, err = gitx.Resolve(ctx, dir, body.Commit+"^{commit}"); err != nil {
					gitFailed(w, err)
					return false
				}
			}
			switch {
			case !found:
				writeError(w, http.StatusNotFound, "not_found", "This copy of the repository has no such commit.")
				return false
			case st.Branch == "" && st.Head == sha:
			case st.Dirty():
				dirty(w, st, "You have changes that are not committed. Commit or discard them before looking at another version.")
				return false
			default:
				if err := gitx.Detach(ctx, dir, sha); err != nil {
					gitFailed(w, err)
					return false
				}
			}
		} else if st.Branch != body.Branch {
			_, local, _ := gitx.Resolve(ctx, dir, "refs/heads/"+body.Branch)
			remote := "refs/remotes/origin/" + body.Branch
			_, onRemote, _ := gitx.Resolve(ctx, dir, remote)
			var err error
			switch {
			case !local && !onRemote:
				writeError(w, http.StatusNotFound, "not_found", "There is no branch with that name.")
				return false
			case st.Dirty():
				dirty(w, st, "You have changes that are not committed. Commit or discard them before switching branches.")
				return false
			case local:
				err = gitx.Switch(ctx, dir, body.Branch)
			default:
				// The branch exists only on GitHub: create a local one that tracks it.
				err = gitx.CreateBranch(ctx, dir, body.Branch, remote, true)
			}
			if err != nil {
				gitFailed(w, err)
				return false
			}
		}
		return true
	}) {
		s.writeStatus(w, r, id, dir)
	}
}

type discardPreview struct {
	Diff        string            `json:"diff"`
	Files       []gitx.FileStatus `json:"files"`
	Fingerprint string            `json:"fingerprint"` // what POST R/git/discard must name
}

// previewDiscard describes everything a discard would remove. The fingerprint
// covers the diff (whose index lines name every changed blob, binary ones
// included), the file list, and a merge in progress.
func previewDiscard(w http.ResponseWriter, r *http.Request, dir string) (discardPreview, bool) {
	st, ok := status(w, r, dir)
	if !ok {
		return discardPreview{}, false
	}
	diff, err := gitx.Diff(r.Context(), dir, "")
	if err != nil {
		gitFailed(w, err)
		return discardPreview{}, false
	}
	p := discardPreview{Diff: diff, Files: st.Files}
	summary, _ := json.Marshal([]any{p.Diff, p.Files, st.Merging})
	p.Fingerprint = workspace.Hash(summary)
	return p, true
}

func (s *Server) gitDiscardPreview(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	if p, ok := previewDiscard(w, r, dir); ok {
		writeJSON(w, http.StatusOK, p)
	}
}

func (s *Server) gitDiscard(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	var body struct {
		Fingerprint string `json:"fingerprint"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if body.Fingerprint == "" {
		badRequest(w, "A discard must name the changes shown in its preview.")
		return
	}
	// A save lands before the check, and refuses the discard, or after the
	// reset, as stale.
	if s.holdSaves(func() bool {
		p, ok := previewDiscard(w, r, dir)
		switch {
		case !ok:
			return false
		case p.Fingerprint != body.Fingerprint:
			writeError(w, http.StatusConflict, "changed", "Your changes are different from the ones shown, so nothing was discarded. Review them again.")
			return false
		}
		err := gitx.Discard(r.Context(), dir)
		if err != nil {
			gitFailed(w, err)
		}
		return err == nil
	}) {
		s.writeStatus(w, r, id, dir)
	}
}

// createPull opens a pull request in one sweep. On the base branch it first
// moves the work onto the new branch body.Branch and the base back to GitHub's;
// it sends the branch when GitHub lacks any of it; then it asks GitHub. Every
// refusal comes before the first step; a later failure names the steps done.
func (s *Server) createPull(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	var body struct {
		Title  string `json:"title"`
		Body   string `json:"body"`
		Base   string `json:"base"`
		Branch string `json:"branch"` // the new branch, on the base branch only
	}
	if !readJSON(w, r, &body) {
		return
	}
	if strings.TrimSpace(body.Title) == "" {
		badRequest(w, "Give the pull request a title.")
		return
	}
	token, ok := s.requireToken(w, r)
	if !ok {
		return
	}
	st, ok := onBranch(w, r, dir)
	switch {
	case !ok:
		return
	case st.Merging:
		writeError(w, http.StatusConflict, "merging", "A merge is not finished. Commit it or undo it before opening a pull request.")
		return
	case !s.mayPush(w, r, id, token):
		return
	}
	ctx, h, repo := r.Context(), s.auth.host, host.Repo{Owner: id.Owner, Name: id.Name}
	if body.Base == "" {
		info, err := h.Repository(ctx, token, repo)
		if err != nil {
			hostFailed(w, s.hostFailure(ctx, token, err))
			return
		}
		body.Base = info.DefaultBranch
	}
	baseSHA, found := "", gitx.CheckBranchName(ctx, dir, body.Base) == nil
	if found {
		var err error
		if baseSHA, found, err = gitx.Resolve(ctx, dir, "refs/remotes/origin/"+body.Base); err != nil {
			gitFailed(w, err)
			return
		}
	}
	if !found {
		writeError(w, http.StatusUnprocessableEntity, "pull_rejected", "GitHub did not open the pull request: it has no branch "+body.Base+" as of the last check.")
		return
	}
	missing, err := gitx.Run(ctx, dir, "rev-list", "--count", st.Head, "--not", baseSHA)
	if err != nil {
		gitFailed(w, err)
		return
	}
	if strings.TrimSpace(missing) == "0" {
		writeError(w, http.StatusConflict, "nothing_to_propose", "There is nothing to propose yet: GitHub's "+body.Base+" already has every commit on this branch.")
		return
	}
	head, onBase := st.Branch, st.Branch == body.Base
	if onBase {
		switch {
		case body.Branch == "":
			writeError(w, http.StatusConflict, "needs_branch", "You are on "+body.Base+", the branch the pull request goes into. Name a new branch for your commits.")
			return
		case gitx.CheckBranchName(ctx, dir, body.Branch) != nil:
			writeError(w, http.StatusBadRequest, "bad_branch", "That is not a valid branch name. Use letters, digits, hyphens, and slashes.")
			return
		case branchTaken(ctx, dir, body.Branch):
			writeError(w, http.StatusConflict, "branch_exists", "A branch with that name already exists here or on GitHub. Choose another name.")
			return
		}
		head = body.Branch
	}

	// From here each step answers into steps, so a failure can name the
	// steps already done.
	steps, done := httptest.NewRecorder(), []string{}
	defer func() { answerSteps(w, steps, done) }()
	if onBase && !s.holdSaves(func() bool {
		// Uncommitted changes come along to the new branch.
		if err := gitx.CreateBranch(ctx, dir, body.Branch, "", false); err != nil {
			gitFailed(steps, err)
			return false
		}
		done = append(done, "branch")
		// Only while the base is still where the new branch began.
		if err := gitx.MoveBranch(ctx, dir, body.Base, baseSHA, st.Head); err != nil {
			if now, _, _ := gitx.Resolve(ctx, dir, "refs/heads/"+body.Base); now != st.Head {
				writeError(steps, http.StatusConflict, "base_moved", "Branch "+body.Base+" changed while the pull request was being prepared, so it was left as it is.")
			} else {
				gitFailed(steps, err)
			}
			return false
		}
		done = append(done, "base")
		return true
	}) {
		return
	}
	if onBase || st.Upstream != "origin/"+st.Branch || st.Ahead > 0 {
		if !s.send(steps, r, token, dir, head, nil, func(reason string) string {
			return "GitHub refused the branch: " + reason + "."
		}) {
			return
		}
		done = append(done, "sent")
	}
	pull, err := h.CreatePullRequest(ctx, token, repo, host.NewPull{Title: body.Title, Body: body.Body, Head: head, Base: body.Base})
	var refused *host.Error
	switch {
	case errors.As(err, &refused) && refused.Status == http.StatusUnprocessableEntity:
		// For example: a pull request for this branch already exists.
		writeError(steps, http.StatusUnprocessableEntity, "pull_rejected", "GitHub did not open the pull request: "+refused.Message)
	case err != nil:
		hostFailed(steps, s.hostFailure(ctx, token, err))
	default:
		writeJSON(steps, http.StatusOK, pull)
	}
}

// answerSteps sends the answer held in steps, adding done, the steps
// completed, to an error's object when there are any.
func answerSteps(w http.ResponseWriter, steps *httptest.ResponseRecorder, done []string) {
	var body struct {
		Error map[string]any `json:"error"`
	}
	if steps.Code >= 400 && len(done) > 0 && json.Unmarshal(steps.Body.Bytes(), &body) == nil && body.Error != nil {
		body.Error["done"] = done
		writeJSON(w, steps.Code, body)
		return
	}
	maps.Copy(w.Header(), steps.Header())
	w.WriteHeader(steps.Code)
	w.Write(steps.Body.Bytes())
}

type deletePreview struct {
	Name        string           `json:"name"`
	Head        string           `json:"head"`
	Commits     []gitx.LogCommit `json:"commits"`     // held by no other branch or pull-request reference
	Fingerprint string           `json:"fingerprint"` // what POST R/git/branches/delete must name
}

// deletionFingerprint names a deletion preview: the branch tip and the
// commits only it holds.
func deletionFingerprint(head string, commits []gitx.LogCommit) string {
	shas := []string{}
	for _, c := range commits {
		shas = append(shas, c.SHA)
	}
	summary, _ := json.Marshal([]any{head, shas})
	return workspace.Hash(summary)
}

// previewDelete describes what deleting the local branch name would lose, or
// answers with why it cannot be deleted.
func previewDelete(w http.ResponseWriter, r *http.Request, dir, name string) (deletePreview, bool) {
	ctx := r.Context()
	if err := gitx.CheckBranchName(ctx, dir, name); err != nil {
		writeError(w, http.StatusBadRequest, "bad_branch", "That is not a valid branch name.")
		return deletePreview{}, false
	}
	head, found, err := gitx.Resolve(ctx, dir, "refs/heads/"+name)
	if err != nil {
		gitFailed(w, err)
		return deletePreview{}, false
	}
	if !found {
		writeError(w, http.StatusNotFound, "not_found", "This computer has no branch with that name.")
		return deletePreview{}, false
	}
	st, ok := status(w, r, dir)
	if !ok {
		return deletePreview{}, false
	}
	if st.Branch == name {
		writeError(w, http.StatusConflict, "current", "You are on this branch. Switch to another branch before deleting it.")
		return deletePreview{}, false
	}
	commits, err := gitx.OnlyOn(ctx, dir, name, head)
	if err != nil {
		gitFailed(w, err)
		return deletePreview{}, false
	}
	return deletePreview{Name: name, Head: head, Commits: commits, Fingerprint: deletionFingerprint(head, commits)}, true
}

func (s *Server) gitDeletePreview(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	if p, ok := previewDelete(w, r, dir, r.URL.Query().Get("name")); ok {
		writeJSON(w, http.StatusOK, p)
	}
}

// gitDeleteBranch deletes a local branch, never the GitHub one. It changes no
// file and not HEAD, so saves need not wait.
func (s *Server) gitDeleteBranch(w http.ResponseWriter, r *http.Request, id workspace.RepoID, dir string) {
	var body struct {
		Name        string `json:"name"`
		Fingerprint string `json:"fingerprint"`
	}
	if !readJSON(w, r, &body) {
		return
	}
	if body.Fingerprint == "" {
		badRequest(w, "A deletion must name the preview it confirms.")
		return
	}
	const changed = "The branch changed after the preview, so nothing was deleted. Review it again."
	p, ok := previewDelete(w, r, dir, body.Name)
	switch {
	case !ok:
		return
	case p.Fingerprint != body.Fingerprint:
		writeError(w, http.StatusConflict, "changed", changed)
		return
	}
	if err := gitx.DeleteBranch(r.Context(), dir, p.Name, p.Head); err != nil {
		// Another Git process moved the branch since the preview.
		if now, found, _ := gitx.Resolve(r.Context(), dir, "refs/heads/"+p.Name); found && now != p.Head {
			writeError(w, http.StatusConflict, "changed", changed)
		} else {
			gitFailed(w, err)
		}
		return
	}
	s.writeStatus(w, r, id, dir)
}
