package tui

import (
	"fmt"
	"strings"

	"github.com/charmbracelet/lipgloss"
)

// action describes a single menu action of the tool.
type action struct {
	key         int
	label       string
	description string
	pending     pendingAction
	gen         genKind
}

// menuActions returns the list of available actions.
func menuActions() []action {
	return []action{
		{key: 1, label: "Chọn / tạo dataset", description: "Quản lý tập dữ liệu", pending: actionCreateDataset},
		{key: 2, label: "Mock người dùng qua API", description: "Sinh người dùng mới", pending: actionMockUsers, gen: genUsers},
		{key: 3, label: "Mock hồ sơ qua API", description: "Sinh hồ sơ cho người dùng", pending: actionMockProfiles, gen: genProfiles},
		{key: 4, label: "Mock nghệ sĩ qua API", description: "Sinh nghệ sĩ mới", pending: actionMockArtists, gen: genArtists},
		{key: 5, label: "Mock bài hát qua API", description: "Sinh bài hát mới", pending: actionMockTracks, gen: genTracks},
		{key: 6, label: "Mock danh sách phát qua API", description: "Sinh danh sách phát + bài hát", pending: actionMockPlaylists, gen: genPlaylists},
		{key: 7, label: "Xuất JSON", description: "Xuất tập dữ liệu ra JSON", pending: actionExport},
		{key: 0, label: "Thoát", description: "Kết thúc chương trình", pending: actionExit},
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
	b.WriteString(lipgloss.NewStyle().Foreground(lipgloss.Color("240")).Render("Enter: chạy • ↑/↓: chọn • Ctrl+C: thoát"))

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
