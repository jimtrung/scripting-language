package engine

import (
	"encoding/json"
	"fmt"
	"math/rand"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/rs/zerolog"

	"github.com/jimtrung/music-streaming-mock-data/internal/apiclient"
	"github.com/jimtrung/music-streaming-mock-data/internal/config"
	"github.com/jimtrung/music-streaming-mock-data/internal/dataset"
	"github.com/jimtrung/music-streaming-mock-data/internal/exporter"
	"github.com/jimtrung/music-streaming-mock-data/internal/session"
)

// newMockNestJSServer simulates the real NestJS Resonance backend endpoints in-memory.
func newMockNestJSServer(t *testing.T) *httptest.Server {
	t.Helper()
	var mu sync.Mutex
	usersByName := map[string]apiclient.AuthUser{}
	usersByTok := map[string]string{}
	premiumUsers := map[string]bool{}
	paymentsToUser := map[string]string{}
	artists := map[string]apiclient.ArtistDTO{}
	tracks := map[string]apiclient.TrackDTO{}
	playlists := map[string]apiclient.PlaylistDTO{}
	favorites := map[string]bool{}
	follows := map[string]bool{}

	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		w.Header().Set("Content-Type", "application/json")

		tok := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")

		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/health":
			_ = json.NewEncoder(w).Encode(map[string]any{"status": "ok"})

		case r.Method == http.MethodPost && r.URL.Path == "/auth/signup":
			var body struct{ Username, Email, Password string }
			_ = json.NewDecoder(r.Body).Decode(&body)
			id := uuid.NewString()
			u := apiclient.AuthUser{ID: id, Username: body.Username, Email: body.Email, Role: "listener", IsVerified: true}
			usersByName[body.Username] = u
			acc := "tok-" + id
			usersByTok[acc] = id
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(apiclient.AuthResponse{AccessToken: acc, RefreshToken: "ref-" + id, User: u})

		case r.Method == http.MethodPost && r.URL.Path == "/auth/signin":
			var body struct{ Username, Password string }
			_ = json.NewDecoder(r.Body).Decode(&body)
			if body.Username == "admin" {
				u := apiclient.AuthUser{ID: "admin-id", Username: "admin", Role: "admin", IsVerified: true}
				usersByTok["admin-tok"] = "admin-id"
				_ = json.NewEncoder(w).Encode(apiclient.AuthResponse{AccessToken: "admin-tok", User: u})
				return
			}
			u, ok := usersByName[body.Username]
			if !ok {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			acc := "tok-" + u.ID
			usersByTok[acc] = u.ID
			_ = json.NewEncoder(w).Encode(apiclient.AuthResponse{AccessToken: acc, User: u})

		case r.Method == http.MethodPut && r.URL.Path == "/auth/profile":
			uid := usersByTok[tok]
			_ = json.NewEncoder(w).Encode(apiclient.UserProfile{ID: uid, UserID: uid, AvatarURL: "/avatars/mock.png"})

		case r.Method == http.MethodPost && r.URL.Path == "/artist/applications":
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(apiclient.ArtistApplicationDTO{ID: uuid.NewString(), UserID: usersByTok[tok], StageName: "Mock Artist", Status: "pending"})

		case r.Method == http.MethodPost && strings.HasPrefix(r.URL.Path, "/admin/artist-applications/") && strings.HasSuffix(r.URL.Path, "/review"):
			if tok != "admin-tok" {
				w.WriteHeader(http.StatusForbidden)
				return
			}
			art := apiclient.ArtistDTO{ID: uuid.NewString(), Name: "Approved Artist", Genre: "Indie", IsVerified: true}
			artists[art.ID] = art
			_ = json.NewEncoder(w).Encode(map[string]any{"artist": art})

		case r.Method == http.MethodPost && r.URL.Path == "/artist":
			if tok != "admin-tok" {
				w.WriteHeader(http.StatusForbidden)
				return
			}
			var body struct{ Name string }
			_ = json.NewDecoder(r.Body).Decode(&body)
			art := apiclient.ArtistDTO{ID: uuid.NewString(), Name: body.Name, IsVerified: true}
			artists[art.ID] = art
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(art)

		case r.Method == http.MethodPost && strings.HasPrefix(r.URL.Path, "/artist/") && strings.HasSuffix(r.URL.Path, "/follow"):
			aid := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/artist/"), "/follow")
			uid := usersByTok[tok]
			var body struct {
				CreatedAt string `json:"created_at"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			if body.CreatedAt != "" {
				parsed, err := time.Parse(time.RFC3339, body.CreatedAt)
				if err != nil {
					t.Errorf("invalid follow created_at %q: %v", body.CreatedAt, err)
				} else {
					now := time.Now().UTC().Add(2 * time.Second)
					oldest := time.Now().UTC().Add(-8*24*time.Hour - 2*time.Second)
					if parsed.Before(oldest) || parsed.After(now) {
						t.Errorf("follow created_at %s outside [now-8d, now]", parsed)
					}
				}
			}
			key := uid + "|" + aid
			if follows[key] {
				w.WriteHeader(http.StatusConflict)
				_, _ = w.Write([]byte(`{"message":"Already following this artist"}`))
				return
			}
			follows[key] = true
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(map[string]any{"message": "Successfully followed artist"})

		case r.Method == http.MethodPost && r.URL.Path == "/track":
			_ = r.ParseMultipartForm(10 << 20)
			tr := apiclient.TrackDTO{
				ID:       uuid.NewString(),
				ArtistID: r.FormValue("artist_id"),
				Title:    r.FormValue("title"),
				Duration: 185,
				AudioURL: "/audio/mock.mp3",
			}
			tracks[tr.ID] = tr
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(tr)

		case r.Method == http.MethodPost && strings.HasPrefix(r.URL.Path, "/track/") && strings.HasSuffix(r.URL.Path, "/playback-event"):
			var body struct {
				ListenedAt string `json:"listened_at"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			if body.ListenedAt != "" {
				parsed, err := time.Parse(time.RFC3339, body.ListenedAt)
				if err != nil {
					t.Errorf("invalid listened_at timestamp %q: %v", body.ListenedAt, err)
				} else {
					now := time.Now().UTC().Add(2 * time.Second)
					oldest := time.Now().UTC().Add(-8*24*time.Hour - 2*time.Second)
					if parsed.Before(oldest) || parsed.After(now) {
						t.Errorf("listened_at %s outside [now-8d, now]", parsed)
					}
				}
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"recorded": true})

		case r.Method == http.MethodPost && r.URL.Path == "/playlist":
			var body struct {
				Name     string `json:"name"`
				IsPublic bool   `json:"is_public"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			pl := apiclient.PlaylistDTO{ID: uuid.NewString(), OwnerID: usersByTok[tok], Name: body.Name, IsPublic: body.IsPublic}
			playlists[pl.ID] = pl
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(pl)

		case r.Method == http.MethodPost && strings.HasPrefix(r.URL.Path, "/playlist/") && strings.HasSuffix(r.URL.Path, "/tracks"):
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(map[string]any{"added": true})

		case r.Method == http.MethodPost && strings.HasPrefix(r.URL.Path, "/favorites/"):
			tid := strings.TrimPrefix(r.URL.Path, "/favorites/")
			uid := usersByTok[tok]
			favorites[uid+"|"+tid] = true
			_ = json.NewEncoder(w).Encode(map[string]any{"favorited": true})

		case r.Method == http.MethodPost && r.URL.Path == "/api/subscriptions/checkout":
			uid := usersByTok[tok]
			if premiumUsers[uid] {
				w.WriteHeader(http.StatusConflict)
				_, _ = w.Write([]byte(`{"message":"already active"}`))
				return
			}
			pid := uuid.NewString()
			paymentsToUser[pid] = uid
			w.WriteHeader(http.StatusCreated)
			_, _ = fmt.Fprintf(w, `{"subscription":{"id":"%s","status":"Pending"},"payment":{"id":"%s","status":"Pending","reference_code":"REF-%s","amount":59000,"provider":"vnpay"}}`, uuid.NewString(), pid, pid[:6])

		case r.Method == http.MethodPost && strings.HasPrefix(r.URL.Path, "/api/admin/payments/") && strings.HasSuffix(r.URL.Path, "/reconcile"):
			if tok != "admin-tok" {
				w.WriteHeader(http.StatusForbidden)
				return
			}
			pid := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/api/admin/payments/"), "/reconcile")
			if uid, ok := paymentsToUser[pid]; ok {
				premiumUsers[uid] = true
			}
			_, _ = fmt.Fprintf(w, `{"status":"succeeded","payment":{"id":"%s","status":"Succeeded"}}`, pid)

		case r.Method == http.MethodGet && r.URL.Path == "/api/subscriptions/me":
			uid := usersByTok[tok]
			_ = json.NewEncoder(w).Encode(map[string]any{
				"entitlements": map[string]any{"isPremium": premiumUsers[uid]},
			})

		default:
			w.WriteHeader(http.StatusNotFound)
			_, _ = fmt.Fprintf(w, `{"message":"unhandled %s %s"}`, r.Method, r.URL.Path)
		}
	}))
}

func TestAPIDrivenDatasetGenerationReuseActionsAndSanitizedExport(t *testing.T) {
	srv := newMockNestJSServer(t)
	defer srv.Close()

	tmp := t.TempDir()
	cfg := &config.Config{
		APIBaseURL:     srv.URL,
		APITimeout:     5 * time.Second,
		MaxConcurrency: 3,
		RetryAttempts:  2,
		Environment:    "test",
		AdminUsername:  "admin",
		AdminPassword:  "secret",
		DatasetsDir:    filepath.Join(tmp, "datasets"),
		ExportsDir:     filepath.Join(tmp, "exports"),
		SessionsDir:    filepath.Join(tmp, "sessions"),
		LogsDir:        filepath.Join(tmp, "logs"),
		AssetsDir:      filepath.Join(tmp, "assets"),
	}

	dsMgr, err := dataset.NewManager(cfg.DatasetsDir, cfg.APIBaseURL, cfg.Environment)
	if err != nil {
		t.Fatalf("dataset.NewManager: %v", err)
	}
	sessMgr, err := session.NewManager(cfg.SessionsDir)
	if err != nil {
		t.Fatalf("session.NewManager: %v", err)
	}
	exp, err := exporter.New(cfg.ExportsDir)
	if err != nil {
		t.Fatalf("exporter.New: %v", err)
	}
	client := apiclient.New(cfg.APIBaseURL, cfg.APITimeout, cfg.RetryAttempts, zerolog.Nop())
	eng := New(cfg, client, dsMgr, sessMgr, exp)

	// 1. Create & generate a custom dataset through mock NestJS HTTP APIs
	mf, err := dsMgr.CreateCustom("api-test", "E2E API test", dataset.Config{
		Users: 4, Artists: 2, Tracks: 4, Playlists: 2, TracksPerList: 2, Favorites: 3, Follows: 4, ListeningEvents: 4, PremiumUsers: 1, Seed: 77,
	})
	if err != nil {
		t.Fatalf("CreateCustom: %v", err)
	}
	handle, err := eng.StartDatasetGeneration(mf.ID)
	if err != nil {
		t.Fatalf("StartDatasetGeneration: %v", err)
	}
	rec := <-handle.Done
	if rec.Status != "completed" || rec.FailureCount != 0 {
		t.Fatalf("expected completed with 0 failures, got status=%s failures=%+v", rec.Status, rec.Failures)
	}

	// 2. Verify dataset reuse prevents duplicate regeneration
	if _, err := eng.StartDatasetGeneration(mf.ID); err == nil {
		t.Fatalf("expected error preventing duplicate generation of already-ready dataset")
	}
	reused, alreadyReady, err := dsMgr.SelectOrReuse(mf.ID)
	if err != nil || !alreadyReady || reused.Stats.Users != 4 || reused.Stats.PremiumUsers != 1 || reused.Stats.Follows != 4 {
		t.Fatalf("unexpected reused manifest: ready=%v stats=%+v err=%v", alreadyReady, reused.Stats, err)
	}

	// 3. Verify sanitized automatic JSON export (must NOT leak passwords or tokens)
	if rec.ExportDir == "" {
		t.Fatalf("expected automatic JSON export dir")
	}
	for _, f := range []string{"session.json", "users.json", "artists.json", "tracks.json", "playlists.json", "actions.json", "operations.json", "failures.json", "summary.json"} {
		raw, err := os.ReadFile(filepath.Join(rec.ExportDir, f))
		if err != nil {
			t.Fatalf("missing exported file %s: %v", f, err)
		}
		text := string(raw)
		if strings.Contains(text, mockUserPassword) || strings.Contains(text, "admin-tok") || strings.Contains(text, "access_token") {
			t.Fatalf("sensitive credential leaked in %s", f)
		}
	}

	// 4. Simulate Action C: Upgrade another user to Premium via checkout + admin reconcile + verify
	premHandle, err := eng.StartAction(ActionUpgradePremium, PremiumPayload{Count: 1, BillingInterval: "yearly"})
	if err != nil {
		t.Fatalf("StartAction(premium): %v", err)
	}
	premRec := <-premHandle.Done
	if premRec.Status != "completed" {
		t.Fatalf("expected premium action completed, got %s (%+v)", premRec.Status, premRec.Failures)
	}
	updatedMF, _ := dsMgr.Get(mf.ID)
	if updatedMF.Stats.PremiumUsers != 2 {
		t.Fatalf("expected 2 premium users after action, got %d", updatedMF.Stats.PremiumUsers)
	}
}

func TestMissingAdminCredentialsMarksBlockedAndSessionRecovery(t *testing.T) {
	srv := newMockNestJSServer(t)
	defer srv.Close()

	tmp := t.TempDir()
	cfg := &config.Config{
		APIBaseURL:     srv.URL,
		APITimeout:     5 * time.Second,
		MaxConcurrency: 2,
		RetryAttempts:  0,
		Environment:    "test",
		// Intentionally omit AdminUsername & AdminPassword
		DatasetsDir: filepath.Join(tmp, "datasets"),
		ExportsDir:  filepath.Join(tmp, "exports"),
		SessionsDir: filepath.Join(tmp, "sessions"),
		LogsDir:     filepath.Join(tmp, "logs"),
	}

	dsMgr, _ := dataset.NewManager(cfg.DatasetsDir, cfg.APIBaseURL, cfg.Environment)
	sessMgr, _ := session.NewManager(cfg.SessionsDir)
	exp, _ := exporter.New(cfg.ExportsDir)
	client := apiclient.New(cfg.APIBaseURL, cfg.APITimeout, cfg.RetryAttempts, zerolog.Nop())
	eng := New(cfg, client, dsMgr, sessMgr, exp)

	if eng.AdminConfigured() {
		t.Fatalf("expected AdminConfigured() == false when env vars are empty")
	}

	mf, _ := dsMgr.CreateCustom("no-admin-ds", "", dataset.Config{
		Users: 2, Artists: 1, Tracks: 1, PremiumUsers: 1, Seed: 10,
	})
	handle, err := eng.StartDatasetGeneration(mf.ID)
	if err != nil {
		t.Fatalf("StartDatasetGeneration: %v", err)
	}
	rec := <-handle.Done

	// Users succeed, while admin-only operations (artist, track, premium) must be Blocked (not fake success)
	if rec.BlockedCount == 0 {
		t.Fatalf("expected BlockedCount > 0 when admin credentials are missing, got %+v", rec)
	}
	if rec.Status != "partial" {
		t.Fatalf("expected partial status when users succeed and admin ops are blocked, got %s", rec.Status)
	}

	// Simulate an interrupted session with an Unknown Outcome favorite operation and recover it
	freshMF, _ := dsMgr.Get(mf.ID)
	uID := freshMF.Users[0].ID
	interrupted := &session.Record{
		ID:            sessMgr.NextID(),
		DatasetID:     mf.ID,
		OperationType: "app_action",
		OperationName: "Interrupted Favorites",
		Status:        "partial",
		StartedAt:     time.Now().UTC(),
		Operations: []session.OperationRecord{
			{
				ID:          "op-unk-1",
				Kind:        "add_favorite",
				ActorUserID: uID,
				TargetID:    "track-recover-1",
				State:       session.OpUnknownOutcome,
				UpdatedAt:   time.Now().UTC(),
			},
		},
	}
	if err := sessMgr.Save(interrupted); err != nil {
		t.Fatalf("Save interrupted session: %v", err)
	}

	// Simulate application restart by reloading SessionManager from disk
	reloadedSessMgr, err := session.NewManager(cfg.SessionsDir)
	if err != nil {
		t.Fatalf("reload session manager: %v", err)
	}
	eng2 := New(cfg, client, dsMgr, reloadedSessMgr, exp)
	recHandle, err := eng2.RecoverSession(interrupted.ID)
	if err != nil {
		t.Fatalf("RecoverSession: %v", err)
	}
	recovered := <-recHandle.Done
	if recovered.Status != "completed" || recovered.SuccessCount != 1 {
		t.Fatalf("expected recovery to complete 1 operation, got status=%s success=%d", recovered.Status, recovered.SuccessCount)
	}
}

func TestRandomTimestampLast7DaysRange(t *testing.T) {
	rng := rand.New(rand.NewSource(42))
	seenDays := map[string]bool{}
	for i := 0; i < 100; i++ {
		before := time.Now().UTC()
		ts := randomTimestampLast7Days(rng)
		after := time.Now().UTC()

		minAllowed := before.Add(-8*24*time.Hour - time.Second)
		maxAllowed := after.Add(time.Second)
		if ts.Before(minAllowed) || ts.After(maxAllowed) {
			t.Fatalf("timestamp %s out of range [%s, %s]", ts, minAllowed, maxAllowed)
		}
		seenDays[ts.Format("2006-01-02")] = true
	}
	if len(seenDays) < 5 {
		t.Fatalf("expected timestamps distributed across multiple days in the last 8 days, got %d distinct day(s)", len(seenDays))
	}
}
