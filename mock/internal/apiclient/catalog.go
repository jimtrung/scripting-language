package apiclient

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
)

// ArtistDTO matches GET/POST /artist responses.
type ArtistDTO struct {
	ID         string `json:"id"`
	UserID     string `json:"user_id"`
	Name       string `json:"name"`
	AvatarURL  string `json:"avatar_url"`
	Bio        string `json:"bio"`
	Genre      string `json:"genre"`
	IsVerified bool   `json:"is_verified"`
}

// ArtistApplicationDTO matches POST /artist/applications response.
type ArtistApplicationDTO struct {
	ID        string `json:"id"`
	UserID    string `json:"user_id"`
	StageName string `json:"stage_name"`
	Status    string `json:"status"`
}

// TrackDTO matches POST/GET /track and POST /artist/tracks/upload responses.
type TrackDTO struct {
	ID            string `json:"id"`
	ArtistID      string `json:"artist_id"`
	AlbumID       string `json:"album_id"`
	Title         string `json:"title"`
	Genre         string `json:"genre"`
	AudioURL      string `json:"audio_url"`
	CoverURL      string `json:"cover_url"`
	TrackNumber   int    `json:"track_number"`
	Duration      int    `json:"duration"`
	IsPremiumOnly bool   `json:"is_premium_only"`
}

// PlaylistDTO matches POST/GET/PATCH /playlist responses.
type PlaylistDTO struct {
	ID       string `json:"id"`
	OwnerID  string `json:"owner_id"`
	Name     string `json:"name"`
	IsPublic bool   `json:"is_public"`
}

// CreateArtist calls POST /artist (requires Admin Bearer token).
func (c *Client) CreateArtist(ctx context.Context, adminToken, name string) (*ArtistDTO, error) {
	var resp ArtistDTO
	err := c.DoJSON(ctx, http.MethodPost, "/artist", map[string]any{
		"name": name,
	}, &resp, RequestOptions{Token: adminToken})
	if err != nil {
		return nil, err
	}
	return &resp, nil
}

// SubmitArtistApplication calls POST /artist/applications as a listener with multipart avatar.
func (c *Client) SubmitArtistApplication(ctx context.Context, userToken, stageName, genre, bio, avatarPath string) (*ArtistApplicationDTO, error) {
	fields := map[string]string{
		"stage_name": stageName,
		"genre":      genre,
		"bio":        bio,
	}
	var files []MultipartFile
	if avatarPath != "" {
		files = append(files, MultipartFile{FieldName: "avatar", FilePath: avatarPath})
	}
	var resp ArtistApplicationDTO
	err := c.DoMultipart(ctx, http.MethodPost, "/artist/applications", fields, files, &resp, userToken)
	if err != nil {
		return nil, err
	}
	return &resp, nil
}

// ApproveArtistApplication calls POST /admin/artist-applications/:id/review (requires Admin token).
func (c *Client) ApproveArtistApplication(ctx context.Context, adminToken, appID string) (*ArtistDTO, error) {
	var resp struct {
		Artist *ArtistDTO `json:"artist"`
	}
	err := c.DoJSON(ctx, http.MethodPost, "/admin/artist-applications/"+url.PathEscape(appID)+"/review", map[string]any{
		"action":       "approve",
		"review_notes": "Approved via Resonance mock workflow",
	}, &resp, RequestOptions{Token: adminToken})
	if err != nil {
		return nil, err
	}
	return resp.Artist, nil
}

// UpdateArtistProfile calls PUT /artist/profile (Artist or Admin token).
func (c *Client) UpdateArtistProfile(ctx context.Context, token, name, genre, bio string) (*ArtistDTO, error) {
	payload := map[string]any{}
	if name != "" {
		payload["name"] = name
	}
	if genre != "" {
		payload["genre"] = genre
	}
	if bio != "" {
		payload["bio"] = bio
	}
	var resp ArtistDTO
	err := c.DoJSON(ctx, http.MethodPut, "/artist/profile", payload, &resp, RequestOptions{
		Token:      token,
		Idempotent: true,
	})
	if err != nil {
		return nil, err
	}
	return &resp, nil
}

// ListArtists calls GET /artist?page=&pageSize=.
func (c *Client) ListArtists(ctx context.Context, page, pageSize int) ([]ArtistDTO, error) {
	var resp []ArtistDTO
	path := fmt.Sprintf("/artist?page=%d&pageSize=%d", page, pageSize)
	err := c.DoJSON(ctx, http.MethodGet, path, nil, &resp, RequestOptions{Idempotent: true})
	return resp, err
}

// FollowArtist calls POST /artist/:id/follow as an authenticated user.
func (c *Client) FollowArtist(ctx context.Context, userToken, artistID string) error {
	return c.DoJSON(ctx, http.MethodPost, "/artist/"+url.PathEscape(artistID)+"/follow", nil, nil, RequestOptions{
		Token:      userToken,
		Idempotent: true,
	})
}

// CreateTrack calls POST /track with multipart audio (.mp3) and cover image files.
func (c *Client) CreateTrack(
	ctx context.Context,
	token, artistID, title string,
	duration, trackNumber int,
	isPremiumOnly bool,
	audioPath, coverPath string,
) (*TrackDTO, error) {
	fields := map[string]string{
		"artist_id":       artistID,
		"title":           title,
		"duration":        strconv.Itoa(duration),
		"track_number":    strconv.Itoa(trackNumber),
		"is_premium_only": strconv.FormatBool(isPremiumOnly),
	}
	var files []MultipartFile
	if audioPath != "" {
		files = append(files, MultipartFile{FieldName: "audio", FilePath: audioPath})
	}
	if coverPath != "" {
		files = append(files, MultipartFile{FieldName: "cover", FilePath: coverPath})
	}
	var resp TrackDTO
	err := c.DoMultipart(ctx, http.MethodPost, "/track", fields, files, &resp, token)
	if err != nil {
		return nil, err
	}
	return &resp, nil
}

// UpdateTrack calls PUT /track/:id to update track metadata or artist/album association.
func (c *Client) UpdateTrack(ctx context.Context, token, trackID string, fields map[string]any) (*TrackDTO, error) {
	var resp TrackDTO
	err := c.DoJSON(ctx, http.MethodPut, "/track/"+url.PathEscape(trackID), fields, &resp, RequestOptions{
		Token:      token,
		Idempotent: true,
	})
	if err != nil {
		return nil, err
	}
	return &resp, nil
}

// ListTracks calls GET /track.
func (c *Client) ListTracks(ctx context.Context) ([]TrackDTO, error) {
	var resp []TrackDTO
	err := c.DoJSON(ctx, http.MethodGet, "/track", nil, &resp, RequestOptions{Idempotent: true})
	return resp, err
}

// RecordPlaybackEvent calls POST /track/:id/playback-event to record listening history & streams.
func (c *Client) RecordPlaybackEvent(
	ctx context.Context,
	userToken, trackID, sessionID string,
	playIndex int,
	eventType string,
	listenDuration, trackDuration int,
) error {
	return c.DoJSON(ctx, http.MethodPost, "/track/"+url.PathEscape(trackID)+"/playback-event", map[string]any{
		"session_id":        sessionID,
		"play_index":        playIndex,
		"event_type":        eventType,
		"listen_duration":   listenDuration,
		"playback_position": listenDuration,
		"track_duration":    trackDuration,
	}, nil, RequestOptions{
		Token:      userToken,
		Idempotent: true,
	})
}

// AddFavorite calls POST /favorites/:trackId as an authenticated user.
func (c *Client) AddFavorite(ctx context.Context, userToken, trackID string) error {
	return c.DoJSON(ctx, http.MethodPost, "/favorites/"+url.PathEscape(trackID), nil, nil, RequestOptions{
		Token:      userToken,
		Idempotent: true,
	})
}

// GetFavorites calls GET /favorites for the authenticated user.
func (c *Client) GetFavorites(ctx context.Context, userToken string) ([]TrackDTO, error) {
	var resp []TrackDTO
	err := c.DoJSON(ctx, http.MethodGet, "/favorites", nil, &resp, RequestOptions{
		Token:      userToken,
		Idempotent: true,
	})
	return resp, err
}

// CreatePlaylist calls POST /playlist as an authenticated user.
func (c *Client) CreatePlaylist(ctx context.Context, userToken, name string, isPublic bool) (*PlaylistDTO, error) {
	var resp PlaylistDTO
	err := c.DoJSON(ctx, http.MethodPost, "/playlist", map[string]any{
		"name":      name,
		"is_public": isPublic,
	}, &resp, RequestOptions{Token: userToken})
	if err != nil {
		return nil, err
	}
	return &resp, nil
}

// AddTrackToPlaylist calls POST /playlist/:id/tracks as the playlist owner.
func (c *Client) AddTrackToPlaylist(ctx context.Context, ownerToken, playlistID, trackID string) error {
	return c.DoJSON(ctx, http.MethodPost, "/playlist/"+url.PathEscape(playlistID)+"/tracks", map[string]any{
		"track_id": trackID,
	}, nil, RequestOptions{
		Token:      ownerToken,
		Idempotent: true,
	})
}

// UpdatePlaylist calls PATCH /playlist/:id as the playlist owner.
func (c *Client) UpdatePlaylist(ctx context.Context, ownerToken, playlistID string, payload map[string]any) (*PlaylistDTO, error) {
	var resp PlaylistDTO
	err := c.DoJSON(ctx, http.MethodPatch, "/playlist/"+url.PathEscape(playlistID), payload, &resp, RequestOptions{
		Token:      ownerToken,
		Idempotent: true,
	})
	if err != nil {
		return nil, err
	}
	return &resp, nil
}

// ListPlaylists calls GET /playlist/all.
func (c *Client) ListPlaylists(ctx context.Context, token string) ([]PlaylistDTO, error) {
	var resp []PlaylistDTO
	err := c.DoJSON(ctx, http.MethodGet, "/playlist/all", nil, &resp, RequestOptions{
		Token:      token,
		Idempotent: true,
	})
	return resp, err
}
