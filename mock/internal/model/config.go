package model

import (
	"os"
	"strings"
)

// GenerationConfig defines configuration for mock data generation.
type GenerationConfig struct {
	// API Configuration
	APIBaseURL string
	Timeout    int // seconds

	// Generation Preset
	PresetType string // "minimal", "medium", "large", "standard", "stress", "e2e"

	// Data Generation Parameters
	UserCount     int
	ArtistCount   int
	TrackCount    int
	PlaylistCount int
	TracksPerList int

	// Export Configuration
	ExportFormat string // "json", "sql", "both"
	OutputDir    string

	// Data Seed Files
	UsernamesFile     string
	PasswordsFile     string
	ArtistNamesFile   string
	TrackTitlesFile   string
	PlaylistNamesFile string
}

// GetPresetConfig returns configuration for a named preset: "minimal", "medium", "large", etc.
func GetPresetConfig(preset string) *GenerationConfig {
	switch strings.ToLower(strings.TrimSpace(preset)) {
	case "minimal":
		return &GenerationConfig{
			PresetType:        "minimal",
			UserCount:         10,
			ArtistCount:       3,
			TrackCount:        10,
			PlaylistCount:     2,
			TracksPerList:     3,
			ExportFormat:      "json",
			OutputDir:         "output/json",
			UsernamesFile:     "./assets/usernames.txt",
			PasswordsFile:     "./assets/passwords.txt",
			ArtistNamesFile:   "./assets/artist_names.txt",
			TrackTitlesFile:   "./assets/track_titles.txt",
			PlaylistNamesFile: "./assets/playlist_names.txt",
		}
	case "medium", "standard":
		return &GenerationConfig{
			PresetType:        "medium",
			UserCount:         30,
			ArtistCount:       10,
			TrackCount:        50,
			PlaylistCount:     8,
			TracksPerList:     5,
			ExportFormat:      "json",
			OutputDir:         "output/json",
			UsernamesFile:     "./assets/usernames.txt",
			PasswordsFile:     "./assets/passwords.txt",
			ArtistNamesFile:   "./assets/artist_names.txt",
			TrackTitlesFile:   "./assets/track_titles.txt",
			PlaylistNamesFile: "./assets/playlist_names.txt",
		}
	case "large", "stress":
		return &GenerationConfig{
			PresetType:        "large",
			UserCount:         100,
			ArtistCount:       25,
			TrackCount:        150,
			PlaylistCount:     20,
			TracksPerList:     8,
			ExportFormat:      "json",
			OutputDir:         "output/json",
			UsernamesFile:     "./assets/usernames.txt",
			PasswordsFile:     "./assets/passwords.txt",
			ArtistNamesFile:   "./assets/artist_names.txt",
			TrackTitlesFile:   "./assets/track_titles.txt",
			PlaylistNamesFile: "./assets/playlist_names.txt",
		}
	case "e2e":
		return &GenerationConfig{
			PresetType:        "e2e",
			UserCount:         20,
			ArtistCount:       5,
			TrackCount:        25,
			PlaylistCount:     5,
			TracksPerList:     4,
			ExportFormat:      "json",
			OutputDir:         "output/json",
			UsernamesFile:     "./assets/usernames.txt",
			PasswordsFile:     "./assets/passwords.txt",
			ArtistNamesFile:   "./assets/artist_names.txt",
			TrackTitlesFile:   "./assets/track_titles.txt",
			PlaylistNamesFile: "./assets/playlist_names.txt",
		}
	default:
		// Return minimal config as default.
		return GetPresetConfig("minimal")
	}
}

// Config holds the runtime configuration of the mock tool.
type Config struct {
	APIBaseURL   string
	DatasetsPath string
	OutputDir    string
}

// LoadConfig reads runtime configuration from environment variables.
func LoadConfig() *Config {
	apiBaseURL := os.Getenv("MOCK_API_BASE_URL")
	if apiBaseURL == "" {
		apiBaseURL = "http://localhost:3000"
	}

	datasetsPath := os.Getenv("MOCK_DATA_DIR")
	if datasetsPath == "" {
		datasetsPath = "data"
	}

	outputDir := os.Getenv("MOCK_OUTPUT_DIR")
	if outputDir == "" {
		outputDir = "output/json"
	}

	return &Config{
		APIBaseURL:   apiBaseURL,
		DatasetsPath: datasetsPath,
		OutputDir:    outputDir,
	}
}
