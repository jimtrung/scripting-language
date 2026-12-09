package mock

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
	"github.com/jimtrung/music-streaming-mock-data/internal/model"
	"github.com/jimtrung/music-streaming-mock-data/internal/store"
)

type roundTripFunc func(req *http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

func setupTestService(t *testing.T, transport roundTripFunc) (*Service, string) {
	tempDir := t.TempDir()
	dataDir := filepath.Join(tempDir, "data")
	outputDir := filepath.Join(tempDir, "output")
	_ = os.MkdirAll(dataDir, 0o755)
	_ = os.MkdirAll(outputDir, 0o755)

	repo, err := store.NewDataRepository(dataDir)
	if err != nil {
		t.Fatalf("failed to create data repo: %v", err)
	}
	_ = repo.CreateDataset("test_dataset")

	genCtx, err := generator.NewGeneratorContext(repo, "test_dataset")
	if err != nil {
		t.Fatalf("failed to create generator context: %v", err)
	}

	client := api.NewClient("http://mock-api.local")
	client.HTTPClient.Transport = transport

	exporter := export.NewExporter(outputDir)
	service := NewService(genCtx, client, repo, exporter)

	return service, tempDir
}

func TestPushUsersToAPI_SuccessAndConflict(t *testing.T) {
	service, _ := setupTestService(t, roundTripFunc(func(req *http.Request) (*http.Response, error) {
		switch req.URL.Path {
		case "/auth/signup":
			var body map[string]string
			_ = json.NewDecoder(req.Body).Decode(&body)
			if body["username"] == "existing_user" {
				// Simulate 409 conflict
				resp := map[string]interface{}{"statusCode": 409, "message": "Username already exists"}
				b, _ := json.Marshal(resp)
				return &http.Response{
					StatusCode: http.StatusConflict,
					Header:     http.Header{"Content-Type": []string{"application/json"}},
					Body:       io.NopCloser(bytes.NewReader(b)),
				}, nil
			}
			return &http.Response{
				StatusCode: http.StatusCreated,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(bytes.NewReader([]byte(`{"success":true}`))),
			}, nil
		case "/auth/signin":
			tokenResp := map[string]string{"access_token": "valid-jwt-token"}
			b, _ := json.Marshal(tokenResp)
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(bytes.NewReader(b)),
			}, nil
		default:
			return &http.Response{StatusCode: http.StatusNotFound}, nil
		}
	}))

	// Add 1 new user and 1 existing user
	_ = service.Generator.AddUser(model.UserJSON{
		Id:          uuid.New().String(),
		Username:    "new_user",
		Email:       "new@example.com",
		PlainPasswd: "password123",
	})
	_ = service.Generator.AddUser(model.UserJSON{
		Id:          uuid.New().String(),
		Username:    "existing_user",
		Email:       "existing@example.com",
		PlainPasswd: "password123",
	})

	err := service.pushUsersToAPI()
	if err != nil {
		t.Fatalf("pushUsersToAPI should succeed when 409 is handled via sign in: %v", err)
	}

	if service.Generator.UserTokens["new_user"] != "valid-jwt-token" {
		t.Fatalf("expected token for new_user")
	}
	if service.Generator.UserTokens["existing_user"] != "valid-jwt-token" {
		t.Fatalf("expected token for existing_user via sign in on 409")
	}
}

func TestPushArtistsAndTracksToAPI(t *testing.T) {
	createdArtistId := uuid.New().String()
	createdTrackId := uuid.New().String()

	service, tempDir := setupTestService(t, roundTripFunc(func(req *http.Request) (*http.Response, error) {
		switch req.URL.Path {
		case "/artist":
			b, _ := json.Marshal(map[string]interface{}{
				"id":   createdArtistId,
				"name": "The Mockers",
			})
			return &http.Response{
				StatusCode: http.StatusCreated,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(bytes.NewReader(b)),
			}, nil
		case "/track":
			b, _ := json.Marshal(map[string]interface{}{
				"id":        createdTrackId,
				"artist_id": createdArtistId,
				"title":     "Test Song",
			})
			return &http.Response{
				StatusCode: http.StatusCreated,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(bytes.NewReader(b)),
			}, nil
		default:
			return &http.Response{StatusCode: http.StatusNotFound}, nil
		}
	}))

	audioFile := filepath.Join(tempDir, "song.mp3")
	_ = os.WriteFile(audioFile, []byte("fake mp3"), 0o644)
	coverFile := filepath.Join(tempDir, "cover.jpg")
	_ = os.WriteFile(coverFile, []byte("fake cover"), 0o644)

	userId := uuid.New().String()
	_ = service.Generator.AddUser(model.UserJSON{
		Id:          userId,
		Username:    "artist_owner",
		Email:       "owner@example.com",
		PlainPasswd: "secret",
	})
	service.Generator.UserTokens["artist_owner"] = "jwt-user-token"

	initialArtistId := uuid.New().String()
	_ = service.Generator.AddArtist(model.ArtistJSON{
		Id:     initialArtistId,
		UserId: userId,
		Name:   "The Mockers",
	})

	err := service.pushArtistsToAPI()
	if err != nil {
		t.Fatalf("pushArtistsToAPI failed: %v", err)
	}

	if service.Generator.ArtistTokens[createdArtistId] != "jwt-user-token" {
		t.Fatalf("expected artist token for %s", createdArtistId)
	}

	initialTrackId := uuid.New().String()
	_ = service.Generator.AddTrack(model.TrackJSON{
		Id:       initialTrackId,
		ArtistId: createdArtistId,
		Title:    "Test Song",
		AudioUrl: audioFile,
		CoverUrl: coverFile,
		TrackNum: 1,
		Duration: 210,
	})

	err = service.pushTracksToAPI()
	if err != nil {
		t.Fatalf("pushTracksToAPI failed: %v", err)
	}

	if service.TrackIdMap[initialTrackId] != createdTrackId {
		t.Fatalf("expected track mapping %s -> %s, got %v", initialTrackId, createdTrackId, service.TrackIdMap)
	}
}

func TestMockPreset(t *testing.T) {
	artistId := uuid.New().String()
	trackId := uuid.New().String()
	playlistId := uuid.New().String()

	service, _ := setupTestService(t, roundTripFunc(func(req *http.Request) (*http.Response, error) {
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
		case "/artist":
			b, _ := json.Marshal(map[string]interface{}{"data": map[string]interface{}{"id": artistId}})
			return &http.Response{
				StatusCode: http.StatusCreated,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(bytes.NewReader(b)),
			}, nil
		case "/track":
			b, _ := json.Marshal(map[string]interface{}{"data": map[string]interface{}{"id": trackId}})
			return &http.Response{
				StatusCode: http.StatusCreated,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(bytes.NewReader(b)),
			}, nil
		case "/playlist":
			b, _ := json.Marshal(map[string]interface{}{"data": map[string]interface{}{"id": playlistId}})
			return &http.Response{
				StatusCode: http.StatusCreated,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(bytes.NewReader(b)),
			}, nil
		case "/playlist/add":
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(bytes.NewReader([]byte(`{"success":true}`))),
			}, nil
		default:
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(bytes.NewReader([]byte(`{}`)))}, nil
		}
	}))

	err := service.MockPreset("minimal")
	if err != nil {
		t.Fatalf("MockPreset minimal failed: %v", err)
	}

	stats := service.Generator.GetStats()
	if stats["users"] < 10 {
		t.Errorf("expected at least 10 users, got %d", stats["users"])
	}
	if stats["artists"] < 3 {
		t.Errorf("expected at least 3 artists, got %d", stats["artists"])
	}
	if stats["tracks"] < 10 {
		t.Errorf("expected at least 10 tracks, got %d", stats["tracks"])
	}
	if stats["playlists"] < 2 {
		t.Errorf("expected at least 2 playlists, got %d", stats["playlists"])
	}

	profiles := service.Generator.GetProfiles()
	if len(profiles) == 0 {
		t.Fatalf("expected generated profiles")
	}
	for _, p := range profiles {
		if len(p.AvatarUrl) == 0 || p.AvatarUrl[:4] != "http" {
			t.Errorf("expected profile %s to have actual HTTP avatar URL, got %q", p.UserId, p.AvatarUrl)
		}
	}
}

func TestMockPreset_DoesNotCombineWithExistingDataset(t *testing.T) {
	service, _ := setupTestService(t, roundTripFunc(func(req *http.Request) (*http.Response, error) {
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
		case "/artist":
			b, _ := json.Marshal(map[string]interface{}{"id": uuid.New().String()})
			return &http.Response{
				StatusCode: http.StatusCreated,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(bytes.NewReader(b)),
			}, nil
		case "/track":
			b, _ := json.Marshal(map[string]interface{}{"id": uuid.New().String()})
			return &http.Response{
				StatusCode: http.StatusCreated,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(bytes.NewReader(b)),
			}, nil
		case "/playlist":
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
	}))

	// Pre-populate the selected dataset with existing records.
	_ = service.Generator.AddUser(model.UserJSON{Id: uuid.New().String(), Username: "old_user_1", PlainPasswd: "pass"})
	_ = service.Generator.AddUser(model.UserJSON{Id: uuid.New().String(), Username: "old_user_2", PlainPasswd: "pass"})
	_ = service.Generator.AddArtist(model.ArtistJSON{Id: uuid.New().String(), Name: "Old Artist"})
	_ = service.Generator.AddTrack(model.TrackJSON{Id: uuid.New().String(), Title: "Old Track"})
	_ = service.Generator.AddPlaylist(model.PlaylistJSON{Id: uuid.New().String(), Name: "Old Playlist"})

	if err := service.MockPreset("minimal"); err != nil {
		t.Fatalf("MockPreset minimal failed: %v", err)
	}

	cfg := model.GetPresetConfig("minimal")
	stats := service.Generator.GetStats()
	if stats["users"] != cfg.UserCount {
		t.Errorf("expected exactly %d users, got %d", cfg.UserCount, stats["users"])
	}
	if stats["profiles"] != cfg.UserCount {
		t.Errorf("expected exactly %d profiles, got %d", cfg.UserCount, stats["profiles"])
	}
	if stats["artists"] != cfg.ArtistCount {
		t.Errorf("expected exactly %d artists, got %d", cfg.ArtistCount, stats["artists"])
	}
	if stats["tracks"] != cfg.TrackCount {
		t.Errorf("expected exactly %d tracks, got %d", cfg.TrackCount, stats["tracks"])
	}
	if stats["playlists"] != cfg.PlaylistCount {
		t.Errorf("expected exactly %d playlists, got %d", cfg.PlaylistCount, stats["playlists"])
	}
}
