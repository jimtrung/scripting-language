package ui

import (
	"fmt"
	"strings"

	tea "github.com/charmbracelet/bubbletea"

	"github.com/jimtrung/music-streaming-mock-data/internal/dataset"
)

func (m Model) updateDatasetSelect(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	list := m.eng.Datasets.List()
	total := len(list) + 1
	switch msg.String() {
	case "esc":
		m.screen = ScreenDashboard
		m.cursor = 0
		return m, nil
	case "up", "k":
		if m.cursor > 0 {
			m.cursor--
		}
	case "down", "j":
		if m.cursor < total-1 {
			m.cursor++
		}
	case "d", "backspace":
		if m.cursor >= len(list) {
			return m, nil
		}
		chosen := list[m.cursor]
		hasData := chosen.Stats.Users > 0 || chosen.Stats.Artists > 0 || chosen.Stats.Tracks > 0 || chosen.Stats.Playlists > 0 || chosen.Status != dataset.StatusNotGenerated
		if !hasData && chosen.Profile != dataset.ProfileCustom {
			m.notice = fmt.Sprintf("Dataset %q has no generated data to delete.", chosen.Name)
			m.errMsg = ""
			return m, nil
		}
		m.deleteTargetID = chosen.ID
		m.deleteReturnScreen = ScreenDatasetSelect
		m.errMsg = ""
		m.notice = ""
		m.screen = ScreenDatasetDeleteConfirm
		return m, nil
	case "enter":
		if m.cursor == len(list) {
			m.initCustomInputs()
			m.errMsg = ""
			m.screen = ScreenCustomDataset
			return m, nil
		}
		chosen := list[m.cursor]
		mf, ready, err := m.eng.Datasets.SelectOrReuse(chosen.ID)
		if err != nil {
			m.errMsg = err.Error()
			return m, nil
		}
		if ready {
			m.notice = fmt.Sprintf("Reused existing dataset %q (%d users, %d tracks) without regeneration.", mf.Name, mf.Stats.Users, mf.Stats.Tracks)
			m.errMsg = ""
			m.screen = ScreenDashboard
			m.cursor = 0
			return m, nil
		}
		// Not yet generated -> run API generation
		handle, err := m.eng.StartDatasetGeneration(chosen.ID)
		if err != nil {
			m.errMsg = err.Error()
			return m, nil
		}
		return m, m.attachRun(handle)
	}
	return m, nil
}

func (m Model) viewDatasetSelect(w int) string {
	list := m.eng.Datasets.List()
	var lines []string
	lines = append(lines,
		styleTitle.Render("Option 1 — Dataset Selection"),
		styleSub.Render("Predefined profiles generate once via backend APIs and are reused thereafter. Press 'd' on a dataset to delete its old data."),
		"",
	)
	for i, ds := range list {
		star := " "
		if ds.IsActive {
			star = "★"
		}
		row := fmt.Sprintf("%s %-18s  %s  Users:%-3d Artists:%-3d Tracks:%-4d Playlists:%-3d",
			star, ds.Name, renderDatasetBadge(ds.Status),
			ds.Stats.Users, ds.Stats.Artists, ds.Stats.Tracks, ds.Stats.Playlists)
		if i == m.cursor {
			lines = append(lines, "▸ "+styleSelected.Render(row))
		} else {
			lines = append(lines, "  "+styleNormal.Render(row))
		}
	}
	customBtn := "+ Custom Dataset (Configure All Entity Quantities in One Screen)"
	if m.cursor == len(list) {
		lines = append(lines, "", "▸ "+styleSelected.Render(customBtn))
	} else {
		lines = append(lines, "", "  "+styleNormal.Render(customBtn))
	}
	return styleActivePanel.Width(w - 2).Render(strings.Join(lines, "\n"))
}

func (m Model) updateDatasetDeleteConfirm(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	switch msg.String() {
	case "esc":
		m.screen = m.deleteReturnScreen
		m.errMsg = ""
		return m, nil
	case "l":
		mf, err := m.eng.Datasets.Get(m.deleteTargetID)
		if err != nil {
			m.errMsg = err.Error()
			m.screen = m.deleteReturnScreen
			return m, nil
		}
		if err := m.eng.Datasets.Reset(m.deleteTargetID); err != nil {
			m.errMsg = err.Error()
			return m, nil
		}
		m.notice = fmt.Sprintf("Reset local manifest for %q without calling backend APIs.", mf.Name)
		m.errMsg = ""
		if m.deleteReturnScreen == ScreenOpsMenu {
			m.screen = ScreenDashboard
			m.cursor = 0
		} else {
			m.screen = ScreenDatasetSelect
			m.cursor = 0
		}
		return m, nil
	case "enter":
		handle, err := m.eng.StartDatasetCleanup(m.deleteTargetID)
		if err != nil {
			m.errMsg = err.Error()
			return m, nil
		}
		return m, m.attachRun(handle)
	}
	return m, nil
}

func (m Model) viewDatasetDeleteConfirm(w int) string {
	mf, err := m.eng.Datasets.Get(m.deleteTargetID)
	if err != nil {
		return styleActivePanel.Width(w - 2).Render(logErr.Render("Dataset not found: " + err.Error()))
	}
	totalCalls := len(mf.Playlists) + len(mf.Tracks) + len(mf.Artists) + len(mf.Users)
	lines := []string{
		styleTitle.Render("Delete Old Data — " + mf.Name),
		styleSub.Render("Choose how to remove old mock records tracked by this dataset manifest."),
		"",
		fmt.Sprintf("  Dataset ID      : %s (%s)", mf.ID, mf.Profile),
		fmt.Sprintf("  Status          : %s", renderDatasetBadge(mf.Status)),
		fmt.Sprintf("  Users           : %d", mf.Stats.Users),
		fmt.Sprintf("  Artists         : %d", mf.Stats.Artists),
		fmt.Sprintf("  Tracks          : %d", mf.Stats.Tracks),
		fmt.Sprintf("  Playlists       : %d", mf.Stats.Playlists),
		fmt.Sprintf("  API Delete Calls: %d (playlists → tracks → artists → users)", totalCalls),
		"",
		logWarn.Render("  [Enter] Delete from Backend via Admin APIs + Reset Local Manifest"),
		styleSub.Render("          Requires admin credentials in mock/.env. Removes records from PostgreSQL."),
		"",
		styleNormal.Render("  [l]     Reset Local Manifest Only"),
		styleSub.Render("          Clears local manifest without calling backend APIs (use if DB was already wiped)."),
		"",
		styleSub.Render("  [Esc]   Cancel and go back"),
	}
	return styleActivePanel.Width(w - 2).Render(strings.Join(lines, "\n"))
}

var customLabels = []string{
	"Dataset Name",
	"Users (+Profiles)",
	"Artists",
	"Tracks",
	"Playlists",
	"Tracks / Playlist",
	"Favorites",
	"Follows",
	"Listening Events",
	"Premium Users",
	"Random Seed",
}

func (m Model) buildCustomConfig() (string, dataset.Config) {
	return strings.TrimSpace(m.customInputs[0].Value()), dataset.Config{
		Users:           parseIntDef(m.customInputs[1].Value(), 0),
		Artists:         parseIntDef(m.customInputs[2].Value(), 0),
		Tracks:          parseIntDef(m.customInputs[3].Value(), 0),
		Playlists:       parseIntDef(m.customInputs[4].Value(), 0),
		TracksPerList:   parseIntDef(m.customInputs[5].Value(), 0),
		Favorites:       parseIntDef(m.customInputs[6].Value(), 0),
		Follows:         parseIntDef(m.customInputs[7].Value(), 0),
		ListeningEvents: parseIntDef(m.customInputs[8].Value(), 0),
		PremiumUsers:    parseIntDef(m.customInputs[9].Value(), 0),
		Seed:            int64(parseIntDef(m.customInputs[10].Value(), 42)),
	}
}

func (m Model) updateCustomDataset(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	switch msg.String() {
	case "esc":
		m.screen = ScreenDatasetSelect
		return m, nil
	case "tab", "down":
		m.customFocus = (m.customFocus + 1) % len(m.customInputs)
		m.focusCustom(m.customFocus)
		return m, nil
	case "shift+tab", "up":
		m.customFocus = (m.customFocus - 1 + len(m.customInputs)) % len(m.customInputs)
		m.focusCustom(m.customFocus)
		return m, nil
	case "enter":
		name, cfg := m.buildCustomConfig()
		if name == "" {
			m.errMsg = "Dataset name is required."
			return m, nil
		}
		if err := cfg.Validate(); err != nil {
			m.errMsg = err.Error()
			return m, nil
		}
		m.errMsg = ""
		m.pendingName = name
		m.pendingCfg = cfg
		m.screen = ScreenCustomReview
		return m, nil
	}
	var cmd tea.Cmd
	m.customInputs[m.customFocus], cmd = m.customInputs[m.customFocus].Update(msg)
	return m, cmd
}

func (m Model) viewCustomDataset(w int) string {
	_, cfg := m.buildCustomConfig()
	var lines []string
	lines = append(lines,
		styleTitle.Render("Custom Dataset Configuration"),
		styleSub.Render("Configure all supported entity counts in one screen. Press Enter to review before execution."),
		"",
	)
	for i, lbl := range customLabels {
		mark := "  "
		if i == m.customFocus {
			mark = "▸ "
		}
		lines = append(lines, fmt.Sprintf("%s%-20s %s", mark, lbl+":", m.customInputs[i].View()))
	}
	valid := logSuccess.Render("✓ Valid configuration")
	if err := cfg.Validate(); err != nil {
		valid = logErr.Render("✖ " + err.Error())
	}
	lines = append(lines, "", fmt.Sprintf("Estimated API Requests: %d   •   Est. Time: ~%ds   •   %s",
		cfg.EstimatedRequests(), cfg.EstimatedDurationSeconds(), valid))
	return styleActivePanel.Width(w - 2).Render(strings.Join(lines, "\n"))
}

func (m Model) updateCustomReview(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	switch msg.String() {
	case "esc":
		m.screen = ScreenCustomDataset
		return m, nil
	case "enter":
		mf, err := m.eng.Datasets.CreateCustom(m.pendingName, "Custom API-generated dataset", m.pendingCfg)
		if err != nil {
			m.errMsg = err.Error()
			return m, nil
		}
		handle, err := m.eng.StartDatasetGeneration(mf.ID)
		if err != nil {
			m.errMsg = err.Error()
			return m, nil
		}
		return m, m.attachRun(handle)
	}
	return m, nil
}

func (m Model) viewCustomReview(w int) string {
	c := m.pendingCfg
	lines := []string{
		styleTitle.Render("Review Custom Dataset Before Execution"),
		"",
		fmt.Sprintf("  Name              : %s", m.pendingName),
		fmt.Sprintf("  Target Backend    : %s", m.eng.Cfg.APIBaseURL),
		fmt.Sprintf("  Users (+Profiles) : %d", c.Users),
		fmt.Sprintf("  Artists           : %d", c.Artists),
		fmt.Sprintf("  Tracks            : %d", c.Tracks),
		fmt.Sprintf("  Playlists         : %d (%d tracks each)", c.Playlists, c.TracksPerList),
		fmt.Sprintf("  Favorites         : %d", c.Favorites),
		fmt.Sprintf("  Follows           : %d", c.Follows),
		fmt.Sprintf("  Listening Events  : %d", c.ListeningEvents),
		fmt.Sprintf("  Premium Users     : %d (checkout + admin reconcile)", c.PremiumUsers),
		fmt.Sprintf("  Estimated Calls   : %d HTTP requests (~%ds)", c.EstimatedRequests(), c.EstimatedDurationSeconds()),
		"",
		logSuccess.Render("Press Enter to generate via backend HTTP APIs, or Esc to edit."),
	}
	return styleActivePanel.Width(w - 2).Render(strings.Join(lines, "\n"))
}
