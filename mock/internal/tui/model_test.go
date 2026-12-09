package tui

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"github.com/google/uuid"
	"github.com/jimtrung/music-streaming-mock-data/internal/api"
	"github.com/jimtrung/music-streaming-mock-data/internal/export"
	"github.com/jimtrung/music-streaming-mock-data/internal/generator"
	"github.com/jimtrung/music-streaming-mock-data/internal/mock"
	"github.com/jimtrung/music-streaming-mock-data/internal/model"
	"github.com/jimtrung/music-streaming-mock-data/internal/store"
)

type roundTripFunc func(req *http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

func TestStartPreset_DoesNotCombineSelectedDataset(t *testing.T) {
	tempDir := t.TempDir()
	dataDir := filepath.Join(tempDir, "data")
	outputDir := filepath.Join(tempDir, "output")
	_ = os.MkdirAll(dataDir, 0o755)
	_ = os.MkdirAll(outputDir, 0o755)

	repo, err := store.NewDataRepository(dataDir)
	if err != nil {
		t.Fatalf("failed to create data repo: %v", err)
	}
	_ = repo.CreateDataset("existing_ds")

	// Save prior data in existing_ds so SetDataset loads it.
	prior := model.NewMockData("existing_ds", "")
	prior.Users = []model.UserJSON{
		{Id: uuid.New().String(), Username: "old_u1", Email: "old1@example.com", PlainPasswd: "pass"},
		{Id: uuid.New().String(), Username: "old_u2", Email: "old2@example.com", PlainPasswd: "pass"},
	}
	prior.Profiles = []model.ProfileJSON{
		{UserId: prior.Users[0].Id, Name: "old_u1 Profile"},
		{UserId: prior.Users[1].Id, Name: "old_u2 Profile"},
	}
	prior.Artists = []model.ArtistJSON{
		{Id: uuid.New().String(), UserId: prior.Users[0].Id, Name: "Old Artist"},
	}
	prior.Tracks = []model.TrackJSON{
		{Id: uuid.New().String(), ArtistId: prior.Artists[0].Id, Title: "Old Track"},
	}
	prior.Playlists = []model.PlaylistJSON{
		{Id: uuid.New().String(), OwnerId: prior.Users[0].Id, Name: "Old Playlist"},
	}
	if err := repo.SaveAllData("existing_ds", prior); err != nil {
		t.Fatalf("failed to save prior dataset: %v", err)
	}

	genCtx, err := generator.NewGeneratorContext(repo, "existing_ds")
	if err != nil {
		t.Fatalf("failed to create generator context: %v", err)
	}
	if err := genCtx.SetDataset("existing_ds"); err != nil {
		t.Fatalf("failed to select existing_ds: %v", err)
	}

	client := api.NewClient("http://mock-api.local")
	client.HTTPClient.Transport = roundTripFunc(func(req *http.Request) (*http.Response, error) {
		switch req.URL.Path {
		case "/auth/signup":
			return &http.Response{
				StatusCode: http.StatusCreated,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(bytes.NewReader([]byte(`{"success":true}`))),
			}, nil
		case "/auth/signin":
			b, _ := json.Marshal(map[string]string{"access_token": "valid-jwt"})
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(bytes.NewReader(b)),
			}, nil
		case "/auth/profile":
			b, _ := json.Marshal(map[string]interface{}{
				"avatar_url": "http://127.0.0.1:9000/scripting-language/images/avatars/" + uuid.New().String() + ".png",
			})
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(bytes.NewReader(b)),
			}, nil
		case "/artist", "/track", "/playlist":
			b, _ := json.Marshal(map[string]interface{}{"id": uuid.New().String()})
			return &http.Response{
				StatusCode: http.StatusCreated,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(bytes.NewReader(b)),
			}, nil
		default:
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(bytes.NewReader([]byte(`{"success":true}`))),
			}, nil
		}
	})

	svc := mock.NewService(genCtx, client, repo, export.NewExporter(outputDir))
	m := NewModel(svc)

	// Trigger preset mock ("minimal") after having selected "existing_ds".
	_, cmd := m.startPreset("minimal", "Minimal", "10 users, 3 artists, 10 tracks, 2 playlists")
	for cmd != nil {
		msg := cmd()
		_, cmd = m.Update(msg)
	}

	cfg := model.GetPresetConfig("minimal")
	stats := svc.Generator.GetStats()
	if svc.Generator.DatasetName != "existing_ds" {
		t.Errorf("expected active dataset to remain existing_ds, got %s", svc.Generator.DatasetName)
	}
	if stats["users"] != cfg.UserCount {
		t.Errorf("expected %d users (not combined with old dataset), got %d", cfg.UserCount, stats["users"])
	}
	if stats["profiles"] != cfg.UserCount {
		t.Errorf("expected %d profiles, got %d", cfg.UserCount, stats["profiles"])
	}
	if stats["artists"] != cfg.ArtistCount {
		t.Errorf("expected %d artists, got %d", cfg.ArtistCount, stats["artists"])
	}
	if stats["tracks"] != cfg.TrackCount {
		t.Errorf("expected %d tracks, got %d", cfg.TrackCount, stats["tracks"])
	}
	if stats["playlists"] != cfg.PlaylistCount {
		t.Errorf("expected %d playlists, got %d", cfg.PlaylistCount, stats["playlists"])
	}
}
