package store

import (
	"fmt"
	"time"

	"github.com/jimtrung/music-streaming-mock-data/internal/model"
)

// DatasetManager coordinates dataset generation and management.
type DatasetManager struct {
	repo *DataRepository
}

// NewDatasetManager creates a new dataset manager.
func NewDatasetManager(repo *DataRepository) *DatasetManager {
	return &DatasetManager{repo: repo}
}

// CreateNewDataset initializes a new dataset.
func (dm *DatasetManager) CreateNewDataset(datasetName, description string) error {
	if err := dm.repo.CreateDataset(datasetName); err != nil {
		return fmt.Errorf("failed to create dataset: %w", err)
	}

	return nil
}

// PrintDatasetInfo displays dataset information.
func (dm *DatasetManager) PrintDatasetInfo(datasetName string) error {
	meta, exists := dm.repo.GetDatasetMetadata(datasetName)
	if !exists {
		return fmt.Errorf("dataset %s not found", datasetName)
	}

	fmt.Printf("\n===================> DATASET INFO <====================\n")
	fmt.Printf("  Name:          %s\n", meta.Name)
	fmt.Printf("  Status:        %s\n", meta.Status)
	fmt.Printf("  Created:       %s\n", meta.CreatedAt.Format(time.RFC3339))
	fmt.Printf("  Updated:       %s\n", meta.LastUpdated.Format(time.RFC3339))
	fmt.Printf("  Path:          %s\n", meta.Path)
	fmt.Printf("  Data Count:\n")
	fmt.Printf("    - Users:     %d\n", meta.UserCount)
	fmt.Printf("    - Profiles:  %d\n", meta.ProfileCount)
	fmt.Printf("    - Artists:   %d\n", meta.ArtistCount)
	fmt.Printf("    - Tracks:    %d\n", meta.TrackCount)
	fmt.Printf("    - Playlists: %d\n", meta.PlaylistCount)
	fmt.Println("======================================================")

	return nil
}

// ListAllDatasets returns all available datasets.
func (dm *DatasetManager) ListAllDatasets() []*DatasetMeta {
	return dm.repo.ListDatasets()
}

// DeleteDataset removes a dataset.
func (dm *DatasetManager) DeleteDataset(datasetName string) error {
	if err := dm.repo.DeleteDataset(datasetName); err != nil {
		return fmt.Errorf("failed to delete dataset: %w", err)
	}

	return nil
}

// ExportDatasetAsJSON exports a dataset to JSON.
func (dm *DatasetManager) ExportDatasetAsJSON(datasetName string, outputPath string) error {
	_, err := dm.repo.LoadAllData(datasetName)
	if err != nil {
		return fmt.Errorf("failed to load dataset: %w", err)
	}

	return nil
}

// CloneDataset creates a copy of an existing dataset.
func (dm *DatasetManager) CloneDataset(sourceName string, targetName string) error {
	sourceData, err := dm.repo.LoadAllData(sourceName)
	if err != nil {
		return fmt.Errorf("failed to load source dataset: %w", err)
	}

	if err := dm.repo.CreateDataset(targetName); err != nil {
		return fmt.Errorf("failed to create dataset: %w", err)
	}

	if err := dm.repo.SaveAllData(targetName, sourceData); err != nil {
		return fmt.Errorf("failed to save cloned dataset: %w", err)
	}

	return nil
}

// MergeDatasets combines two datasets.
func (dm *DatasetManager) MergeDatasets(sourceName string, targetName string) error {
	sourceData, err := dm.repo.LoadAllData(sourceName)
	if err != nil {
		return fmt.Errorf("failed to load source dataset: %w", err)
	}

	targetData, err := dm.repo.LoadAllData(targetName)
	if err != nil {
		return fmt.Errorf("failed to load target dataset: %w", err)
	}

	targetData.Users = append(targetData.Users, sourceData.Users...)
	targetData.Profiles = append(targetData.Profiles, sourceData.Profiles...)
	targetData.Artists = append(targetData.Artists, sourceData.Artists...)
	targetData.Tracks = append(targetData.Tracks, sourceData.Tracks...)
	targetData.Playlists = append(targetData.Playlists, sourceData.Playlists...)
	targetData.PlaylistTracks = append(targetData.PlaylistTracks, sourceData.PlaylistTracks...)

	if err := dm.repo.SaveAllData(targetName, targetData); err != nil {
		return fmt.Errorf("failed to save merged dataset: %w", err)
	}

	return nil
}

// GenerateDatasetReport creates a report for a dataset.
func (dm *DatasetManager) GenerateDatasetReport(datasetName string) (map[string]interface{}, error) {
	meta, exists := dm.repo.GetDatasetMetadata(datasetName)
	if !exists {
		return nil, fmt.Errorf("dataset %s not found", datasetName)
	}

	mockData, err := dm.repo.LoadAllData(datasetName)
	if err != nil {
		return nil, fmt.Errorf("failed to load dataset: %w", err)
	}

	report := map[string]interface{}{
		"name":          meta.Name,
		"status":        meta.Status,
		"createdAt":     meta.CreatedAt,
		"updatedAt":     meta.LastUpdated,
		"path":          meta.Path,
		"userCount":     len(mockData.Users),
		"profileCount":  len(mockData.Profiles),
		"artistCount":   len(mockData.Artists),
		"trackCount":    len(mockData.Tracks),
		"playlistCount": len(mockData.Playlists),
	}

	return report, nil
}

// ArchiveDataset archives a completed dataset (marks it as read-only).
func (dm *DatasetManager) ArchiveDataset(datasetName string) error {
	meta, exists := dm.repo.GetDatasetMetadata(datasetName)
	if !exists {
		return fmt.Errorf("dataset %s not found", datasetName)
	}

	meta.Status = "archived"
	meta.LastUpdated = time.Now()

	if err := dm.repo.UpdateDatasetStatus(datasetName, "archived"); err != nil {
		return err
	}

	return nil
}

// GetDatasetPath returns the file path for a dataset.
func (dm *DatasetManager) GetDatasetPath(datasetName string) string {
	return dm.repo.GetDataPath(datasetName)
}

// LoadDataset loads a complete dataset into memory.
func (dm *DatasetManager) LoadDataset(datasetName string) (*model.MockDataJSON, error) {
	return dm.repo.LoadAllData(datasetName)
}

// SaveDataset saves a dataset to the repository.
func (dm *DatasetManager) SaveDataset(datasetName string, mockData *model.MockDataJSON) error {
	return dm.repo.SaveAllData(datasetName, mockData)
}
