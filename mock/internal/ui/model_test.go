package ui

import (
	"path/filepath"
	"strings"
	"testing"
	"time"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/rs/zerolog"

	"github.com/jimtrung/music-streaming-mock-data/internal/apiclient"
	"github.com/jimtrung/music-streaming-mock-data/internal/config"
	"github.com/jimtrung/music-streaming-mock-data/internal/dataset"
	"github.com/jimtrung/music-streaming-mock-data/internal/engine"
	"github.com/jimtrung/music-streaming-mock-data/internal/exporter"
	"github.com/jimtrung/music-streaming-mock-data/internal/progress"
	"github.com/jimtrung/music-streaming-mock-data/internal/session"
)

func TestStandaloneTUINavigationAndResize(t *testing.T) {
	tmp := t.TempDir()
	cfg := &config.Config{
		APIBaseURL:     "http://localhost:3000",
		APITimeout:     5 * time.Second,
		MaxConcurrency: 4,
		Environment:    "development",
		DatasetsDir:    filepath.Join(tmp, "datasets"),
		ExportsDir:     filepath.Join(tmp, "exports"),
		SessionsDir:    filepath.Join(tmp, "sessions"),
		LogsDir:        filepath.Join(tmp, "logs"),
	}
	dsMgr, _ := dataset.NewManager(cfg.DatasetsDir, cfg.APIBaseURL, cfg.Environment)
	sessMgr, _ := session.NewManager(cfg.SessionsDir)
	exp, _ := exporter.New(cfg.ExportsDir)
	eng := engine.New(cfg, apiclient.New(cfg.APIBaseURL, cfg.APITimeout, 1, zerolog.Nop()), dsMgr, sessMgr, exp)

	m := NewModel(eng)

	// Resize handling (desktop + compact)
	u, _ := m.Update(tea.WindowSizeMsg{Width: 120, Height: 34})
	m = u.(Model)
	if !strings.Contains(m.View(), "RESONANCE API-DRIVEN MOCK") {
		t.Fatalf("expected title in view")
	}
	u, _ = m.Update(tea.WindowSizeMsg{Width: 72, Height: 24})
	m = u.(Model)
	if !strings.Contains(m.View(), "MAIN NAVIGATION") {
		t.Fatalf("expected main navigation in compact view")
	}

	// Help toggle
	u, _ = m.Update(tea.KeyMsg{Type: tea.KeyRunes, Runes: []rune{'?'}})
	m = u.(Model)
	if !m.showHelp {
		t.Fatalf("expected help overlay open")
	}
	u, _ = m.Update(tea.KeyMsg{Type: tea.KeyEsc})
	m = u.(Model)
	if m.showHelp {
		t.Fatalf("expected help overlay closed")
	}

	// Navigate Dashboard -> Dataset Selection -> Back -> Session History
	u, _ = m.Update(tea.KeyMsg{Type: tea.KeyEnter})
	m = u.(Model)
	if m.screen != ScreenDatasetSelect {
		t.Fatalf("expected ScreenDatasetSelect, got %v", m.screen)
	}
	u, _ = m.Update(tea.KeyMsg{Type: tea.KeyEsc})
	m = u.(Model)
	if m.screen != ScreenDashboard {
		t.Fatalf("expected ScreenDashboard")
	}

	// Progress update rendering
	snap := progress.Snapshot{
		SessionID:     "session-001",
		Operation:     "Test Op",
		DatasetID:     "small",
		Status:        "running",
		Stages:        []string{"Initializing", "Executing"},
		Percent:       70,
		Processed:     7,
		Succeeded:     7,
		ExpectedTotal: 10,
		StartedAt:     time.Now().UTC(),
	}
	m.screen = ScreenExecution
	u, _ = m.Update(progressTickMsg{snap: snap})
	m = u.(Model)
	if !strings.Contains(m.View(), "70%") {
		t.Fatalf("expected 70%% in execution screen")
	}

	// Spacebar toggles Sub-Operation on Add Data screen and Option on Action Config screen
	m.addEntityType = "user"
	m.addSubIdx = 0
	m.addFocus = 0
	m.screen = ScreenOpAddDataConfig
	u, _ = m.Update(tea.KeyMsg{Type: tea.KeySpace})
	m = u.(Model)
	if m.addSubIdx != 1 {
		t.Fatalf("expected Space to cycle addSubIdx from 0 to 1, got %d", m.addSubIdx)
	}

	m.initActionInputs(engine.ActionCreatePlaylists)
	m.screen = ScreenOpActionConfig
	u, _ = m.Update(tea.KeyMsg{Type: tea.KeySpace})
	m = u.(Model)
	if m.actionOpt != 1 {
		t.Fatalf("expected Space to cycle actionOpt from 0 to 1, got %d", m.actionOpt)
	}
}
