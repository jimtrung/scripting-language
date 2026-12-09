package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/jimtrung/music-streaming-mock-data/internal/model"
)

const DefaultBaseURL = "http://localhost:3000"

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

// SendProfile updates the profile of the current user with a name and avatar,
// returning the persisted avatar URL returned by the API.
func (c *Client) SendProfile(name string, avatarPath string, accessToken string) (string, error) {
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)

	if err := writer.WriteField("name", name); err != nil {
		return "", fmt.Errorf("failed to write profile name: %w", err)
	}

	if avatarPath != "" {
		resolvedAvatarPath := avatarPath
		if _, err := os.Stat(resolvedAvatarPath); os.IsNotExist(err) {
			candidates := []string{
				filepath.Join("assets", "avatars", filepath.Base(avatarPath)),
				filepath.Join("..", "assets", "avatars", filepath.Base(avatarPath)),
				filepath.Join("..", "..", "assets", "avatars", filepath.Base(avatarPath)),
				filepath.Join("mock", "assets", "avatars", filepath.Base(avatarPath)),
			}
			for _, cand := range candidates {
				if _, err := os.Stat(cand); err == nil {
					resolvedAvatarPath = cand
					break
				}
			}
		}

		file, err := os.Open(resolvedAvatarPath)
		if err != nil {
			return "", fmt.Errorf("failed to open avatar file %s: %w", resolvedAvatarPath, err)
		}
		defer file.Close()

		filename := filepath.Base(resolvedAvatarPath)
		header := make(textproto.MIMEHeader)
		header.Set("Content-Disposition", fmt.Sprintf(`form-data; name="avatar"; filename="%s"`, filename))
		header.Set("Content-Type", imageContentType(filename))

		part, err := writer.CreatePart(header)
		if err != nil {
			return "", fmt.Errorf("failed to create avatar form part: %w", err)
		}
		if _, err := io.Copy(part, file); err != nil {
			return "", fmt.Errorf("failed to copy avatar file: %w", err)
		}
	}

	if err := writer.Close(); err != nil {
		return "", fmt.Errorf("failed to finalize multipart body: %w", err)
	}

	req, err := http.NewRequest(http.MethodPut, c.BaseURL+"/auth/profile", body)
	if err != nil {
		return "", fmt.Errorf("failed to create profile request: %w", err)
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())
	if accessToken != "" {
		req.Header.Set("Authorization", "Bearer "+accessToken)
	}

	resp, err := c.HTTPClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("failed to send profile request: %w", err)
	}
	defer resp.Body.Close()

	respBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", fmt.Errorf("failed to read profile response: %w", err)
	}

	if resp.StatusCode >= 400 {
		return "", fmt.Errorf("profile update failed (%d): %s", resp.StatusCode, string(respBody))
	}

	var profileResp struct {
		AvatarUrl string `json:"avatar_url"`
		Data      struct {
			AvatarUrl string `json:"avatar_url"`
		} `json:"data"`
	}
	if err := json.Unmarshal(respBody, &profileResp); err == nil {
		if profileResp.AvatarUrl != "" {
			return profileResp.AvatarUrl, nil
		}
		if profileResp.Data.AvatarUrl != "" {
			return profileResp.Data.AvatarUrl, nil
		}
	}

	return "", nil
}

func imageContentType(filename string) string {
	switch strings.ToLower(filepath.Ext(filename)) {
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".webp":
		return "image/webp"
	case ".gif":
		return "image/gif"
	default:
		return "image/png"
	}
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

	var artistResponse struct {
		Id interface{} `json:"id"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&artistResponse); err != nil {
		return "", fmt.Errorf("failed to decode artist response: %w", err)
	}

	return fmt.Sprintf("%v", artistResponse.Id), nil
}

// SendTrack creates a new track and returns the created track id.
func (c *Client) SendTrack(track model.TrackJSON, accessToken string) (string, error) {
	url := c.BaseURL + "/track"

	reader, writer := io.Pipe()
	mw := multipart.NewWriter(writer)

	go func() {
		defer writer.Close()
		defer mw.Close()

		_ = mw.WriteField("title", track.Title)
		if track.ArtistId != "" {
			_ = mw.WriteField("artist_id", track.ArtistId)
		}
		if track.TrackNum > 0 {
			_ = mw.WriteField("track_number", fmt.Sprintf("%d", track.TrackNum))
		}
		if track.Duration > 0 {
			_ = mw.WriteField("duration", fmt.Sprintf("%d", track.Duration))
		}

		audioPath := track.AudioUrl
		if _, err := os.Stat(audioPath); os.IsNotExist(err) {
			candidates := []string{
				filepath.Join("assets", "songs", filepath.Base(track.AudioUrl)),
				filepath.Join("mock", "assets", "songs", filepath.Base(track.AudioUrl)),
				filepath.Join(".", "mock", "assets", "songs", filepath.Base(track.AudioUrl)),
			}
			for _, c := range candidates {
				if _, err := os.Stat(c); err == nil {
					audioPath = c
					break
				}
			}
		}

		audioFile, err := os.Open(audioPath)
		if err != nil {
			_ = writer.CloseWithError(fmt.Errorf("failed to open audio file %s: %w", audioPath, err))
			return
		}
		defer audioFile.Close()

		audioPart, err := mw.CreateFormFile("audio", filepath.Base(audioPath))
		if err != nil {
			_ = writer.CloseWithError(err)
			return
		}

		if _, err := io.Copy(audioPart, audioFile); err != nil {
			_ = writer.CloseWithError(err)
			return
		}

		if track.CoverUrl != "" {
			coverPath := track.CoverUrl
			if _, err := os.Stat(coverPath); os.IsNotExist(err) {
				candidates := []string{
					filepath.Join("assets", "covers", filepath.Base(track.CoverUrl)),
					filepath.Join("mock", "assets", "covers", filepath.Base(track.CoverUrl)),
					filepath.Join(".", "mock", "assets", "covers", filepath.Base(track.CoverUrl)),
				}
				for _, c := range candidates {
					if _, err := os.Stat(c); err == nil {
						coverPath = c
						break
					}
				}
			}
			coverFile, err := os.Open(coverPath)
			if err == nil {
				defer coverFile.Close()
				coverPart, err := mw.CreateFormFile("cover", filepath.Base(coverPath))
				if err == nil {
					_, _ = io.Copy(coverPart, coverFile)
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

	var trackResponse struct {
		Id interface{} `json:"id"`
	}
	if err := json.Unmarshal(body, &trackResponse); err != nil {
		return "", fmt.Errorf("failed to decode track response: %w", err)
	}

	return fmt.Sprintf("%v", trackResponse.Id), nil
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
	targetDir := dir
	if fi, err := os.Stat(targetDir); err != nil || !fi.IsDir() {
		candidates := []string{
			dir,
			filepath.Join("assets", "avatars"),
			filepath.Join("..", "assets", "avatars"),
			filepath.Join("..", "..", "assets", "avatars"),
			filepath.Join("mock", "assets", "avatars"),
			filepath.Join("..", "mock", "assets", "avatars"),
		}
		for _, cand := range candidates {
			if fi, err := os.Stat(cand); err == nil && fi.IsDir() {
				targetDir = cand
				break
			}
		}
	}

	entries, err := os.ReadDir(targetDir)
	if err != nil {
		return nil, fmt.Errorf("failed to read avatars directory %s: %w", targetDir, err)
	}

	var avatars []string
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		switch strings.ToLower(filepath.Ext(entry.Name())) {
		case ".png", ".jpg", ".jpeg", ".webp", ".gif":
			avatars = append(avatars, entry.Name())
		}
	}

	if len(avatars) == 0 {
		return nil, fmt.Errorf("no avatar files found in %s", targetDir)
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
