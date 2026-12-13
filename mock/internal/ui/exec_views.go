package ui

import (
	"fmt"
	"strings"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"

	"github.com/jimtrung/music-streaming-mock-data/internal/progress"
)

func (m Model) updateExecution(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	switch msg.String() {
	case "esc":
		m.screen = ScreenDashboard
		m.cursor = 0
		return m, nil
	case "p":
		if m.activeRun != nil && m.execSnap != nil && (m.execSnap.Status == "running" || m.execSnap.Status == "paused") {
			if m.activeRun.Controller.IsPaused() {
				m.activeRun.Controller.Resume()
				m.activeRun.Tracker.SetStatus("running")
				m.activeRun.Tracker.Log(progress.LogInfo, "Session resumed.")
			} else {
				m.activeRun.Controller.Pause()
				m.activeRun.Tracker.SetStatus("paused")
				m.activeRun.Tracker.Log(progress.LogWarning, "Session paused.")
			}
		}
	case "x":
		if m.activeRun != nil {
			m.activeRun.Controller.Cancel()
		}
	case "s":
		m.screen = ScreenSummary
	case "up", "k":
		m.autoScroll = false
		if m.logScroll > 0 {
			m.logScroll--
		}
	case "down", "j":
		if m.logScroll < len(m.execLogs)-1 {
			m.logScroll++
		} else {
			m.autoScroll = true
		}
	}
	return m, nil
}

func (m Model) viewExecution(w int) string {
	if m.execSnap == nil {
		return stylePanel.Width(w - 2).Render("No active session.")
	}
	s := m.execSnap

	barW := min(54, max(16, w-24))
	topLines := []string{
		fmt.Sprintf("%s  %s   %s",
			styleTitle.Render(s.SessionID+" — "+s.Operation),
			renderStatusBadge(s.Status),
			styleSub.Render("Dataset: "+s.DatasetID),
		),
		fmt.Sprintf("Started: %s  •  Elapsed: %ds  •  ETA: %ds  •  Speed: %.1f req/s  •  Concurrency: %d",
			s.StartedAt.Local().Format("15:04:05"), s.ElapsedSeconds, s.ETASeconds, s.RequestsPerSec, s.ActiveConcurrency),
		"",
		renderProgressBar(s.Percent, barW),
		fmt.Sprintf("Planned: %d  •  %s  •  %s  •  %s  •  %s  •  %s",
			s.ExpectedTotal,
			logSuccess.Render(fmt.Sprintf("Completed: %d", s.Succeeded)),
			logWarn.Render(fmt.Sprintf("Skipped: %d", s.Skipped)),
			logWarn.Render(fmt.Sprintf("Blocked: %d", s.Blocked)),
			logWarn.Render(fmt.Sprintf("Unknown: %d", s.UnknownOutcome)),
			logErr.Render(fmt.Sprintf("Failed: %d", s.Failed)),
		),
	}
	if s.ExportDir != "" {
		topLines = append(topLines, logSuccess.Render("Auto JSON Export: "+s.ExportDir))
	}
	topPanel := styleActivePanel.Width(w - 2).Render(strings.Join(topLines, "\n"))

	// Stages panel
	var stageLines []string
	stageLines = append(stageLines, styleSection.Render("EXECUTION STAGES"))
	for i, st := range s.Stages {
		icon := "○"
		lbl := styleSub.Render(st)
		if i < s.StageIndex || s.Status == "completed" {
			icon = "✓"
			lbl = logSuccess.Render(st)
		} else if i == s.StageIndex {
			icon = "▸"
			lbl = logInfo.Render(st)
		}
		stageLines = append(stageLines, fmt.Sprintf(" %s %d. %s", icon, i+1, lbl))
	}

	// Scrollable live logs panel
	maxRows := max(6, m.height-20)
	var logLines []string
	logLines = append(logLines, styleSection.Render(fmt.Sprintf("LIVE API LOGS (%d)", len(m.execLogs))))
	if len(m.execLogs) == 0 {
		logLines = append(logLines, styleSub.Render("Waiting for execution logs..."))
	} else {
		end := len(m.execLogs)
		if !m.autoScroll && m.logScroll+1 < end {
			end = m.logScroll + 1
		}
		start := max(0, end-maxRows)
		for _, entry := range m.execLogs[start:end] {
			ts := entry.Timestamp.Local().Format("15:04:05")
			lvl := logInfo.Render("[INFO]")
			switch entry.Level {
			case progress.LogSuccess:
				lvl = logSuccess.Render("[SUCCESS]")
			case progress.LogWarning:
				lvl = logWarn.Render("[WARNING]")
			case progress.LogError:
				lvl = logErr.Render("[ERROR]")
			}
			logLines = append(logLines, fmt.Sprintf("%s %s %s", styleSub.Render(ts), lvl, entry.Message))
		}
	}

	if w >= 100 {
		sw := 36
		lw := w - sw - 5
		return lipgloss.JoinVertical(lipgloss.Left, topPanel,
			lipgloss.JoinHorizontal(lipgloss.Top,
				stylePanel.Width(sw).Render(strings.Join(stageLines, "\n")),
				" ",
				stylePanel.Width(lw).Render(strings.Join(logLines, "\n")),
			))
	}
	return lipgloss.JoinVertical(lipgloss.Left, topPanel,
		stylePanel.Width(w-2).Render(strings.Join(stageLines, "\n")),
		stylePanel.Width(w-2).Render(strings.Join(logLines, "\n")),
	)
}

func (m Model) updateSummary(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	switch msg.String() {
	case "esc":
		m.screen = ScreenExecution
	case "enter":
		m.screen = ScreenDashboard
		m.cursor = 0
	}
	return m, nil
}

func (m Model) viewSummary(w int) string {
	if m.execSnap == nil {
		return stylePanel.Width(w - 2).Render("No session summary available.")
	}
	s := m.execSnap
	lines := []string{
		styleTitle.Render("Execution Summary — " + s.SessionID),
		"",
		fmt.Sprintf("  Operation   : %s", s.Operation),
		fmt.Sprintf("  Dataset     : %s", s.DatasetID),
		fmt.Sprintf("  Status      : %s", renderStatusBadge(s.Status)),
		fmt.Sprintf("  Elapsed     : %ds", s.ElapsedSeconds),
		fmt.Sprintf("  API Calls   : %d processed (%d completed, %d skipped, %d blocked, %d unknown, %d failed)",
			s.Processed, s.Succeeded, s.Skipped, s.Blocked, s.UnknownOutcome, s.Failed),
	}
	if s.ExportDir != "" {
		lines = append(lines, "", styleSection.Render("AUTOMATIC JSON EXPORT"), "  "+s.ExportDir)
	}
	if m.execRecord != nil && m.execRecord.CancellationNote != "" {
		lines = append(lines, "", logWarn.Render("  Note: "+m.execRecord.CancellationNote))
	}
	lines = append(lines, "", styleSub.Render("Press Esc to return to monitor, or Enter to return to Dashboard."))
	return styleActivePanel.Width(w - 2).Render(strings.Join(lines, "\n"))
}

func (m Model) updateHistory(msg tea.KeyMsg) (tea.Model, tea.Cmd) {
	sessions := m.eng.Sessions.List()
	switch msg.String() {
	case "esc":
		m.screen = ScreenDashboard
		m.cursor = 2
	case "up", "k":
		if m.cursor > 0 {
			m.cursor--
		}
	case "down", "j":
		if m.cursor < len(sessions)-1 {
			m.cursor++
		}
	case "enter":
		if m.cursor >= 0 && m.cursor < len(sessions) {
			chosen := sessions[m.cursor]
			if !chosen.IsRecoverable() {
				m.notice = fmt.Sprintf("Session %s is %s and has no incomplete operations to recover.", chosen.ID, chosen.Status)
				return m, nil
			}
			handle, err := m.eng.RecoverSession(chosen.ID)
			if err != nil {
				m.errMsg = err.Error()
				return m, nil
			}
			return m, m.attachRun(handle)
		}
	}
	return m, nil
}

func (m Model) viewHistory(w int) string {
	sessions := m.eng.Sessions.List()
	lines := []string{
		styleTitle.Render(fmt.Sprintf("Session History (%d sessions)", len(sessions))),
		"",
	}
	if len(sessions) == 0 {
		lines = append(lines, styleSub.Render("No mock sessions recorded yet."))
	}
	for i, s := range sessions {
		if i >= 14 {
			break
		}
		recTag := ""
		if s.IsRecoverable() {
			recTag = " " + badgeYellow.Render("RECOVERABLE")
		}
		row := fmt.Sprintf("%-11s %-24s %s%s  ds:%-8s ok:%-3d blk:%-2d unk:%-2d fail:%-2d %ds",
			s.ID, s.OperationName, renderStatusBadge(s.Status), recTag, s.DatasetID, s.SuccessCount, s.BlockedCount, s.UnknownOutcomeCount, s.FailureCount, s.DurationSeconds)
		if i == m.cursor {
			lines = append(lines, "▸ "+styleSelected.Render(s.ID+" "+s.OperationName)+"  "+renderStatusBadge(s.Status))
			if s.ExportDir != "" {
				lines = append(lines, "    "+styleSub.Render("Export: "+s.ExportDir))
			}
		} else {
			lines = append(lines, "  "+row)
		}
	}
	return styleActivePanel.Width(w - 2).Render(strings.Join(lines, "\n"))
}
