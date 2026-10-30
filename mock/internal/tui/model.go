package tui

import (
	"fmt"
	"path/filepath"
	"time"

	"github.com/charmbracelet/bubbles/textinput"
	tea "github.com/charmbracelet/bubbletea"
	"github.com/jimtrung/music-streaming-mock-data/internal/mock"
)

// screen represents the screens of the terminal UI.
type screen int

const (
	screenHome screen = iota
	screenInput
)

// pendingAction identifies the action the user wants to perform.
type pendingAction int

const (
	actionNone pendingAction = iota
	actionCreateDataset
	actionMockUsers
	actionMockProfiles
	actionMockArtists
	actionMockTracks
	actionMockPlaylists
	actionMockPlaylistsTracks
	actionExport
	actionExit
)

// genKind identifies the kind of mock data being generated.
type genKind int

const (
	genNone genKind = iota
	genUsers
	genProfiles
	genArtists
	genTracks
	genPlaylists
)

// Model is the Bubble Tea model for the mock tool terminal UI.
type Model struct {
	service *mock.Service

	screen        screen
	pendingAction pendingAction
	prompt        string

	genKind              genKind
	genQuantity          int
	genTracksPerPlaylist int

	text       textinput.Model
	textActive bool

	cursor         int
	status         string
	lastExportPath string
	lastExportAt   time.Time
}

// NewModel creates a new terminal UI model.
func NewModel(service *mock.Service) *Model {
	return &Model{
		service:      service,
		screen:       screenHome,
		text:         textinput.New(),
		textActive:   false,
		status:       "Ready",
		lastExportAt: time.Time{},
	}
}

// Init implements tea.Model.
func (m *Model) Init() tea.Cmd {
	return nil
}

// Update implements tea.Model.
func (m *Model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch msg := msg.(type) {
	case tea.KeyMsg:
		if m.textActive {
			if msg.Type == tea.KeyEnter {
				return m.submitInput()
			}
			var cmd tea.Cmd
			m.text, cmd = m.text.Update(msg)
			return m, cmd
		}

		switch msg.Type {
		case tea.KeyCtrlC:
			return m, func() tea.Msg { return tea.QuitMsg{} }
		case tea.KeyEsc:
			m.screen = screenHome
			m.textActive = false
			m.text.Blur()
			return m, nil
		case tea.KeyUp:
			if m.screen == screenHome {
				m.cursor = (m.cursor - 1 + len(menuActions())) % len(menuActions())
			}
			return m, nil
		case tea.KeyDown:
			if m.screen == screenHome {
				m.cursor = (m.cursor + 1) % len(menuActions())
			}
			return m, nil
		case tea.KeyEnter:
			if m.screen == screenHome {
				return m.runAction(menuActions()[m.cursor])
			}
			if m.screen == screenInput {
				return m.submitInput()
			}
		}
	case tea.WindowSizeMsg:
		return m, nil
	case genDoneMsg:
		m.screen = screenHome
		m.cursor = 0
		if msg.err != nil {
			m.status = "✗ Mock failed: " + msg.err.Error()
			return m, nil
		}
		m.status = m.successStatus(msg.kind)
		return m, nil
	case exportDoneMsg:
		if msg.err != nil {
			m.status = "✗ Export failed: " + msg.err.Error()
			return m, nil
		}
		m.status = "✓ JSON exported thành công"
		m.lastExportPath = filepath.Join(m.service.Exporter.OutputDir, fmt.Sprintf("dataset_%s.json", m.service.Generator.DatasetName))
		return m, nil
	}

	return m, nil
}

// View implements tea.Model.
func (m *Model) View() string {
	if m.screen == screenInput {
		return m.viewInput()
	}
	return m.viewHome()
}

// runAction executes the action selected in the menu.
func (m *Model) runAction(selected action) (tea.Model, tea.Cmd) {
	switch selected.pending {
	case actionCreateDataset:
		m.screen = screenInput
		m.prompt = "Tên tập dữ liệu (mới hoặc hiện có)"
		m.textActive = true
		m.text.Focus()
		m.text.SetValue("")
		return m, nil
	case actionMockUsers:
		m.pendingAction = actionMockUsers
		m.genKind = genUsers
		m.screen = screenInput
		m.prompt = "Số lượng người dùng cần sinh"
		m.textActive = true
		m.text.Focus()
		m.text.SetValue("")
		return m, nil
	case actionMockProfiles:
		return m.startGen(genProfiles)
	case actionMockArtists:
		m.pendingAction = actionMockArtists
		m.genKind = genArtists
		m.screen = screenInput
		m.prompt = "Số lượng nghệ sĩ cần sinh"
		m.textActive = true
		m.text.Focus()
		m.text.SetValue("")
		return m, nil
	case actionMockTracks:
		m.pendingAction = actionMockTracks
		m.genKind = genTracks
		m.screen = screenInput
		m.prompt = "Số lượng bài hát cần sinh"
		m.textActive = true
		m.text.Focus()
		m.text.SetValue("")
		return m, nil
	case actionMockPlaylists:
		m.pendingAction = actionMockPlaylists
		m.genKind = genPlaylists
		m.screen = screenInput
		m.prompt = "Số lượng danh sách phát cần sinh"
		m.textActive = true
		m.text.Focus()
		m.text.SetValue("")
		return m, nil
	case actionMockPlaylistsTracks:
		m.pendingAction = actionMockPlaylistsTracks
		m.genKind = genPlaylists
		m.screen = screenInput
		m.prompt = "Số bài hát mỗi danh sách phát"
		m.textActive = true
		m.text.Focus()
		m.text.SetValue("")
		return m, nil
	case actionExport:
		return m.startExport()
	case actionExit:
		return m, func() tea.Msg { return tea.QuitMsg{} }
	}

	return m, nil
}

// startGen starts a generation command.
func (m *Model) startGen(kind genKind) (tea.Model, tea.Cmd) {
	var cmd tea.Cmd
	switch kind {
	case genUsers:
		cmd = func() tea.Msg {
			return genDoneMsg{kind: genUsers, err: m.service.MockUsers(m.genQuantity)}
		}
	case genProfiles:
		cmd = func() tea.Msg {
			return genDoneMsg{kind: genProfiles, err: m.service.MockProfiles()}
		}
	case genArtists:
		cmd = func() tea.Msg {
			return genDoneMsg{kind: genArtists, err: m.service.MockArtists(m.genQuantity)}
		}
	case genTracks:
		cmd = func() tea.Msg {
			return genDoneMsg{kind: genTracks, err: m.service.MockTracks(m.genQuantity)}
		}
	case genPlaylists:
		cmd = func() tea.Msg {
			return genDoneMsg{kind: genPlaylists, err: m.service.MockPlaylists(m.genQuantity, m.genTracksPerPlaylist)}
		}
	}

	m.status = "Đang thao tác qua API..."
	return m, cmd
}

// startExport starts the JSON export command.
func (m *Model) startExport() (tea.Model, tea.Cmd) {
	cmd := func() tea.Msg {
		err := m.service.ExportCurrent()
		return exportDoneMsg{err: err}
	}
	m.status = "Đang xuất JSON..."
	return m, cmd
}

// submitInput validates and dispatches the input value.
func (m *Model) submitInput() (tea.Model, tea.Cmd) {
	value := m.text.Value()
	m.screen = screenHome
	m.textActive = false
	m.text.Blur()

	switch m.pendingAction {
	case actionCreateDataset:
		name := trimSpaceValue(value)
		if name == "" {
			m.status = "Tên tập dữ liệu không được để trống."
			return m, nil
		}

		if _, exists := m.service.Store.GetDatasetMetadata(name); exists {
			if err := m.service.Generator.SetDataset(name); err != nil {
				m.status = "✗ " + err.Error()
				return m, nil
			}
		} else {
			if err := m.service.Store.CreateDataset(name); err != nil {
				m.status = "✗ " + err.Error()
				return m, nil
			}
			if err := m.service.Generator.SetDataset(name); err != nil {
				m.status = "✗ " + err.Error()
				return m, nil
			}
		}

		m.status = "✓ Đã chọn tập dữ liệu: " + name
		m.lastExportPath = ""
		return m, nil
	case actionMockUsers:
		quantity, err := parsePositiveInt(value)
		if err != nil {
			m.status = "Số lượng không hợp lệ. Vui lòng nhập một số nguyên dương."
			return m, nil
		}
		m.genQuantity = quantity
		return m.startGen(genUsers)
	case actionMockArtists:
		quantity, err := parsePositiveInt(value)
		if err != nil {
			m.status = "Số lượng không hợp lệ. Vui lòng nhập một số nguyên dương."
			return m, nil
		}
		m.genQuantity = quantity
		return m.startGen(genArtists)
	case actionMockTracks:
		quantity, err := parsePositiveInt(value)
		if err != nil {
			m.status = "Số lượng không hợp lệ. Vui lòng nhập một số nguyên dương."
			return m, nil
		}
		m.genQuantity = quantity
		return m.startGen(genTracks)
	case actionMockPlaylists:
		quantity, err := parsePositiveInt(value)
		if err != nil {
			m.status = "Số lượng không hợp lệ. Vui lòng nhập một số nguyên dương."
			return m, nil
		}
		m.genQuantity = quantity
		m.pendingAction = actionMockPlaylistsTracks
		m.screen = screenInput
		m.prompt = "Số bài hát mỗi danh sách phát"
		m.textActive = true
		m.text.Focus()
		m.text.SetValue("")
		return m, nil
	case actionMockPlaylistsTracks:
		tracksPerPlaylist, err := parseNonNegativeInt(value)
		if err != nil {
			m.status = "Số lượng không hợp lệ. Vui lòng nhập một số nguyên không âm."
			return m, nil
		}
		m.genTracksPerPlaylist = tracksPerPlaylist
		return m.startGen(genPlaylists)
	case actionExport:
		return m.startExport()
	}

	m.screen = screenHome
	return m, nil
}

// successStatus returns the status message after a successful mock run.
func (m *Model) successStatus(kind genKind) string {
	switch kind {
	case genUsers:
		return "✓ Mock users via API hoàn thành và đã xuất JSON"
	case genProfiles:
		return "✓ Mock profiles via API hoàn thành và đã xuất JSON"
	case genArtists:
		return "✓ Mock artists via API hoàn thành và đã xuất JSON"
	case genTracks:
		return "✓ Mock tracks via API hoàn thành và đã xuất JSON"
	case genPlaylists:
		return "✓ Mock playlists via API hoàn thành và đã xuất JSON"
	default:
		return "✓ Mock hoàn thành và đã xuất JSON"
	}
}
