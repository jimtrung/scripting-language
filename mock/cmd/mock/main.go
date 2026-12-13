package main

import (
	"fmt"
	"os"

	tea "github.com/charmbracelet/bubbletea"

	"github.com/jimtrung/music-streaming-mock-data/internal/apiclient"
	"github.com/jimtrung/music-streaming-mock-data/internal/config"
	"github.com/jimtrung/music-streaming-mock-data/internal/dataset"
	"github.com/jimtrung/music-streaming-mock-data/internal/engine"
	"github.com/jimtrung/music-streaming-mock-data/internal/exporter"
	"github.com/jimtrung/music-streaming-mock-data/internal/logger"
	"github.com/jimtrung/music-streaming-mock-data/internal/session"
	"github.com/jimtrung/music-streaming-mock-data/internal/ui"
)

func main() {
	cfg := config.Load()
	log, closer := logger.New(cfg.LogsDir, false)
	if closer != nil {
		defer closer.Close()
	}

	dsMgr, err := dataset.NewManager(cfg.DatasetsDir, cfg.APIBaseURL, cfg.Environment)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to initialize datasets: %v\n", err)
		os.Exit(1)
	}
	sessMgr, err := session.NewManager(cfg.SessionsDir)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to initialize sessions: %v\n", err)
		os.Exit(1)
	}
	exp, err := exporter.New(cfg.ExportsDir)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to initialize exporter: %v\n", err)
		os.Exit(1)
	}

	client := apiclient.New(cfg.APIBaseURL, cfg.APITimeout, cfg.RetryAttempts, log)
	eng := engine.New(cfg, client, dsMgr, sessMgr, exp)

	program := tea.NewProgram(ui.NewModel(eng), tea.WithAltScreen())
	if _, err := program.Run(); err != nil {
		fmt.Fprintf(os.Stderr, "TUI error: %v\n", err)
		os.Exit(1)
	}
}
