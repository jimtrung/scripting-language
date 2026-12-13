package ui

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/charmbracelet/bubbles/textinput"
	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"

	"github.com/jimtrung/music-streaming-mock-data/internal/dataset"
	"github.com/jimtrung/music-streaming-mock-data/internal/engine"
	"github.com/jimtrung/music-streaming-mock-data/internal/progress"
	"github.com/jimtrung/music-streaming-mock-data/internal/session"
)

// Screen identifies the active TUI screen.
type Screen int

const (
	ScreenDashboard Screen = iota
	ScreenDatasetSelect
	ScreenDatasetDeleteConfirm
	ScreenCustomDataset
	ScreenCustomReview
	ScreenOpsMenu
	ScreenOpGenerateNew
	ScreenOpAddDataType
	ScreenOpAddDataPicker
	ScreenOpAddDataConfig
	ScreenOpActionsMenu
	ScreenOpActionConfig
	ScreenExecution
	ScreenSummary
	ScreenSessionHistory
)

type healthMsg struct {
	online bool
	err    error
}

type progressTickMsg struct {
	snap progress.Snapshot
}

type runDoneMsg struct {
	rec *session.Record
}

type pickerEntry struct {
	ID       string
	Title    string
	Subtitle string
}

// Model is the root Bubble Tea model for the standalone API-driven Mock TUI.
type Model struct {
	eng    *engine.Engine
	width  int
	height int

	screen   Screen
	showHelp bool
	cursor   int

	backendOnline bool
	notice        string
	errMsg        string

	// Custom dataset form
	customInputs       []textinput.Model
	customFocus        int
	pendingName        string
	pendingCfg         dataset.Config
	deleteTargetID     string
	deleteReturnScreen Screen

	// Generate new data form
	genInputs []textinput.Model
	genFocus  int

	// Add data to existing entity state
	addEntityType string
	searchInput   textinput.Model
	pickerItems   []pickerEntry
	selectedItem  *pickerEntry
	addSubIdx     int
	addCountInput textinput.Model
	addMetaInput  textinput.Model
	addFocus      int

	// Action simulation state
	selectedAction engine.ActionType
	actionInputs   []textinput.Model
	actionFocus    int
	actionOpt      int

	// Active execution state
	activeRun  *engine.RunHandle
	execSnap   *progress.Snapshot
	execLogs   []progress.LogEntry
	execRecord *session.Record
	logScroll  int
	autoScroll bool
}

// NewModel initializes the standalone Bubble Tea TUI bound to the API-driven Engine.
func NewModel(eng *engine.Engine) Model {
	search := textinput.New()
	search.Placeholder = "Filter by name, username, or ID..."
	search.CharLimit = 64

	addCount := textinput.New()
	addCount.SetValue("3")
	addCount.CharLimit = 6

	addMeta := textinput.New()
	addMeta.Placeholder = "Optional name / genre / bio"
	addMeta.CharLimit = 80

	m := Model{
		eng:           eng,
		width:         112,
		height:        34,
		screen:        ScreenDashboard,
		autoScroll:    true,
		searchInput:   search,
		addCountInput: addCount,
		addMetaInput:  addMeta,
	}
	m.initCustomInputs()
	m.initGenInputs()
	return m
}

func newNumInput(def string) textinput.Model {
	ti := textinput.New()
	ti.SetValue(def)
	ti.CharLimit = 8
	ti.Width = 16
	return ti
}

func (m *Model) initCustomInputs() {
	name := textinput.New()
	name.Placeholder = "e.g. qa-staging-01"
	name.SetValue("custom-dataset")
	name.CharLimit = 40
	name.Width = 28

	m.customInputs = []textinput.Model{
		name,
		newNumInput("10"), // Users
		newNumInput("3"),  // Artists
		newNumInput("12"), // Tracks
		newNumInput("4"),  // Playlists
		newNumInput("3"),  // Tracks/Playlist
		newNumInput("10"), // Favorites
		newNumInput("12"), // Follows
		newNumInput("15"), // Listening Events
		newNumInput("2"),  // Premium Users
		newNumInput("42"), // Seed
	}
	m.customFocus = 0
	m.focusCustom(0)
}

func (m *Model) focusCustom(idx int) {
	for i := range m.customInputs {
		if i == idx {
			m.customInputs[i].Focus()
		} else {
			m.customInputs[i].Blur()
		}
	}
}

func (m *Model) initGenInputs() {
	m.genInputs = []textinput.Model{
		newNumInput("5"), // Users
		newNumInput("2"), // Artists
		newNumInput("6"), // Tracks
		newNumInput("2"), // Playlists
		newNumInput("3"), // Tracks/Playlist
	}
	m.genFocus = 0
	for i := range m.genInputs {
		if i == 0 {
			m.genInputs[i].Focus()
		} else {
			m.genInputs[i].Blur()
		}
	}
}

func (m *Model) initActionInputs(act engine.ActionType) {
	m.selectedAction = act
	m.actionFocus = 0
	m.actionOpt = 0
	switch act {
	case engine.ActionFavoriteTracks:
		m.actionInputs = []textinput.Model{newNumInput("8")}
	case engine.ActionCreatePlaylists:
		m.actionInputs = []textinput.Model{newNumInput("3"), newNumInput("4")}
	case engine.ActionUpgradePremium:
		m.actionInputs = []textinput.Model{newNumInput("2")}
	case engine.ActionFollowArtists:
		m.actionInputs = []textinput.Model{newNumInput("10")}
	}
	for i := range m.actionInputs {
		if i == 0 {
			m.actionInputs[i].Focus()
		} else {
			m.actionInputs[i].Blur()
		}
	}
}

func (m Model) Init() tea.Cmd {
	return m.checkHealthCmd()
}

func (m Model) checkHealthCmd() tea.Cmd {
	return func() tea.Msg {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		ok, err := m.eng.API.Health(ctx)
		return healthMsg{online: ok, err: err}
	}
}

func waitProgressCmd(handle *engine.RunHandle) tea.Cmd {
	return func() tea.Msg {
		snap, ok := <-handle.Tracker.Events()
		if !ok {
			rec := <-handle.Done
			return runDoneMsg{rec: rec}
		}
		return progressTickMsg{snap: snap}
	}
}

func (m *Model) attachRun(handle *engine.RunHandle) tea.Cmd {
	m.activeRun = handle
	snap := handle.Tracker.Snapshot()
	m.execSnap = &snap
	m.execLogs = nil
	m.execRecord = nil
	m.logScroll = 0
	m.autoScroll = true
	m.errMsg = ""
	m.notice = ""
	m.screen = ScreenExecution
	return waitProgressCmd(handle)
}

func (m Model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	switch msg := msg.(type) {
	case tea.WindowSizeMsg:
		m.width = msg.Width
		m.height = msg.Height
		return m, nil

	case healthMsg:
		m.backendOnline = msg.online
		if !msg.online && msg.err != nil {
			m.errMsg = fmt.Sprintf("Backend unreachable at %s (%v)", m.eng.Cfg.APIBaseURL, msg.err)
		} else if msg.online {
			m.errMsg = ""
		}
		return m, nil

	case progressTickMsg:
		cp := msg.snap
		m.execSnap = &cp
		if cp.LatestLog != nil {
			m.execLogs = append(m.execLogs, *cp.LatestLog)
			if m.autoScroll {
				m.logScroll = max(0, len(m.execLogs)-1)
			}
		}
		if m.activeRun != nil {
			return m, waitProgressCmd(m.activeRun)
		}
		return m, nil

	case runDoneMsg:
		m.execRecord = msg.rec
		if m.activeRun != nil {
			snap := m.activeRun.Tracker.Snapshot()
			m.execSnap = &snap
			m.execLogs = m.activeRun.Tracker.Logs()
			if m.autoScroll {
				m.logScroll = max(0, len(m.execLogs)-1)
			}
		}
		return m, nil

	case tea.KeyMsg:
		if msg.String() == "ctrl+c" {
			if m.activeRun != nil {
				m.activeRun.Controller.Cancel()
			}
			return m, tea.Quit
		}
		if msg.String() == "?" {
			m.showHelp = !m.showHelp
			return m, nil
		}
		if m.showHelp && msg.String() == "esc" {
			m.showHelp = false
			return m, nil
		}
		return m.handleKey(msg)
	}
	return m, nil
}

func (m Model) handleKey(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	switch m.screen {
	case ScreenDashboard:
		return m.updateDashboard(msg)
	case ScreenDatasetSelect:
		return m.updateDatasetSelect(msg)
	case ScreenDatasetDeleteConfirm:
		return m.updateDatasetDeleteConfirm(msg)
	case ScreenCustomDataset:
		return m.updateCustomDataset(msg)
	case ScreenCustomReview:
		return m.updateCustomReview(msg)
	case ScreenOpsMenu:
		return m.updateOpsMenu(msg)
	case ScreenOpGenerateNew:
		return m.updateOpGenerateNew(msg)
	case ScreenOpAddDataType:
		return m.updateOpAddDataType(msg)
	case ScreenOpAddDataPicker:
		return m.updateOpAddDataPicker(msg)
	case ScreenOpAddDataConfig:
		return m.updateOpAddDataConfig(msg)
	case ScreenOpActionsMenu:
		return m.updateOpActionsMenu(msg)
	case ScreenOpActionConfig:
		return m.updateOpActionConfig(msg)
	case ScreenExecution:
		return m.updateExecution(msg)
	case ScreenSummary:
		return m.updateSummary(msg)
	case ScreenSessionHistory:
		return m.updateHistory(msg)
	}
	return m, nil
}

func (m Model) View() string {
	w := max(m.width, 64)

	pill := badgeRed.Render("BACKEND OFFLINE")
	if m.backendOnline {
		pill = badgeGreen.Render("BACKEND ONLINE")
	}
	header := styleHeader.Width(w - 2).Render(fmt.Sprintf(
		"RESONANCE API-DRIVEN MOCK & SIMULATION TOOL   %s   %s",
		pill,
		styleSub.Render(fmt.Sprintf("%s [%s]", m.eng.Cfg.APIBaseURL, m.eng.Cfg.Environment)),
	))

	var body string
	if m.showHelp {
		body = m.viewHelp(w)
	} else {
		switch m.screen {
		case ScreenDashboard:
			body = m.viewDashboard(w)
		case ScreenDatasetSelect:
			body = m.viewDatasetSelect(w)
		case ScreenDatasetDeleteConfirm:
			body = m.viewDatasetDeleteConfirm(w)
		case ScreenCustomDataset:
			body = m.viewCustomDataset(w)
		case ScreenCustomReview:
			body = m.viewCustomReview(w)
		case ScreenOpsMenu:
			body = m.viewOpsMenu(w)
		case ScreenOpGenerateNew:
			body = m.viewOpGenerateNew(w)
		case ScreenOpAddDataType:
			body = m.viewOpAddDataType(w)
		case ScreenOpAddDataPicker:
			body = m.viewOpAddDataPicker(w)
		case ScreenOpAddDataConfig:
			body = m.viewOpAddDataConfig(w)
		case ScreenOpActionsMenu:
			body = m.viewOpActionsMenu(w)
		case ScreenOpActionConfig:
			body = m.viewOpActionConfig(w)
		case ScreenExecution:
			body = m.viewExecution(w)
		case ScreenSummary:
			body = m.viewSummary(w)
		case ScreenSessionHistory:
			body = m.viewHistory(w)
		}
	}

	var alerts []string
	if m.errMsg != "" {
		alerts = append(alerts, logErr.Render("✖ "+m.errMsg))
	}
	if m.notice != "" {
		alerts = append(alerts, logSuccess.Render("✓ "+m.notice))
	}

	footer := styleFooter.Width(w - 2).Render(m.footerHint())
	parts := []string{header}
	if len(alerts) > 0 {
		parts = append(parts, strings.Join(alerts, "\n"))
	}
	parts = append(parts, body, footer)
	return lipgloss.JoinVertical(lipgloss.Left, parts...)
}

func (m Model) footerHint() string {
	switch m.screen {
	case ScreenDatasetSelect:
		return "↑/↓: Navigate  •  Enter: Select/Generate  •  d: Delete Old Data  •  Esc: Back  •  ?: Help"
	case ScreenDatasetDeleteConfirm:
		return "Enter: Delete from Backend & Local  •  l: Reset Local Only  •  Esc: Cancel  •  ?: Help"
	case ScreenExecution:
		return "p: Pause/Resume  •  x: Cancel  •  s: Summary  •  ↑/↓: Scroll Logs  •  Esc: Dashboard  •  ?: Help"
	case ScreenCustomDataset, ScreenOpGenerateNew, ScreenOpAddDataConfig, ScreenOpActionConfig:
		return "Tab/↑/↓: Next Field  •  Space: Toggle Option  •  Enter: Confirm/Run  •  Esc: Back  •  ?: Help"
	default:
		return "↑/↓: Navigate  •  Enter: Select  •  Esc: Back  •  r: Check Health  •  ?: Help  •  Ctrl+C: Quit"
	}
}

func (m Model) viewHelp(w int) string {
	lines := []string{
		styleTitle.Render("Keyboard Shortcuts"),
		"",
		"  ↑ / ↓ (or j / k)   Navigate lists or scroll execution logs",
		"  Enter              Select option / confirm / start API operation",
		"  Tab / Shift+Tab    Move between form fields",
		"  Space              Cycle options (visibility, plan, sub-operation)",
		"  Esc                Return to previous screen",
		"  p                  Pause / Resume active session",
		"  x                  Cancel active session safely",
		"  s                  View execution summary & JSON export path",
		"  d                  Delete old data from selected dataset (in Dataset Selection)",
		"  r                  Re-check backend health",
		"  ?                  Toggle this help overlay",
		"  Ctrl+C             Exit application",
		"",
		styleSub.Render("All mock data operations execute strictly through the NestJS backend HTTP APIs."),
	}
	return styleActivePanel.Width(w - 2).Render(strings.Join(lines, "\n"))
}

func parseIntDef(s string, def int) int {
	v, err := strconv.Atoi(strings.TrimSpace(s))
	if err != nil {
		return def
	}
	return v
}
