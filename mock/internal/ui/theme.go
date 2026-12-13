package ui

import (
	"fmt"
	"strings"

	"github.com/charmbracelet/lipgloss"
	"github.com/jimtrung/music-streaming-mock-data/internal/dataset"
)

var (
	colorSurface = lipgloss.Color("#131A26")
	colorBorder  = lipgloss.Color("#263248")
	colorAccent  = lipgloss.Color("#7C5CFF")
	colorCyan    = lipgloss.Color("#38BDF8")
	colorGreen   = lipgloss.Color("#22C55E")
	colorYellow  = lipgloss.Color("#F59E0B")
	colorRed     = lipgloss.Color("#EF4444")
	colorText    = lipgloss.Color("#F1F5F9")
	colorMuted   = lipgloss.Color("#94A3B8")

	styleHeader = lipgloss.NewStyle().
			Bold(true).
			Foreground(colorText).
			Background(colorSurface).
			BorderStyle(lipgloss.RoundedBorder()).
			BorderForeground(colorAccent).
			Padding(0, 2)

	stylePanel = lipgloss.NewStyle().
			BorderStyle(lipgloss.RoundedBorder()).
			BorderForeground(colorBorder).
			Padding(1, 2)

	styleActivePanel = lipgloss.NewStyle().
				BorderStyle(lipgloss.RoundedBorder()).
				BorderForeground(colorAccent).
				Padding(1, 2)

	styleTitle     = lipgloss.NewStyle().Bold(true).Foreground(colorAccent)
	styleSub       = lipgloss.NewStyle().Foreground(colorMuted)
	styleSection   = lipgloss.NewStyle().Bold(true).Foreground(colorCyan)
	styleSelected  = lipgloss.NewStyle().Bold(true).Foreground(colorText).Background(colorAccent).Padding(0, 1)
	styleNormal    = lipgloss.NewStyle().Foreground(colorText).Padding(0, 1)
	styleFooter    = lipgloss.NewStyle().Foreground(colorMuted).BorderTop(true).BorderStyle(lipgloss.NormalBorder()).BorderForeground(colorBorder).PaddingTop(1)

	badgeGreen  = lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("#052E16")).Background(colorGreen).Padding(0, 1)
	badgeCyan   = lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("#082F49")).Background(colorCyan).Padding(0, 1)
	badgeYellow = lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("#451A03")).Background(colorYellow).Padding(0, 1)
	badgeRed    = lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("#450A0A")).Background(colorRed).Padding(0, 1)
	badgeMuted  = lipgloss.NewStyle().Foreground(colorText).Background(colorBorder).Padding(0, 1)

	logInfo    = lipgloss.NewStyle().Foreground(colorCyan)
	logSuccess = lipgloss.NewStyle().Foreground(colorGreen)
	logWarn    = lipgloss.NewStyle().Foreground(colorYellow)
	logErr     = lipgloss.NewStyle().Foreground(colorRed)
)

func renderDatasetBadge(st dataset.Status) string {
	switch st {
	case dataset.StatusLoaded:
		return badgeGreen.Render("LOADED")
	case dataset.StatusReady:
		return badgeCyan.Render("READY")
	case dataset.StatusGenerating:
		return badgeYellow.Render("GENERATING")
	case dataset.StatusPartial:
		return badgeYellow.Render("PARTIAL")
	case dataset.StatusFailed:
		return badgeRed.Render("FAILED")
	default:
		return badgeMuted.Render("NOT GENERATED")
	}
}

func renderStatusBadge(st string) string {
	switch st {
	case "completed":
		return badgeGreen.Render("COMPLETED")
	case "running":
		return badgeCyan.Render("RUNNING")
	case "paused":
		return badgeYellow.Render("PAUSED")
	case "partial":
		return badgeYellow.Render("PARTIAL")
	case "failed":
		return badgeRed.Render("FAILED")
	case "cancelled":
		return badgeMuted.Render("CANCELLED")
	default:
		return badgeMuted.Render(strings.ToUpper(st))
	}
}

func renderProgressBar(percent, width int) string {
	if width < 10 {
		width = 10
	}
	if percent < 0 {
		percent = 0
	}
	if percent > 100 {
		percent = 100
	}
	filled := (percent * width) / 100
	bar := lipgloss.NewStyle().Foreground(colorAccent).Render(strings.Repeat("█", filled)) +
		lipgloss.NewStyle().Foreground(colorBorder).Render(strings.Repeat("░", width-filled))
	return fmt.Sprintf("[%s] %3d%%", bar, percent)
}
