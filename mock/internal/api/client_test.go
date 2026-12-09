package api

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"github.com/google/uuid"
	"github.com/jimtrung/music-streaming-mock-data/internal/model"
)

type roundTripFunc func(req *http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

func TestSendArtist(t *testing.T) {
	expectedId := uuid.New().String()

	client := NewClient("http://mock-api.local")
	client.HTTPClient.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path != "/artist" {
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
		if r.Method != http.MethodPost {
			t.Fatalf("unexpected method: %s", r.Method)
		}

		respBody, _ := json.Marshal(map[string]interface{}{
			"id":   expectedId,
			"name": "Test Artist",
		})
		return &http.Response{
			StatusCode: http.StatusCreated,
			Header:     http.Header{"Content-Type": []string{"application/json"}},
			Body:       io.NopCloser(bytes.NewReader(respBody)),
		}, nil
	})

	id, err := client.SendArtist("Test Artist", "mock-token")
	if err != nil {
		t.Fatalf("SendArtist returned error: %v", err)
	}
	if id != expectedId {
		t.Fatalf("expected id %s, got %s", expectedId, id)
	}
}

func TestSendTrack(t *testing.T) {
	tempDir := t.TempDir()
	audioPath := filepath.Join(tempDir, "sample.mp3")
	if err := os.WriteFile(audioPath, []byte("fake mp3 audio content"), 0o644); err != nil {
		t.Fatalf("failed to create temp audio file: %v", err)
	}
	coverPath := filepath.Join(tempDir, "cover.jpg")
	if err := os.WriteFile(coverPath, []byte("fake cover image content"), 0o644); err != nil {
		t.Fatalf("failed to create temp cover file: %v", err)
	}

	expectedId := uuid.New().String()
	artistId := uuid.New().String()

	client := NewClient("http://mock-api.local")
	client.HTTPClient.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path != "/track" {
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
		if r.Method != http.MethodPost {
			t.Fatalf("unexpected method: %s", r.Method)
		}

		if err := r.ParseMultipartForm(10 << 20); err != nil {
			t.Fatalf("failed to parse multipart form: %v", err)
		}

		if r.FormValue("title") != "Summer Waves" {
			t.Fatalf("expected title Summer Waves, got %s", r.FormValue("title"))
		}
		if r.FormValue("artist_id") != artistId {
			t.Fatalf("expected artist_id %s, got %s", artistId, r.FormValue("artist_id"))
		}

		audioFile, _, err := r.FormFile("audio")
		if err != nil {
			t.Fatalf("missing audio file: %v", err)
		}
		audioFile.Close()

		respBody, _ := json.Marshal(map[string]interface{}{
			"id":        expectedId,
			"artist_id": artistId,
			"title":     "Summer Waves",
		})
		return &http.Response{
			StatusCode: http.StatusCreated,
			Header:     http.Header{"Content-Type": []string{"application/json"}},
			Body:       io.NopCloser(bytes.NewReader(respBody)),
		}, nil
	})

	track := model.TrackJSON{
		Id:       expectedId,
		ArtistId: artistId,
		Title:    "Summer Waves",
		AudioUrl: audioPath,
		CoverUrl: coverPath,
		TrackNum: 1,
		Duration: 195,
	}

	id, err := client.SendTrack(track, "mock-token")
	if err != nil {
		t.Fatalf("SendTrack returned error: %v", err)
	}
	if id != expectedId {
		t.Fatalf("expected id %s, got %s", expectedId, id)
	}
}

func TestSendProfile(t *testing.T) {
	tempDir := t.TempDir()
	avatarPath := filepath.Join(tempDir, "avatar.png")
	if err := os.WriteFile(avatarPath, []byte("\x89PNG\r\n\x1a\nfake png content"), 0o644); err != nil {
		t.Fatalf("failed to create temp avatar file: %v", err)
	}

	userId := uuid.New().String()
	expectedAvatarURL := "http://127.0.0.1:9000/scripting-language/images/avatars/" + userId + ".png"

	client := NewClient("http://mock-api.local")
	client.HTTPClient.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path != "/auth/profile" {
			t.Fatalf("unexpected path: %s", r.URL.Path)
		}
		if r.Method != http.MethodPut {
			t.Fatalf("unexpected method: %s", r.Method)
		}
		if err := r.ParseMultipartForm(10 << 20); err != nil {
			t.Fatalf("failed to parse multipart form: %v", err)
		}
		if r.FormValue("name") != "Alice Profile" {
			t.Fatalf("expected name Alice Profile, got %s", r.FormValue("name"))
		}

		avatarFile, header, err := r.FormFile("avatar")
		if err != nil {
			t.Fatalf("missing avatar file: %v", err)
		}
		defer avatarFile.Close()

		if ct := header.Header.Get("Content-Type"); ct != "image/png" {
			t.Fatalf("expected avatar Content-Type image/png, got %s", ct)
		}

		respBody, _ := json.Marshal(map[string]interface{}{
			"id":         userId,
			"name":       "Alice Profile",
			"avatar_url": expectedAvatarURL,
		})
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": []string{"application/json"}},
			Body:       io.NopCloser(bytes.NewReader(respBody)),
		}, nil
	})

	avatarURL, err := client.SendProfile("Alice Profile", avatarPath, "mock-token")
	if err != nil {
		t.Fatalf("SendProfile returned error: %v", err)
	}
	if avatarURL != expectedAvatarURL {
		t.Fatalf("expected avatar URL %s, got %s", expectedAvatarURL, avatarURL)
	}
}
