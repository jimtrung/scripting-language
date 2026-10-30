package model

import "os"

// GenerationConfig defines configuration for mock data generation.
type GenerationConfig struct {
	// API Configuration
	APIBaseURL string
	Timeout    int // seconds

	// Generation Preset
	PresetType string // "minimal", "standard", "stress", "e2e"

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

// GetPresetConfig returns configuration for a named preset.
func GetPresetConfig(preset string) *GenerationConfig {
	switch preset {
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
	case "standard":
		return &GenerationConfig{
			PresetType:        "standard",
			UserCount:         50,
			ArtistCount:       15,
			TrackCount:        100,
			PlaylistCount:     25,
			TracksPerList:     5,
			ExportFormat:      "json",
			OutputDir:         "output/json",
			UsernamesFile:     "./assets/usernames.txt",
			PasswordsFile:     "./assets/passwords.txt",
			ArtistNamesFile:   "./assets/artist_names.txt",
			TrackTitlesFile:   "./assets/track_titles.txt",
			PlaylistNamesFile: "./assets/playlist_names.txt",
		}
	case "stress":
		return &GenerationConfig{
			PresetType:        "stress",
			UserCount:         500,
			ArtistCount:       100,
			TrackCount:        1000,
			PlaylistCount:     250,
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
			UserCount:         30,
			ArtistCount:       10,
			TrackCount:        75,
			PlaylistCount:     20,
			TracksPerList:     5,
			ExportFormat:      "json",
			OutputDir:         "output/json",
			UsernamesFile:     "./assets/usernames.txt",
			PasswordsFile:     "./assets/passwords.txt",
			ArtistNamesFile:   "./assets/artist_names.txt",
			TrackTitlesFile:   "./assets/track_titles.txt",
			PlaylistNamesFile: "./assets/playlist_names.txt",
		}
	default:
		// Return standard config as default.
		return GetPresetConfig("standard")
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
		apiBaseURL = "http://localhost:5255"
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
