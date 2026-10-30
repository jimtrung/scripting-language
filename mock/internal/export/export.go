package export

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"

	"github.com/jimtrung/music-streaming-mock-data/internal/model"
)

// Exporter writes generated mock data to JSON files.
type Exporter struct {
	OutputDir string
}

// NewExporter creates a new exporter.
func NewExporter(outputDir string) *Exporter {
	if outputDir == "" {
		outputDir = "output/json"
	}

	return &Exporter{OutputDir: outputDir}
}

// ExportAsJSON exports mock data as a JSON file.
func (e *Exporter) ExportAsJSON(data *model.MockDataJSON, filename string) error {
	if err := os.MkdirAll(e.OutputDir, 0o755); err != nil {
		return fmt.Errorf("failed to create output directory: %w", err)
	}

	filePath := filepath.Join(e.OutputDir, filename)

	jsonBytes, err := json.MarshalIndent(data, "", "  ")
	if err != nil {
		return fmt.Errorf("failed to marshal JSON: %w", err)
	}

	if err := os.WriteFile(filePath, jsonBytes, 0o644); err != nil {
		return fmt.Errorf("failed to write JSON file %s: %w", filePath, err)
	}

	return nil
}
