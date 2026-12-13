package session

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"sync/atomic"
	"time"
)

// OperationState represents the exact lifecycle state of an individual API operation.
type OperationState string

const (
	OpPending        OperationState = "Pending"
	OpRunning        OperationState = "Running"
	OpCompleted      OperationState = "Completed"
	OpFailed         OperationState = "Failed"
	OpSkipped        OperationState = "Skipped"
	OpBlocked        OperationState = "Blocked"
	OpCancelled      OperationState = "Cancelled"
	OpUnknownOutcome OperationState = "Unknown Outcome"
)

// OperationRecord persists the state of an individual planned/executed operation
// so interrupted or cancelled sessions can be safely inspected and recovered.
type OperationRecord struct {
	ID            string         `json:"id"`
	Kind          string         `json:"kind"` // create_user | create_artist | create_track | create_playlist | add_favorite | playback_event | upgrade_premium
	TargetID      string         `json:"target_id,omitempty"`
	ActorUserID   string         `json:"actor_user_id,omitempty"`
	Endpoint      string         `json:"endpoint,omitempty"`
	State         OperationState `json:"state"`
	ErrorCategory string         `json:"error_category,omitempty"`
	ErrorMessage  string         `json:"error_message,omitempty"`
	ResultID      string         `json:"result_id,omitempty"`
	Meta          map[string]any `json:"meta,omitempty"`
	UpdatedAt     time.Time      `json:"updated_at"`
}

// FailureRecord captures an individual backend API failure (secrets redacted).
type FailureRecord struct {
	Operation  string    `json:"operation"`
	Endpoint   string    `json:"endpoint,omitempty"`
	Category   string    `json:"category,omitempty"`
	StatusCode int       `json:"status_code,omitempty"`
	Message    string    `json:"message"`
	OccurredAt time.Time `json:"occurred_at"`
}

// ActionResult captures a simulated application action outcome.
type ActionResult struct {
	ActionType  string         `json:"action_type"`
	ActorUserID string         `json:"actor_user_id,omitempty"`
	TargetID    string         `json:"target_id,omitempty"`
	Status      OperationState `json:"status"`
	Summary     string         `json:"summary"`
	Details     map[string]any `json:"details,omitempty"`
	ExecutedAt  time.Time      `json:"executed_at"`
}

// Record is the persisted metadata for a mock execution session.
type Record struct {
	ID                  string              `json:"session_id"`
	DatasetID           string              `json:"dataset_id"`
	OperationType       string              `json:"operation_type"`
	OperationName       string              `json:"operation_name"`
	BackendURL          string              `json:"backend_url"`
	Config              map[string]any      `json:"config,omitempty"`
	Status              string              `json:"status"` // running | completed | partial | failed | cancelled
	StartedAt           time.Time           `json:"started_at"`
	FinishedAt          *time.Time          `json:"finished_at,omitempty"`
	DurationSeconds     int                 `json:"duration_seconds"`
	APIRequestCount     int                 `json:"api_request_count"`
	SuccessCount        int                 `json:"success_count"`
	FailureCount        int                 `json:"failure_count"`
	SkippedCount        int                 `json:"skipped_count"`
	BlockedCount        int                 `json:"blocked_count"`
	CancelledCount      int                 `json:"cancelled_count"`
	UnknownOutcomeCount int                 `json:"unknown_outcome_count"`
	GeneratedIDs        map[string][]string `json:"generated_ids,omitempty"`
	ModifiedIDs         map[string][]string `json:"modified_ids,omitempty"`
	Operations          []OperationRecord   `json:"operations,omitempty"`
	Actions             []ActionResult      `json:"actions,omitempty"`
	Failures            []FailureRecord     `json:"failures,omitempty"`
	ExportDir           string              `json:"export_dir,omitempty"`
	CancellationNote    string              `json:"cancellation_note,omitempty"`
}

// IsRecoverable reports whether the session has incomplete or unknown-outcome operations
// that can be safely inspected and resumed after cancellation or application restart.
func (r *Record) IsRecoverable() bool {
	if r.Status == "completed" {
		return false
	}
	for _, op := range r.Operations {
		if op.State == OpPending || op.State == OpCancelled || op.State == OpUnknownOutcome || op.State == OpRunning {
			return true
		}
	}
	return false
}

// Manager persists session history under sessions/<session-id>/session.json.
type Manager struct {
	mu       sync.RWMutex
	baseDir  string
	sessions map[string]*Record
	seq      atomic.Int64
}

func NewManager(baseDir string) (*Manager, error) {
	if err := os.MkdirAll(baseDir, 0o755); err != nil {
		return nil, fmt.Errorf("create sessions dir: %w", err)
	}
	m := &Manager{
		baseDir:  baseDir,
		sessions: make(map[string]*Record),
	}
	_ = m.loadExisting()
	m.seq.Store(int64(len(m.sessions)))
	return m, nil
}

func (m *Manager) loadExisting() error {
	entries, err := os.ReadDir(m.baseDir)
	if err != nil {
		return err
	}
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(m.baseDir, e.Name(), "session.json"))
		if err != nil {
			continue
		}
		var rec Record
		if json.Unmarshal(raw, &rec) == nil && rec.ID != "" {
			// Any session still marked "running" from a prior process crash is interrupted
			if rec.Status == "running" {
				rec.Status = "partial"
				rec.CancellationNote = "Session was interrupted before completion; recoverable operations preserved."
				for i := range rec.Operations {
					if rec.Operations[i].State == OpRunning {
						rec.Operations[i].State = OpUnknownOutcome
					}
				}
			}
			m.sessions[rec.ID] = &rec
		}
	}
	return nil
}

func (m *Manager) NextID() string {
	return fmt.Sprintf("session-%03d", m.seq.Add(1))
}

func (m *Manager) Get(id string) (*Record, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	r, ok := m.sessions[id]
	if !ok {
		return nil, fmt.Errorf("session %q not found", id)
	}
	cp := cloneRecord(r)
	return cp, nil
}

func (m *Manager) Save(rec *Record) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	cp := cloneRecord(rec)
	m.sessions[cp.ID] = cp

	dir := filepath.Join(m.baseDir, cp.ID)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(cp, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, "session.json"), raw, 0o644)
}

func (m *Manager) List() []*Record {
	m.mu.RLock()
	defer m.mu.RUnlock()

	out := make([]*Record, 0, len(m.sessions))
	for _, r := range m.sessions {
		out = append(out, cloneRecord(r))
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].StartedAt.After(out[j].StartedAt)
	})
	return out
}

func (m *Manager) TotalSuccessfulOps() int {
	m.mu.RLock()
	defer m.mu.RUnlock()
	total := 0
	for _, r := range m.sessions {
		total += r.SuccessCount
	}
	return total
}

func cloneRecord(src *Record) *Record {
	if src == nil {
		return nil
	}
	cp := *src
	cp.Operations = append([]OperationRecord(nil), src.Operations...)
	cp.Actions = append([]ActionResult(nil), src.Actions...)
	cp.Failures = append([]FailureRecord(nil), src.Failures...)
	if src.GeneratedIDs != nil {
		cp.GeneratedIDs = make(map[string][]string, len(src.GeneratedIDs))
		for k, v := range src.GeneratedIDs {
			cp.GeneratedIDs[k] = append([]string(nil), v...)
		}
	}
	if src.ModifiedIDs != nil {
		cp.ModifiedIDs = make(map[string][]string, len(src.ModifiedIDs))
		for k, v := range src.ModifiedIDs {
			cp.ModifiedIDs[k] = append([]string(nil), v...)
		}
	}
	return &cp
}
