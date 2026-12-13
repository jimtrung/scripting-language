package dataset

import (
	"fmt"
	"time"
)

// Profile identifies predefined or custom dataset profiles.
type Profile string

const (
	ProfileSmall  Profile = "small"
	ProfileMedium Profile = "medium"
	ProfileLarge  Profile = "large"
	ProfileCustom Profile = "custom"
)

// Status tracks the lifecycle of a dataset manifest.
type Status string

const (
	StatusNotGenerated Status = "not_generated"
	StatusGenerating   Status = "generating"
	StatusReady        Status = "ready"
	StatusLoaded       Status = "loaded"
	StatusPartial      Status = "partial"
	StatusFailed       Status = "failed"
)

// Config defines entity quantities for generating a dataset via backend APIs.
type Config struct {
	Users           int   `json:"users"`
	Artists         int   `json:"artists"`
	Tracks          int   `json:"tracks"`
	Playlists       int   `json:"playlists"`
	TracksPerList   int   `json:"tracks_per_playlist"`
	Favorites       int   `json:"favorites"`
	Follows         int   `json:"follows"`
	ListeningEvents int   `json:"listening_events"`
	PremiumUsers    int   `json:"premium_users"`
	Seed            int64 `json:"seed,omitempty"`
}

// Validate checks relational constraints before calling backend APIs.
func (c Config) Validate() error {
	if c.Users < 0 || c.Artists < 0 || c.Tracks < 0 || c.Playlists < 0 ||
		c.TracksPerList < 0 || c.Favorites < 0 || c.Follows < 0 || c.ListeningEvents < 0 || c.PremiumUsers < 0 {
		return fmt.Errorf("entity quantities cannot be negative")
	}
	if c.Tracks > 0 && c.Artists == 0 {
		return fmt.Errorf("tracks require at least 1 artist")
	}
	if c.Playlists > 0 && c.Users == 0 {
		return fmt.Errorf("playlists require at least 1 user")
	}
	if c.Favorites > 0 && (c.Users == 0 || c.Tracks == 0) {
		return fmt.Errorf("favorites require at least 1 user and 1 track")
	}
	if c.Follows > 0 && (c.Users == 0 || c.Artists == 0) {
		return fmt.Errorf("follows require at least 1 user and 1 artist")
	}
	if c.ListeningEvents > 0 && (c.Users == 0 || c.Tracks == 0) {
		return fmt.Errorf("listening events require at least 1 user and 1 track")
	}
	if c.PremiumUsers > c.Users {
		return fmt.Errorf("premium_users (%d) cannot exceed users (%d)", c.PremiumUsers, c.Users)
	}
	return nil
}

// EstimatedRequests estimates total HTTP API calls required.
func (c Config) EstimatedRequests() int {
	plTracks := 0
	if c.Playlists > 0 && c.Tracks > 0 && c.TracksPerList > 0 {
		per := c.TracksPerList
		if per > c.Tracks {
			per = c.Tracks
		}
		plTracks = c.Playlists * per
	}
	// Each user = signup + profile update; each premium = checkout + reconcile + verify
	return c.Users*2 + c.Artists + c.Tracks + c.Playlists + plTracks +
		c.Favorites + c.Follows + c.ListeningEvents + c.PremiumUsers*3
}

// EstimatedDurationSeconds estimates execution time assuming ~15 API req/s.
func (c Config) EstimatedDurationSeconds() int {
	reqs := c.EstimatedRequests()
	secs := reqs / 15
	if secs < 1 {
		secs = 1
	}
	return secs
}

// PredefinedConfig returns calibrated API-friendly quantities for Small, Medium, and Large.
func PredefinedConfig(p Profile) Config {
	switch p {
	case ProfileSmall:
		return Config{
			Users: 8, Artists: 3, Tracks: 10, Playlists: 3, TracksPerList: 3,
			Favorites: 8, Follows: 10, ListeningEvents: 12, PremiumUsers: 2, Seed: 1001,
		}
	case ProfileMedium:
		return Config{
			Users: 25, Artists: 8, Tracks: 35, Playlists: 10, TracksPerList: 5,
			Favorites: 30, Follows: 45, ListeningEvents: 50, PremiumUsers: 6, Seed: 2002,
		}
	case ProfileLarge:
		return Config{
			Users: 80, Artists: 20, Tracks: 100, Playlists: 25, TracksPerList: 6,
			Favorites: 100, Follows: 180, ListeningEvents: 150, PremiumUsers: 15, Seed: 3003,
		}
	default:
		return PredefinedConfig(ProfileSmall)
	}
}

// --- Backend-created entity references stored in the local dataset manifest ---
// Note: passwords and tokens are NEVER stored in exported files.

type UserRef struct {
	ID         string `json:"id"`
	Username   string `json:"username"`
	Email      string `json:"email"`
	Role       string `json:"role"`
	IsPremium  bool   `json:"is_premium"`
	AvatarURL  string `json:"avatar_url,omitempty"`
}

type ArtistRef struct {
	ID         string `json:"id"`
	UserID     string `json:"user_id,omitempty"`
	Name       string `json:"name"`
	Genre      string `json:"genre,omitempty"`
	IsVerified bool   `json:"is_verified"`
}

type TrackRef struct {
	ID            string `json:"id"`
	ArtistID      string `json:"artist_id"`
	Title         string `json:"title"`
	Duration      int    `json:"duration"`
	IsPremiumOnly bool   `json:"is_premium_only"`
	AudioURL      string `json:"audio_url,omitempty"`
}

type PlaylistRef struct {
	ID       string   `json:"id"`
	OwnerID  string   `json:"owner_id"`
	Name     string   `json:"name"`
	IsPublic bool     `json:"is_public"`
	TrackIDs []string `json:"track_ids,omitempty"`
}

type FavoriteRef struct {
	UserID  string `json:"user_id"`
	TrackID string `json:"track_id"`
}

type FollowRef struct {
	UserID   string `json:"user_id"`
	ArtistID string `json:"artist_id"`
}

type Stats struct {
	Users           int `json:"users"`
	Artists         int `json:"artists"`
	Tracks          int `json:"tracks"`
	Playlists       int `json:"playlists"`
	Favorites       int `json:"favorites"`
	Follows         int `json:"follows"`
	ListeningEvents int `json:"listening_events"`
	PremiumUsers    int `json:"premium_users"`
}

// Manifest is the local persistent record of a dataset's backend-created entities.
type Manifest struct {
	ID            string        `json:"id"`
	Name          string        `json:"name"`
	Profile       Profile       `json:"profile"`
	Status        Status        `json:"status"`
	Description   string        `json:"description,omitempty"`
	BackendURL    string        `json:"backend_url"`
	Environment   string        `json:"environment"`
	Config        Config        `json:"config"`
	Stats         Stats         `json:"stats"`
	Users         []UserRef     `json:"users"`
	Artists       []ArtistRef   `json:"artists"`
	Tracks        []TrackRef    `json:"tracks"`
	Playlists     []PlaylistRef `json:"playlists"`
	Favorites     []FavoriteRef `json:"favorites"`
	Follows       []FollowRef   `json:"follows"`
	ListeningCnt  int           `json:"listening_events_count"`
	IsActive      bool          `json:"is_active"`
	CreatedAt     time.Time     `json:"created_at"`
	UpdatedAt     time.Time     `json:"updated_at"`
	LastLoadedAt  *time.Time    `json:"last_loaded_at,omitempty"`
	LastError     string        `json:"last_error,omitempty"`
}

// RecomputeStats updates Stats from the manifest's backend-returned entity slices.
func (m *Manifest) RecomputeStats() {
	prem := 0
	for _, u := range m.Users {
		if u.IsPremium {
			prem++
		}
	}
	m.Stats = Stats{
		Users:           len(m.Users),
		Artists:         len(m.Artists),
		Tracks:          len(m.Tracks),
		Playlists:       len(m.Playlists),
		Favorites:       len(m.Favorites),
		Follows:         len(m.Follows),
		ListeningEvents: m.ListeningCnt,
		PremiumUsers:    prem,
	}
}
