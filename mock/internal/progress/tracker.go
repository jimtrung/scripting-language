package progress

import (
	"fmt"
	"sync"
	"time"
)

// LogLevel classifies live execution logs.
type LogLevel string

const (
	LogInfo    LogLevel = "INFO"
	LogSuccess LogLevel = "SUCCESS"
	LogWarning LogLevel = "WARNING"
	LogError   LogLevel = "ERROR"
)

// LogEntry represents a timestamped live log message.
type LogEntry struct {
	Timestamp time.Time `json:"timestamp"`
	Level     LogLevel  `json:"level"`
	Stage     string    `json:"stage,omitempty"`
	Message   string    `json:"message"`
}

// Snapshot is an immutable point-in-time view of execution progress for the TUI.
type Snapshot struct {
	SessionID         string     `json:"session_id"`
	Operation         string     `json:"operation"`
	DatasetID         string     `json:"dataset_id"`
	Status            string     `json:"status"` // running | paused | completed | partial | failed | cancelled
	Stage             string     `json:"stage"`
	StageIndex        int        `json:"stage_index"`
	Stages            []string   `json:"stages"`
	Percent           int        `json:"percent"`
	ExpectedTotal     int        `json:"expected_total"`
	Processed         int        `json:"processed"`
	Succeeded         int        `json:"succeeded"`
	Failed            int        `json:"failed"`
	Skipped           int        `json:"skipped"`
	Blocked           int        `json:"blocked"`
	Cancelled         int        `json:"cancelled"`
	UnknownOutcome    int        `json:"unknown_outcome"`
	RequestsPerSec    float64    `json:"requests_per_sec"`
	ActiveConcurrency int        `json:"active_concurrency"`
	ElapsedSeconds    int        `json:"elapsed_seconds"`
	ETASeconds        int        `json:"eta_seconds"`
	StartedAt         time.Time  `json:"started_at"`
	ExportDir         string     `json:"export_dir,omitempty"`
	LatestLog         *LogEntry  `json:"latest_log,omitempty"`
}

// Tracker collects thread-safe progress, metrics, and live logs during execution
// and emits non-blocking Snapshots to subscribers (such as Bubble Tea).
type Tracker struct {
	mu       sync.Mutex
	snap     Snapshot
	logs     []LogEntry
	events   chan Snapshot
	lastEmit time.Time
}

// NewTracker constructs a Tracker with a buffered non-blocking event channel.
func NewTracker(sessionID, operation, datasetID string, stages []string, expectedTotal int) *Tracker {
	if expectedTotal < 1 {
		expectedTotal = 1
	}
	stage := ""
	if len(stages) > 0 {
		stage = stages[0]
	}
	return &Tracker{
		snap: Snapshot{
			SessionID:     sessionID,
			Operation:     operation,
			DatasetID:     datasetID,
			Status:        "running",
			Stage:         stage,
			StageIndex:    0,
			Stages:        append([]string(nil), stages...),
			ExpectedTotal: expectedTotal,
			StartedAt:     time.Now().UTC(),
		},
		events: make(chan Snapshot, 128),
	}
}

// Events returns the read-only channel of live progress snapshots.
func (t *Tracker) Events() <-chan Snapshot {
	return t.events
}

// Close closes the events channel once execution has fully finished.
func (t *Tracker) Close() {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.events != nil {
		close(t.events)
		t.events = nil
	}
}

func (t *Tracker) SetStatus(status string) {
	t.mu.Lock()
	t.snap.Status = status
	t.recomputeLocked()
	cp := t.snap
	t.mu.Unlock()
	t.emit(cp)
}

func (t *Tracker) SetStage(idx int, name string) {
	t.mu.Lock()
	t.snap.StageIndex = idx
	t.snap.Stage = name
	t.recomputeLocked()
	cp := t.snap
	t.mu.Unlock()
	t.emit(cp)
}

func (t *Tracker) SetExportDir(dir string) {
	t.mu.Lock()
	t.snap.ExportDir = dir
	cp := t.snap
	t.mu.Unlock()
	t.emit(cp)
}

func (t *Tracker) AddConcurrency(delta int) {
	t.mu.Lock()
	t.snap.ActiveConcurrency += delta
	if t.snap.ActiveConcurrency < 0 {
		t.snap.ActiveConcurrency = 0
	}
	t.mu.Unlock()
}

func (t *Tracker) Record(succeeded, failed, skipped int) {
	t.RecordDetailed(succeeded, failed, skipped, 0, 0, 0)
}

func (t *Tracker) RecordDetailed(succeeded, failed, skipped, blocked, cancelled, unknown int) {
	t.mu.Lock()
	t.snap.Succeeded += succeeded
	t.snap.Failed += failed
	t.snap.Skipped += skipped
	t.snap.Blocked += blocked
	t.snap.Cancelled += cancelled
	t.snap.UnknownOutcome += unknown
	t.snap.Processed = t.snap.Succeeded + t.snap.Failed + t.snap.Skipped + t.snap.Blocked + t.snap.Cancelled + t.snap.UnknownOutcome
	t.recomputeLocked()
	shouldEmit := time.Since(t.lastEmit) >= 80*time.Millisecond || t.snap.Processed >= t.snap.ExpectedTotal
	var cp Snapshot
	if shouldEmit {
		t.lastEmit = time.Now()
		cp = t.snap
	}
	t.mu.Unlock()
	if shouldEmit {
		t.emit(cp)
	}
}

func (t *Tracker) Log(level LogLevel, format string, args ...any) {
	entry := LogEntry{
		Timestamp: time.Now().UTC(),
		Level:     level,
		Message:   fmt.Sprintf(format, args...),
	}
	t.mu.Lock()
	entry.Stage = t.snap.Stage
	t.logs = append(t.logs, entry)
	t.recomputeLocked()
	cp := t.snap
	cp.LatestLog = &entry
	t.mu.Unlock()
	t.emit(cp)
}

func (t *Tracker) Snapshot() Snapshot {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.recomputeLocked()
	return t.snap
}

func (t *Tracker) Logs() []LogEntry {
	t.mu.Lock()
	defer t.mu.Unlock()
	out := make([]LogEntry, len(t.logs))
	copy(out, t.logs)
	return out
}

func (t *Tracker) recomputeLocked() {
	elapsed := time.Since(t.snap.StartedAt).Seconds()
	if elapsed < 0 {
		elapsed = 0
	}
	t.snap.ElapsedSeconds = int(elapsed)
	if t.snap.ExpectedTotal > 0 {
		pct := (t.snap.Processed * 100) / t.snap.ExpectedTotal
		if pct > 100 {
			pct = 100
		}
		t.snap.Percent = pct
	}
	if elapsed > 0.05 && t.snap.Processed > 0 {
		t.snap.RequestsPerSec = float64(t.snap.Processed) / elapsed
		rem := t.snap.ExpectedTotal - t.snap.Processed
		if rem > 0 && t.snap.RequestsPerSec > 0 {
			t.snap.ETASeconds = int(float64(rem) / t.snap.RequestsPerSec)
		} else {
			t.snap.ETASeconds = 0
		}
	}
}

func (t *Tracker) emit(cp Snapshot) {
	t.mu.Lock()
	ch := t.events
	t.mu.Unlock()
	if ch == nil {
		return
	}
	select {
	case ch <- cp:
	default:
	}
}
