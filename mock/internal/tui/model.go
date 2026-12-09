package tui

import (
	"fmt"
	"path/filepath"
	"strings"
	"time"

	"github.com/charmbracelet/bubbles/textinput"
	tea "github.com/charmbracelet/bubbletea"
	"github.com/jimtrung/music-streaming-mock-data/internal/mock"
	"github.com/jimtrung/music-streaming-mock-data/internal/model"
	"github.com/jimtrung/music-streaming-mock-data/internal/store"
)

// screen represents the screens of the terminal UI.
type screen int

const (
	screenHome screen = iota
	screenInput
	screenDataset
	screenMock
)

// pendingAction identifies the action the user wants to perform.
type pendingAction int

const (
	actionNone pendingAction = iota
	actionCreateDataset
	actionStartMock
	actionMockMinimal
	actionMockMedium
	actionMockLarge
	actionMockUsers
	actionMockProfiles
	actionMockArtists
	actionMockTracks
	actionMockPlaylists
	actionMockPlaylistsTracks
	actionExport
	actionExit
	actionMockAll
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

	datasets      []*store.DatasetMeta
	datasetCursor int

	mockQueue    []genKind
	mockIndex    int
	activePreset string

	messages []string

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
		messages:     []string{},
	}
}

// logMessage appends a timestamped message to the UI log.
func (m *Model) logMessage(format string, args ...any) {
	msg := fmt.Sprintf(format, args...)
	ts := time.Now().Format("15:04:05")
	m.messages = append(m.messages, "["+ts+"] "+msg)
	if len(m.messages) > 50 {
		m.messages = m.messages[len(m.messages)-50:]
	}
	m.status = msg
}

// refreshDatasets reloads the list of available datasets from the store.
func (m *Model) refreshDatasets() {
	if m.service == nil || m.service.Store == nil {
		m.datasets = nil
		return
	}
	m.datasets = m.service.Store.ListDatasets()
	totalRows := len(m.datasets) + 4
	if m.datasetCursor >= totalRows {
		m.datasetCursor = 0
	}
}

// Init implements tea.Model.
func (m *Model) Init() tea.Cmd {
	return nil
}

// selectDataset handles Enter on the dataset list: select the highlighted dataset
// or apply the highlighted preset/create-new row.
func (m *Model) selectDataset() (tea.Model, tea.Cmd) {
	totalRows := len(m.datasets) + 4
	if m.datasetCursor < 0 || m.datasetCursor >= totalRows {
		return m, nil
	}
	row := m.datasetCursor
	if row < len(m.datasets) {
		// Select an existing dataset.
		name := m.datasets[row].Name
		if err := m.service.Generator.SetDataset(name); err != nil {
			m.status = "✗ " + err.Error()
			m.logMessage("✗ Lỗi chọn tập dữ liệu %s: %v", name, err)
			return m, nil
		}
		m.screen = screenHome
		m.cursor = 0
		m.status = "✓ Đã chọn tập dữ liệu: " + name
		m.logMessage("✓ Đã chọn tập dữ liệu: %s", name)
		m.refreshDatasets()
		return m, nil
	}

	offset := row - len(m.datasets)
	switch offset {
	case 0:
		// Create new (custom name).
		m.screen = screenInput
		m.pendingAction = actionCreateDataset
		m.prompt = "Tên tập dữ liệu mới (custom dataset name)"
		m.textActive = true
		m.text.Focus()
		m.text.SetValue("")
		return m, nil
	case 1, 2, 3:
		// Presets: minimal, medium, large.
		presets := []struct {
			key   string
			name  string
			users int
		}{
			{key: "minimal", name: "minimal", users: 10},
			{key: "medium", name: "medium", users: 30},
			{key: "large", name: "large", users: 100},
		}
		p := presets[offset-1]
		if _, exists := m.service.Store.GetDatasetMetadata(p.name); !exists {
			if err := m.service.Store.CreateDataset(p.name); err != nil {
				m.status = "✗ " + err.Error()
				return m, nil
			}
		}
		if err := m.service.Generator.SetDataset(p.name); err != nil {
			m.status = "✗ " + err.Error()
			return m, nil
		}
		m.screen = screenHome
		m.cursor = 0
		m.status = fmt.Sprintf("✓ Đã chọn preset %s (%d người dùng)", p.name, p.users)
		m.logMessage("✓ Đã chọn preset %s (%d người dùng)", p.name, p.users)
		m.refreshDatasets()
		return m, nil
	}

	return m, nil
}

// deleteDataset removes the highlighted dataset from the store.
func (m *Model) deleteDataset() (tea.Model, tea.Cmd) {
	if m.datasetCursor < 0 || m.datasetCursor >= len(m.datasets) {
		m.status = "Vui lòng dùng phím mũi tên ↑/↓ để chọn tập dữ liệu cần xóa."
		return m, nil
	}

	target := m.datasets[m.datasetCursor].Name
	if err := m.service.Store.DeleteDataset(target); err != nil {
		m.status = "✗ Không thể xóa: " + err.Error()
		m.logMessage("✗ Không thể xóa %s: %v", target, err)
		return m, nil
	}

	m.logMessage("✓ Đã xóa tập dữ liệu: %s", target)
	m.status = "✓ Đã xóa tập dữ liệu: " + target

	// If the deleted dataset was active, fallback to default or minimal
	if m.service.Generator.DatasetName == target {
		fallback := "default"
		if _, exists := m.service.Store.GetDatasetMetadata(fallback); !exists {
			_ = m.service.Store.CreateDataset(fallback)
		}
		_ = m.service.Generator.SetDataset(fallback)
	}

	m.refreshDatasets()
	if m.datasetCursor >= len(m.datasets) && len(m.datasets) > 0 {
		m.datasetCursor = len(m.datasets) - 1
	}
	return m, nil
}

// startPreset initiates a full preset mocking sequence.
func (m *Model) startPreset(name string, label string, desc string) (tea.Model, tea.Cmd) {
	if m.service.Generator.DatasetName == "" || m.service.Generator.DatasetName == "(none)" {
		if _, exists := m.service.Store.GetDatasetMetadata(name); !exists {
			_ = m.service.Store.CreateDataset(name)
		}
		_ = m.service.Generator.SetDataset(name)
		m.refreshDatasets()
	}
	if err := m.service.ResetCurrentDataset(); err != nil {
		m.status = "✗ " + err.Error()
		m.logMessage("✗ Lỗi đặt lại tập dữ liệu trước khi chạy preset %s: %v", name, err)
		return m, nil
	}
	m.activePreset = name
	m.mockQueue = []genKind{genUsers, genProfiles, genArtists, genTracks, genPlaylists}
	m.mockIndex = 0
	m.screen = screenHome
	m.cursor = 0
	m.logMessage("▶ Bắt đầu mock Preset %s (%s)...", strings.ToUpper(name), desc)
	return m, m.runMockAllNext()
}

// selectMock handles Enter on the mock submenu: start individual mock or preset mock.
func (m *Model) selectMock() (tea.Model, tea.Cmd) {
	mockActions := mockActionsList()
	if m.cursor < 0 || m.cursor >= len(mockActions) {
		return m, nil
	}
	act := mockActions[m.cursor].pending
	switch act {
	case actionMockMinimal:
		return m.startPreset("minimal", "Minimal", "10 users, 3 artists, 10 tracks, 2 playlists")
	case actionMockMedium:
		return m.startPreset("medium", "Medium", "30 users, 10 artists, 50 tracks, 8 playlists")
	case actionMockLarge:
		return m.startPreset("large", "Large", "100 users, 25 artists, 150 tracks, 20 playlists")
	case actionMockAll:
		return m.startPreset("minimal", "Minimal", "tất cả dữ liệu")
	case actionMockUsers:
		m.logMessage("▶ Bắt đầu mock người dùng qua API...")
		return m.runAction(action{pending: act})
	case actionMockProfiles:
		m.logMessage("▶ Bắt đầu mock hồ sơ qua API...")
		return m.runAction(action{pending: act})
	case actionMockArtists:
		m.logMessage("▶ Bắt đầu mock nghệ sĩ qua API...")
		return m.runAction(action{pending: act})
	case actionMockTracks:
		m.logMessage("▶ Bắt đầu mock bài hát qua API...")
		return m.runAction(action{pending: act})
	case actionMockPlaylists:
		m.logMessage("▶ Bắt đầu mock danh sách phát qua API...")
		return m.runAction(action{pending: act})
	case actionNone:
		m.screen = screenHome
		m.cursor = 0
		return m, nil
	}
	return m, nil
}

// runMockAllNext starts the next item in the mock-all queue.
func (m *Model) runMockAllNext() tea.Cmd {
	if m.mockIndex >= len(m.mockQueue) {
		m.status = "✓ Mock tất cả dữ liệu qua API hoàn thành"
		m.activePreset = ""
		return nil
	}
	kind := m.mockQueue[m.mockIndex]
	m.mockIndex++

	// Read preset configurations if available
	presetName := m.activePreset
	if presetName == "" {
		presetName = m.currentDatasetName()
	}
	cfg := model.GetPresetConfig(presetName)
	userCount := 10
	artistCount := 3
	trackCount := 10
	playlistCount := 2
	tracksPerList := 3
	if cfg != nil {
		if cfg.UserCount > 0 {
			userCount = cfg.UserCount
		}
		if cfg.ArtistCount > 0 {
			artistCount = cfg.ArtistCount
		}
		if cfg.TrackCount > 0 {
			trackCount = cfg.TrackCount
		}
		if cfg.PlaylistCount > 0 {
			playlistCount = cfg.PlaylistCount
		}
		if cfg.TracksPerList > 0 {
			tracksPerList = cfg.TracksPerList
		}
	}

	var cmd tea.Cmd
	switch kind {
	case genUsers:
		cmd = func() tea.Msg {
			return genDoneMsg{kind: genUsers, err: m.service.MockUsers(userCount)}
		}
	case genProfiles:
		cmd = func() tea.Msg {
			return genDoneMsg{kind: genProfiles, err: m.service.MockProfiles()}
		}
	case genArtists:
		cmd = func() tea.Msg {
			return genDoneMsg{kind: genArtists, err: m.service.MockArtists(artistCount)}
		}
	case genTracks:
		cmd = func() tea.Msg {
			return genDoneMsg{kind: genTracks, err: m.service.MockTracks(trackCount)}
		}
	case genPlaylists:
		cmd = func() tea.Msg {
			return genDoneMsg{kind: genPlaylists, err: m.service.MockPlaylists(playlistCount, tracksPerList)}
		}
	}
	m.logMessage("▶ Bắt đầu mock %s qua API...", kindLabel(kind))
	return cmd
}

// kindLabel returns a human-readable label for a gen kind.
func kindLabel(kind genKind) string {
	switch kind {
	case genUsers:
		return "người dùng"
	case genProfiles:
		return "hồ sơ"
	case genArtists:
		return "nghệ sĩ"
	case genTracks:
		return "bài hát"
	case genPlaylists:
		return "danh sách phát"
	default:
		return "dữ liệu"
	}
}

// View implements tea.Model.
func (m *Model) View() string {
	if m.screen == screenInput {
		return m.viewInput()
	}
	if m.screen == screenDataset {
		return m.viewDataset()
	}
	if m.screen == screenMock {
		return m.viewMock()
	}
	return m.viewHome()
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
			if m.screen == screenInput {
				m.screen = screenHome
				m.textActive = false
				m.text.Blur()
				return m, nil
			}
			if m.screen == screenDataset {
				m.screen = screenHome
				m.datasetCursor = 0
				return m, nil
			}
			if m.screen == screenMock {
				m.screen = screenHome
				m.cursor = 0
				return m, nil
			}
		case tea.KeyDelete, tea.KeyBackspace:
			if m.screen == screenDataset {
				return m.deleteDataset()
			}
		case tea.KeyUp:
			if m.screen == screenHome {
				m.cursor = (m.cursor - 1 + len(menuActions())) % len(menuActions())
			} else if m.screen == screenDataset {
				total := len(m.datasets) + 4
				if total > 0 {
					m.datasetCursor = (m.datasetCursor - 1 + total) % total
				}
			} else if m.screen == screenMock {
				total := len(mockActionsList())
				m.cursor = (m.cursor - 1 + total) % total
			}
			return m, nil
		case tea.KeyDown:
			if m.screen == screenHome {
				m.cursor = (m.cursor + 1) % len(menuActions())
			} else if m.screen == screenDataset {
				total := len(m.datasets) + 4
				if total > 0 {
					m.datasetCursor = (m.datasetCursor + 1) % total
				}
			} else if m.screen == screenMock {
				total := len(mockActionsList())
				m.cursor = (m.cursor + 1) % total
			}
			return m, nil
		case tea.KeyEnter:
			if m.screen == screenHome {
				return m.runAction(menuActions()[m.cursor])
			}
			if m.screen == screenInput {
				return m.submitInput()
			}
			if m.screen == screenDataset {
				return m.selectDataset()
			}
			if m.screen == screenMock {
				return m.selectMock()
			}
		}

		// Handle quick number shortcuts and string-based keys
		if m.screen == screenHome {
			switch msg.String() {
			case "enter", "\r", "\n":
				return m.runAction(menuActions()[m.cursor])
			case "1":
				m.cursor = 0
				return m.runAction(menuActions()[0])
			case "2":
				m.cursor = 1
				return m.runAction(menuActions()[1])
			case "3":
				m.cursor = 2
				return m.runAction(menuActions()[2])
			case "0", "q":
				return m.runAction(action{pending: actionExit})
			}
		} else if m.screen == screenMock {
			switch msg.String() {
			case "enter", "\r", "\n":
				return m.selectMock()
			case "1", "m":
				m.cursor = 0
				return m.selectMock()
			case "2", "e":
				m.cursor = 1
				return m.selectMock()
			case "3", "l":
				m.cursor = 2
				return m.selectMock()
			case "4":
				m.cursor = 3
				return m.selectMock()
			case "5":
				m.cursor = 4
				return m.selectMock()
			case "6":
				m.cursor = 5
				return m.selectMock()
			case "7":
				m.cursor = 6
				return m.selectMock()
			case "8":
				m.cursor = 7
				return m.selectMock()
			case "0", "q":
				m.screen = screenHome
				m.cursor = 0
				return m, nil
			}
		} else if m.screen == screenDataset {
			switch msg.String() {
			case "enter", "\r", "\n":
				return m.selectDataset()
			case "c":
				m.datasetCursor = len(m.datasets)
				return m.selectDataset()
			case "d", "x":
				return m.deleteDataset()
			case "1":
				m.datasetCursor = len(m.datasets) + 1
				return m.selectDataset()
			case "2":
				m.datasetCursor = len(m.datasets) + 2
				return m.selectDataset()
			case "3":
				m.datasetCursor = len(m.datasets) + 3
				return m.selectDataset()
			case "0", "q":
				m.screen = screenHome
				m.datasetCursor = 0
				return m, nil
			}
		}
	case tea.WindowSizeMsg:
		return m, nil
	case genDoneMsg:
		m.screen = screenHome
		m.cursor = 0
		if msg.err != nil {
			m.logMessage("✗ %s thất bại: %s", kindLabel(msg.kind), msg.err.Error())
			// If we were in a mock-all sequence, stop it
			if len(m.mockQueue) > 0 {
				m.mockQueue = nil
				m.mockIndex = 0
				m.activePreset = ""
			}
			return m, nil
		}
		m.logMessage("✓ %s xong", kindLabel(msg.kind))
		// If in a mock-all sequence, continue to next item
		if len(m.mockQueue) > 0 && m.mockIndex < len(m.mockQueue) {
			return m, m.runMockAllNext()
		}
		m.activePreset = ""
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

// runAction executes the action selected in the menu.
func (m *Model) runAction(selected action) (tea.Model, tea.Cmd) {
	switch selected.pending {
	case actionCreateDataset:
		m.screen = screenDataset
		m.refreshDatasets()
		m.datasetCursor = 0
		return m, nil
	case actionStartMock:
		m.screen = screenMock
		m.cursor = 0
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
				m.logMessage("✗ Lỗi chọn tập dữ liệu %s: %v", name, err)
				return m, nil
			}
		} else {
			if err := m.service.Store.CreateDataset(name); err != nil {
				m.status = "✗ " + err.Error()
				m.logMessage("✗ Lỗi tạo tập dữ liệu %s: %v", name, err)
				return m, nil
			}
			if err := m.service.Generator.SetDataset(name); err != nil {
				m.status = "✗ " + err.Error()
				m.logMessage("✗ Lỗi chọn tập dữ liệu %s: %v", name, err)
				return m, nil
			}
		}

		m.refreshDatasets()
		m.status = "✓ Đã tạo và chọn tập dữ liệu: " + name
		m.logMessage("✓ Đã tạo và chọn tập dữ liệu: %s", name)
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
