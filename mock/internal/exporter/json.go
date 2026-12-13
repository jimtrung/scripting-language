package exporter

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/jimtrung/music-streaming-mock-data/internal/dataset"
	"github.com/jimtrung/music-streaming-mock-data/internal/session"
)

// Bundle holds sanitized session results to export as JSON.
// Passwords, access tokens, refresh tokens, and payment credentials are NEVER included.
type Bundle struct {
	Session        *session.Record
	DatasetConfig  *dataset.Config
	GeneratedUsers []dataset.UserRef
	ModifiedUsers  []dataset.UserRef
	Artists        []dataset.ArtistRef
	Tracks         []dataset.TrackRef
	Playlists      []dataset.PlaylistRef
	Actions        []session.ActionResult
	Failures       []session.FailureRecord
}

// Exporter automatically writes per-session JSON bundles without overwriting prior exports.
type Exporter struct {
	BaseDir string
}

func New(baseDir string) (*Exporter, error) {
	if err := os.MkdirAll(baseDir, 0o755); err != nil {
		return nil, fmt.Errorf("create exports dir: %w", err)
	}
	return &Exporter{BaseDir: baseDir}, nil
}

// Export writes session.json, users.json, artists.json, tracks.json, playlists.json,
// actions.json, operations.json, failures.json, and summary.json into exports/<YYYY-MM-DD>-<session-id>/.
func (e *Exporter) Export(b Bundle) (string, []string, error) {
	datePrefix := time.Now().UTC().Format("2006-01-02")
	folder := fmt.Sprintf("%s-%s", datePrefix, sanitizePath(b.Session.ID))
	dir := filepath.Join(e.BaseDir, folder)
	if _, err := os.Stat(dir); err == nil {
		dir = filepath.Join(e.BaseDir, fmt.Sprintf("%s-%d", folder, time.Now().UnixNano()))
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", nil, fmt.Errorf("create session export dir: %w", err)
	}

	// Sanitize failure messages against accidental secret leakage
	safeFailures := make([]session.FailureRecord, len(b.Failures))
	for i, f := range b.Failures {
		f.Message = RedactSecrets(f.Message)
		safeFailures[i] = f
	}
	safeOps := make([]session.OperationRecord, len(b.Session.Operations))
	for i, op := range b.Session.Operations {
		op.ErrorMessage = RedactSecrets(op.ErrorMessage)
		safeOps[i] = op
	}

	var files []string
	write := func(name string, payload any) error {
		raw, err := json.MarshalIndent(payload, "", "  ")
		if err != nil {
			return err
		}
		if err := os.WriteFile(filepath.Join(dir, name), raw, 0o644); err != nil {
			return err
		}
		files = append(files, name)
		return nil
	}

	if err := write("session.json", b.Session); err != nil {
		return "", nil, err
	}
	if err := write("users.json", map[string]any{
		"generated": nonNil(b.GeneratedUsers),
		"modified":  nonNil(b.ModifiedUsers),
	}); err != nil {
		return "", nil, err
	}
	if err := write("artists.json", nonNil(b.Artists)); err != nil {
		return "", nil, err
	}
	if err := write("tracks.json", nonNil(b.Tracks)); err != nil {
		return "", nil, err
	}
	if err := write("playlists.json", nonNil(b.Playlists)); err != nil {
		return "", nil, err
	}
	if err := write("actions.json", nonNil(b.Actions)); err != nil {
		return "", nil, err
	}
	if err := write("operations.json", nonNil(safeOps)); err != nil {
		return "", nil, err
	}
	if err := write("failures.json", nonNil(safeFailures)); err != nil {
		return "", nil, err
	}
	if err := write("summary.json", map[string]any{
		"session_id":            b.Session.ID,
		"dataset_id":            b.Session.DatasetID,
		"dataset_config":        b.DatasetConfig,
		"operation":             b.Session.OperationName,
		"status":                b.Session.Status,
		"started_at":            b.Session.StartedAt,
		"finished_at":           b.Session.FinishedAt,
		"exported_at":           time.Now().UTC(),
		"api_request_count":     b.Session.APIRequestCount,
		"completed_count":       b.Session.SuccessCount,
		"failed_count":          b.Session.FailureCount,
		"skipped_count":         b.Session.SkippedCount,
		"blocked_count":         b.Session.BlockedCount,
		"cancelled_count":       b.Session.CancelledCount,
		"unknown_outcome_count": b.Session.UnknownOutcomeCount,
		"duration_seconds":      b.Session.DurationSeconds,
		"counts": map[string]int{
			"generated_users": len(b.GeneratedUsers),
			"modified_users":  len(b.ModifiedUsers),
			"artists":         len(b.Artists),
			"tracks":          len(b.Tracks),
			"playlists":       len(b.Playlists),
			"actions":         len(b.Actions),
			"operations":      len(safeOps),
			"failures":        len(safeFailures),
		},
	}); err != nil {
		return "", nil, err
	}

	return dir, files, nil
}

var secretPattern = regexp.MustCompile(`(?i)(Bearer\s+[A-Za-z0-9\-._~+/]+=*|(?:password|access_token|refresh_token|secret|api_key)\s*[:=]\s*[^\s,"'}]+)`)

// RedactSecrets strips bearer tokens and key=value secret strings from error logs before export.
func RedactSecrets(s string) string {
	return secretPattern.ReplaceAllString(s, "[REDACTED]")
}

func nonNil[T any](s []T) []T {
	if s == nil {
		return []T{}
	}
	return s
}

func sanitizePath(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		} else {
			b.WriteRune('-')
		}
	}
	if b.Len() == 0 {
		return "session"
	}
	return b.String()
}
