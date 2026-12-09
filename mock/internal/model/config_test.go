package model

import (
	"testing"
)

func TestGetPresetConfig(t *testing.T) {
	tests := []struct {
		preset        string
		expectedUsers int
		expectedArtists int
		expectedTracks int
		expectedPlaylists int
	}{
		{preset: "minimal", expectedUsers: 10, expectedArtists: 3, expectedTracks: 10, expectedPlaylists: 2},
		{preset: "MINIMAL", expectedUsers: 10, expectedArtists: 3, expectedTracks: 10, expectedPlaylists: 2},
		{preset: "medium", expectedUsers: 30, expectedArtists: 10, expectedTracks: 50, expectedPlaylists: 8},
		{preset: "large", expectedUsers: 100, expectedArtists: 25, expectedTracks: 150, expectedPlaylists: 20},
		{preset: "unknown", expectedUsers: 10, expectedArtists: 3, expectedTracks: 10, expectedPlaylists: 2}, // defaults to minimal
	}

	for _, tt := range tests {
		cfg := GetPresetConfig(tt.preset)
		if cfg == nil {
			t.Fatalf("expected config for preset %s, got nil", tt.preset)
		}
		if cfg.UserCount != tt.expectedUsers {
			t.Errorf("[%s] expected %d users, got %d", tt.preset, tt.expectedUsers, cfg.UserCount)
		}
		if cfg.ArtistCount != tt.expectedArtists {
			t.Errorf("[%s] expected %d artists, got %d", tt.preset, tt.expectedArtists, cfg.ArtistCount)
		}
		if cfg.TrackCount != tt.expectedTracks {
			t.Errorf("[%s] expected %d tracks, got %d", tt.preset, tt.expectedTracks, cfg.TrackCount)
		}
		if cfg.PlaylistCount != tt.expectedPlaylists {
			t.Errorf("[%s] expected %d playlists, got %d", tt.preset, tt.expectedPlaylists, cfg.PlaylistCount)
		}
	}
}

func TestLoadConfigWithIPAddress(t *testing.T) {
	t.Setenv("MOCK_API_BASE_URL", "")
	t.Setenv("MOCK_API_SCHEME", "")
	t.Setenv("MOCK_IP_ADDRESS", "180.93.43.29")
	t.Setenv("MOCK_API_PORT", "8080")
	t.Setenv("MOCK_API_PATH", "/backend")

	cfg := LoadConfig()
	if cfg.APIBaseURL != "http://180.93.43.29:8080/backend" {
		t.Fatalf("expected http://180.93.43.29:8080/backend, got %s", cfg.APIBaseURL)
	}
}

func TestLoadConfigExplicitBaseURLTakesPrecedence(t *testing.T) {
	t.Setenv("MOCK_API_BASE_URL", "https://odersport.click/backend/")
	t.Setenv("MOCK_IP_ADDRESS", "180.93.43.29")

	cfg := LoadConfig()
	if cfg.APIBaseURL != "https://odersport.click/backend" {
		t.Fatalf("expected https://odersport.click/backend, got %s", cfg.APIBaseURL)
	}
}

