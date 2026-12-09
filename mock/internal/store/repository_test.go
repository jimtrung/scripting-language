package store

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/jimtrung/music-streaming-mock-data/internal/model"
)

func TestDatasetRepository_CreateLoadDelete(t *testing.T) {
	tempDir := t.TempDir()
	repo, err := NewDataRepository(tempDir)
	if err != nil {
		t.Fatalf("failed to create repo: %v", err)
	}

	// 1. Create dataset
	dsName := "my_custom_dataset"
	if err := repo.CreateDataset(dsName); err != nil {
		t.Fatalf("failed to create dataset: %v", err)
	}

	meta, exists := repo.GetDatasetMetadata(dsName)
	if !exists {
		t.Fatalf("expected dataset %s to exist in metadata", dsName)
	}
	if meta.Status != "in-progress" {
		t.Errorf("expected status 'in-progress', got '%s'", meta.Status)
	}

	// 2. Load dataset when complete_dataset.json does NOT exist (empty dataset)
	mockData, err := repo.LoadAllData(dsName)
	if err != nil {
		t.Fatalf("expected LoadAllData to succeed on empty dataset, got error: %v", err)
	}
	if mockData == nil {
		t.Fatal("expected non-nil mockData")
	}
	if len(mockData.Users) != 0 {
		t.Errorf("expected 0 users, got %d", len(mockData.Users))
	}

	// 3. Save some users and verify LoadAllData reads from individual files
	users := []model.UserJSON{
		{Id: "u1", Username: "john_doe"},
	}
	if err := repo.SaveUsers(dsName, users); err != nil {
		t.Fatalf("failed to save users: %v", err)
	}

	mockData, err = repo.LoadAllData(dsName)
	if err != nil {
		t.Fatalf("failed to load dataset with users: %v", err)
	}
	if len(mockData.Users) != 1 || mockData.Users[0].Username != "john_doe" {
		t.Fatalf("expected user 'john_doe', got %v", mockData.Users)
	}

	// 4. List datasets
	datasets := repo.ListDatasets()
	if len(datasets) != 1 {
		t.Fatalf("expected 1 dataset in list, got %d", len(datasets))
	}
	if datasets[0].Name != dsName {
		t.Errorf("expected dataset name %s, got %s", dsName, datasets[0].Name)
	}

	// 5. Delete dataset
	if err := repo.DeleteDataset(dsName); err != nil {
		t.Fatalf("failed to delete dataset: %v", err)
	}

	_, exists = repo.GetDatasetMetadata(dsName)
	if exists {
		t.Errorf("expected dataset %s to be deleted from index", dsName)
	}

	if _, err := os.Stat(filepath.Join(tempDir, dsName)); !os.IsNotExist(err) {
		t.Errorf("expected dataset directory to be removed from filesystem")
	}
}

