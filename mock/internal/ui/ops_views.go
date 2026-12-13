package ui

import (
	"fmt"
	"strings"

	tea "github.com/charmbracelet/bubbletea"

	"github.com/jimtrung/music-streaming-mock-data/internal/engine"
)

func (m Model) updateOpsMenu(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	switch msg.String() {
	case "esc":
		m.screen = ScreenDashboard
		m.cursor = 1
		return m, nil
	case "up", "k":
		if m.cursor > 0 {
			m.cursor--
		}
	case "down", "j":
		if m.cursor < 3 {
			m.cursor++
		}
	case "enter":
		switch m.cursor {
		case 0:
			m.initGenInputs()
			m.screen = ScreenOpGenerateNew
		case 1:
			m.cursor = 0
			m.screen = ScreenOpAddDataType
		case 2:
			m.cursor = 0
			m.screen = ScreenOpActionsMenu
		case 3:
			active := m.eng.Datasets.GetActive()
			if active == nil {
				m.errMsg = "No active dataset selected."
				return m, nil
			}
			m.deleteTargetID = active.ID
			m.deleteReturnScreen = ScreenOpsMenu
			m.errMsg = ""
			m.notice = ""
			m.screen = ScreenDatasetDeleteConfirm
		}
	}
	return m, nil
}

func (m Model) viewOpsMenu(w int) string {
	active := m.eng.Datasets.GetActive()
	dsName := "(none)"
	if active != nil {
		dsName = active.Name
	}
	opts := []struct{ title, desc string }{
		{"1. Generate New Data", "Create additional users, artists, tracks, and playlists through backend APIs"},
		{"2. Add Data to Existing Entities", "Select an existing user, artist, track, or playlist and extend it via APIs"},
		{"3. Simulate Application Actions", "Simulate Favorite Tracks, Playlists, Premium Upgrades, and Artist Follows"},
		{"4. Delete Old Dataset Data", "Delete this dataset's mock playlists, tracks, artists, and users via backend APIs & reset manifest"},
	}
	lines := []string{
		styleTitle.Render("Option 2 — Mock Operations"),
		styleSub.Render("Active Dataset: " + dsName),
		"",
	}
	for i, o := range opts {
		if i == m.cursor {
			lines = append(lines, "▸ "+styleSelected.Render(o.title))
		} else {
			lines = append(lines, "  "+styleNormal.Render(o.title))
		}
		lines = append(lines, "    "+styleSub.Render(o.desc), "")
	}
	return styleActivePanel.Width(w - 2).Render(strings.Join(lines, "\n"))
}

// --- Operation 1: Generate New Data ---

var genLabels = []string{"Additional Users", "Additional Artists", "Additional Tracks", "Additional Playlists", "Tracks / Playlist"}

func (m Model) updateOpGenerateNew(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	switch msg.String() {
	case "esc":
		m.screen = ScreenOpsMenu
		m.cursor = 0
		return m, nil
	case "tab", "down":
		m.genInputs[m.genFocus].Blur()
		m.genFocus = (m.genFocus + 1) % len(m.genInputs)
		m.genInputs[m.genFocus].Focus()
		return m, nil
	case "shift+tab", "up":
		m.genInputs[m.genFocus].Blur()
		m.genFocus = (m.genFocus - 1 + len(m.genInputs)) % len(m.genInputs)
		m.genInputs[m.genFocus].Focus()
		return m, nil
	case "enter":
		req := engine.GenerateNewReq{
			Users:         parseIntDef(m.genInputs[0].Value(), 0),
			Artists:       parseIntDef(m.genInputs[1].Value(), 0),
			Tracks:        parseIntDef(m.genInputs[2].Value(), 0),
			Playlists:     parseIntDef(m.genInputs[3].Value(), 0),
			TracksPerList: parseIntDef(m.genInputs[4].Value(), 3),
		}
		handle, err := m.eng.StartGenerateNewData(req)
		if err != nil {
			m.errMsg = err.Error()
			return m, nil
		}
		return m, m.attachRun(handle)
	}
	var cmd tea.Cmd
	m.genInputs[m.genFocus], cmd = m.genInputs[m.genFocus].Update(msg)
	return m, cmd
}

func (m Model) viewOpGenerateNew(w int) string {
	lines := []string{
		styleTitle.Render("Operation 1 — Generate New Data via Backend API"),
		styleSub.Render("Creates new records through NestJS endpoints and stores returned IDs in the active manifest."),
		"",
	}
	for i, lbl := range genLabels {
		mark := "  "
		if i == m.genFocus {
			mark = "▸ "
		}
		lines = append(lines, fmt.Sprintf("%s%-22s %s", mark, lbl+":", m.genInputs[i].View()))
	}
	return styleActivePanel.Width(w - 2).Render(strings.Join(lines, "\n"))
}

// --- Operation 2: Add Data to Existing Entities ---

var entityTypeChoices = []struct{ id, title, desc string }{
	{"user", "User", "Add favorites, listening history, playlists, follow artists, or upgrade to Premium"},
	{"artist", "Artist", "Upload tracks, add followers, or update artist profile"},
	{"track", "Track", "Update track metadata or reassign artist"},
	{"playlist", "Playlist", "Add tracks, toggle public/private visibility, or rename"},
}

func (m Model) updateOpAddDataType(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	switch msg.String() {
	case "esc":
		m.screen = ScreenOpsMenu
		m.cursor = 1
		return m, nil
	case "up", "k":
		if m.cursor > 0 {
			m.cursor--
		}
	case "down", "j":
		if m.cursor < len(entityTypeChoices)-1 {
			m.cursor++
		}
	case "enter":
		m.addEntityType = entityTypeChoices[m.cursor].id
		m.searchInput.SetValue("")
		m.searchInput.Focus()
		m.cursor = 0
		m.refreshPickerItems("")
		m.screen = ScreenOpAddDataPicker
	}
	return m, nil
}

func (m Model) viewOpAddDataType(w int) string {
	lines := []string{styleTitle.Render("Operation 2 — Select Target Entity Type"), ""}
	for i, c := range entityTypeChoices {
		if i == m.cursor {
			lines = append(lines, "▸ "+styleSelected.Render(c.title))
		} else {
			lines = append(lines, "  "+styleNormal.Render(c.title))
		}
		lines = append(lines, "    "+styleSub.Render(c.desc), "")
	}
	return styleActivePanel.Width(w - 2).Render(strings.Join(lines, "\n"))
}

func (m *Model) refreshPickerItems(q string) {
	mf := m.eng.Datasets.GetActive()
	m.pickerItems = nil
	if mf == nil {
		return
	}
	q = strings.ToLower(strings.TrimSpace(q))
	switch m.addEntityType {
	case "user":
		for _, u := range mf.Users {
			if q == "" || strings.Contains(strings.ToLower(u.Username), q) || strings.Contains(strings.ToLower(u.Email), q) || strings.Contains(strings.ToLower(u.ID), q) {
				prem := "Free"
				if u.IsPremium {
					prem = "Premium"
				}
				m.pickerItems = append(m.pickerItems, pickerEntry{ID: u.ID, Title: "@" + u.Username, Subtitle: fmt.Sprintf("%s · %s · %s", u.Email, u.Role, prem)})
			}
		}
	case "artist":
		for _, a := range mf.Artists {
			if q == "" || strings.Contains(strings.ToLower(a.Name), q) || strings.Contains(strings.ToLower(a.ID), q) {
				m.pickerItems = append(m.pickerItems, pickerEntry{ID: a.ID, Title: a.Name, Subtitle: fmt.Sprintf("Genre: %s · ID: %s", a.Genre, a.ID[:8])})
			}
		}
	case "track":
		for _, t := range mf.Tracks {
			if q == "" || strings.Contains(strings.ToLower(t.Title), q) || strings.Contains(strings.ToLower(t.ID), q) {
				m.pickerItems = append(m.pickerItems, pickerEntry{ID: t.ID, Title: t.Title, Subtitle: fmt.Sprintf("Duration: %ds · ID: %s", t.Duration, t.ID[:8])})
			}
		}
	case "playlist":
		for _, p := range mf.Playlists {
			if q == "" || strings.Contains(strings.ToLower(p.Name), q) || strings.Contains(strings.ToLower(p.ID), q) {
				vis := "Private"
				if p.IsPublic {
					vis = "Public"
				}
				m.pickerItems = append(m.pickerItems, pickerEntry{ID: p.ID, Title: p.Name, Subtitle: fmt.Sprintf("%s · %d tracks", vis, len(p.TrackIDs))})
			}
		}
	}
	if m.cursor >= len(m.pickerItems) {
		m.cursor = 0
	}
}

func (m Model) updateOpAddDataPicker(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	switch msg.String() {
	case "esc":
		m.screen = ScreenOpAddDataType
		m.cursor = 0
		return m, nil
	case "up":
		if m.cursor > 0 {
			m.cursor--
		}
		return m, nil
	case "down":
		if m.cursor < len(m.pickerItems)-1 {
			m.cursor++
		}
		return m, nil
	case "enter":
		if len(m.pickerItems) == 0 {
			return m, nil
		}
		sel := m.pickerItems[m.cursor]
		m.selectedItem = &sel
		m.addSubIdx = 0
		m.addFocus = 0
		m.addCountInput.SetValue("3")
		m.addMetaInput.SetValue("")
		m.addCountInput.Focus()
		m.addMetaInput.Blur()
		m.screen = ScreenOpAddDataConfig
		return m, nil
	}
	prev := m.searchInput.Value()
	var cmd tea.Cmd
	m.searchInput, cmd = m.searchInput.Update(msg)
	if m.searchInput.Value() != prev {
		m.refreshPickerItems(m.searchInput.Value())
	}
	return m, cmd
}

func (m Model) viewOpAddDataPicker(w int) string {
	lines := []string{
		styleTitle.Render(fmt.Sprintf("Select %s (%d matches)", m.addEntityType, len(m.pickerItems))),
		"Search: " + m.searchInput.View(),
		"",
	}
	maxRows := min(12, len(m.pickerItems))
	if maxRows == 0 {
		lines = append(lines, styleSub.Render("No matching entities in active dataset."))
	}
	for i := 0; i < maxRows; i++ {
		it := m.pickerItems[i]
		if i == m.cursor {
			lines = append(lines, "▸ "+styleSelected.Render(it.Title)+"  "+styleSub.Render(it.Subtitle))
		} else {
			lines = append(lines, fmt.Sprintf("  %-26s  %s", it.Title, styleSub.Render(it.Subtitle)))
		}
	}
	return styleActivePanel.Width(w - 2).Render(strings.Join(lines, "\n"))
}

func subOpsFor(et string) []string {
	switch et {
	case "user":
		return []string{"add_favorites", "add_listening_history", "add_playlists", "follow_artists", "upgrade_premium"}
	case "artist":
		return []string{"add_tracks", "follow_artist", "update_profile"}
	case "track":
		return []string{"update_metadata", "assign_artist"}
	case "playlist":
		return []string{"add_tracks", "toggle_visibility", "update_metadata"}
	}
	return []string{"add_favorites"}
}

func (m Model) updateOpAddDataConfig(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	subs := subOpsFor(m.addEntityType)
	switch msg.String() {
	case "esc":
		m.screen = ScreenOpAddDataPicker
		return m, nil
	case " ", "space":
		if m.addFocus == 0 || m.addMetaInput.Value() == "" {
			m.addSubIdx = (m.addSubIdx + 1) % len(subs)
			return m, nil
		}
	case "left":
		if m.addFocus == 0 {
			m.addSubIdx = (m.addSubIdx - 1 + len(subs)) % len(subs)
			return m, nil
		}
	case "right":
		if m.addFocus == 0 {
			m.addSubIdx = (m.addSubIdx + 1) % len(subs)
			return m, nil
		}
	case "tab", "down", "up":
		if m.addFocus == 0 {
			m.addFocus = 1
			m.addCountInput.Blur()
			m.addMetaInput.Focus()
		} else {
			m.addFocus = 0
			m.addMetaInput.Blur()
			m.addCountInput.Focus()
		}
		return m, nil
	case "enter":
		if m.selectedItem == nil {
			return m, nil
		}
		handle, err := m.eng.StartAddData(engine.AddDataReq{
			EntityType:   m.addEntityType,
			EntityID:     m.selectedItem.ID,
			SubOperation: subs[m.addSubIdx],
			Count:        parseIntDef(m.addCountInput.Value(), 3),
			Name:         strings.TrimSpace(m.addMetaInput.Value()),
			BillingInt:   "monthly",
		})
		if err != nil {
			m.errMsg = err.Error()
			return m, nil
		}
		return m, m.attachRun(handle)
	}
	var cmd tea.Cmd
	if m.addFocus == 0 {
		m.addCountInput, cmd = m.addCountInput.Update(msg)
	} else {
		m.addMetaInput, cmd = m.addMetaInput.Update(msg)
	}
	return m, cmd
}

func (m Model) viewOpAddDataConfig(w int) string {
	subs := subOpsFor(m.addEntityType)
	title, sub := "", ""
	if m.selectedItem != nil {
		title, sub = m.selectedItem.Title, m.selectedItem.Subtitle
	}
	lines := []string{
		styleTitle.Render(fmt.Sprintf("Modify %s: %s", m.addEntityType, title)),
		styleSub.Render(sub),
		"",
		fmt.Sprintf("  Sub-Operation (Space) : %s", badgeCyan.Render(subs[m.addSubIdx])),
		fmt.Sprintf("  Quantity              : %s", m.addCountInput.View()),
		fmt.Sprintf("  Name / Metadata       : %s", m.addMetaInput.View()),
		"",
		logSuccess.Render("Press Enter to execute via backend API."),
	}
	return styleActivePanel.Width(w - 2).Render(strings.Join(lines, "\n"))
}

// --- Operation 3: Simulate Application Actions ---

var actMenu = []struct {
	t     engine.ActionType
	title string
	desc  string
}{
	{engine.ActionFavoriteTracks, "A. Favorite Tracks", "Authenticate mock users and call POST /favorites/:trackId"},
	{engine.ActionCreatePlaylists, "B. Create Playlists", "Create public/private playlists via POST /playlist & POST /playlist/:id/tracks"},
	{engine.ActionUpgradePremium, "C. Upgrade Account to Premium", "POST /api/subscriptions/checkout + POST /api/admin/payments/:id/reconcile + verify"},
	{engine.ActionFollowArtists, "D. Follow Artists (Followers & Following)", "Authenticate mock users and call POST /artist/:id/follow"},
}

func (m Model) updateOpActionsMenu(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	switch msg.String() {
	case "esc":
		m.screen = ScreenOpsMenu
		m.cursor = 2
		return m, nil
	case "up", "k":
		if m.cursor > 0 {
			m.cursor--
		}
	case "down", "j":
		if m.cursor < len(actMenu)-1 {
			m.cursor++
		}
	case "enter":
		m.initActionInputs(actMenu[m.cursor].t)
		m.screen = ScreenOpActionConfig
	}
	return m, nil
}

func (m Model) viewOpActionsMenu(w int) string {
	lines := []string{
		styleTitle.Render("Operation 3 — Simulate Application Actions"),
		styleSub.Render("Reproduces real user workflows strictly through NestJS backend endpoints."),
		"",
	}
	for i, a := range actMenu {
		if i == m.cursor {
			lines = append(lines, "▸ "+styleSelected.Render(a.title))
		} else {
			lines = append(lines, "  "+styleNormal.Render(a.title))
		}
		lines = append(lines, "    "+styleSub.Render(a.desc), "")
	}
	return styleActivePanel.Width(w - 2).Render(strings.Join(lines, "\n"))
}

func (m Model) updateOpActionConfig(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	switch msg.String() {
	case "esc":
		m.screen = ScreenOpActionsMenu
		return m, nil
	case " ", "space", "right":
		m.actionOpt = (m.actionOpt + 1) % 3
		return m, nil
	case "left":
		m.actionOpt = (m.actionOpt + 2) % 3
		return m, nil
	case "tab", "down":
		if len(m.actionInputs) > 0 {
			m.actionInputs[m.actionFocus].Blur()
			m.actionFocus = (m.actionFocus + 1) % len(m.actionInputs)
			m.actionInputs[m.actionFocus].Focus()
		}
		return m, nil
	case "enter":
		var payload any
		switch m.selectedAction {
		case engine.ActionFavoriteTracks:
			payload = engine.FavoritePayload{Count: parseIntDef(m.actionInputs[0].Value(), 8)}
		case engine.ActionCreatePlaylists:
			vis := []string{"mixed", "public", "private"}[m.actionOpt%3]
			payload = engine.PlaylistPayload{
				Count:         parseIntDef(m.actionInputs[0].Value(), 3),
				TracksPerList: parseIntDef(m.actionInputs[1].Value(), 4),
				Visibility:    vis,
			}
		case engine.ActionUpgradePremium:
			interval := []string{"monthly", "yearly"}[m.actionOpt%2]
			payload = engine.PremiumPayload{
				Count:           parseIntDef(m.actionInputs[0].Value(), 2),
				BillingInterval: interval,
			}
		case engine.ActionFollowArtists:
			payload = engine.FollowPayload{Count: parseIntDef(m.actionInputs[0].Value(), 10)}
		}
		handle, err := m.eng.StartAction(m.selectedAction, payload)
		if err != nil {
			m.errMsg = err.Error()
			return m, nil
		}
		return m, m.attachRun(handle)
	}
	if len(m.actionInputs) > 0 {
		var cmd tea.Cmd
		m.actionInputs[m.actionFocus], cmd = m.actionInputs[m.actionFocus].Update(msg)
		return m, cmd
	}
	return m, nil
}

func (m Model) viewOpActionConfig(w int) string {
	var lines []string
	switch m.selectedAction {
	case engine.ActionFavoriteTracks:
		lines = append(lines,
			styleTitle.Render("Action A — Favorite Tracks"),
			"",
			fmt.Sprintf("  Total Favorites to Add : %s", m.actionInputs[0].View()),
		)
	case engine.ActionCreatePlaylists:
		vis := []string{"mixed", "public", "private"}[m.actionOpt%3]
		lines = append(lines,
			styleTitle.Render("Action B — Create Playlists"),
			"",
			fmt.Sprintf("  Playlists to Create    : %s", m.actionInputs[0].View()),
			fmt.Sprintf("  Tracks per Playlist    : %s", m.actionInputs[1].View()),
			fmt.Sprintf("  Visibility (Space)     : %s", badgeCyan.Render(vis)),
		)
	case engine.ActionUpgradePremium:
		interval := []string{"monthly", "yearly"}[m.actionOpt%2]
		lines = append(lines,
			styleTitle.Render("Action C — Upgrade Account to Premium (Mock Payment)"),
			styleSub.Render("Uses POST /api/subscriptions/checkout + POST /api/admin/payments/:id/reconcile + GET /api/subscriptions/me."),
			"",
			fmt.Sprintf("  Users to Upgrade       : %s", m.actionInputs[0].View()),
			fmt.Sprintf("  Billing Interval (Space): %s", badgeYellow.Render(interval)),
		)
	case engine.ActionFollowArtists:
		lines = append(lines,
			styleTitle.Render("Action D — Follow Artists (Followers & Following)"),
			styleSub.Render("Randomly pairs mock users with artists via POST /artist/:id/follow (skips self-follow & duplicates)."),
			"",
			fmt.Sprintf("  Total Follows to Add   : %s", m.actionInputs[0].View()),
		)
	}
	lines = append(lines, "", logSuccess.Render("Press Enter to execute action through backend API."))
	return styleActivePanel.Width(w - 2).Render(strings.Join(lines, "\n"))
}
