package tui

import (
	"fmt"
	"path/filepath"
	"time"

	"github.com/charmbracelet/bubbles/textinput"
	tea "github.com/charmbracelet/bubbletea"
	"github.com/jimtrung/music-streaming-mock-data/internal/mock"
	"github.com/jimtrung/music-streaming-mock-data/internal/store"
	"github.com/jimtrung/music-streaming-mock-data/internal/model"
	"github.com/jimtrung/music-streaming-mock-data/internal/swagger"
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
	actionMockUsers
	actionMockProfiles
	actionMockArtists
	actionMockTracks
	actionMockPlaylists
	actionMockPlaylistsTracks
	actionExport
	actionExit
	actionMockAll
	actionSwaggerDocs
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

	mockQueue []genKind
	mockIndex int

	messages []string

	cursor         int
	status         string
	lastExportPath string
	lastExportAt   time.Time
	swaggerShutdown func()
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
	if m.datasetCursor >= len(m.datasets) {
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
	totalRows := len(m.datasets) + 3
	if m.datasetCursor < 0 || m.datasetCursor >= totalRows {
		return m, nil
	}
	row := m.datasetCursor
	if row < len(m.datasets) {
		// Select an existing dataset.
		name := m.datasets[row].Name
		if err := m.service.Generator.SetDataset(name); err != nil {
			m.status = "✗ " + err.Error()
			return m, nil
		}
		m.screen = screenHome
		m.cursor = 0
		m.status = "✓ Đã chọn tập dữ liệu: " + name
		m.refreshDatasets()
		return m, nil
	}

	offset := row - len(m.datasets)
	switch offset {
	case 0:
		// Create new (custom name).
		m.screen = screenInput
		m.pendingAction = actionCreateDataset
		m.prompt = "Tên tập dữ liệu mới"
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
			{key: "large", name: "large", users: 50},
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
		m.refreshDatasets()
		return m, nil
	}

	return m, nil
}

// selectMock handles Enter on the mock submenu: start individual mock or "mock all".
func (m *Model) selectMock() (tea.Model, tea.Cmd) {
	mockActions := mockActionsList()
	if m.cursor < 0 || m.cursor >= len(mockActions) {
		return m, nil
	}
	act := mockActions[m.cursor].pending
	switch act {
	case actionMockAll:
		// Build ordered dependency queue: users → profiles → artists → tracks → playlists
		m.mockQueue = []genKind{genUsers, genProfiles, genArtists, genTracks, genPlaylists}
		m.mockIndex = 0
		m.screen = screenHome
		m.cursor = 0
		m.logMessage("▶ Bắt đầu mock TẤT CẢ dữ liệu (5 bước qua API)...")
		return m, m.runMockAllNext()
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
		return nil
	}
	kind := m.mockQueue[m.mockIndex]
	m.mockIndex++

	// Read preset configurations if available
	cfg := model.GetPresetConfig(m.currentDatasetName())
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
		case tea.KeyUp:
			if m.screen == screenHome {
				m.cursor = (m.cursor - 1 + len(menuActions())) % len(menuActions())
			} else if m.screen == screenDataset {
				total := len(m.datasets) + 3
				if total > 0 {
					m.datasetCursor = (m.datasetCursor - 1 + total) % total
				}
			} else if m.screen == screenMock {
				m.cursor = (m.cursor - 1 + 7) % 7
			}
			return m, nil
		case tea.KeyDown:
			if m.screen == screenHome {
				m.cursor = (m.cursor + 1) % len(menuActions())
			} else if m.screen == screenDataset {
				total := len(m.datasets) + 3
				if total > 0 {
					m.datasetCursor = (m.datasetCursor + 1) % total
				}
			} else if m.screen == screenMock {
				m.cursor = (m.cursor + 1) % 7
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

		// Handle quick number shortcuts
		if m.screen == screenHome {
			switch msg.String() {
			case "1":
				m.cursor = 0
				return m.runAction(menuActions()[0])
			case "2":
				m.cursor = 1
				return m.runAction(menuActions()[1])
			case "3":
				m.cursor = 2
				return m.runAction(menuActions()[2])
			case "4":
				m.cursor = 3
				return m.runAction(menuActions()[3])
			case "0", "q":
				return m.runAction(action{pending: actionExit})
			}
		} else if m.screen == screenMock {
			switch msg.String() {
			case "1":
				m.cursor = 0
				return m.selectMock()
			case "2":
				m.cursor = 1
				return m.selectMock()
			case "3":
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
			case "0", "q":
				m.screen = screenHome
				m.cursor = 0
				return m, nil
			}
		} else if m.screen == screenDataset {
			switch msg.String() {
			case "c":
				m.datasetCursor = len(m.datasets)
				return m.selectDataset()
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
			}
			return m, nil
		}
		m.logMessage("✓ %s xong", kindLabel(msg.kind))
		// If in a mock-all sequence, continue to next item
		if len(m.mockQueue) > 0 && m.mockIndex < len(m.mockQueue) {
			return m, m.runMockAllNext()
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
	case actionSwaggerDocs:
		if m.swaggerShutdown == nil {
			server := swagger.NewServer(swagger.DefaultPort)
			docURL, shutdown, err := server.StartAsync()
			if err != nil {
				m.logMessage("✗ Không thể mở Swagger UI: %v", err)
			} else {
				m.swaggerShutdown = shutdown
				m.logMessage("✓ Swagger API Docs đang chạy tại: %s", docURL)
				_ = swagger.OpenBrowser(docURL)
			}
		} else {
			m.logMessage("✓ Swagger API Docs đã mở tại: http://localhost:%d/docs/", swagger.DefaultPort)
			_ = swagger.OpenBrowser(fmt.Sprintf("http://localhost:%d/docs/", swagger.DefaultPort))
		}
		return m, nil
	case actionExport:
		return m.startExport()
	case actionExit:
		if m.swaggerShutdown != nil {
			m.swaggerShutdown()
		}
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
