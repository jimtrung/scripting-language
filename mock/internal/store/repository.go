package store

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"

	"github.com/jimtrung/music-streaming-mock-data/internal/model"
)

// DataIndex tracks all generated data with metadata.
type DataIndex struct {
	Version     string                  `json:"version"`
	LastUpdated time.Time               `json:"lastUpdated"`
	Datasets    map[string]*DatasetMeta `json:"datasets"`
}

// DatasetMeta stores metadata about a generated dataset.
type DatasetMeta struct {
	Name          string    `json:"name"`
	CreatedAt     time.Time `json:"createdAt"`
	LastUpdated   time.Time `json:"lastUpdated"`
	Path          string    `json:"path"`
	UserCount     int       `json:"userCount"`
	ArtistCount   int       `json:"artistCount"`
	TrackCount    int       `json:"trackCount"`
	PlaylistCount int       `json:"playlistCount"`
	ProfileCount  int       `json:"profileCount"`
	Status        string    `json:"status"` // "in-progress", "complete", "partial"
}

// DataRepository manages the centralized storage of generated mock data.
type DataRepository struct {
	mu        sync.RWMutex
	repoPath  string
	dataIndex *DataIndex
}

// NewDataRepository creates a new data repository instance.
func NewDataRepository(repoPath string) (*DataRepository, error) {
	if err := os.MkdirAll(repoPath, 0o755); err != nil {
		return nil, fmt.Errorf("failed to create repository path: %w", err)
	}

	repo := &DataRepository{
		repoPath: repoPath,
		dataIndex: &DataIndex{
			Version:  "1.0",
			Datasets: make(map[string]*DatasetMeta),
		},
	}

	if err := repo.loadIndex(); err != nil {
		return nil, fmt.Errorf("failed to load data index: %w", err)
	}

	return repo, nil
}

// GetDataPath returns the path for a specific dataset.
func (r *DataRepository) GetDataPath(datasetName string) string {
	return filepath.Join(r.repoPath, datasetName)
}

// CreateDataset creates a new dataset with initial metadata.
func (r *DataRepository) CreateDataset(datasetName string) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	datasetPath := r.GetDataPath(datasetName)
	if err := os.MkdirAll(datasetPath, 0o755); err != nil {
		return fmt.Errorf("failed to create dataset directory: %w", err)
	}

	now := time.Now()
	r.dataIndex.Datasets[datasetName] = &DatasetMeta{
		Name:        datasetName,
		CreatedAt:   now,
		LastUpdated: now,
		Path:        datasetPath,
		Status:      "in-progress",
	}

	r.dataIndex.LastUpdated = time.Now()
	return r.saveIndex()
}

// SaveUsers saves generated users and updates the dataset index.
func (r *DataRepository) SaveUsers(datasetName string, users []model.UserJSON) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	datasetPath := r.GetDataPath(datasetName)
	if err := os.MkdirAll(datasetPath, 0o755); err != nil {
		return fmt.Errorf("failed to create dataset directory: %w", err)
	}

	if err := r.writeJSONFile(filepath.Join(datasetPath, "users.json"), users); err != nil {
		return err
	}

	return r.updateDatasetIndex(datasetName, func(meta *DatasetMeta) {
		meta.UserCount = len(users)
	})
}

// SaveProfiles saves generated profiles and updates the dataset index.
func (r *DataRepository) SaveProfiles(datasetName string, profiles []model.ProfileJSON) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	datasetPath := r.GetDataPath(datasetName)
	if err := os.MkdirAll(datasetPath, 0o755); err != nil {
		return fmt.Errorf("failed to create dataset directory: %w", err)
	}

	if err := r.writeJSONFile(filepath.Join(datasetPath, "profiles.json"), profiles); err != nil {
		return err
	}

	return r.updateDatasetIndex(datasetName, func(meta *DatasetMeta) {
		meta.ProfileCount = len(profiles)
	})
}

// SaveArtists saves generated artists and updates the dataset index.
func (r *DataRepository) SaveArtists(datasetName string, artists []model.ArtistJSON) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	datasetPath := r.GetDataPath(datasetName)
	if err := os.MkdirAll(datasetPath, 0o755); err != nil {
		return fmt.Errorf("failed to create dataset directory: %w", err)
	}

	if err := r.writeJSONFile(filepath.Join(datasetPath, "artists.json"), artists); err != nil {
		return err
	}

	return r.updateDatasetIndex(datasetName, func(meta *DatasetMeta) {
		meta.ArtistCount = len(artists)
	})
}

// SaveTracks saves generated tracks and updates the dataset index.
func (r *DataRepository) SaveTracks(datasetName string, tracks []model.TrackJSON) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	datasetPath := r.GetDataPath(datasetName)
	if err := os.MkdirAll(datasetPath, 0o755); err != nil {
		return fmt.Errorf("failed to create dataset directory: %w", err)
	}

	if err := r.writeJSONFile(filepath.Join(datasetPath, "tracks.json"), tracks); err != nil {
		return err
	}

	return r.updateDatasetIndex(datasetName, func(meta *DatasetMeta) {
		meta.TrackCount = len(tracks)
	})
}

// SavePlaylists saves generated playlists and updates the dataset index.
func (r *DataRepository) SavePlaylists(datasetName string, playlists []model.PlaylistJSON) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	datasetPath := r.GetDataPath(datasetName)
	if err := os.MkdirAll(datasetPath, 0o755); err != nil {
		return fmt.Errorf("failed to create dataset directory: %w", err)
	}

	if err := r.writeJSONFile(filepath.Join(datasetPath, "playlists.json"), playlists); err != nil {
		return err
	}

	return r.updateDatasetIndex(datasetName, func(meta *DatasetMeta) {
		meta.PlaylistCount = len(playlists)
	})
}

// SavePlaylistTracks saves playlist-track relationships and updates the dataset index.
func (r *DataRepository) SavePlaylistTracks(datasetName string, playlistTracks []model.PlaylistTrackJSON) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	datasetPath := r.GetDataPath(datasetName)
	if err := os.MkdirAll(datasetPath, 0o755); err != nil {
		return fmt.Errorf("failed to create dataset directory: %w", err)
	}

	if err := r.writeJSONFile(filepath.Join(datasetPath, "playlist_tracks.json"), playlistTracks); err != nil {
		return err
	}

	return r.updateDatasetIndex(datasetName, func(meta *DatasetMeta) {
		meta.LastUpdated = time.Now()
	})
}

// SaveAllData saves the entire generated dataset and marks it as complete.
func (r *DataRepository) SaveAllData(datasetName string, mockData *model.MockDataJSON) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	datasetPath := r.GetDataPath(datasetName)
	if err := os.MkdirAll(datasetPath, 0o755); err != nil {
		return fmt.Errorf("failed to create dataset directory: %w", err)
	}

	if err := r.writeJSONFile(filepath.Join(datasetPath, "complete_dataset.json"), mockData); err != nil {
		return err
	}

	return r.updateDatasetIndex(datasetName, func(meta *DatasetMeta) {
		meta.UserCount = len(mockData.Users)
		meta.ArtistCount = len(mockData.Artists)
		meta.TrackCount = len(mockData.Tracks)
		meta.PlaylistCount = len(mockData.Playlists)
		meta.ProfileCount = len(mockData.Profiles)
		meta.Status = "complete"
	})
}

// LoadAllData loads the complete dataset from the repository.
// If complete_dataset.json does not exist, it falls back to reading individual entity files.
// If no files exist yet (e.g. newly created dataset), it returns an empty MockDataJSON without error.
func (r *DataRepository) LoadAllData(datasetName string) (*model.MockDataJSON, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	datasetPath := r.GetDataPath(datasetName)
	completePath := filepath.Join(datasetPath, "complete_dataset.json")
	if data, err := os.ReadFile(completePath); err == nil {
		var mockData model.MockDataJSON
		if err := json.Unmarshal(data, &mockData); err == nil {
			return &mockData, nil
		}
	}

	mockData := &model.MockDataJSON{
		Users:          []model.UserJSON{},
		Profiles:       []model.ProfileJSON{},
		Artists:        []model.ArtistJSON{},
		Tracks:         []model.TrackJSON{},
		Playlists:      []model.PlaylistJSON{},
		PlaylistTracks: []model.PlaylistTrackJSON{},
	}

	if data, err := os.ReadFile(filepath.Join(datasetPath, "users.json")); err == nil {
		_ = json.Unmarshal(data, &mockData.Users)
	}
	if data, err := os.ReadFile(filepath.Join(datasetPath, "profiles.json")); err == nil {
		_ = json.Unmarshal(data, &mockData.Profiles)
	}
	if data, err := os.ReadFile(filepath.Join(datasetPath, "artists.json")); err == nil {
		_ = json.Unmarshal(data, &mockData.Artists)
	}
	if data, err := os.ReadFile(filepath.Join(datasetPath, "tracks.json")); err == nil {
		_ = json.Unmarshal(data, &mockData.Tracks)
	}
	if data, err := os.ReadFile(filepath.Join(datasetPath, "playlists.json")); err == nil {
		_ = json.Unmarshal(data, &mockData.Playlists)
	}
	if data, err := os.ReadFile(filepath.Join(datasetPath, "playlist_tracks.json")); err == nil {
		_ = json.Unmarshal(data, &mockData.PlaylistTracks)
	}

	return mockData, nil
}

// GetDatasetMetadata retrieves metadata for a dataset.
func (r *DataRepository) GetDatasetMetadata(datasetName string) (*DatasetMeta, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	meta, exists := r.dataIndex.Datasets[datasetName]
	return meta, exists
}

// ListDatasets returns all available datasets sorted deterministically by name.
func (r *DataRepository) ListDatasets() []*DatasetMeta {
	r.mu.RLock()
	defer r.mu.RUnlock()

	datasets := make([]*DatasetMeta, 0, len(r.dataIndex.Datasets))
	for _, meta := range r.dataIndex.Datasets {
		datasets = append(datasets, meta)
	}

	sort.Slice(datasets, func(i, j int) bool {
		return datasets[i].Name < datasets[j].Name
	})

	return datasets
}

// DeleteDataset removes a dataset from the repository.
func (r *DataRepository) DeleteDataset(datasetName string) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	datasetPath := r.GetDataPath(datasetName)
	if err := os.RemoveAll(datasetPath); err != nil {
		return fmt.Errorf("failed to delete dataset directory: %w", err)
	}

	delete(r.dataIndex.Datasets, datasetName)
	r.dataIndex.LastUpdated = time.Now()

	return r.saveIndex()
}

// UpdateDatasetStatus updates the status of a dataset.
func (r *DataRepository) UpdateDatasetStatus(datasetName string, status string) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	meta, exists := r.dataIndex.Datasets[datasetName]
	if !exists {
		return fmt.Errorf("dataset %s not found", datasetName)
	}

	meta.Status = status
	meta.LastUpdated = time.Now()

	return r.saveIndex()
}

// updateDatasetIndex updates the metadata of a dataset.
func (r *DataRepository) updateDatasetIndex(datasetName string, update func(*DatasetMeta)) error {
	meta, exists := r.dataIndex.Datasets[datasetName]
	if !exists {
		now := time.Now()
		meta = &DatasetMeta{
			Name:        datasetName,
			CreatedAt:   now,
			LastUpdated: now,
			Path:        r.GetDataPath(datasetName),
			Status:      "in-progress",
		}
		r.dataIndex.Datasets[datasetName] = meta
	}

	update(meta)
	meta.LastUpdated = time.Now()
	r.dataIndex.LastUpdated = time.Now()

	return r.saveIndex()
}

// writeJSONFile writes data as indented JSON to the given file.
func (r *DataRepository) writeJSONFile(path string, data interface{}) error {
	jsonBytes, err := json.MarshalIndent(data, "", "  ")
	if err != nil {
		return fmt.Errorf("failed to marshal JSON: %w", err)
	}

	if err := os.WriteFile(path, jsonBytes, 0o644); err != nil {
		return fmt.Errorf("failed to write JSON file %s: %w", path, err)
	}

	return nil
}

// saveIndex persists the data index to disk.
func (r *DataRepository) saveIndex() error {
	indexPath := filepath.Join(r.repoPath, "index.json")
	jsonBytes, err := json.MarshalIndent(r.dataIndex, "", "  ")
	if err != nil {
		return fmt.Errorf("failed to marshal data index: %w", err)
	}

	if err := os.WriteFile(indexPath, jsonBytes, 0o644); err != nil {
		return fmt.Errorf("failed to save data index: %w", err)
	}

	return nil
}

// loadIndex loads the data index from disk.
func (r *DataRepository) loadIndex() error {
	indexPath := filepath.Join(r.repoPath, "index.json")
	data, err := os.ReadFile(indexPath)
	if err != nil {
		if os.IsNotExist(err) {
			r.dataIndex = &DataIndex{
				Version:  "1.0",
				Datasets: make(map[string]*DatasetMeta),
			}
			return nil
		}
		return fmt.Errorf("failed to read data index: %w", err)
	}

	if err := json.Unmarshal(data, r.dataIndex); err != nil {
		return fmt.Errorf("failed to unmarshal data index: %w", err)
	}

	if r.dataIndex.Datasets == nil {
		r.dataIndex.Datasets = make(map[string]*DatasetMeta)
	}

	return nil
}
