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

// loadDotEnv loads key=value pairs from a .env file into the process environment
// without overriding variables that are already set.
func loadDotEnv(path string) {
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}
	for _, rawLine := range strings.Split(string(data), "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		idx := strings.IndexByte(line, '=')
		if idx <= 0 {
			continue
		}
		key := strings.TrimSpace(line[:idx])
		val := strings.TrimSpace(line[idx+1:])
		val = strings.Trim(val, `"'`)
		if key != "" && os.Getenv(key) == "" {
			_ = os.Setenv(key, val)
		}
	}
}

func firstNonEmptyEnv(keys ...string) string {
	for _, k := range keys {
		if v := strings.TrimSpace(os.Getenv(k)); v != "" {
			return v
		}
	}
	return ""
}

// LoadConfig reads runtime configuration from environment variables (and optional .env file).
// Priority for API URL:
//  1. MOCK_API_BASE_URL (full URL, e.g. https://odersport.click/backend)
//  2. Composed from MOCK_API_SCHEME (default "http"), MOCK_IP_ADDRESS / IP_ADDRESS (default "localhost"),
//     MOCK_API_PORT / API_PORT (default "3000"), and optional MOCK_API_PATH (e.g. "/backend").
func LoadConfig() *Config {
	loadDotEnv(".env")

	apiBaseURL := strings.TrimRight(firstNonEmptyEnv("MOCK_API_BASE_URL"), "/")
	if apiBaseURL == "" {
		scheme := firstNonEmptyEnv("MOCK_API_SCHEME", "API_SCHEME")
		if scheme == "" {
			scheme = "http"
		}
		host := firstNonEmptyEnv("MOCK_IP_ADDRESS", "IP_ADDRESS", "MOCK_API_HOST", "API_HOST")
		if host == "" {
			host = "localhost"
		}
		port := firstNonEmptyEnv("MOCK_API_PORT", "API_PORT")
		if port == "" && os.Getenv("MOCK_API_PORT") == "" && os.Getenv("API_PORT") == "" && scheme == "http" {
			port = "3000"
		}
		apiPath := strings.TrimSpace(firstNonEmptyEnv("MOCK_API_PATH", "API_PATH"))
		if apiPath != "" && !strings.HasPrefix(apiPath, "/") {
			apiPath = "/" + apiPath
		}
		apiPath = strings.TrimRight(apiPath, "/")

		if port != "" {
			apiBaseURL = scheme + "://" + host + ":" + port + apiPath
		} else {
			apiBaseURL = scheme + "://" + host + apiPath
		}
	}

	datasetsPath := firstNonEmptyEnv("MOCK_DATA_DIR")
	if datasetsPath == "" {
		datasetsPath = "data"
	}

	outputDir := firstNonEmptyEnv("MOCK_OUTPUT_DIR")
	if outputDir == "" {
		outputDir = "output/json"
	}

	return &Config{
		APIBaseURL:   apiBaseURL,
		DatasetsPath: datasetsPath,
		OutputDir:    outputDir,
	}
}
