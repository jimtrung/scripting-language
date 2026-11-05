package tui

import (
	"fmt"
	"strings"

	"github.com/charmbracelet/lipgloss"
)

// action describes a single menu action on the main menu.
type action struct {
	key         int
	label       string
	description string
	pending     pendingAction
	gen         genKind
}

// menuActions returns the actions available on the main menu.
// Notice: Individual API mocking actions are strictly isolated inside "Bắt đầu mock dữ liệu qua API".
func menuActions() []action {
	return []action{
		{key: 1, label: "Chọn / tạo dataset", description: "Quản lý tập dữ liệu cục bộ", pending: actionCreateDataset},
		{key: 2, label: "Bắt đầu mock dữ liệu qua API", description: "Mở menu sinh dữ liệu và gọi API backend", pending: actionStartMock},
		{key: 3, label: "Xuất JSON", description: "Xuất tập dữ liệu ra file JSON", pending: actionExport},
		{key: 4, label: "Xem Swagger API Docs", description: "Mở tài liệu API Swagger UI", pending: actionSwaggerDocs},
		{key: 0, label: "Thoát", description: "Kết thúc chương trình", pending: actionExit},
	}
}

// mockActionItem describes an action within the mock submenu.
type mockActionItem struct {
	key         int
	label       string
	description string
	pending     pendingAction
	gen         genKind
}

// mockActionsList returns the actions available in the mock submenu.
func mockActionsList() []mockActionItem {
	return []mockActionItem{
		{key: 1, label: "Mock tất cả (Toàn bộ 5 bước)", description: "Chạy tuần tự đầy đủ qua API: người dùng → hồ sơ → nghệ sĩ → bài hát → playlist", pending: actionMockAll},
		{key: 2, label: "Mock người dùng", description: "Đăng ký & đăng nhập qua /auth/signup, /auth/signin", gen: genUsers, pending: actionMockUsers},
		{key: 3, label: "Mock hồ sơ", description: "Cập nhật tên & upload avatar qua /auth/profile", gen: genProfiles, pending: actionMockProfiles},
		{key: 4, label: "Mock nghệ sĩ", description: "Đăng ký nghệ sĩ mới qua /artist", gen: genArtists, pending: actionMockArtists},
		{key: 5, label: "Mock bài hát", description: "Upload file nhạc MP3 & cover qua /track", gen: genTracks, pending: actionMockTracks},
		{key: 6, label: "Mock danh sách phát", description: "Tạo playlist & thêm track qua /playlist, /playlist/add", gen: genPlaylists, pending: actionMockPlaylists},
		{key: 0, label: "Quay lại", description: "Trở về menu chính", pending: actionNone},
	}
}

// viewHome renders the main menu screen.
func (m *Model) viewHome() string {
	title := lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("36")).Render("Music Streaming Mock Tool")
	header := lipgloss.NewStyle().MarginBottom(1).Render(title + "  " + lipgloss.NewStyle().Foreground(lipgloss.Color("37")).Render("Mock via API"))

	var b strings.Builder
	b.WriteString(header)
	b.WriteString("\n\n")

	b.WriteString(lipgloss.NewStyle().Foreground(lipgloss.Color("37")).Render("Dataset: ") + m.currentDatasetName() + "\n")
	b.WriteString(lipgloss.NewStyle().Foreground(lipgloss.Color("37")).Render("Status: ") + m.currentStatus() + "\n")
	b.WriteString(lipgloss.NewStyle().Foreground(lipgloss.Color("37")).Render("Stats: ") + m.currentStats() + "\n\n")

	if len(m.messages) > 0 {
		b.WriteString(lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("37")).Render("Lịch sử:"))
		b.WriteString("\n")
		start := 0
		if len(m.messages) > 8 {
			start = len(m.messages) - 8
		}
		for i := start; i < len(m.messages); i++ {
			b.WriteString("  " + m.messages[i] + "\n")
		}
		b.WriteString("\n")
	}

	actions := menuActions()
	for i, act := range actions {
		line := fmt.Sprintf("%d. %s", act.key, act.label)
		if i == m.cursor && m.screen == screenHome {
			line = lipgloss.NewStyle().Foreground(lipgloss.Color("43")).Render("▸ " + act.label)
		}

		b.WriteString(line + "\n")
		b.WriteString("   " + act.description + "\n")
	}

	b.WriteString("\n")
	b.WriteString(lipgloss.NewStyle().Foreground(lipgloss.Color("240")).Render("Enter: chọn • Phím số 1-4, 0: chọn nhanh • ↑/↓: di chuyển • Ctrl+C: thoát"))

	if m.lastExportPath != "" {
		b.WriteString("\n")
		b.WriteString(lipgloss.NewStyle().Foreground(lipgloss.Color("240")).Render("Last export: " + m.lastExportPath))
	}

	return b.String()
}

// viewInput renders the text input screen.
func (m *Model) viewInput() string {
	prompt := lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("43")).Render(m.prompt)
	input := lipgloss.NewStyle().Border(lipgloss.RoundedBorder()).Padding(0, 1).Render(m.text.View())
	help := lipgloss.NewStyle().Foreground(lipgloss.Color("240")).Render("Enter: xác nhận • Esc: quay lại")

	return prompt + "\n\n" + input + "\n\n" + help
}

// currentDatasetName returns the name of the active dataset.
func (m *Model) currentDatasetName() string {
	if m.service == nil || m.service.Generator == nil {
		return "(none)"
	}
	return m.service.Generator.DatasetName
}

// currentStatus returns the status of the current dataset.
func (m *Model) currentStatus() string {
	if m.service == nil || m.service.Generator == nil {
		return "(none)"
	}
	return m.service.Generator.Status
}

// currentStats returns the statistics summary of the current dataset.
func (m *Model) currentStats() string {
	if m.service == nil || m.service.Generator == nil {
		return "Users: 0 | Artists: 0 | Tracks: 0 | Playlists: 0"
	}
	stats := m.service.Generator.GetStats()
	return fmt.Sprintf("Users: %d | Artists: %d | Tracks: %d | Playlists: %d",
		stats["users"], stats["artists"], stats["tracks"], stats["playlists"])
}

// viewDataset renders the dataset selection screen: existing datasets from the store,
// plus preset quick-create options (minimal / medium / large) and a custom create row.
func (m *Model) viewDataset() string {
	title := lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("36")).Render("Chọn / tạo tập dữ liệu")
	header := lipgloss.NewStyle().MarginBottom(1).Render(title)

	var b strings.Builder
	b.WriteString(header)
	b.WriteString("\n\n")

	b.WriteString(lipgloss.NewStyle().Foreground(lipgloss.Color("37")).Render("Tập dữ liệu hiện có:"))
	b.WriteString("\n")

	totalRows := len(m.datasets) + 3 // existing + create + 3 presets
	for i := 0; i < totalRows; i++ {
		var line string
		active := i == m.datasetCursor

		if i < len(m.datasets) {
			d := m.datasets[i]
			statusColor := "240"
			switch d.Status {
			case "complete":
				statusColor = "34"
			case "in-progress":
				statusColor = "214"
			}
			line = fmt.Sprintf("  %-28s [%s] %d users, %d tracks, %d playlists",
				d.Name, d.Status, d.UserCount, d.TrackCount, d.PlaylistCount)
			line = lipgloss.NewStyle().Foreground(lipgloss.Color(statusColor)).Render(line)
		} else if i == len(m.datasets) {
			label := "c. Tạo tập dữ liệu mới (tùy chỉnh)"
			line = "  " + label
		} else {
			presets := []struct {
				key   string
				name  string
				users int
			}{
				{key: "1", name: "minimal", users: 10},
				{key: "2", name: "medium", users: 30},
				{key: "3", name: "large", users: 50},
			}
			p := presets[i-len(m.datasets)-1]
			label := fmt.Sprintf("%s. %s (tạo sẵn ~%d người dùng)", p.key, p.name, p.users)
			line = "  " + label
		}

		if active {
			line = lipgloss.NewStyle().Foreground(lipgloss.Color("43")).Render("▸ " + line[2:])
		}

		b.WriteString(line)
		b.WriteString("\n")
	}

	b.WriteString("\n")
	b.WriteString(lipgloss.NewStyle().Foreground(lipgloss.Color("240")).Render("Enter: chọn • c: tạo mới • 1-3: preset • Esc: quay lại"))

	return b.String()
}

// viewMock renders the mock-type selection submenu.
func (m *Model) viewMock() string {
	title := lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("36")).Render("Bắt đầu mock dữ liệu qua API")
	header := lipgloss.NewStyle().MarginBottom(1).Render(title + "  " + lipgloss.NewStyle().Foreground(lipgloss.Color("37")).Render("Dataset: "+m.currentDatasetName()))

	var b strings.Builder
	b.WriteString(header)
	b.WriteString("\n\n")

	mockActions := mockActionsList()
	for i, act := range mockActions {
		line := fmt.Sprintf("%d. %s", act.key, act.label)
		if i == m.cursor && m.screen == screenMock {
			line = lipgloss.NewStyle().Foreground(lipgloss.Color("43")).Render("▸ " + act.label)
		}
		b.WriteString(line + "\n")
		b.WriteString("   " + act.description + "\n")
	}

	b.WriteString("\n")
	b.WriteString(lipgloss.NewStyle().Foreground(lipgloss.Color("240")).Render("Enter: chọn • Phím số 1-6, 0: chọn nhanh • ↑/↓: di chuyển • Esc: quay lại"))

	return b.String()
}
