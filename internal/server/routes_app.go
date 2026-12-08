package server

import (
	"context"
	"errors"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/ryan-ressmeyer/revisions/internal/settings"
	"github.com/ryan-ressmeyer/revisions/internal/update"
)

// appDeps holds what these routes need. Add fields here and set them at the top
// of registerApp; no other file has to change.
type appDeps struct {
	quit     chan struct{} // closed when the page asks Revisions to stop
	quitOnce sync.Once
	restart  string // the program to start in place of this one; set before quit closes

	mu        sync.Mutex
	available string     // the tag of a newer release, or ""
	updating  sync.Mutex // held while an update downloads
	chooser   sync.Mutex // held while a folder dialog is open
}

// registerApp registers /api/env, /api/folder/choose, /api/settings, /api/quit, and /api/update.
func (s *Server) registerApp(mux *http.ServeMux) {
	s.app = appDeps{quit: make(chan struct{})}
	mux.HandleFunc("GET /api/env", s.getEnv)
	mux.HandleFunc("POST /api/folder/choose", s.chooseFolder)
	mux.HandleFunc("GET /api/settings", s.getSettings)
	mux.HandleFunc("PUT /api/settings", s.putSettings)
	mux.HandleFunc("POST /api/quit", s.postQuit)
	mux.HandleFunc("GET /api/update", s.getUpdate)
	mux.HandleFunc("POST /api/update", s.postUpdate)
	mux.HandleFunc("POST /api/update/check", s.postUpdateCheck)
	// A dev build, or any build without a release version, never asks.
	if update.Release(s.version) {
		go s.checkForUpdates()
	}
}

// Quitting is closed once a page has asked Revisions to quit or an update
// has been installed. The program then stops the HTTP server, which lets
// requests in flight finish.
func (s *Server) Quitting() <-chan struct{} { return s.app.quit }

// Restart is the program to start in place of this one once the server has
// stopped, after an update; "" when the program should just exit.
func (s *Server) Restart() string { return s.app.restart }

// checkForUpdates asks GitHub for the latest release on start and every six
// hours. A failed check changes nothing and is not reported.
func (s *Server) checkForUpdates() {
	for {
		ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
		_ = s.checkUpdate(ctx)
		cancel()
		time.Sleep(6 * time.Hour)
	}
}

// checkUpdate asks GitHub for the latest release and keeps it when it is
// newer than this program. A failed check keeps the last answer.
func (s *Server) checkUpdate(ctx context.Context) error {
	tag, err := update.Latest(ctx)
	if err != nil {
		return err
	}
	if !update.Newer(s.version, tag) {
		tag = ""
	}
	s.app.mu.Lock()
	s.app.available = tag
	s.app.mu.Unlock()
	return nil
}

// postUpdateCheck asks GitHub at once, when the user presses Check for
// updates, and answers as GET /api/update does.
func (s *Server) postUpdateCheck(w http.ResponseWriter, r *http.Request) {
	if !update.Release(s.version) {
		writeError(w, http.StatusConflict, "dev_build", "This development build of Revisions does not update.")
		return
	}
	if err := s.checkUpdate(r.Context()); err != nil {
		writeError(w, http.StatusBadGateway, "check_failed", "Revisions could not ask GitHub for a newer version. Try again later. ("+err.Error()+")")
		return
	}
	s.getUpdate(w, r)
}

func (s *Server) availableUpdate() string {
	s.app.mu.Lock()
	defer s.app.mu.Unlock()
	return s.app.available
}

func (s *Server) getUpdate(w http.ResponseWriter, r *http.Request) {
	tag, notes := s.availableUpdate(), ""
	if tag != "" {
		notes = update.NotesURL(tag)
	}
	writeJSON(w, http.StatusOK, map[string]string{"version": s.version, "available": tag, "notesUrl": notes})
}

// postUpdate installs the newer release over this program, answers, and then
// stops the server so that main starts the new program on the same port.
func (s *Server) postUpdate(w http.ResponseWriter, r *http.Request) {
	if !s.app.updating.TryLock() {
		writeError(w, http.StatusConflict, "updating", "Revisions is already being updated.")
		return
	}
	defer s.app.updating.Unlock()
	tag := s.availableUpdate()
	if tag == "" {
		writeError(w, http.StatusConflict, "no_update", "There is no newer version of Revisions to install.")
		return
	}
	exe, err := update.Executable()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal", err.Error())
		return
	}
	if err := update.Install(r.Context(), tag, exe); err != nil {
		status, code := http.StatusBadGateway, "update_failed"
		if errors.Is(err, update.ErrNotWritable) {
			status, code = http.StatusConflict, "not_writable"
		}
		writeError(w, status, code, err.Error(), map[string]any{"command": update.Command()})
		return
	}
	s.build.builder.CancelAll()
	s.app.restart = exe
	writeJSON(w, http.StatusOK, map[string]string{"version": tag})
	s.app.quitOnce.Do(func() { close(s.app.quit) })
}

func (s *Server) postQuit(w http.ResponseWriter, r *http.Request) {
	s.build.builder.CancelAll()
	writeJSON(w, http.StatusOK, struct{}{})
	s.app.quitOnce.Do(func() { close(s.app.quit) })
}

var versionNumber = regexp.MustCompile(`\d+\.\d+[\w.]*`)

// toolVersion runs a program with its version flag and returns the first
// version number it prints, or "" when it prints none.
func toolVersion(program, flag string) string {
	out, _ := exec.Command(program, flag).Output()
	return versionNumber.FindString(string(out))
}

func (s *Server) getEnv(w http.ResponseWriter, r *http.Request) {
	type tool struct {
		Found   bool   `json:"found"`
		Version string `json:"version"`
	}
	var git, latexmk tool
	if p, err := exec.LookPath("git"); err == nil {
		git = tool{true, toolVersion(p, "--version")}
	}
	if p := s.build.find("latexmk"); p != "" {
		latexmk = tool{true, toolVersion(p, "-v")}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"platform":      runtime.GOOS,
		"git":           git,
		"latexmk":       latexmk,
		"synctex":       map[string]bool{"found": s.build.find("synctex") != ""},
		"folderChooser": map[string]bool{"found": folderDialog() != nil},
	})
}

func (s *Server) getSettings(w http.ResponseWriter, r *http.Request) {
	current, err := settings.Load(s.paths.ConfigDir)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, current)
}

func (s *Server) putSettings(w http.ResponseWriter, r *http.Request) {
	var next settings.Settings
	if !readJSON(w, r, &next) {
		return
	}
	switch err := settings.Save(s.paths.ConfigDir, next); {
	case errors.Is(err, settings.ErrInvalid):
		writeError(w, http.StatusBadRequest, "bad_settings", err.Error())
	case err != nil:
		writeError(w, http.StatusInternalServerError, "internal", err.Error())
	default:
		writeJSON(w, http.StatusOK, next)
	}
}

// windowsDialog shows the folder dialog and prints the chosen path. The
// dialog's owner is an unshown topmost form, so that it opens in front of the
// browser.
const windowsDialog = `[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.SelectedPath = [Environment]::GetFolderPath('UserProfile')
$owner = New-Object System.Windows.Forms.Form -Property @{TopMost = $true}
if ($dialog.ShowDialog($owner) -eq 'OK') { [Console]::Out.Write($dialog.SelectedPath) }`

// folderDialog is the command that shows the system folder dialog, starting in
// the home folder, or nil when there is no dialog program. See "The folder
// chooser" in specs/architecture.md. Nothing from a request reaches it.
func folderDialog() *exec.Cmd {
	home, _ := os.UserHomeDir()
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("osascript", "-e", "POSIX path of (choose folder default location (path to home folder))")
	case "windows":
		cmd = exec.Command("powershell.exe", "-NoProfile", "-STA", "-Command", windowsDialog)
	default:
		if p, err := exec.LookPath("zenity"); err == nil {
			cmd = exec.Command(p, "--file-selection", "--directory", "--filename="+home+"/")
		} else if p, err := exec.LookPath("kdialog"); err == nil {
			cmd = exec.Command(p, "--getexistingdirectory", home)
		} else {
			return nil
		}
	}
	cmd.Dir = home
	return cmd
}

// chooseFolder opens the folder dialog and answers the folder chosen, or ""
// when the dialog is closed without choosing. It has no timeout: the user may
// take any time to choose.
func (s *Server) chooseFolder(w http.ResponseWriter, r *http.Request) {
	cmd := folderDialog()
	if cmd == nil {
		writeError(w, http.StatusFailedDependency, "chooser_missing", "Revisions found no folder dialog on this computer. Type the folder's path instead.")
		return
	}
	if !s.app.chooser.TryLock() {
		writeError(w, http.StatusConflict, "chooser_open", "A folder dialog is already open.")
		return
	}
	defer s.app.chooser.Unlock()
	out, err := cmd.Output()
	path := strings.TrimRight(string(out), "\r\n")
	var exit *exec.ExitError
	switch {
	case err != nil && !errors.As(err, &exit):
		writeError(w, http.StatusInternalServerError, "chooser_failed", "The folder dialog could not be opened: "+err.Error())
	case path == "": // each program prints nothing when the dialog is closed
		writeJSON(w, http.StatusOK, map[string]string{"path": ""})
	case err != nil:
		writeError(w, http.StatusInternalServerError, "chooser_failed", "The folder dialog failed: "+strings.TrimSpace(string(exit.Stderr)))
	default:
		writeJSON(w, http.StatusOK, map[string]string{"path": path})
	}
}
