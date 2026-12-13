package ui

import (
	"fmt"
	"strings"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"
)

func (m Model) updateDashboard(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	switch msg.String() {
	case "up", "k":
		if m.cursor > 0 {
			m.cursor--
		}
	case "down", "j":
		if m.cursor < 2 {
			m.cursor++
		}
	case "r":
		return m, m.checkHealthCmd()
	case "enter":
		switch m.cursor {
		case 0:
			m.screen = ScreenDatasetSelect
			m.cursor = 0
		case 1:
			if m.eng.Datasets.GetActive() == nil {
				m.errMsg = "Select or generate a dataset first (Option 1: Dataset Selection)."
				return m, nil
			}
			m.errMsg = ""
			m.screen = ScreenOpsMenu
			m.cursor = 0
		case 2:
			m.screen = ScreenSessionHistory
			m.cursor = 0
		}
	}
	return m, nil
}

func (m Model) viewDashboard(w int) string {
	nav := []struct{ title, desc string }{
		{"1. Dataset Selection", "Select or initialize Small, Medium, Large, or Custom datasets via backend APIs"},
		{"2. Mock Operations", "Generate new entities, modify existing entities, or simulate user actions"},
		{"3. Session History", "Inspect previous mock sessions, API failure reports, and JSON export paths"},
	}

	var left []string
	left = append(left, styleSection.Render("MAIN NAVIGATION"), "")
	for i, it := range nav {
		if i == m.cursor {
			left = append(left, "▸ "+styleSelected.Render(it.title))
		} else {
			left = append(left, "  "+styleNormal.Render(it.title))
		}
		left = append(left, "    "+styleSub.Render(it.desc), "")
	}

	active := m.eng.Datasets.GetActive()
	sessions := m.eng.Sessions.List()

	var right []string
	right = append(right, styleSection.Render("ACTIVE DATASET"))
	if active == nil {
		right = append(right, styleSub.Render("No dataset loaded. Select Option 1 to load or generate one."))
	} else {
		st := active.Stats
		right = append(right,
			fmt.Sprintf("%s  %s", styleTitle.Render(active.Name), renderDatasetBadge(active.Status)),
			fmt.Sprintf("Users: %-4d  Artists: %-4d  Tracks: %-4d", st.Users, st.Artists, st.Tracks),
			fmt.Sprintf("Playlists: %-3d  Favorites: %-4d  Follows: %-4d", st.Playlists, st.Favorites, st.Follows),
			fmt.Sprintf("Streams: %-4d  Premium: %d", st.ListeningEvents, st.PremiumUsers),
		)
	}

	adminBadge := badgeYellow.Render("NOT CONFIGURED")
	if m.eng.AdminConfigured() {
		adminBadge = badgeGreen.Render("CONFIGURED")
	}

	right = append(right,
		"",
		styleSection.Render("CONFIGURATION & CONNECTION"),
		fmt.Sprintf("Admin Credentials: %s   •   Timeout: %s   •   Retries: %d",
			adminBadge, m.eng.Cfg.APITimeout, m.eng.Cfg.RetryAttempts),
		fmt.Sprintf("Total Sessions: %d   •   Successful API Ops: %d   •   Concurrency: %d",
			len(sessions), m.eng.Sessions.TotalSuccessfulOps(), m.eng.Cfg.MaxConcurrency),
	)
	if len(sessions) > 0 {
		last := sessions[0]
		right = append(right,
			fmt.Sprintf("Previous: %s (%s)  %s", last.ID, last.OperationName, renderStatusBadge(last.Status)),
		)
		if last.ExportDir != "" {
			right = append(right, styleSub.Render("Export: "+last.ExportDir))
		}
	} else {
		right = append(right, styleSub.Render("No mock sessions executed yet."))
	}

	if w >= 98 {
		lw := (w - 6) / 2
		rw := (w - 6) - lw
		return lipgloss.JoinHorizontal(lipgloss.Top,
			styleActivePanel.Width(lw).Render(strings.Join(left, "\n")),
			" ",
			stylePanel.Width(rw).Render(strings.Join(right, "\n")),
		)
	}
	return lipgloss.JoinVertical(lipgloss.Left,
		styleActivePanel.Width(w-2).Render(strings.Join(left, "\n")),
		stylePanel.Width(w-2).Render(strings.Join(right, "\n")),
	)
}
