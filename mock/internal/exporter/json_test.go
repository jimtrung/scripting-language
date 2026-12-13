package exporter

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jimtrung/music-streaming-mock-data/internal/session"
)

func TestExportSecretRedactionAndNoAlbums(t *testing.T) {
	exp, err := New(t.TempDir())
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	rec := &session.Record{
		ID:            "session-001",
		DatasetID:     "small",
		OperationName: "Test Export",
		Status:        "partial",
		StartedAt:     time.Now().UTC(),
		Operations: []session.OperationRecord{
			{
				ID:           "op-1",
				Kind:         "upgrade_premium",
				State:        session.OpFailed,
				ErrorMessage: "failed with Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig and password=SuperSecret123",
			},
		},
	}
	dir, _, err := exp.Export(Bundle{
		Session: rec,
		Failures: []session.FailureRecord{
			{Operation: "auth", Message: "access_token=tok_secret_999 refresh_token=ref_secret_888"},
		},
	})
	if err != nil {
		t.Fatalf("Export: %v", err)
	}

	// Ensure albums.json is NOT created (out of scope)
	if _, err := os.Stat(filepath.Join(dir, "albums.json")); !os.IsNotExist(err) {
		t.Fatalf("albums.json should not be exported")
	}

	// Ensure secrets are redacted in operations.json and failures.json
	for _, fname := range []string{"operations.json", "failures.json"} {
		raw, err := os.ReadFile(filepath.Join(dir, fname))
		if err != nil {
			t.Fatalf("read %s: %v", fname, err)
		}
		txt := string(raw)
		for _, forbidden := range []string{"eyJhbGciOiJIUzI1NiJ9", "SuperSecret123", "tok_secret_999", "ref_secret_888"} {
			if strings.Contains(txt, forbidden) {
				t.Fatalf("secret %q leaked into %s: %s", forbidden, fname, txt)
			}
		}
		if !strings.Contains(txt, "[REDACTED]") {
			t.Fatalf("expected [REDACTED] marker in %s", fname)
		}
	}
}
