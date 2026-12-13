package dataset

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
)

type indexFile struct {
	Version         string    `json:"version"`
	ActiveDatasetID string    `json:"active_dataset_id"`
	UpdatedAt       time.Time `json:"updated_at"`
	DatasetIDs      []string  `json:"dataset_ids"`
}

// Manager persists independent dataset manifests on the local filesystem.
// Each predefined profile (small, medium, large) and each custom dataset has
// its own isolated manifest file storing actual backend-returned entity IDs.
type Manager struct {
	mu          sync.RWMutex
	baseDir     string
	backendURL  string
	environment string
	activeID    string
	manifests   map[string]*Manifest
}

// NewManager initializes the local datasets directory and predefined profiles.
func NewManager(baseDir, backendURL, environment string) (*Manager, error) {
	for _, sub := range []string{"", "small", "medium", "large", "custom"} {
		if err := os.MkdirAll(filepath.Join(baseDir, sub), 0o755); err != nil {
			return nil, fmt.Errorf("create datasets dir: %w", err)
		}
	}

	m := &Manager{
		baseDir:     baseDir,
		backendURL:  backendURL,
		environment: environment,
		manifests:   make(map[string]*Manifest),
	}
	_ = m.loadAll()
	m.ensurePredefined()
	if err := m.saveIndex(); err != nil {
		return nil, err
	}
	return m, nil
}

func (m *Manager) manifestPath(id string, profile Profile) string {
	if profile == ProfileCustom {
		return filepath.Join(m.baseDir, "custom", id, "manifest.json")
	}
	return filepath.Join(m.baseDir, string(profile), "manifest.json")
}

func (m *Manager) loadAll() error {
	raw, err := os.ReadFile(filepath.Join(m.baseDir, "index.json"))
	if err == nil {
		var idx indexFile
		if json.Unmarshal(raw, &idx) == nil {
			m.activeID = idx.ActiveDatasetID
		}
	}

	// Load predefined profiles
	for _, p := range []Profile{ProfileSmall, ProfileMedium, ProfileLarge} {
		path := m.manifestPath(string(p), p)
		if data, err := os.ReadFile(path); err == nil {
			var mf Manifest
			if json.Unmarshal(data, &mf) == nil && mf.ID != "" {
				mf.RecomputeStats()
				m.manifests[mf.ID] = &mf
			}
		}
	}

	// Load custom datasets
	customEntries, err := os.ReadDir(filepath.Join(m.baseDir, "custom"))
	if err == nil {
		for _, e := range customEntries {
			if !e.IsDir() {
				continue
			}
			path := filepath.Join(m.baseDir, "custom", e.Name(), "manifest.json")
			if data, err := os.ReadFile(path); err == nil {
				var mf Manifest
				if json.Unmarshal(data, &mf) == nil && mf.ID != "" {
					mf.RecomputeStats()
					m.manifests[mf.ID] = &mf
				}
			}
		}
	}
	return nil
}

func (m *Manager) ensurePredefined() {
	now := time.Now().UTC()
	defs := []struct {
		id      string
		name    string
		profile Profile
		desc    string
	}{
		{"small", "Small Dataset", ProfileSmall, "Compact dataset for quick API smoke testing."},
		{"medium", "Medium Dataset", ProfileMedium, "Balanced dataset for staging and feature testing."},
		{"large", "Large Dataset", ProfileLarge, "High-volume dataset for stress and analytics testing."},
	}
	for _, d := range defs {
		if _, exists := m.manifests[d.id]; exists {
			continue
		}
		mf := &Manifest{
			ID:          d.id,
			Name:        d.name,
			Profile:     d.profile,
			Status:      StatusNotGenerated,
			Description: d.desc,
			BackendURL:  m.backendURL,
			Environment: m.environment,
			Config:      PredefinedConfig(d.profile),
			Users:       []UserRef{},
			Artists:     []ArtistRef{},
			Tracks:      []TrackRef{},
			Playlists:   []PlaylistRef{},
			Favorites:   []FavoriteRef{},
			CreatedAt:   now,
			UpdatedAt:   now,
		}
		m.manifests[d.id] = mf
		_ = m.saveManifestLocked(mf)
	}
}

func (m *Manager) saveManifestLocked(mf *Manifest) error {
	mf.RecomputeStats()
	mf.UpdatedAt = time.Now().UTC()
	path := m.manifestPath(mf.ID, mf.Profile)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(mf, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(path, raw)
}

func (m *Manager) saveIndex() error {
	ids := make([]string, 0, len(m.manifests))
	for id := range m.manifests {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	idx := indexFile{
		Version:         "2.0",
		ActiveDatasetID: m.activeID,
		UpdatedAt:       time.Now().UTC(),
		DatasetIDs:      ids,
	}
	raw, err := json.MarshalIndent(idx, "", "  ")
	if err != nil {
		return err
	}
	return writeAtomic(filepath.Join(m.baseDir, "index.json"), raw)
}

// List returns all manifests ordered small -> medium -> large -> custom.
func (m *Manager) List() []*Manifest {
	m.mu.RLock()
	defer m.mu.RUnlock()

	order := map[string]int{"small": 0, "medium": 1, "large": 2}
	out := make([]*Manifest, 0, len(m.manifests))
	for _, mf := range m.manifests {
		cp := cloneManifest(mf)
		cp.IsActive = mf.ID == m.activeID
		out = append(out, cp)
	}
	sort.Slice(out, func(i, j int) bool {
		oi, oki := order[out[i].ID]
		oj, okj := order[out[j].ID]
		if oki && okj {
			return oi < oj
		}
		if oki != okj {
			return oki
		}
		return out[i].CreatedAt.Before(out[j].CreatedAt)
	})
	return out
}

// Get retrieves a copy of a dataset manifest by ID.
func (m *Manager) Get(id string) (*Manifest, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()

	mf, ok := m.manifests[id]
	if !ok {
		return nil, fmt.Errorf("dataset %q not found", id)
	}
	cp := cloneManifest(mf)
	cp.IsActive = mf.ID == m.activeID
	return cp, nil
}

// GetActive returns the currently active dataset manifest, or nil if none is loaded.
func (m *Manager) GetActive() *Manifest {
	m.mu.RLock()
	defer m.mu.RUnlock()

	if m.activeID == "" {
		return nil
	}
	mf, ok := m.manifests[m.activeID]
	if !ok {
		return nil
	}
	cp := cloneManifest(mf)
	cp.IsActive = true
	return cp
}

// CreateCustom registers a new isolated custom dataset manifest.
func (m *Manager) CreateCustom(name, desc string, cfg Config) (*Manifest, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, fmt.Errorf("dataset name is required")
	}
	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	if cfg.Seed == 0 {
		cfg.Seed = time.Now().UnixNano()
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	now := time.Now().UTC()
	id := "custom-" + strings.ToLower(uuid.NewString()[:8])
	mf := &Manifest{
		ID:          id,
		Name:        name,
		Profile:     ProfileCustom,
		Status:      StatusNotGenerated,
		Description: desc,
		BackendURL:  m.backendURL,
		Environment: m.environment,
		Config:      cfg,
		Users:       []UserRef{},
		Artists:     []ArtistRef{},
		Tracks:      []TrackRef{},
		Playlists:   []PlaylistRef{},
		Favorites:   []FavoriteRef{},
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	m.manifests[id] = mf
	if err := m.saveManifestLocked(mf); err != nil {
		return nil, err
	}
	if err := m.saveIndex(); err != nil {
		return nil, err
	}
	return cloneManifest(mf), nil
}

// SelectOrReuse switches the active dataset to id.
// Returns (manifest, alreadyInitialized, error).
// Never regenerates or appends duplicates if already initialized.
func (m *Manager) SelectOrReuse(id string) (*Manifest, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	mf, ok := m.manifests[id]
	if !ok {
		return nil, false, fmt.Errorf("dataset %q not found", id)
	}
	if mf.Status == StatusReady || mf.Status == StatusLoaded || mf.Status == StatusPartial {
		now := time.Now().UTC()
		mf.LastLoadedAt = &now
		if mf.Status == StatusReady {
			mf.Status = StatusLoaded
		}
		m.activeID = mf.ID
		_ = m.saveManifestLocked(mf)
		_ = m.saveIndex()
		cp := cloneManifest(mf)
		cp.IsActive = true
		return cp, true, nil
	}
	return cloneManifest(mf), false, nil
}

// Save persists updates to a manifest and optionally marks it active.
func (m *Manager) Save(mf *Manifest, setActive bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	cp := cloneManifest(mf)
	m.manifests[cp.ID] = cp
	if setActive {
		now := time.Now().UTC()
		cp.LastLoadedAt = &now
		m.activeID = cp.ID
	}
	if err := m.saveManifestLocked(cp); err != nil {
		return err
	}
	return m.saveIndex()
}

// Reset clears all stored entity references for a dataset manifest.
// Predefined profiles (small, medium, large) are reset back to StatusNotGenerated
// so they can be cleanly regenerated; custom datasets are removed from disk and index.
func (m *Manager) Reset(id string) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	mf, ok := m.manifests[id]
	if !ok {
		return fmt.Errorf("dataset %q not found", id)
	}
	if m.activeID == id {
		m.activeID = ""
	}
	if mf.Profile == ProfileCustom {
		delete(m.manifests, id)
		_ = os.RemoveAll(filepath.Join(m.baseDir, "custom", id))
		return m.saveIndex()
	}

	mf.Status = StatusNotGenerated
	mf.Users = []UserRef{}
	mf.Artists = []ArtistRef{}
	mf.Tracks = []TrackRef{}
	mf.Playlists = []PlaylistRef{}
	mf.Favorites = []FavoriteRef{}
	mf.Follows = []FollowRef{}
	mf.ListeningCnt = 0
	mf.IsActive = false
	mf.LastLoadedAt = nil
	mf.LastError = ""
	if err := m.saveManifestLocked(mf); err != nil {
		return err
	}
	return m.saveIndex()
}

func cloneManifest(src *Manifest) *Manifest {
	if src == nil {
		return nil
	}
	cp := *src
	cp.Users = append([]UserRef(nil), src.Users...)
	cp.Artists = append([]ArtistRef(nil), src.Artists...)
	cp.Tracks = append([]TrackRef(nil), src.Tracks...)
	cp.Playlists = append([]PlaylistRef(nil), src.Playlists...)
	cp.Favorites = append([]FavoriteRef(nil), src.Favorites...)
	cp.Follows = append([]FollowRef(nil), src.Follows...)
	return &cp
}

func writeAtomic(path string, data []byte) error {
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return os.WriteFile(path, data, 0o644)
	}
	return nil
}
