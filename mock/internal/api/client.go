package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/jimtrung/music-streaming-mock-data/internal/model"
)

const DefaultBaseURL = "http://localhost:5255"

// Client talks to the Music Streaming backend API.
type Client struct {
	BaseURL    string
	HTTPClient *http.Client
}

// NewClient creates a new API client.
func NewClient(baseURL string) *Client {
	if baseURL == "" {
		baseURL = DefaultBaseURL
	}

	return &Client{
		BaseURL:    baseURL,
		HTTPClient: &http.Client{Timeout: 30 * time.Second},
	}
}

// SignUp registers a new user through the API.
func (c *Client) SignUp(request SignUpRequest) error {
	payload, err := json.Marshal(request)
	if err != nil {
		return fmt.Errorf("failed to marshal sign up payload: %w", err)
	}

	resp, err := c.postJSON("/auth/signup", payload)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return fmt.Errorf("sign up failed (%d): %s", resp.StatusCode, c.readErrorBody(resp))
	}

	return nil
}

// SignIn authenticates a user and returns the access token.
func (c *Client) SignIn(username string, password string) (string, error) {
	payload, err := json.Marshal(SignInRequest{Username: username, Password: password})
	if err != nil {
		return "", fmt.Errorf("failed to marshal sign in payload: %w", err)
	}

	resp, err := c.postJSON("/auth/signin", payload)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return "", fmt.Errorf("sign in failed (%d): %s", resp.StatusCode, c.readErrorBody(resp))
	}

	var token TokenResponse
	if err := json.NewDecoder(resp.Body).Decode(&token); err != nil {
		return "", fmt.Errorf("failed to decode token response: %w", err)
	}

	if token.AccessToken == "" {
		return "", fmt.Errorf("sign in returned empty access token")
	}

	return token.AccessToken, nil
}

// SendProfile updates the profile of the current user with a name and avatar.
func (c *Client) SendProfile(name string, avatarPath string, accessToken string) error {
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)

	if err := writer.WriteField("name", name); err != nil {
		return fmt.Errorf("failed to write profile name: %w", err)
	}

	file, err := os.Open(avatarPath)
	if err != nil {
		return fmt.Errorf("failed to open avatar file %s: %w", avatarPath, err)
	}
	defer file.Close()

	part, err := writer.CreateFormFile("avatar", filepath.Base(avatarPath))
	if err != nil {
		return fmt.Errorf("failed to create avatar form file: %w", err)
	}

	if _, err := io.Copy(part, file); err != nil {
		return fmt.Errorf("failed to copy avatar file: %w", err)
	}

	if err := writer.Close(); err != nil {
		return fmt.Errorf("failed to finalize multipart body: %w", err)
	}

	req, err := http.NewRequest(http.MethodPut, c.BaseURL+"/auth/profile", body)
	if err != nil {
		return fmt.Errorf("failed to create profile request: %w", err)
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())
	if accessToken != "" {
		req.Header.Set("Authorization", "Bearer "+accessToken)
	}

	resp, err := c.HTTPClient.Do(req)
	if err != nil {
		return fmt.Errorf("failed to send profile request: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return fmt.Errorf("profile update failed (%d): %s", resp.StatusCode, c.readErrorBody(resp))
	}

	return nil
}

// SendArtist creates a new artist and returns the created artist id.
func (c *Client) SendArtist(name string, accessToken string) (string, error) {
	payload := map[string]string{"name": name}
	jsonBody, err := json.Marshal(payload)
	if err != nil {
		return "", fmt.Errorf("failed to marshal artist payload: %w", err)
	}

	resp, err := c.postJSONWithAuth("/artist", jsonBody, accessToken)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return "", fmt.Errorf("artist creation failed (%d): %s", resp.StatusCode, c.readErrorBody(resp))
	}

	var artist CreateArtistResponse
	if err := json.NewDecoder(resp.Body).Decode(&artist); err != nil {
		return "", fmt.Errorf("failed to decode artist response: %w", err)
	}

	return artist.Id.String(), nil
}

// SendTrack creates a new track and returns the created track id.
func (c *Client) SendTrack(track model.TrackJSON, accessToken string) (string, error) {
	url := c.BaseURL + "/track"

	reader, writer := io.Pipe()
	mw := multipart.NewWriter(writer)

	go func() {
		defer writer.Close()
		defer mw.Close()

		mw.WriteField("title", track.Title)
		if track.TrackNum > 0 {
			mw.WriteField("track_number", fmt.Sprintf("%d", track.TrackNum))
		}

		audioFile, err := os.Open(track.AudioUrl)
		if err != nil {
			return
		}
		defer audioFile.Close()

		audioPart, err := mw.CreateFormFile("audio", filepath.Base(track.AudioUrl))
		if err != nil {
			return
		}

		if _, err := io.Copy(audioPart, audioFile); err != nil {
			return
		}

		if track.CoverUrl != "" {
			coverFile, err := os.Open(track.CoverUrl)
			if err == nil {
				defer coverFile.Close()
				coverPart, err := mw.CreateFormFile("cover", filepath.Base(track.CoverUrl))
				if err == nil {
					io.Copy(coverPart, coverFile)
				}
			}
		}
	}()

	req, err := http.NewRequest(http.MethodPost, url, reader)
	if err != nil {
		return "", fmt.Errorf("failed to create track request: %w", err)
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	if accessToken != "" {
		req.Header.Set("Authorization", "Bearer "+accessToken)
	}

	resp, err := c.HTTPClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("failed to send track request: %w", err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", fmt.Errorf("failed to read track response: %w", err)
	}
	if resp.StatusCode >= 400 {
		return "", fmt.Errorf("track creation failed (%d): %s", resp.StatusCode, string(body))
	}

	var trackResponse CreateTrackResponse
	if err := json.Unmarshal(body, &trackResponse); err != nil {
		return "", fmt.Errorf("failed to decode track response: %w", err)
	}

	return trackResponse.Id.String(), nil
}

// SendPlaylist creates a new playlist and returns the created playlist id.
func (c *Client) SendPlaylist(name string, isPublic bool, accessToken string) (string, error) {
	payload := map[string]interface{}{
		"name":      name,
		"is_public": isPublic,
	}
	jsonBody, err := json.Marshal(payload)
	if err != nil {
		return "", fmt.Errorf("failed to marshal playlist payload: %w", err)
	}

	resp, err := c.postJSONWithAuth("/playlist", jsonBody, accessToken)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return "", fmt.Errorf("playlist creation failed (%d): %s", resp.StatusCode, c.readErrorBody(resp))
	}

	var playlistResponse CreatePlaylistResponse
	if err := json.NewDecoder(resp.Body).Decode(&playlistResponse); err != nil {
		return "", fmt.Errorf("failed to decode playlist response: %w", err)
	}

	return playlistResponse.Id.String(), nil
}

// SendAddTrackToPlaylist adds a track to a playlist.
func (c *Client) SendAddTrackToPlaylist(playlistId string, trackId string, position int, accessToken string) error {
	payload := map[string]interface{}{
		"playlist_id": playlistId,
		"track_id":    trackId,
		"position":    position,
	}
	jsonBody, err := json.Marshal(payload)
	if err != nil {
		return fmt.Errorf("failed to marshal add track payload: %w", err)
	}

	resp, err := c.postJSONWithAuth("/playlist/add", jsonBody, accessToken)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return fmt.Errorf("failed to add track to playlist (%d): %s", resp.StatusCode, c.readErrorBody(resp))
	}

	return nil
}

// ListAvatarFiles returns avatar file names from the given directory.
func (c *Client) ListAvatarFiles(dir string) ([]string, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, fmt.Errorf("failed to read avatars directory %s: %w", dir, err)
	}

	var avatars []string
	for _, entry := range entries {
		if !entry.IsDir() {
			avatars = append(avatars, entry.Name())
		}
	}

	if len(avatars) == 0 {
		return nil, fmt.Errorf("no avatar files found in %s", dir)
	}

	return avatars, nil
}

// ListSongFiles returns all MP3 files from the given directory.
func (c *Client) ListSongFiles(dir string) ([]string, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, fmt.Errorf("failed to read songs directory %s: %w", dir, err)
	}

	var songs []string
	for _, entry := range entries {
		if !entry.IsDir() && filepath.Ext(entry.Name()) == ".mp3" {
			songs = append(songs, filepath.Join(dir, entry.Name()))
		}
	}

	if len(songs) == 0 {
		return nil, fmt.Errorf("no MP3 files found in %s", dir)
	}

	return songs, nil
}

// ListCoverFiles returns all cover image files from the given directory.
func (c *Client) ListCoverFiles(dir string) ([]string, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, fmt.Errorf("failed to read covers directory %s: %w", dir, err)
	}

	var covers []string
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		ext := filepath.Ext(entry.Name())
		if ext == ".jpg" || ext == ".jpeg" || ext == ".png" || ext == ".gif" {
			covers = append(covers, filepath.Join(dir, entry.Name()))
		}
	}

	if len(covers) == 0 {
		return nil, fmt.Errorf("no cover image files found in %s", dir)
	}

	return covers, nil
}

// postJSON sends a JSON POST request and closes the response body.
func (c *Client) postJSON(path string, payload []byte) (*http.Response, error) {
	return c.postJSONWithAuth(path, payload, "")
}

// postJSONWithAuth sends a JSON POST request with an optional bearer token.
func (c *Client) postJSONWithAuth(path string, payload []byte, accessToken string) (*http.Response, error) {
	req, err := http.NewRequest(http.MethodPost, c.BaseURL+path, bytes.NewBuffer(payload))
	if err != nil {
		return nil, fmt.Errorf("failed to create request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	if accessToken != "" {
		req.Header.Set("Authorization", "Bearer "+accessToken)
	}

	resp, err := c.HTTPClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("failed to send request: %w", err)
	}

	return resp, nil
}

func (c *Client) readErrorBody(resp *http.Response) string {
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1024))
	if err != nil {
		return ""
	}

	return string(body)
}
