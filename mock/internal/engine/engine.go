package engine

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"math"
	"math/rand"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/jimtrung/music-streaming-mock-data/internal/apiclient"
	"github.com/jimtrung/music-streaming-mock-data/internal/config"
	"github.com/jimtrung/music-streaming-mock-data/internal/dataset"
	"github.com/jimtrung/music-streaming-mock-data/internal/exporter"
	"github.com/jimtrung/music-streaming-mock-data/internal/progress"
	"github.com/jimtrung/music-streaming-mock-data/internal/session"
	"github.com/jimtrung/music-streaming-mock-data/internal/worker"
)

const mockUserPassword = "MockUser123!"

// RunHandle represents an active asynchronous mock execution controlled by the TUI.
type RunHandle struct {
	SessionID  string
	Tracker    *progress.Tracker
	Controller *worker.Controller
	Done       <-chan *session.Record
}

// GenerateNewReq configures Operation 1: Generate New Data via backend APIs.
type GenerateNewReq struct {
	Users         int
	Artists       int
	Tracks        int
	Playlists     int
	TracksPerList int
	Seed          int64
}

// AddDataReq configures Operation 2: Add Data to Existing Entities via backend APIs.
type AddDataReq struct {
	EntityType   string // user | artist | track | playlist
	EntityID     string
	SubOperation string
	Count        int
	Name         string
	Genre        string
	Bio          string
	IsPublic     *bool
	BillingInt   string // monthly | yearly
}

// Engine orchestrates all API-driven mock operations exclusively via apiclient.Client.
type Engine struct {
	Cfg      *config.Config
	API      *apiclient.Client
	Datasets *dataset.Manager
	Sessions *session.Manager
	Exporter *exporter.Exporter
	Actions  *ActionRegistry

	usernames     []string
	artistNames   []string
	trackTitles   []string
	playlistNames []string
	genres        []string
	avatarFiles   []string
	coverFiles    []string
	songFiles     []string

	tokenMu    sync.RWMutex
	userTokens map[string]string // userID -> in-memory Bearer token (never exported)
}

// New constructs the API-driven Engine and loads local asset pools from mock/assets.
func New(
	cfg *config.Config,
	api *apiclient.Client,
	dsMgr *dataset.Manager,
	sessMgr *session.Manager,
	exp *exporter.Exporter,
) *Engine {
	e := &Engine{
		Cfg:        cfg,
		API:        api,
		Datasets:   dsMgr,
		Sessions:   sessMgr,
		Exporter:   exp,
		userTokens: make(map[string]string),
		usernames: loadLines(filepath.Join(cfg.AssetsDir, "usernames.txt"), []string{
			"alex_nguyen", "minh_tran", "linh_pham", "khoa_le", "hana_vo",
			"david_kim", "sara_chen", "noah_park", "maya_hoang", "leo_bui",
		}),
		artistNames: loadLines(filepath.Join(cfg.AssetsDir, "artist_names.txt"), []string{
			"Luna Waves", "Neon Pulse", "Midnight Echo", "Velvet Horizon",
			"Crimson Tide", "Aurora Drift", "Skyline", "Solstice",
		}),
		trackTitles: loadLines(filepath.Join(cfg.AssetsDir, "track_titles.txt"), []string{
			"Midnight Echoes", "Dancing In The Dark", "City Lights", "Velvet Rain",
			"Golden Hour", "Ocean Drive", "Neon Dreams", "Starlight", "Afterglow",
		}),
		playlistNames: loadLines(filepath.Join(cfg.AssetsDir, "playlist_names.txt"), []string{
			"Late Night Sessions", "Chill Lo-Fi Beats", "V-Pop Hits", "Workout Energy",
			"Coffee Shop Acoustics", "Focus Flow", "Weekend Vibes",
		}),
		genres:      []string{"Pop", "V-Pop", "Indie", "Electronic", "Lo-Fi", "R&B", "Hip-Hop", "Acoustic"},
		avatarFiles: listAssetFiles(filepath.Join(cfg.AssetsDir, "avatars"), ".png", ".jpg", ".jpeg", ".webp"),
		coverFiles:  listAssetFiles(filepath.Join(cfg.AssetsDir, "covers"), ".png", ".jpg", ".jpeg", ".webp"),
		songFiles:   listAssetFiles(filepath.Join(cfg.AssetsDir, "songs"), ".mp3", ".wav", ".ogg", ".flac"),
	}
	e.Actions = NewActionRegistry()
	return e
}

// AdminConfigured reports whether MOCK_ADMIN_USERNAME and MOCK_ADMIN_PASSWORD are set,
// without ever revealing their values.
func (e *Engine) AdminConfigured() bool {
	return strings.TrimSpace(e.Cfg.AdminUsername) != "" && strings.TrimSpace(e.Cfg.AdminPassword) != ""
}

// EnsureAdminAuth authenticates with the configured admin credentials if not already logged in.
func (e *Engine) EnsureAdminAuth(ctx context.Context) (string, error) {
	if tok := e.API.AdminToken(); tok != "" {
		return tok, nil
	}
	if !e.AdminConfigured() {
		return "", &apiclient.APIError{
			Category: apiclient.ErrCategoryMissingCreds,
			Method:   "POST",
			Path:     "/auth/signin",
			Message:  "admin credentials not configured (set MOCK_ADMIN_USERNAME and MOCK_ADMIN_PASSWORD in mock/.env)",
		}
	}
	resp, err := e.API.LoginAdmin(ctx, e.Cfg.AdminUsername, e.Cfg.AdminPassword, e.Cfg.Admin2FACode, e.Cfg.AdminRecoveryCode)
	if err != nil {
		return "", err
	}
	return resp.AccessToken, nil
}

// EnsureUserToken returns an in-memory Bearer token for a mock user, signing in via POST /auth/signin if needed.
func (e *Engine) EnsureUserToken(ctx context.Context, u dataset.UserRef) (string, error) {
	e.tokenMu.RLock()
	tok := e.userTokens[u.ID]
	e.tokenMu.RUnlock()
	if tok != "" {
		return tok, nil
	}
	resp, err := e.API.Signin(ctx, u.Username, mockUserPassword)
	if err != nil {
		return "", fmt.Errorf("signin @%s: %w", u.Username, err)
	}
	e.tokenMu.Lock()
	e.userTokens[u.ID] = resp.AccessToken
	e.tokenMu.Unlock()
	return resp.AccessToken, nil
}

func (e *Engine) cacheUserToken(userID, token string) {
	if userID == "" || token == "" {
		return
	}
	e.tokenMu.Lock()
	e.userTokens[userID] = token
	e.tokenMu.Unlock()
}

// StartDatasetGeneration generates a dataset manifest for the first time exclusively through backend APIs.
func (e *Engine) StartDatasetGeneration(datasetID string) (*RunHandle, error) {
	mf, err := e.Datasets.Get(datasetID)
	if err != nil {
		return nil, err
	}
	if mf.Status == dataset.StatusReady || mf.Status == dataset.StatusLoaded {
		return nil, fmt.Errorf("dataset %q is already generated; select it to reuse without duplicating records", datasetID)
	}
	if err := mf.Config.Validate(); err != nil {
		return nil, err
	}

	stages := []string{
		"Initializing session",
		"Authenticating backend",
		"Creating users & profiles",
		"Creating artists",
		"Uploading tracks",
		"Creating playlists & relationships",
		"Simulating favorites, follows, streams & premium",
		"Exporting JSON",
		"Finalizing session",
	}
	return e.launchRun(mf.ID, "dataset_generate", "Generate "+mf.Name, stages, mf.Config.EstimatedRequests(), map[string]any{"config": mf.Config},
		func(ctx context.Context, ctrl *worker.Controller, tr *progress.Tracker, rec *session.Record, bundle *exporter.Bundle) error {
			mf.Status = dataset.StatusGenerating
			_ = e.Datasets.Save(mf, false)

			seed := mf.Config.Seed
			if seed == 0 {
				seed = time.Now().UnixNano()
			}
			rng := rand.New(rand.NewSource(seed))

			tr.SetStage(1, stages[1])
			adminTok, adminErr := e.EnsureAdminAuth(ctx)
			if adminErr != nil {
				tr.Log(progress.LogWarning, "Admin login unavailable (%v); admin-only endpoints (artists, premium reconcile) may be skipped.", adminErr)
			} else {
				tr.Log(progress.LogInfo, "Authenticated admin account against %s.", e.Cfg.APIBaseURL)
			}

			tr.SetStage(2, stages[2])
			e.apiCreateUsers(ctx, ctrl, rng, mf, mf.Config.Users, tr, rec, bundle)

			tr.SetStage(3, stages[3])
			e.apiCreateArtists(ctx, ctrl, rng, mf, mf.Config.Artists, adminTok, adminErr, tr, rec, bundle)

			tr.SetStage(4, stages[4])
			e.apiCreateTracks(ctx, ctrl, rng, mf, mf.Config.Tracks, adminTok, adminErr, tr, rec, bundle)

			tr.SetStage(5, stages[5])
			e.apiCreatePlaylists(ctx, ctrl, rng, mf, mf.Config.Playlists, mf.Config.TracksPerList, "mixed", nil, tr, rec, bundle)

			tr.SetStage(6, stages[6])
			e.apiCreateFavorites(ctx, ctrl, rng, mf, mf.Config.Favorites, nil, nil, tr, rec, bundle)
			e.apiCreateFollows(ctx, ctrl, rng, mf, mf.Config.Follows, nil, nil, tr, rec, bundle)
			e.apiRecordListeningEvents(ctx, ctrl, rng, mf, mf.Config.ListeningEvents, tr, rec, bundle)
			if mf.Config.PremiumUsers > 0 {
				e.apiUpgradePremium(ctx, ctrl, mf, nil, mf.Config.PremiumUsers, "monthly", adminTok, adminErr, tr, rec, bundle)
			}

			if ctx.Err() != nil {
				mf.Status = dataset.StatusPartial
				mf.LastError = "Cancelled before completion; partial backend records saved in manifest."
			} else if rec.FailureCount > 0 && rec.SuccessCount > 0 {
				mf.Status = dataset.StatusPartial
				mf.LastError = fmt.Sprintf("%d API call(s) failed; partial dataset saved.", rec.FailureCount)
			} else if rec.SuccessCount == 0 && rec.FailureCount > 0 {
				mf.Status = dataset.StatusFailed
				mf.LastError = "All API calls failed."
			} else {
				mf.Status = dataset.StatusLoaded
				mf.LastError = ""
			}
			_ = e.Datasets.Save(mf, mf.Status == dataset.StatusLoaded || mf.Status == dataset.StatusPartial)
			return ctx.Err()
		})
}

func isNotFoundErr(err error) bool {
	var apiErr *apiclient.APIError
	return errors.As(err, &apiErr) && apiErr.StatusCode == 404
}

// StartDatasetCleanup deletes all backend entities recorded in a dataset manifest
// (playlists -> tracks -> artists -> users) via admin APIs, then resets the local manifest.
func (e *Engine) StartDatasetCleanup(datasetID string) (*RunHandle, error) {
	mf, err := e.Datasets.Get(datasetID)
	if err != nil {
		return nil, err
	}
	expected := len(mf.Playlists) + len(mf.Tracks) + len(mf.Artists) + len(mf.Users)
	stages := []string{
		"Initializing cleanup session",
		"Authenticating admin account",
		"Deleting playlists",
		"Deleting tracks",
		"Deleting artists",
		"Deleting users",
		"Resetting local manifest",
		"Exporting JSON",
		"Finalizing session",
	}
	return e.launchRun(mf.ID, "dataset_cleanup", "Delete "+mf.Name+" Data", stages, max(expected, 1),
		map[string]any{
			"dataset_id": mf.ID,
			"counts": map[string]int{
				"playlists": len(mf.Playlists),
				"tracks":    len(mf.Tracks),
				"artists":   len(mf.Artists),
				"users":     len(mf.Users),
			},
		},
		func(ctx context.Context, ctrl *worker.Controller, tr *progress.Tracker, rec *session.Record, bundle *exporter.Bundle) error {
			tr.SetStage(1, stages[1])
			adminTok, adminErr := e.EnsureAdminAuth(ctx)
			if adminErr != nil {
				recordFailure(tr, rec, bundle, "admin_auth", "/auth/signin", adminErr)
				tr.Log(progress.LogError, "Admin login required to delete backend data: %v", adminErr)
				return adminErr
			}
			tr.Log(progress.LogInfo, "Authenticated admin account for dataset cleanup against %s.", e.Cfg.APIBaseURL)

			var mu sync.Mutex
			remainingPlaylists := make([]dataset.PlaylistRef, 0)
			remainingTracks := make([]dataset.TrackRef, 0)
			remainingArtists := make([]dataset.ArtistRef, 0)
			remainingUsers := make([]dataset.UserRef, 0)

			// 1. Delete playlists
			tr.SetStage(2, stages[2])
			if len(mf.Playlists) > 0 {
				tr.Log(progress.LogInfo, "Deleting %d playlist(s) via DELETE /admin/playlists/:id...", len(mf.Playlists))
				_ = worker.RunConcurrent(ctx, ctrl, e.Cfg.MaxConcurrency, len(mf.Playlists), tr.AddConcurrency, func(c context.Context, idx int) error {
					pl := mf.Playlists[idx]
					err := e.API.DeleteAdminPlaylist(c, adminTok, pl.ID)
					if err != nil {
						if isNotFoundErr(err) {
							tr.Record(0, 0, 1)
							tr.Log(progress.LogInfo, "Playlist %q (%s) already removed (404).", pl.Name, pl.ID)
							return nil
						}
						mu.Lock()
						remainingPlaylists = append(remainingPlaylists, pl)
						recordFailure(tr, rec, bundle, "delete_playlist", "/admin/playlists/"+pl.ID, err)
						mu.Unlock()
						return err
					}
					tr.Record(1, 0, 0)
					tr.Log(progress.LogSuccess, "Deleted playlist %q (%s)", pl.Name, pl.ID)
					return nil
				})
			}

			// 2. Delete tracks
			tr.SetStage(3, stages[3])
			if len(mf.Tracks) > 0 {
				tr.Log(progress.LogInfo, "Deleting %d track(s) via DELETE /admin/tracks/:id...", len(mf.Tracks))
				_ = worker.RunConcurrent(ctx, ctrl, e.Cfg.MaxConcurrency, len(mf.Tracks), tr.AddConcurrency, func(c context.Context, idx int) error {
					tk := mf.Tracks[idx]
					err := e.API.DeleteAdminTrack(c, adminTok, tk.ID)
					if err != nil {
						if isNotFoundErr(err) {
							tr.Record(0, 0, 1)
							tr.Log(progress.LogInfo, "Track %q (%s) already removed (404).", tk.Title, tk.ID)
							return nil
						}
						mu.Lock()
						remainingTracks = append(remainingTracks, tk)
						recordFailure(tr, rec, bundle, "delete_track", "/admin/tracks/"+tk.ID, err)
						mu.Unlock()
						return err
					}
					tr.Record(1, 0, 0)
					tr.Log(progress.LogSuccess, "Deleted track %q (%s)", tk.Title, tk.ID)
					return nil
				})
			}

			// 3. Delete artists
			tr.SetStage(4, stages[4])
			if len(mf.Artists) > 0 {
				tr.Log(progress.LogInfo, "Deleting %d artist(s) via DELETE /admin/artists/:id...", len(mf.Artists))
				_ = worker.RunConcurrent(ctx, ctrl, e.Cfg.MaxConcurrency, len(mf.Artists), tr.AddConcurrency, func(c context.Context, idx int) error {
					ar := mf.Artists[idx]
					err := e.API.DeleteAdminArtist(c, adminTok, ar.ID)
					if err != nil {
						if isNotFoundErr(err) {
							tr.Record(0, 0, 1)
							tr.Log(progress.LogInfo, "Artist %q (%s) already removed (404).", ar.Name, ar.ID)
							return nil
						}
						mu.Lock()
						remainingArtists = append(remainingArtists, ar)
						recordFailure(tr, rec, bundle, "delete_artist", "/admin/artists/"+ar.ID, err)
						mu.Unlock()
						return err
					}
					tr.Record(1, 0, 0)
					tr.Log(progress.LogSuccess, "Deleted artist %q (%s)", ar.Name, ar.ID)
					return nil
				})
			}

			// 4. Delete users
			tr.SetStage(5, stages[5])
			if len(mf.Users) > 0 {
				tr.Log(progress.LogInfo, "Deleting %d user(s) via DELETE /admin/users/:id...", len(mf.Users))
				_ = worker.RunConcurrent(ctx, ctrl, e.Cfg.MaxConcurrency, len(mf.Users), tr.AddConcurrency, func(c context.Context, idx int) error {
					u := mf.Users[idx]
					err := e.API.DeleteAdminUser(c, adminTok, u.ID)
					if err != nil {
						if isNotFoundErr(err) {
							tr.Record(0, 0, 1)
							tr.Log(progress.LogInfo, "User @%s (%s) already removed (404).", u.Username, u.ID)
							return nil
						}
						mu.Lock()
						remainingUsers = append(remainingUsers, u)
						recordFailure(tr, rec, bundle, "delete_user", "/admin/users/"+u.ID, err)
						mu.Unlock()
						return err
					}
					e.tokenMu.Lock()
					delete(e.userTokens, u.ID)
					e.tokenMu.Unlock()
					tr.Record(1, 0, 0)
					tr.Log(progress.LogSuccess, "Deleted user @%s (%s)", u.Username, u.ID)
					return nil
				})
			}

			// 5. Reset or update local manifest
			tr.SetStage(6, stages[6])
			if ctx.Err() == nil && len(remainingPlaylists) == 0 && len(remainingTracks) == 0 && len(remainingArtists) == 0 && len(remainingUsers) == 0 {
				if rErr := e.Datasets.Reset(mf.ID); rErr != nil {
					tr.Log(progress.LogWarning, "Failed to reset local manifest: %v", rErr)
				} else {
					tr.Log(progress.LogSuccess, "Local dataset manifest %q reset cleanly.", mf.Name)
				}
			} else {
				mf.Playlists = remainingPlaylists
				mf.Tracks = remainingTracks
				mf.Artists = remainingArtists
				mf.Users = remainingUsers
				mf.Favorites = nil
				mf.Follows = nil
				mf.ListeningCnt = 0
				mf.Status = dataset.StatusPartial
				mf.LastError = fmt.Sprintf("Cleanup incomplete: %d users, %d artists, %d tracks, %d playlists remaining.",
					len(remainingUsers), len(remainingArtists), len(remainingTracks), len(remainingPlaylists))
				_ = e.Datasets.Save(mf, false)
				tr.Log(progress.LogWarning, "%s", mf.LastError)
			}

			return ctx.Err()
		})
}

// StartGenerateNewData runs Operation 1: Generate additional entities via backend APIs.
func (e *Engine) StartGenerateNewData(req GenerateNewReq) (*RunHandle, error) {
	mf := e.Datasets.GetActive()
	if mf == nil {
		return nil, fmt.Errorf("no active dataset selected")
	}
	expected := req.Users*2 + req.Artists + req.Tracks + req.Playlists*(1+max(req.TracksPerList, 0))
	if expected <= 0 {
		return nil, fmt.Errorf("specify at least one entity quantity > 0")
	}
	stages := []string{
		"Initializing session",
		"Loading dataset manifest",
		"Generating entities via backend API",
		"Exporting JSON",
		"Finalizing session",
	}
	return e.launchRun(mf.ID, "generate_new", "Generate New Data", stages, expected, map[string]any{"request": req},
		func(ctx context.Context, ctrl *worker.Controller, tr *progress.Tracker, rec *session.Record, bundle *exporter.Bundle) error {
			tr.SetStage(1, stages[1])
			fresh, err := e.Datasets.Get(mf.ID)
			if err != nil {
				return err
			}
			tr.Log(progress.LogInfo, "Loaded manifest %q (%d users, %d artists, %d tracks).", fresh.Name, len(fresh.Users), len(fresh.Artists), len(fresh.Tracks))

			tr.SetStage(2, stages[2])
			seed := req.Seed
			if seed == 0 {
				seed = time.Now().UnixNano()
			}
			rng := rand.New(rand.NewSource(seed))
			adminTok, adminErr := e.EnsureAdminAuth(ctx)

			e.apiCreateUsers(ctx, ctrl, rng, fresh, req.Users, tr, rec, bundle)
			e.apiCreateArtists(ctx, ctrl, rng, fresh, req.Artists, adminTok, adminErr, tr, rec, bundle)
			e.apiCreateTracks(ctx, ctrl, rng, fresh, req.Tracks, adminTok, adminErr, tr, rec, bundle)
			e.apiCreatePlaylists(ctx, ctrl, rng, fresh, req.Playlists, req.TracksPerList, "mixed", nil, tr, rec, bundle)

			_ = e.Datasets.Save(fresh, true)
			return ctx.Err()
		})
}

// StartAddData runs Operation 2: Add Data to Existing Entities via backend APIs.
func (e *Engine) StartAddData(req AddDataReq) (*RunHandle, error) {
	mf := e.Datasets.GetActive()
	if mf == nil {
		return nil, fmt.Errorf("no active dataset selected")
	}
	if req.EntityID == "" {
		return nil, fmt.Errorf("entity_id is required")
	}
	if req.Count <= 0 {
		req.Count = 3
	}
	stages := []string{
		"Initializing session",
		"Loading dataset manifest",
		"Executing backend API modifications",
		"Exporting JSON",
		"Finalizing session",
	}
	opName := fmt.Sprintf("Add Data to %s (%s)", req.EntityType, req.SubOperation)
	return e.launchRun(mf.ID, "add_data", opName, stages, max(req.Count, 1), map[string]any{"request": req},
		func(ctx context.Context, ctrl *worker.Controller, tr *progress.Tracker, rec *session.Record, bundle *exporter.Bundle) error {
			tr.SetStage(1, stages[1])
			fresh, err := e.Datasets.Get(mf.ID)
			if err != nil {
				return err
			}
			tr.SetStage(2, stages[2])
			rng := rand.New(rand.NewSource(time.Now().UnixNano()))
			adminTok, adminErr := e.EnsureAdminAuth(ctx)

			switch strings.ToLower(req.EntityType) {
			case "user":
				u, ok := findUser(fresh, req.EntityID)
				if !ok {
					return fmt.Errorf("user %q not found in active dataset manifest", req.EntityID)
				}
				switch req.SubOperation {
				case "add_favorites":
					e.apiCreateFavorites(ctx, ctrl, rng, fresh, req.Count, []string{u.ID}, nil, tr, rec, bundle)
				case "add_listening_history":
					e.apiRecordListeningForUser(ctx, ctrl, rng, fresh, u, req.Count, tr, rec, bundle)
				case "add_playlists":
					e.apiCreatePlaylists(ctx, ctrl, rng, fresh, req.Count, 3, "public", []string{u.ID}, tr, rec, bundle)
				case "follow_artists":
					e.apiCreateFollows(ctx, ctrl, rng, fresh, req.Count, []string{u.ID}, nil, tr, rec, bundle)
				case "upgrade_premium":
					interval := req.BillingInt
					if interval == "" {
						interval = "monthly"
					}
					e.apiUpgradePremium(ctx, ctrl, fresh, []string{u.ID}, 1, interval, adminTok, adminErr, tr, rec, bundle)
				default:
					return fmt.Errorf("unsupported user sub-operation %q", req.SubOperation)
				}

			case "artist":
				a, ok := findArtist(fresh, req.EntityID)
				if !ok {
					return fmt.Errorf("artist %q not found in active dataset manifest", req.EntityID)
				}
				switch req.SubOperation {
				case "add_tracks":
					e.apiCreateTracksForArtist(ctx, ctrl, rng, fresh, a, req.Count, adminTok, tr, rec, bundle)
				case "follow_artist":
					e.apiCreateFollows(ctx, ctrl, rng, fresh, req.Count, nil, []string{a.ID}, tr, rec, bundle)
				case "update_profile":
					tok := adminTok
					if a.UserID != "" {
						if u, found := findUser(fresh, a.UserID); found {
							if ut, err := e.EnsureUserToken(ctx, u); err == nil {
								tok = ut
							}
						}
					}
					updated, err := e.API.UpdateArtistProfile(ctx, tok, req.Name, req.Genre, req.Bio)
					if err != nil {
						recordFailure(tr, rec, bundle, "update_artist_profile", "/artist/profile", err)
					} else {
						tr.Record(1, 0, 0)
						rec.SuccessCount++
						rec.ModifiedIDs["artists"] = append(rec.ModifiedIDs["artists"], updated.ID)
						tr.Log(progress.LogSuccess, "Updated artist profile %q via PUT /artist/profile.", updated.Name)
					}
				default:
					return fmt.Errorf("unsupported artist sub-operation %q", req.SubOperation)
				}

			case "track":
				if adminTok == "" {
					return fmt.Errorf("updating tracks requires admin credentials (MOCK_ADMIN_USERNAME / MOCK_ADMIN_PASSWORD)")
				}
				fields := map[string]any{}
				if req.Name != "" {
					fields["title"] = req.Name
				}
				if req.Genre != "" {
					fields["genre"] = req.Genre
				}
				if req.SubOperation == "assign_artist" && len(fresh.Artists) > 0 {
					fields["artist_id"] = fresh.Artists[rng.Intn(len(fresh.Artists))].ID
				}
				updated, err := e.API.UpdateTrack(ctx, adminTok, req.EntityID, fields)
				if err != nil {
					recordFailure(tr, rec, bundle, "update_track", "/track/"+req.EntityID, err)
				} else {
					tr.Record(1, 0, 0)
					rec.SuccessCount++
					rec.ModifiedIDs["tracks"] = append(rec.ModifiedIDs["tracks"], updated.ID)
					tr.Log(progress.LogSuccess, "Updated track %q via PUT /track/%s.", updated.Title, updated.ID)
				}

			case "playlist":
				plIdx := -1
				for i := range fresh.Playlists {
					if fresh.Playlists[i].ID == req.EntityID {
						plIdx = i
						break
					}
				}
				if plIdx < 0 {
					return fmt.Errorf("playlist %q not found in active dataset manifest", req.EntityID)
				}
				pl := &fresh.Playlists[plIdx]
				owner, ok := findUser(fresh, pl.OwnerID)
				if !ok {
					return fmt.Errorf("playlist owner %q not found in dataset manifest", pl.OwnerID)
				}
				ownerTok, err := e.EnsureUserToken(ctx, owner)
				if err != nil {
					return err
				}
				switch req.SubOperation {
				case "add_tracks":
					existing := map[string]bool{}
					for _, tid := range pl.TrackIDs {
						existing[tid] = true
					}
					added := 0
					for _, t := range fresh.Tracks {
						if added >= req.Count {
							break
						}
						if existing[t.ID] {
							continue
						}
						if err := e.API.AddTrackToPlaylist(ctx, ownerTok, pl.ID, t.ID, randomTimestampLast7Days(rng)); err != nil {
							recordFailure(tr, rec, bundle, "add_track_to_playlist", "/playlist/"+pl.ID+"/tracks", err)
						} else {
							pl.TrackIDs = append(pl.TrackIDs, t.ID)
							existing[t.ID] = true
							added++
							tr.Record(1, 0, 0)
							rec.SuccessCount++
							tr.Log(progress.LogSuccess, "Added %q to playlist %q.", t.Title, pl.Name)
						}
					}
				case "toggle_visibility":
					nextVis := !pl.IsPublic
					if req.IsPublic != nil {
						nextVis = *req.IsPublic
					}
					if _, err := e.API.UpdatePlaylist(ctx, ownerTok, pl.ID, map[string]any{"is_public": nextVis}); err != nil {
						recordFailure(tr, rec, bundle, "update_playlist", "/playlist/"+pl.ID, err)
					} else {
						pl.IsPublic = nextVis
						tr.Record(1, 0, 0)
						rec.SuccessCount++
						rec.ModifiedIDs["playlists"] = append(rec.ModifiedIDs["playlists"], pl.ID)
						tr.Log(progress.LogSuccess, "Updated playlist %q visibility to public=%v.", pl.Name, nextVis)
					}
				case "update_metadata":
					payload := map[string]any{}
					if req.Name != "" {
						payload["name"] = req.Name
					}
					if _, err := e.API.UpdatePlaylist(ctx, ownerTok, pl.ID, payload); err != nil {
						recordFailure(tr, rec, bundle, "update_playlist", "/playlist/"+pl.ID, err)
					} else {
						if req.Name != "" {
							pl.Name = req.Name
						}
						tr.Record(1, 0, 0)
						rec.SuccessCount++
						rec.ModifiedIDs["playlists"] = append(rec.ModifiedIDs["playlists"], pl.ID)
						tr.Log(progress.LogSuccess, "Updated playlist %q metadata.", pl.Name)
					}
				default:
					return fmt.Errorf("unsupported playlist sub-operation %q", req.SubOperation)
				}
			default:
				return fmt.Errorf("unsupported entity_type %q", req.EntityType)
			}

			_ = e.Datasets.Save(fresh, true)
			return ctx.Err()
		})
}

// StartAction runs Operation 3: Simulate Application Action via registered modular handler.
func (e *Engine) StartAction(actionType ActionType, payload any) (*RunHandle, error) {
	handler, err := e.Actions.Get(actionType)
	if err != nil {
		return nil, err
	}
	mf := e.Datasets.GetActive()
	if mf == nil {
		return nil, fmt.Errorf("no active dataset selected")
	}
	stages := []string{
		"Initializing session",
		"Loading dataset manifest",
		"Authenticating mock users",
		"Executing application actions",
		"Exporting JSON",
		"Finalizing session",
	}
	expected := handler.EstimateRequests(payload, mf)
	return e.launchRun(mf.ID, "app_action", "Action: "+handler.Name(), stages, expected, map[string]any{"action": actionType},
		func(ctx context.Context, ctrl *worker.Controller, tr *progress.Tracker, rec *session.Record, bundle *exporter.Bundle) error {
			tr.SetStage(1, stages[1])
			fresh, err := e.Datasets.Get(mf.ID)
			if err != nil {
				return err
			}
			tr.SetStage(2, stages[2])
			tr.SetStage(3, stages[3])
			if err := handler.Execute(ctx, e, ctrl, fresh, payload, tr, rec, bundle); err != nil {
				return err
			}
			_ = e.Datasets.Save(fresh, true)
			return ctx.Err()
		})
}

func (e *Engine) launchRun(
	datasetID, opType, opName string,
	stages []string,
	expectedTotal int,
	cfgMap map[string]any,
	work func(ctx context.Context, ctrl *worker.Controller, tr *progress.Tracker, rec *session.Record, bundle *exporter.Bundle) error,
) (*RunHandle, error) {
	sessID := e.Sessions.NextID()
	ctx, cancel := context.WithCancel(context.Background())
	ctrl := worker.NewController(cancel)
	tr := progress.NewTracker(sessID, opName, datasetID, stages, expectedTotal)
	doneCh := make(chan *session.Record, 1)

	rec := &session.Record{
		ID:            sessID,
		DatasetID:     datasetID,
		OperationType: opType,
		OperationName: opName,
		BackendURL:    e.Cfg.APIBaseURL,
		Config:        cfgMap,
		Status:        "running",
		StartedAt:     time.Now().UTC(),
		GeneratedIDs:  map[string][]string{},
		ModifiedIDs:   map[string][]string{},
	}
	_ = e.Sessions.Save(rec)

	go func() {
		defer tr.Close()
		defer close(doneCh)

		tr.Log(progress.LogInfo, "Session %s initialized (%s -> %s).", sessID, opName, e.Cfg.APIBaseURL)
		bundle := &exporter.Bundle{Session: rec}

		runErr := work(ctx, ctrl, tr, rec, bundle)

		snap := tr.Snapshot()
		rec.APIRequestCount = snap.Processed
		rec.SuccessCount = snap.Succeeded
		rec.FailureCount = snap.Failed
		rec.SkippedCount = snap.Skipped
		rec.BlockedCount = snap.Blocked
		rec.CancelledCount = snap.Cancelled
		rec.UnknownOutcomeCount = snap.UnknownOutcome
		now := time.Now().UTC()
		rec.FinishedAt = &now
		rec.DurationSeconds = int(time.Since(rec.StartedAt).Seconds())

		switch {
		case errors.Is(runErr, context.Canceled) || ctx.Err() == context.Canceled:
			rec.Status = "cancelled"
			rec.CancellationNote = "Session cancelled; already-completed backend API operations were NOT rolled back and remain persisted on the server."
			tr.SetStatus("cancelled")
			tr.Log(progress.LogWarning, "%s", rec.CancellationNote)
		case runErr != nil:
			rec.Status = "failed"
			recordFailure(tr, rec, bundle, opName, "", runErr)
			tr.SetStatus("failed")
		case (rec.FailureCount > 0 || rec.BlockedCount > 0 || rec.UnknownOutcomeCount > 0) && rec.SuccessCount > 0:
			rec.Status = "partial"
			tr.SetStatus("partial")
		case rec.FailureCount > 0 && rec.SuccessCount == 0:
			rec.Status = "failed"
			tr.SetStatus("failed")
		case rec.BlockedCount > 0 && rec.SuccessCount == 0:
			rec.Status = "partial"
			tr.SetStatus("partial")
		default:
			rec.Status = "completed"
			tr.SetStatus("completed")
		}

		// Attach dataset config to export bundle
		if dsMF, err := e.Datasets.Get(datasetID); err == nil {
			cfgCopy := dsMF.Config
			bundle.DatasetConfig = &cfgCopy
		}

		// Mandatory automatic JSON export (completed, partial, failed, or cancelled)
		if len(stages) >= 2 {
			tr.SetStage(len(stages)-2, "Exporting JSON")
		}
		if e.Exporter != nil {
			exportDir, files, expErr := e.Exporter.Export(*bundle)
			if expErr != nil {
				tr.Log(progress.LogError, "Automatic JSON export failed: %v", expErr)
			} else {
				rec.ExportDir = exportDir
				tr.SetExportDir(exportDir)
				tr.Log(progress.LogSuccess, "Auto-exported %d sanitized JSON files to %s", len(files), exportDir)
			}
		}

		if len(stages) >= 1 {
			tr.SetStage(len(stages)-1, "Finalizing session")
		}
		_ = e.Sessions.Save(rec)
		tr.Log(progress.LogInfo, "Session %s finalized [%s]: %d completed, %d skipped, %d blocked, %d unknown, %d failed.",
			rec.ID, rec.Status, rec.SuccessCount, rec.SkippedCount, rec.BlockedCount, rec.UnknownOutcomeCount, rec.FailureCount)
		doneCh <- rec
	}()

	return &RunHandle{
		SessionID:  sessID,
		Tracker:    tr,
		Controller: ctrl,
		Done:       doneCh,
	}, nil
}

// --- Simulated Timestamp Helper ---

const simulatedHistoryWindow = 8 * 24 * time.Hour

// randomTimestampLast7Days returns a random UTC timestamp uniformly distributed
// between 8 days ago and now.
func randomTimestampLast7Days(rng *rand.Rand) time.Time {
	now := time.Now().UTC()
	var offsetNs int64
	if rng != nil {
		offsetNs = rng.Int63n(int64(simulatedHistoryWindow) + 1)
	} else {
		offsetNs = rand.Int63n(int64(simulatedHistoryWindow) + 1)
	}
	return now.Add(-time.Duration(offsetNs))
}

// --- API Step Implementations ---

func (e *Engine) apiCreateUsers(
	ctx context.Context,
	ctrl *worker.Controller,
	rng *rand.Rand,
	mf *dataset.Manifest,
	count int,
	tr *progress.Tracker,
	rec *session.Record,
	bundle *exporter.Bundle,
) {
	if count <= 0 {
		return
	}
	tr.Log(progress.LogInfo, "Registering %d user(s) via POST /auth/signup + PUT /auth/profile...", count)
	var mu sync.Mutex
	runSuffix := strings.ToLower(uuid.NewString()[:5])

	_ = worker.RunConcurrent(ctx, ctrl, e.Cfg.MaxConcurrency, count, tr.AddConcurrency, func(c context.Context, idx int) error {
		mu.Lock()
		base := sanitizeIdent(e.usernames[rng.Intn(len(e.usernames))])
		genre := e.genres[rng.Intn(len(e.genres))]
		var avatarPath string
		if len(e.avatarFiles) > 0 {
			avatarPath = e.avatarFiles[rng.Intn(len(e.avatarFiles))]
		}
		createdAt := randomTimestampLast7Days(rng)
		mu.Unlock()

		username := fmt.Sprintf("%s_%s_%d", base, runSuffix, idx+1)
		email := fmt.Sprintf("%s@resonance.mock", username)

		authResp, err := e.API.Signup(c, username, email, mockUserPassword, createdAt)
		if err != nil {
			mu.Lock()
			recordFailure(tr, rec, bundle, "signup", "/auth/signup", err)
			mu.Unlock()
			return err
		}
		if authResp.AccessToken != "" {
			e.cacheUserToken(authResp.User.ID, authResp.AccessToken)
		}

		avatarURL := ""
		if authResp.AccessToken != "" {
			prof, pErr := e.API.UpdateProfile(c, authResp.AccessToken, formatDisplay(username), "Fan of "+genre+" music.", avatarPath)
			if pErr != nil {
				mu.Lock()
				recordFailure(tr, rec, bundle, "update_profile", "/auth/profile", pErr)
				mu.Unlock()
			} else {
				avatarURL = prof.AvatarURL
				tr.Record(1, 0, 0)
			}
		}

		ref := dataset.UserRef{
			ID:        authResp.User.ID,
			Username:  authResp.User.Username,
			Email:     authResp.User.Email,
			Role:      authResp.User.Role,
			IsPremium: authResp.User.IsPremium,
			AvatarURL: avatarURL,
		}
		mu.Lock()
		mf.Users = append(mf.Users, ref)
		bundle.GeneratedUsers = append(bundle.GeneratedUsers, ref)
		rec.GeneratedIDs["users"] = append(rec.GeneratedIDs["users"], ref.ID)
		mu.Unlock()

		tr.Record(1, 0, 0)
		tr.Log(progress.LogSuccess, "Created user @%s (%s)", ref.Username, ref.ID)
		return nil
	})
}

func (e *Engine) apiCreateArtists(
	ctx context.Context,
	ctrl *worker.Controller,
	rng *rand.Rand,
	mf *dataset.Manifest,
	count int,
	adminTok string,
	adminErr error,
	tr *progress.Tracker,
	rec *session.Record,
	bundle *exporter.Bundle,
) {
	if count <= 0 {
		return
	}
	if adminTok == "" {
		reason := "admin credentials not configured (MOCK_ADMIN_USERNAME / MOCK_ADMIN_PASSWORD)"
		if adminErr != nil {
			reason = adminErr.Error()
		}
		recordBlocked(tr, rec, "create_artist", "/artist", count, reason)
		return
	}
	tr.Log(progress.LogInfo, "Creating %d artist(s) via backend API...", count)
	for i := 0; i < count; i++ {
		if err := ctrl.WaitIfPaused(ctx); err != nil {
			return
		}
		name := fmt.Sprintf("%s %d", e.artistNames[rng.Intn(len(e.artistNames))], len(mf.Artists)+1)
		genre := e.genres[rng.Intn(len(e.genres))]

		// Prefer real listener -> artist application -> admin approval flow when a listener exists
		var created *apiclient.ArtistDTO
		var err error
		var linkedUserIdx = -1
		for ui, u := range mf.Users {
			if u.Role == "listener" {
				linkedUserIdx = ui
				break
			}
		}

		if linkedUserIdx >= 0 {
			u := mf.Users[linkedUserIdx]
			if uTok, uErr := e.EnsureUserToken(ctx, u); uErr == nil {
				var av string
				if len(e.avatarFiles) > 0 {
					av = e.avatarFiles[rng.Intn(len(e.avatarFiles))]
				}
				if app, aErr := e.API.SubmitArtistApplication(ctx, uTok, name, genre, "Verified "+genre+" artist.", av); aErr == nil && app != nil {
					if approved, apErr := e.API.ApproveArtistApplication(ctx, adminTok, app.ID); apErr == nil && approved != nil {
						created = approved
						mf.Users[linkedUserIdx].Role = "artist"
					}
				}
			}
		}

		if created == nil {
			created, err = e.API.CreateArtist(ctx, adminTok, name, randomTimestampLast7Days(rng))
		}
		if err != nil || created == nil {
			if err == nil {
				err = fmt.Errorf("empty artist response")
			}
			recordFailure(tr, rec, bundle, "create_artist", "/artist", err)
			continue
		}

		ref := dataset.ArtistRef{
			ID:         created.ID,
			UserID:     created.UserID,
			Name:       created.Name,
			Genre:      created.Genre,
			IsVerified: created.IsVerified,
		}
		mf.Artists = append(mf.Artists, ref)
		bundle.Artists = append(bundle.Artists, ref)
		rec.GeneratedIDs["artists"] = append(rec.GeneratedIDs["artists"], ref.ID)
		tr.Record(1, 0, 0)
		tr.Log(progress.LogSuccess, "Created artist %q (%s)", ref.Name, ref.ID)
	}
}

func (e *Engine) apiCreateTracks(
	ctx context.Context,
	ctrl *worker.Controller,
	rng *rand.Rand,
	mf *dataset.Manifest,
	count int,
	adminTok string,
	adminErr error,
	tr *progress.Tracker,
	rec *session.Record,
	bundle *exporter.Bundle,
) {
	if count <= 0 {
		return
	}
	if len(mf.Artists) == 0 {
		recordBlocked(tr, rec, "create_track", "/track", count, "no artists in active dataset manifest")
		return
	}
	if adminTok == "" {
		reason := "admin credentials not configured (MOCK_ADMIN_USERNAME / MOCK_ADMIN_PASSWORD)"
		if adminErr != nil {
			reason = adminErr.Error()
		}
		recordBlocked(tr, rec, "create_track", "/track", count, reason)
		return
	}
	tr.Log(progress.LogInfo, "Uploading %d track(s) via POST /track (multipart audio + cover)...", count)
	premiumFlags := selectPremiumTrackFlags(rng, count, 0.05, 0.15)
	for i := 0; i < count; i++ {
		if err := ctrl.WaitIfPaused(ctx); err != nil {
			return
		}
		artist := mf.Artists[rng.Intn(len(mf.Artists))]
		e.uploadSingleTrack(ctx, rng, mf, artist, i+1, adminTok, premiumFlags[i], tr, rec, bundle)
	}
}

func (e *Engine) apiCreateTracksForArtist(
	ctx context.Context,
	ctrl *worker.Controller,
	rng *rand.Rand,
	mf *dataset.Manifest,
	artist dataset.ArtistRef,
	count int,
	adminTok string,
	tr *progress.Tracker,
	rec *session.Record,
	bundle *exporter.Bundle,
) {
	tok := adminTok
	if tok == "" && artist.UserID != "" {
		if u, ok := findUser(mf, artist.UserID); ok {
			tok, _ = e.EnsureUserToken(ctx, u)
		}
	}
	if tok == "" {
		recordFailure(tr, rec, bundle, "add_tracks", "/track", fmt.Errorf("artist owner or admin authentication required"))
		return
	}
	premiumFlags := selectPremiumTrackFlags(rng, count, 0.05, 0.15)
	for i := 0; i < count; i++ {
		if err := ctrl.WaitIfPaused(ctx); err != nil {
			return
		}
		e.uploadSingleTrack(ctx, rng, mf, artist, len(mf.Tracks)+1, tok, premiumFlags[i], tr, rec, bundle)
	}
}

// selectPremiumTrackFlags guarantees at least ceil(count * minRatio) tracks (minimum 1 when count > 0)
// are marked as Premium-only, while randomly marking additional tracks up to targetRatio.
func selectPremiumTrackFlags(rng *rand.Rand, count int, minRatio, targetRatio float64) []bool {
	flags := make([]bool, count)
	if count <= 0 {
		return flags
	}
	minPremium := int(math.Ceil(float64(count) * minRatio))
	if minPremium < 1 {
		minPremium = 1
	}
	if minPremium > count {
		minPremium = count
	}
	perm := rng.Perm(count)
	for i := 0; i < minPremium; i++ {
		flags[perm[i]] = true
	}
	for i := minPremium; i < count; i++ {
		if rng.Float64() < targetRatio {
			flags[perm[i]] = true
		}
	}
	return flags
}

func (e *Engine) uploadSingleTrack(
	ctx context.Context,
	rng *rand.Rand,
	mf *dataset.Manifest,
	artist dataset.ArtistRef,
	trackNum int,
	token string,
	isPremiumOnly bool,
	tr *progress.Tracker,
	rec *session.Record,
	bundle *exporter.Bundle,
) {
	title := fmt.Sprintf("%s (%d)", e.trackTitles[rng.Intn(len(e.trackTitles))], len(mf.Tracks)+1)
	dur := 140 + rng.Intn(180)
	var audioPath, coverPath string
	if len(e.songFiles) > 0 {
		audioPath = e.songFiles[rng.Intn(len(e.songFiles))]
	}
	if len(e.coverFiles) > 0 {
		coverPath = e.coverFiles[rng.Intn(len(e.coverFiles))]
	} else if len(e.avatarFiles) > 0 {
		coverPath = e.avatarFiles[rng.Intn(len(e.avatarFiles))]
	}
	dto, err := e.API.CreateTrack(ctx, token, artist.ID, title, dur, trackNum, isPremiumOnly, audioPath, coverPath, randomTimestampLast7Days(rng))
	if err != nil {
		recordFailure(tr, rec, bundle, "create_track", "/track", err)
		return
	}
	ref := dataset.TrackRef{
		ID:            dto.ID,
		ArtistID:      dto.ArtistID,
		Title:         dto.Title,
		Duration:      dto.Duration,
		IsPremiumOnly: dto.IsPremiumOnly,
		AudioURL:      dto.AudioURL,
	}
	mf.Tracks = append(mf.Tracks, ref)
	bundle.Tracks = append(bundle.Tracks, ref)
	rec.GeneratedIDs["tracks"] = append(rec.GeneratedIDs["tracks"], ref.ID)
	tr.Record(1, 0, 0)
	tr.Log(progress.LogSuccess, "Uploaded track %q for %s (%s)", ref.Title, artist.Name, ref.ID)
}

func (e *Engine) apiCreatePlaylists(
	ctx context.Context,
	ctrl *worker.Controller,
	rng *rand.Rand,
	mf *dataset.Manifest,
	count, tracksPerList int,
	visibility string,
	ownerIDs []string,
	tr *progress.Tracker,
	rec *session.Record,
	bundle *exporter.Bundle,
) {
	if count <= 0 || len(mf.Users) == 0 {
		return
	}
	if len(mf.Tracks) == 0 && tracksPerList > 0 {
		if remoteTracks, err := e.API.ListTracks(ctx); err == nil && len(remoteTracks) > 0 {
			tr.Log(progress.LogInfo, "Manifest had 0 tracks; loaded %d existing track(s) from GET /track for playlists.", len(remoteTracks))
			for _, rt := range remoteTracks {
				mf.Tracks = append(mf.Tracks, dataset.TrackRef{
					ID: rt.ID, ArtistID: rt.ArtistID, Title: rt.Title, Duration: rt.Duration, IsPremiumOnly: rt.IsPremiumOnly, AudioURL: rt.AudioURL,
				})
			}
		}
	}
	owners := make([]dataset.UserRef, 0)
	if len(ownerIDs) > 0 {
		for _, id := range ownerIDs {
			if u, ok := findUser(mf, id); ok {
				owners = append(owners, u)
			}
		}
	}
	if len(owners) == 0 {
		owners = mf.Users
	}

	tr.Log(progress.LogInfo, "Creating %d %s playlist(s) via POST /playlist...", count, visibility)
	for i := 0; i < count; i++ {
		if err := ctrl.WaitIfPaused(ctx); err != nil {
			return
		}
		owner := owners[rng.Intn(len(owners))]
		tok, err := e.EnsureUserToken(ctx, owner)
		if err != nil {
			recordFailure(tr, rec, bundle, "signin_playlist_owner", "/auth/signin", err)
			continue
		}

		isPublic := true
		switch strings.ToLower(visibility) {
		case "private":
			isPublic = false
		case "public":
			isPublic = true
		default:
			isPublic = i%2 == 0
		}

		name := fmt.Sprintf("%s #%d", e.playlistNames[rng.Intn(len(e.playlistNames))], len(mf.Playlists)+1)
		plCreatedAt := randomTimestampLast7Days(rng)
		plDTO, err := e.API.CreatePlaylist(ctx, tok, name, isPublic, plCreatedAt)
		if err != nil {
			recordFailure(tr, rec, bundle, "create_playlist", "/playlist", err)
			continue
		}

		ref := dataset.PlaylistRef{
			ID:       plDTO.ID,
			OwnerID:  owner.ID,
			Name:     plDTO.Name,
			IsPublic: plDTO.IsPublic,
			TrackIDs: []string{},
		}
		tr.Record(1, 0, 0)

		if len(mf.Tracks) > 0 && tracksPerList > 0 {
			n := min(tracksPerList, len(mf.Tracks))
			perm := rng.Perm(len(mf.Tracks))
			now := time.Now().UTC()
			for j := 0; j < n; j++ {
				if err := ctrl.WaitIfPaused(ctx); err != nil {
					break
				}
				t := mf.Tracks[perm[j]]
				addedAt := plCreatedAt.Add(time.Duration(j*15) * time.Second)
				if addedAt.After(now) {
					addedAt = now
				}
				if err := e.API.AddTrackToPlaylist(ctx, tok, plDTO.ID, t.ID, addedAt); err != nil {
					recordFailure(tr, rec, bundle, "add_track_to_playlist", "/playlist/"+plDTO.ID+"/tracks", err)
				} else {
					ref.TrackIDs = append(ref.TrackIDs, t.ID)
					tr.Record(1, 0, 0)
				}
			}
		}

		mf.Playlists = append(mf.Playlists, ref)
		bundle.Playlists = append(bundle.Playlists, ref)
		rec.GeneratedIDs["playlists"] = append(rec.GeneratedIDs["playlists"], ref.ID)
		actRes := session.ActionResult{
			ActionType:  string(ActionCreatePlaylists),
			ActorUserID: owner.ID,
			TargetID:    ref.ID,
			Status:      "succeeded",
			Summary:     fmt.Sprintf("@%s created playlist %q (public=%v, %d tracks)", owner.Username, ref.Name, ref.IsPublic, len(ref.TrackIDs)),
			ExecutedAt:  plCreatedAt,
		}
		rec.Actions = append(rec.Actions, actRes)
		bundle.Actions = append(bundle.Actions, actRes)
		tr.Log(progress.LogSuccess, "%s", actRes.Summary)
	}
}

func (e *Engine) apiCreateFavorites(
	ctx context.Context,
	ctrl *worker.Controller,
	rng *rand.Rand,
	mf *dataset.Manifest,
	count int,
	userIDs, trackIDs []string,
	tr *progress.Tracker,
	rec *session.Record,
	bundle *exporter.Bundle,
) {
	if count <= 0 {
		return
	}
	if len(mf.Users) == 0 {
		recordBlocked(tr, rec, "add_favorite", "/favorites/:trackId", count, "active dataset manifest has 0 users")
		return
	}
	if len(mf.Tracks) == 0 {
		if remoteTracks, err := e.API.ListTracks(ctx); err == nil && len(remoteTracks) > 0 {
			tr.Log(progress.LogInfo, "Manifest had 0 tracks; loaded %d existing track(s) from GET /track.", len(remoteTracks))
			for _, rt := range remoteTracks {
				mf.Tracks = append(mf.Tracks, dataset.TrackRef{
					ID: rt.ID, ArtistID: rt.ArtistID, Title: rt.Title, Duration: rt.Duration, IsPremiumOnly: rt.IsPremiumOnly, AudioURL: rt.AudioURL,
				})
			}
		} else {
			recordBlocked(tr, rec, "add_favorite", "/favorites/:trackId", count, "no tracks exist in active dataset or backend catalog")
			return
		}
	}
	existing := make(map[string]bool, len(mf.Favorites))
	for _, f := range mf.Favorites {
		existing[f.UserID+"|"+f.TrackID] = true
	}

	users := mf.Users
	if len(userIDs) > 0 {
		users = nil
		for _, id := range userIDs {
			if u, ok := findUser(mf, id); ok {
				users = append(users, u)
			}
		}
	}
	tracks := mf.Tracks
	if len(trackIDs) > 0 {
		tracks = nil
		for _, id := range trackIDs {
			for _, t := range mf.Tracks {
				if t.ID == id {
					tracks = append(tracks, t)
				}
			}
		}
	}
	if len(users) == 0 || len(tracks) == 0 {
		return
	}

	tr.Log(progress.LogInfo, "Adding up to %d favorite(s) via POST /favorites/:trackId...", count)
	created := 0
	attempts := 0
	for created < count && attempts < count*3+10 {
		if err := ctrl.WaitIfPaused(ctx); err != nil {
			return
		}
		attempts++
		u := users[rng.Intn(len(users))]
		t := tracks[rng.Intn(len(tracks))]
		key := u.ID + "|" + t.ID
		if existing[key] {
			tr.Record(0, 0, 1)
			tr.Log(progress.LogWarning, "Skipped duplicate favorite: @%s -> %q", u.Username, t.Title)
			continue
		}

		tok, err := e.EnsureUserToken(ctx, u)
		if err != nil {
			recordFailure(tr, rec, bundle, "signin_favorite", "/auth/signin", err)
			continue
		}
		favAt := randomTimestampLast7Days(rng)
		if err := e.API.AddFavorite(ctx, tok, t.ID, favAt); err != nil {
			recordFailure(tr, rec, bundle, "add_favorite", "/favorites/"+t.ID, err)
			continue
		}
		existing[key] = true
		mf.Favorites = append(mf.Favorites, dataset.FavoriteRef{UserID: u.ID, TrackID: t.ID})
		actRes := session.ActionResult{
			ActionType:  string(ActionFavoriteTracks),
			ActorUserID: u.ID,
			TargetID:    t.ID,
			Status:      "succeeded",
			Summary:     fmt.Sprintf("@%s favorited %q", u.Username, t.Title),
			ExecutedAt:  favAt,
		}
		rec.Actions = append(rec.Actions, actRes)
		bundle.Actions = append(bundle.Actions, actRes)
		created++
		tr.Record(1, 0, 0)
	}
	tr.Log(progress.LogSuccess, "Created %d favorite(s) through backend API.", created)
}

func (e *Engine) apiCreateFollows(
	ctx context.Context,
	ctrl *worker.Controller,
	rng *rand.Rand,
	mf *dataset.Manifest,
	count int,
	userIDs, artistIDs []string,
	tr *progress.Tracker,
	rec *session.Record,
	bundle *exporter.Bundle,
) {
	if count <= 0 {
		return
	}
	if len(mf.Users) == 0 {
		recordBlocked(tr, rec, "follow_artist", "/artist/:id/follow", count, "active dataset manifest has 0 users")
		return
	}
	if len(mf.Artists) == 0 {
		if remoteArtists, err := e.API.ListArtists(ctx, 1, 100); err == nil && len(remoteArtists) > 0 {
			tr.Log(progress.LogInfo, "Manifest had 0 artists; loaded %d existing artist(s) from GET /artist.", len(remoteArtists))
			for _, ra := range remoteArtists {
				mf.Artists = append(mf.Artists, dataset.ArtistRef{
					ID: ra.ID, UserID: ra.UserID, Name: ra.Name, Genre: ra.Genre, IsVerified: ra.IsVerified,
				})
			}
		} else {
			recordBlocked(tr, rec, "follow_artist", "/artist/:id/follow", count, "no artists exist in active dataset or backend catalog")
			return
		}
	}

	existing := make(map[string]bool, len(mf.Follows))
	for _, f := range mf.Follows {
		existing[f.UserID+"|"+f.ArtistID] = true
	}

	users := mf.Users
	if len(userIDs) > 0 {
		users = nil
		for _, id := range userIDs {
			if u, ok := findUser(mf, id); ok {
				users = append(users, u)
			}
		}
	}
	artists := mf.Artists
	if len(artistIDs) > 0 {
		artists = nil
		for _, id := range artistIDs {
			if a, ok := findArtist(mf, id); ok {
				artists = append(artists, a)
			}
		}
	}
	if len(users) == 0 || len(artists) == 0 {
		return
	}

	// Build all valid (user, artist) candidate pairs excluding self-follows and existing pairs.
	type followPair struct {
		user   dataset.UserRef
		artist dataset.ArtistRef
	}
	candidates := make([]followPair, 0, len(users)*len(artists))
	for _, u := range users {
		for _, a := range artists {
			if a.UserID != "" && a.UserID == u.ID {
				continue
			}
			if existing[u.ID+"|"+a.ID] {
				continue
			}
			candidates = append(candidates, followPair{user: u, artist: a})
		}
	}
	if len(candidates) == 0 {
		tr.Record(0, 0, count)
		tr.Log(progress.LogWarning, "Skipped follows: all eligible user-artist pairs are already followed.")
		return
	}
	rng.Shuffle(len(candidates), func(i, j int) { candidates[i], candidates[j] = candidates[j], candidates[i] })

	target := min(count, len(candidates))
	tr.Log(progress.LogInfo, "Creating up to %d follow relationship(s) via POST /artist/:id/follow...", target)
	created := 0
	for i := 0; i < target; i++ {
		if err := ctrl.WaitIfPaused(ctx); err != nil {
			return
		}
		pair := candidates[i]
		tok, err := e.EnsureUserToken(ctx, pair.user)
		if err != nil {
			recordFailure(tr, rec, bundle, "signin_follow", "/auth/signin", err)
			continue
		}
		followAt := randomTimestampLast7Days(rng)
		if err := e.API.FollowArtist(ctx, tok, pair.artist.ID, followAt); err != nil {
			if apiclient.IsConflict(err) {
				existing[pair.user.ID+"|"+pair.artist.ID] = true
				tr.Record(0, 0, 1)
				tr.Log(progress.LogWarning, "Skipped duplicate follow: @%s -> %q", pair.user.Username, pair.artist.Name)
				continue
			}
			recordFailure(tr, rec, bundle, "follow_artist", "/artist/"+pair.artist.ID+"/follow", err)
			continue
		}
		existing[pair.user.ID+"|"+pair.artist.ID] = true
		mf.Follows = append(mf.Follows, dataset.FollowRef{UserID: pair.user.ID, ArtistID: pair.artist.ID})
		actRes := session.ActionResult{
			ActionType:  string(ActionFollowArtists),
			ActorUserID: pair.user.ID,
			TargetID:    pair.artist.ID,
			Status:      "succeeded",
			Summary:     fmt.Sprintf("@%s followed artist %q", pair.user.Username, pair.artist.Name),
			ExecutedAt:  followAt,
		}
		rec.Actions = append(rec.Actions, actRes)
		bundle.Actions = append(bundle.Actions, actRes)
		created++
		tr.Record(1, 0, 0)
	}
	if count > target {
		tr.Record(0, 0, count-target)
	}
	tr.Log(progress.LogSuccess, "Created %d follow relationship(s) through backend API.", created)
}

func (e *Engine) apiRecordListeningEvents(
	ctx context.Context,
	ctrl *worker.Controller,
	rng *rand.Rand,
	mf *dataset.Manifest,
	count int,
	tr *progress.Tracker,
	rec *session.Record,
	bundle *exporter.Bundle,
) {
	if count <= 0 {
		return
	}
	if len(mf.Users) == 0 {
		recordBlocked(tr, rec, "add_favorite", "/favorites/:trackId", count, "active dataset manifest has 0 users")
		return
	}
	if len(mf.Tracks) == 0 {
		if remoteTracks, err := e.API.ListTracks(ctx); err == nil && len(remoteTracks) > 0 {
			tr.Log(progress.LogInfo, "Manifest had 0 tracks; loaded %d existing track(s) from GET /track.", len(remoteTracks))
			for _, rt := range remoteTracks {
				mf.Tracks = append(mf.Tracks, dataset.TrackRef{
					ID: rt.ID, ArtistID: rt.ArtistID, Title: rt.Title, Duration: rt.Duration, IsPremiumOnly: rt.IsPremiumOnly, AudioURL: rt.AudioURL,
				})
			}
		} else {
			recordBlocked(tr, rec, "add_favorite", "/favorites/:trackId", count, "no tracks exist in active dataset or backend catalog")
			return
		}
	}
	tr.Log(progress.LogInfo, "Recording %d playback event(s) via POST /track/:id/playback-event...", count)
	sessionCursor := make(map[string]time.Time)
	for i := 0; i < count; i++ {
		if err := ctrl.WaitIfPaused(ctx); err != nil {
			return
		}
		u := mf.Users[rng.Intn(len(mf.Users))]
		t := mf.Tracks[rng.Intn(len(mf.Tracks))]
		tok, err := e.EnsureUserToken(ctx, u)
		if err != nil {
			recordFailure(tr, rec, bundle, "playback_signin", "/auth/signin", err)
			continue
		}
		dur := t.Duration
		if dur <= 0 {
			dur = 180
		}
		sessKey := fmt.Sprintf("mock-play-%s-%d", u.ID[:8], i/3)
		listenedAt, ok := sessionCursor[sessKey]
		if !ok {
			listenedAt = randomTimestampLast7Days(rng)
		} else {
			listenedAt = listenedAt.Add(time.Duration(dur) * time.Second)
			now := time.Now().UTC()
			if listenedAt.After(now) {
				listenedAt = now
			}
		}
		sessionCursor[sessKey] = listenedAt
		if err := e.API.RecordPlaybackEvent(ctx, tok, t.ID, sessKey, i, "complete", dur, dur, listenedAt); err != nil {
			recordFailure(tr, rec, bundle, "playback_event", "/track/"+t.ID+"/playback-event", err)
			continue
		}
		mf.ListeningCnt++
		tr.Record(1, 0, 0)
	}
}

func (e *Engine) apiRecordListeningForUser(
	ctx context.Context,
	ctrl *worker.Controller,
	rng *rand.Rand,
	mf *dataset.Manifest,
	u dataset.UserRef,
	count int,
	tr *progress.Tracker,
	rec *session.Record,
	bundle *exporter.Bundle,
) {
	if len(mf.Tracks) == 0 {
		recordFailure(tr, rec, bundle, "playback_event", "/track/:id/playback-event", fmt.Errorf("no tracks in dataset"))
		return
	}
	tok, err := e.EnsureUserToken(ctx, u)
	if err != nil {
		recordFailure(tr, rec, bundle, "signin", "/auth/signin", err)
		return
	}
	for i := 0; i < count; i++ {
		if err := ctrl.WaitIfPaused(ctx); err != nil {
			return
		}
		t := mf.Tracks[rng.Intn(len(mf.Tracks))]
		dur := t.Duration
		if dur <= 0 {
			dur = 180
		}
		listenedAt := randomTimestampLast7Days(rng)
		if err := e.API.RecordPlaybackEvent(ctx, tok, t.ID, "mock-user-"+uuid.NewString()[:8], i, "complete", dur, dur, listenedAt); err != nil {
			recordFailure(tr, rec, bundle, "playback_event", "/track/"+t.ID+"/playback-event", err)
			continue
		}
		mf.ListeningCnt++
		tr.Record(1, 0, 0)
		tr.Log(progress.LogSuccess, "Recorded stream for @%s -> %q", u.Username, t.Title)
	}
}

func (e *Engine) apiUpgradePremium(
	ctx context.Context,
	ctrl *worker.Controller,
	mf *dataset.Manifest,
	userIDs []string,
	count int,
	billingInterval string,
	adminTok string,
	adminErr error,
	tr *progress.Tracker,
	rec *session.Record,
	bundle *exporter.Bundle,
) {
	if billingInterval != "yearly" {
		billingInterval = "monthly"
	}
	if adminTok == "" {
		reason := "admin credentials not configured (MOCK_ADMIN_USERNAME / MOCK_ADMIN_PASSWORD)"
		if adminErr != nil {
			reason = adminErr.Error()
		}
		recordBlocked(tr, rec, "upgrade_premium", "/api/admin/payments/:id/reconcile", max(count, len(userIDs)), reason)
		return
	}

	targetIdx := make([]int, 0)
	if len(userIDs) > 0 {
		want := map[string]bool{}
		for _, id := range userIDs {
			want[id] = true
		}
		for i, u := range mf.Users {
			if want[u.ID] {
				targetIdx = append(targetIdx, i)
			}
		}
	} else {
		for i, u := range mf.Users {
			if !u.IsPremium {
				targetIdx = append(targetIdx, i)
				if len(targetIdx) >= count {
					break
				}
			}
		}
	}

	tr.Log(progress.LogInfo, "Simulating completed Premium upgrade (%s) for %d user(s) via /api/subscriptions/checkout + /api/admin/payments/:id/reconcile...", billingInterval, len(targetIdx))
	for _, idx := range targetIdx {
		if err := ctrl.WaitIfPaused(ctx); err != nil {
			return
		}
		u := &mf.Users[idx]
		uTok, err := e.EnsureUserToken(ctx, *u)
		if err != nil {
			recordFailure(tr, rec, bundle, "signin_premium", "/auth/signin", err)
			continue
		}

		// Step 1: User initiates checkout (creates Pending subscription + Pending payment)
		idemKey := "mock-checkout-" + uuid.NewString()
		chk, err := e.API.CheckoutSubscription(ctx, uTok, billingInterval, idemKey)
		if err != nil {
			if apiclient.IsConflict(err) {
				u.IsPremium = true
				tr.Record(0, 0, 3)
				tr.Log(progress.LogWarning, "Skipped @%s: backend reports active Premium subscription.", u.Username)
				continue
			}
			recordFailure(tr, rec, bundle, "subscription_checkout", "/api/subscriptions/checkout", err)
			continue
		}
		tr.Record(1, 0, 0)

		// Step 2: Admin reconciles payment (marks Payment Succeeded, activates Subscription, sets is_premium=true)
		provTx := "MOCK-TX-" + strings.ToUpper(uuid.NewString()[:8])
		paidAt := randomTimestampLast7Days(nil)
		recon, err := e.API.ReconcilePayment(ctx, adminTok, chk.Payment.ID, provTx, "Mock completed payment simulation", paidAt)
		if err != nil {
			recordFailure(tr, rec, bundle, "payment_reconcile", "/api/admin/payments/"+chk.Payment.ID+"/reconcile", err)
			continue
		}
		tr.Record(1, 0, 0)

		// Step 3: Verify via GET /api/subscriptions/me that backend recognizes user as Premium
		subStatus, err := e.API.GetMySubscription(ctx, uTok)
		if err != nil || !subStatus.HasPremium() {
			recordFailure(tr, rec, bundle, "verify_premium", "/api/subscriptions/me", fmt.Errorf("backend did not report isPremium=true after reconcile: %v", err))
			continue
		}
		tr.Record(1, 0, 0)

		u.IsPremium = true
		bundle.ModifiedUsers = append(bundle.ModifiedUsers, *u)
		rec.ModifiedIDs["users"] = append(rec.ModifiedIDs["users"], u.ID)
		actRes := session.ActionResult{
			ActionType:  string(ActionUpgradePremium),
			ActorUserID: u.ID,
			TargetID:    chk.Payment.ID,
			Status:      "succeeded",
			Summary:     fmt.Sprintf("@%s upgraded to Premium (%s) — Payment %s (%s)", u.Username, billingInterval, chk.Payment.ReferenceCode, recon.Payment.Status),
			Details: map[string]any{
				"billing_interval": billingInterval,
				"payment_id":       chk.Payment.ID,
				"reference_code":   chk.Payment.ReferenceCode,
				"provider_tx_id":   provTx,
				"verified_premium": true,
			},
			ExecutedAt: paidAt,
		}
		rec.Actions = append(rec.Actions, actRes)
		bundle.Actions = append(bundle.Actions, actRes)
		tr.Log(progress.LogSuccess, "%s", actRes.Summary)
	}
}

func recordFailure(tr *progress.Tracker, rec *session.Record, bundle *exporter.Bundle, op, endpoint string, err error) {
	status := 0
	cat := apiclient.ClassifyError(err)
	var ae *apiclient.APIError
	if errors.As(err, &ae) {
		status = ae.StatusCode
	}
	msg := exporter.RedactSecrets(err.Error())
	now := time.Now().UTC()

	// Distinguish timeout Unknown Outcome from definitive Failures
	if apiclient.IsTimeout(err) {
		rec.Operations = append(rec.Operations, session.OperationRecord{
			ID:            uuid.NewString(),
			Kind:          op,
			Endpoint:      endpoint,
			State:         session.OpUnknownOutcome,
			ErrorCategory: string(cat),
			ErrorMessage:  msg,
			UpdatedAt:     now,
		})
		rec.Failures = append(rec.Failures, session.FailureRecord{
			Operation:  op,
			Endpoint:   endpoint,
			Category:   string(cat),
			StatusCode: status,
			Message:    msg,
			OccurredAt: now,
		})
		bundle.Failures = append(bundle.Failures, rec.Failures[len(rec.Failures)-1])
		tr.RecordDetailed(0, 0, 0, 0, 0, 1)
		tr.Log(progress.LogWarning, "[UNKNOWN OUTCOME] [%s] %s", op, msg)
		return
	}

	f := session.FailureRecord{
		Operation:  op,
		Endpoint:   endpoint,
		Category:   string(cat),
		StatusCode: status,
		Message:    msg,
		OccurredAt: now,
	}
	rec.Operations = append(rec.Operations, session.OperationRecord{
		ID:            uuid.NewString(),
		Kind:          op,
		Endpoint:      endpoint,
		State:         session.OpFailed,
		ErrorCategory: string(cat),
		ErrorMessage:  msg,
		UpdatedAt:     now,
	})
	rec.Failures = append(rec.Failures, f)
	bundle.Failures = append(bundle.Failures, f)
	tr.Record(0, 1, 0)
	tr.Log(progress.LogError, "[%s] %s", op, msg)
}

func recordBlocked(tr *progress.Tracker, rec *session.Record, op, endpoint string, count int, reason string) {
	if count < 1 {
		count = 1
	}
	now := time.Now().UTC()
	for i := 0; i < count; i++ {
		rec.Operations = append(rec.Operations, session.OperationRecord{
			ID:            uuid.NewString(),
			Kind:          op,
			Endpoint:      endpoint,
			State:         session.OpBlocked,
			ErrorCategory: string(apiclient.ErrCategoryMissingCreds),
			ErrorMessage:  reason,
			UpdatedAt:     now,
		})
	}
	tr.RecordDetailed(0, 0, 0, count, 0, 0)
	tr.Log(progress.LogWarning, "[BLOCKED x%d] %s (%s): %s", count, op, endpoint, reason)
}

// RecoverSession inspects a prior partial, cancelled, or interrupted session and safely
// resumes only Pending, Cancelled, or verifiable Unknown Outcome operations.
func (e *Engine) RecoverSession(sessionID string) (*RunHandle, error) {
	prev, err := e.Sessions.Get(sessionID)
	if err != nil {
		return nil, err
	}
	if !prev.IsRecoverable() {
		return nil, fmt.Errorf("session %q has no recoverable operations (status=%s)", sessionID, prev.Status)
	}

	recoverable := make([]session.OperationRecord, 0)
	for _, op := range prev.Operations {
		if op.State == session.OpPending || op.State == session.OpCancelled || op.State == session.OpUnknownOutcome || op.State == session.OpRunning {
			recoverable = append(recoverable, op)
		}
	}

	stages := []string{
		"Initializing recovery",
		"Checking backend state",
		"Resuming incomplete operations",
		"Exporting JSON",
		"Finalizing session",
	}
	return e.launchRun(prev.DatasetID, "session_recovery", "Recover "+prev.ID, stages, len(recoverable),
		map[string]any{"recovered_from": prev.ID},
		func(ctx context.Context, ctrl *worker.Controller, tr *progress.Tracker, rec *session.Record, bundle *exporter.Bundle) error {
			tr.SetStage(1, stages[1])
			mf, err := e.Datasets.Get(prev.DatasetID)
			if err != nil {
				return err
			}
			adminTok, adminErr := e.EnsureAdminAuth(ctx)
			tr.SetStage(2, stages[2])

			for _, op := range recoverable {
				if err := ctrl.WaitIfPaused(ctx); err != nil {
					rec.Operations = append(rec.Operations, session.OperationRecord{
						ID: op.ID, Kind: op.Kind, TargetID: op.TargetID, ActorUserID: op.ActorUserID,
						State: session.OpCancelled, UpdatedAt: time.Now().UTC(),
					})
					tr.RecordDetailed(0, 0, 0, 0, 1, 0)
					continue
				}

				switch op.Kind {
				case "add_favorite":
					u, ok := findUser(mf, op.ActorUserID)
					if !ok || op.TargetID == "" {
						tr.Record(0, 0, 1)
						continue
					}
					tok, err := e.EnsureUserToken(ctx, u)
					if err != nil {
						recordFailure(tr, rec, bundle, "add_favorite", "/favorites/"+op.TargetID, err)
						continue
					}
					// Check backend state first for Unknown Outcome
					if op.State == session.OpUnknownOutcome {
						if favs, fErr := e.API.GetFavorites(ctx, tok); fErr == nil {
							already := false
							for _, ft := range favs {
								if ft.ID == op.TargetID {
									already = true
									break
								}
							}
							if already {
								tr.Record(0, 0, 1)
								tr.Log(progress.LogInfo, "Verified favorite already committed on backend for @%s; skipped duplicate retry.", u.Username)
								continue
							}
						}
					}
					if err := e.API.AddFavorite(ctx, tok, op.TargetID, randomTimestampLast7Days(nil)); err != nil {
						recordFailure(tr, rec, bundle, "add_favorite", "/favorites/"+op.TargetID, err)
					} else {
						mf.Favorites = append(mf.Favorites, dataset.FavoriteRef{UserID: u.ID, TrackID: op.TargetID})
						tr.Record(1, 0, 0)
						tr.Log(progress.LogSuccess, "Recovered favorite for @%s -> %s", u.Username, op.TargetID)
					}

				case "upgrade_premium":
					u, ok := findUser(mf, op.ActorUserID)
					if !ok {
						tr.Record(0, 0, 1)
						continue
					}
					tok, err := e.EnsureUserToken(ctx, u)
					if err != nil {
						recordFailure(tr, rec, bundle, "upgrade_premium", "/auth/signin", err)
						continue
					}
					// Always check backend Premium state before retrying
					if sub, sErr := e.API.GetMySubscription(ctx, tok); sErr == nil && sub.IsPremium {
						tr.Record(0, 0, 1)
						tr.Log(progress.LogInfo, "Verified @%s is already Premium on backend; skipped duplicate upgrade.", u.Username)
						continue
					}
					e.apiUpgradePremium(ctx, ctrl, mf, []string{u.ID}, 1, "monthly", adminTok, adminErr, tr, rec, bundle)

				default:
					// Do not blindly retry non-idempotent operations whose outcome cannot be verified
					tr.Record(0, 0, 1)
					tr.Log(progress.LogWarning, "Skipped non-idempotent %s operation (%s) during recovery to avoid duplicates.", op.Kind, op.State)
				}
			}
			_ = e.Datasets.Save(mf, true)
			return ctx.Err()
		})
}

func findUser(mf *dataset.Manifest, id string) (dataset.UserRef, bool) {
	for _, u := range mf.Users {
		if u.ID == id {
			return u, true
		}
	}
	return dataset.UserRef{}, false
}

func findArtist(mf *dataset.Manifest, id string) (dataset.ArtistRef, bool) {
	for _, a := range mf.Artists {
		if a.ID == id {
			return a, true
		}
	}
	return dataset.ArtistRef{}, false
}

func loadLines(path string, fallback []string) []string {
	f, err := os.Open(path)
	if err != nil {
		return fallback
	}
	defer f.Close()
	var lines []string
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line != "" && !strings.HasPrefix(line, "#") {
			lines = append(lines, line)
		}
	}
	if len(lines) == 0 {
		return fallback
	}
	return lines
}

func listAssetFiles(dir string, exts ...string) []string {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	extSet := map[string]bool{}
	for _, ext := range exts {
		extSet[strings.ToLower(ext)] = true
	}
	var out []string
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		if extSet[strings.ToLower(filepath.Ext(e.Name()))] {
			out = append(out, filepath.Join(dir, e.Name()))
		}
	}
	return out
}

func sanitizeIdent(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '_' {
			b.WriteRune(r)
		}
	}
	if b.Len() == 0 {
		return "user"
	}
	return b.String()
}

func formatDisplay(username string) string {
	parts := strings.Split(username, "_")
	for i, p := range parts {
		if len(p) > 0 {
			parts[i] = strings.ToUpper(p[:1]) + p[1:]
		}
	}
	return strings.Join(parts, " ")
}
