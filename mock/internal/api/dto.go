package api

import (
	"time"

	"github.com/google/uuid"
)

// Request and response DTOs for the Music Streaming API communication.
type SignInRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

type SignUpRequest struct {
	Username string `json:"username"`
	Email    string `json:"email"`
	Password string `json:"password"`
}

type TokenResponse struct {
	AccessToken string `json:"access_token"`
}

type RefreshResponse struct {
	AccessToken string `json:"access_token"`
}

type CreateTrackResponse struct {
	Id        uuid.UUID `json:"id"`
	ArtistId  uuid.UUID `json:"artist_id"`
	Title     string    `json:"title"`
	AudioUrl  string    `json:"audio_url"`
	CoverUrl  string    `json:"cover_url,omitempty"`
	TrackNum  int       `json:"track_number,omitempty"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type CreateArtistResponse struct {
	Id         uuid.UUID `json:"id"`
	Name       string    `json:"name"`
	IsVerified bool      `json:"is_verified"`
	CreatedAt  time.Time `json:"created_at"`
	UpdatedAt  time.Time `json:"updated_at"`
}

type CreatePlaylistResponse struct {
	Id        uuid.UUID `json:"id"`
	OwnerId   uuid.UUID `json:"owner_id"`
	Name      string    `json:"name"`
	IsPublic  bool      `json:"is_public"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type AddTrackRequest struct {
	PlaylistId string `json:"playlist_id"`
	TrackId    string `json:"track_id"`
	Position   int    `json:"position"`
}

type UpdateProfileRequest struct {
	Name string `json:"name,omitempty"`
}

type ProfileResponse struct {
	Id         uuid.UUID `json:"id"`
	Username   string    `json:"username"`
	Name       string    `json:"name,omitempty"`
	Email      string    `json:"email"`
	AvatarUrl  string    `json:"avatar_url,omitempty"`
	IsVerified bool      `json:"is_verified"`
	IsPremium  bool      `json:"is_premium"`
}

type UserResponse struct {
	Id         uuid.UUID `json:"id"`
	Username   string    `json:"username"`
	Email      string    `json:"email"`
	Role       string    `json:"role"`
	Provider   string    `json:"provider"`
	IsVerified bool      `json:"is_verified"`
	IsPremium  bool      `json:"is_premium"`
	CreatedAt  time.Time `json:"created_at"`
	UpdatedAt  time.Time `json:"updated_at"`
}
