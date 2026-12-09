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
		{key: 1, label: "Quản lý dataset (chọn, tạo, xóa)", description: "Quản lý tập dữ liệu cục bộ (Minimal, Medium, Large, xóa hoặc tạo mới)", pending: actionCreateDataset},
		{key: 2, label: "Bắt đầu mock dữ liệu qua API", description: "Mở menu sinh dữ liệu và gọi API backend (chọn Minimal, Medium, Large...)", pending: actionStartMock},
		{key: 3, label: "Xuất JSON", description: "Xuất tập dữ liệu ra file JSON", pending: actionExport},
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
		{key: 1, label: "Mock Preset: Minimal", description: "Full flow: 10 người dùng, 3 nghệ sĩ, 10 bài hát, 2 playlist (test nhanh)", pending: actionMockMinimal},
		{key: 2, label: "Mock Preset: Medium", description: "Full flow: 30 người dùng, 10 nghệ sĩ, 50 bài hát, 8 playlist (test chức năng & UI)", pending: actionMockMedium},
		{key: 3, label: "Mock Preset: Large", description: "Full flow: 100 người dùng, 25 nghệ sĩ, 150 bài hát, 20 playlist (test tải & phân trang)", pending: actionMockLarge},
		{key: 4, label: "Mock người dùng (tùy chỉnh số lượng)", description: "Đăng ký & đăng nhập qua /auth/signup, /auth/signin", gen: genUsers, pending: actionMockUsers},
		{key: 5, label: "Mock hồ sơ", description: "Cập nhật tên & upload avatar qua /auth/profile", gen: genProfiles, pending: actionMockProfiles},
		{key: 6, label: "Mock nghệ sĩ (tùy chỉnh số lượng)", description: "Đăng ký nghệ sĩ mới qua /artist", gen: genArtists, pending: actionMockArtists},
		{key: 7, label: "Mock bài hát (tùy chỉnh số lượng)", description: "Upload file nhạc MP3 & cover qua /track", gen: genTracks, pending: actionMockTracks},
		{key: 8, label: "Mock danh sách phát (tùy chỉnh)", description: "Tạo playlist & thêm track qua /playlist, /playlist/add", gen: genPlaylists, pending: actionMockPlaylists},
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
	title := lipgloss.NewStyle().Bold(true).Foreground(lipgloss.Color("36")).Render("Quản lý tập dữ liệu (Dataset Manager)")
	header := lipgloss.NewStyle().MarginBottom(1).Render(title + "  " + lipgloss.NewStyle().Foreground(lipgloss.Color("37")).Render("Dataset hiện tại: "+m.currentDatasetName()))

	var b strings.Builder
	b.WriteString(header)
	b.WriteString("\n\n")

	if m.status != "" {
		statusStyle := lipgloss.NewStyle().Foreground(lipgloss.Color("37"))
		if strings.HasPrefix(m.status, "✗") {
			statusStyle = lipgloss.NewStyle().Foreground(lipgloss.Color("196"))
		} else if strings.HasPrefix(m.status, "✓") {
			statusStyle = lipgloss.NewStyle().Foreground(lipgloss.Color("34"))
		}
		b.WriteString(statusStyle.Render(m.status) + "\n\n")
	}

	b.WriteString(lipgloss.NewStyle().Foreground(lipgloss.Color("37")).Render("Tập dữ liệu hiện có:"))
	b.WriteString("\n")

	totalRows := len(m.datasets) + 4 // existing + create custom + 3 presets (minimal, medium, large)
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
			isCurrent := ""
			if d.Name == m.currentDatasetName() {
				isCurrent = " [ĐANG CHỌN]"
			}
			line = fmt.Sprintf("  %-24s [%s]%s %d users, %d tracks, %d playlists",
				d.Name, d.Status, isCurrent, d.UserCount, d.TrackCount, d.PlaylistCount)
			line = lipgloss.NewStyle().Foreground(lipgloss.Color(statusColor)).Render(line)
		} else if i == len(m.datasets) {
			label := "c. Tạo tập dữ liệu mới (tùy chỉnh tên)"
			line = "  " + label
		} else {
			presets := []struct {
				key  string
				name string
				desc string
			}{
				{key: "1", name: "minimal", desc: "10 users, 3 artists, 10 tracks, 2 playlists"},
				{key: "2", name: "medium", desc: "30 users, 10 artists, 50 tracks, 8 playlists"},
				{key: "3", name: "large", desc: "100 users, 25 artists, 150 tracks, 20 playlists"},
			}
			p := presets[i-len(m.datasets)-1]
			label := fmt.Sprintf("%s. Preset %-7s (%s)", p.key, strings.ToUpper(p.name), p.desc)
			line = "  " + label
		}

		if active {
			line = lipgloss.NewStyle().Foreground(lipgloss.Color("43")).Render("▸ " + line[2:])
		}

		b.WriteString(line)
		b.WriteString("\n")
	}

	b.WriteString("\n")
	b.WriteString(lipgloss.NewStyle().Foreground(lipgloss.Color("240")).Render("Enter: chọn • c: tạo mới • d / Del: xóa • 1-3: presets • Esc / 0: quay lại"))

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
	b.WriteString(lipgloss.NewStyle().Foreground(lipgloss.Color("240")).Render("Enter: chọn • Phím số 1-3: presets • 4-8: mock từng bước • 0: quay lại • ↑/↓: di chuyển"))

	return b.String()
}
