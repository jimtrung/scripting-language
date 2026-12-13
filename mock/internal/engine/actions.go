package engine

import (
	"context"
	"fmt"
	"math/rand"
	"time"

	"github.com/jimtrung/music-streaming-mock-data/internal/dataset"
	"github.com/jimtrung/music-streaming-mock-data/internal/exporter"
	"github.com/jimtrung/music-streaming-mock-data/internal/progress"
	"github.com/jimtrung/music-streaming-mock-data/internal/session"
	"github.com/jimtrung/music-streaming-mock-data/internal/worker"
)

// ActionType identifies a simulated application action.
type ActionType string

const (
	ActionFavoriteTracks  ActionType = "favorite_tracks"
	ActionCreatePlaylists ActionType = "create_playlists"
	ActionUpgradePremium  ActionType = "upgrade_premium"
	ActionFollowArtists   ActionType = "follow_artists"
)

// FavoritePayload configures Action A: Favorite Tracks.
type FavoritePayload struct {
	UserIDs  []string
	TrackIDs []string
	Count    int
	Seed     int64
}

// PlaylistPayload configures Action B: Create Playlists.
type PlaylistPayload struct {
	OwnerIDs      []string
	Count         int
	TracksPerList int
	Visibility    string // public | private | mixed
	Seed          int64
}

// PremiumPayload configures Action C: Upgrade Account to Premium.
type PremiumPayload struct {
	UserIDs         []string
	Count           int
	BillingInterval string // monthly | yearly
}

// FollowPayload configures Action D: Follow Artists (Followers & Following).
type FollowPayload struct {
	UserIDs   []string
	ArtistIDs []string
	Count     int
	Seed      int64
}

// ActionHandler defines a modular simulated user action executed via backend HTTP APIs.
type ActionHandler interface {
	Type() ActionType
	Name() string
	EstimateRequests(payload any, mf *dataset.Manifest) int
	Execute(
		ctx context.Context,
		e *Engine,
		ctrl *worker.Controller,
		mf *dataset.Manifest,
		payload any,
		tr *progress.Tracker,
		rec *session.Record,
		bundle *exporter.Bundle,
	) error
}

// ActionRegistry maps ActionType to modular ActionHandler implementations.
type ActionRegistry struct {
	handlers map[ActionType]ActionHandler
}

func NewActionRegistry() *ActionRegistry {
	r := &ActionRegistry{handlers: make(map[ActionType]ActionHandler)}
	r.Register(&favoriteActionHandler{})
	r.Register(&playlistActionHandler{})
	r.Register(&premiumActionHandler{})
	r.Register(&followActionHandler{})
	return r
}

func (r *ActionRegistry) Register(h ActionHandler) { r.handlers[h.Type()] = h }

func (r *ActionRegistry) Get(t ActionType) (ActionHandler, error) {
	h, ok := r.handlers[t]
	if !ok {
		return nil, fmt.Errorf("unsupported action %q", t)
	}
	return h, nil
}

// --- A. Favorite Tracks ---

type favoriteActionHandler struct{}

func (h *favoriteActionHandler) Type() ActionType { return ActionFavoriteTracks }
func (h *favoriteActionHandler) Name() string     { return "Favorite Tracks" }
func (h *favoriteActionHandler) EstimateRequests(payload any, _ *dataset.Manifest) int {
	if p, ok := payload.(FavoritePayload); ok && p.Count > 0 {
		return p.Count
	}
	return 5
}
func (h *favoriteActionHandler) Execute(ctx context.Context, e *Engine, ctrl *worker.Controller, mf *dataset.Manifest, payload any, tr *progress.Tracker, rec *session.Record, bundle *exporter.Bundle) error {
	p, ok := payload.(FavoritePayload)
	if !ok {
		return fmt.Errorf("invalid favorite payload")
	}
	seed := p.Seed
	if seed == 0 {
		seed = time.Now().UnixNano()
	}
	count := p.Count
	if count <= 0 {
		count = 5
	}
	e.apiCreateFavorites(ctx, ctrl, rand.New(rand.NewSource(seed)), mf, count, p.UserIDs, p.TrackIDs, tr, rec, bundle)
	return nil
}

// --- B. Create Playlists ---

type playlistActionHandler struct{}

func (h *playlistActionHandler) Type() ActionType { return ActionCreatePlaylists }
func (h *playlistActionHandler) Name() string     { return "Create Playlists" }
func (h *playlistActionHandler) EstimateRequests(payload any, _ *dataset.Manifest) int {
	if p, ok := payload.(PlaylistPayload); ok && p.Count > 0 {
		return p.Count * (1 + max(p.TracksPerList, 0))
	}
	return 4
}
func (h *playlistActionHandler) Execute(ctx context.Context, e *Engine, ctrl *worker.Controller, mf *dataset.Manifest, payload any, tr *progress.Tracker, rec *session.Record, bundle *exporter.Bundle) error {
	p, ok := payload.(PlaylistPayload)
	if !ok {
		return fmt.Errorf("invalid playlist payload")
	}
	seed := p.Seed
	if seed == 0 {
		seed = time.Now().UnixNano()
	}
	count := p.Count
	if count <= 0 {
		count = 3
	}
	e.apiCreatePlaylists(ctx, ctrl, rand.New(rand.NewSource(seed)), mf, count, p.TracksPerList, p.Visibility, p.OwnerIDs, tr, rec, bundle)
	return nil
}

// --- C. Upgrade Account to Premium ---

type premiumActionHandler struct{}

func (h *premiumActionHandler) Type() ActionType { return ActionUpgradePremium }
func (h *premiumActionHandler) Name() string     { return "Upgrade Account to Premium" }
func (h *premiumActionHandler) EstimateRequests(payload any, _ *dataset.Manifest) int {
	if p, ok := payload.(PremiumPayload); ok {
		n := len(p.UserIDs)
		if n == 0 {
			n = p.Count
		}
		if n > 0 {
			return n * 3
		}
	}
	return 3
}
func (h *premiumActionHandler) Execute(ctx context.Context, e *Engine, ctrl *worker.Controller, mf *dataset.Manifest, payload any, tr *progress.Tracker, rec *session.Record, bundle *exporter.Bundle) error {
	p, ok := payload.(PremiumPayload)
	if !ok {
		return fmt.Errorf("invalid premium payload")
	}
	adminTok, adminErr := e.EnsureAdminAuth(ctx)
	count := p.Count
	if count <= 0 && len(p.UserIDs) == 0 {
		count = 2
	}
	e.apiUpgradePremium(ctx, ctrl, mf, p.UserIDs, count, p.BillingInterval, adminTok, adminErr, tr, rec, bundle)
	return nil
}

// --- D. Follow Artists (Followers & Following) ---

type followActionHandler struct{}

func (h *followActionHandler) Type() ActionType { return ActionFollowArtists }
func (h *followActionHandler) Name() string     { return "Follow Artists" }
func (h *followActionHandler) EstimateRequests(payload any, _ *dataset.Manifest) int {
	if p, ok := payload.(FollowPayload); ok && p.Count > 0 {
		return p.Count
	}
	return 8
}
func (h *followActionHandler) Execute(ctx context.Context, e *Engine, ctrl *worker.Controller, mf *dataset.Manifest, payload any, tr *progress.Tracker, rec *session.Record, bundle *exporter.Bundle) error {
	p, ok := payload.(FollowPayload)
	if !ok {
		return fmt.Errorf("invalid follow payload")
	}
	seed := p.Seed
	if seed == 0 {
		seed = time.Now().UnixNano()
	}
	count := p.Count
	if count <= 0 {
		count = 8
	}
	e.apiCreateFollows(ctx, ctrl, rand.New(rand.NewSource(seed)), mf, count, p.UserIDs, p.ArtistIDs, tr, rec, bundle)
	return nil
}
