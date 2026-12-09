package mock

import (
	"fmt"
	"math/rand"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/jimtrung/music-streaming-mock-data/internal/api"
	"github.com/jimtrung/music-streaming-mock-data/internal/export"
	"github.com/jimtrung/music-streaming-mock-data/internal/generator"
	"github.com/jimtrung/music-streaming-mock-data/internal/model"
	"github.com/jimtrung/music-streaming-mock-data/internal/store"
)

// Service orchestrates mock data generation against the Music Streaming API
// and automatically exports the resulting dataset to JSON.
type Service struct {
	Generator  *generator.GeneratorContext
	Client     *api.Client
	Store      *store.DataRepository
	Exporter   *export.Exporter
	TrackIdMap map[string]string
}

// NewService creates a new mock service.
func NewService(gen *generator.GeneratorContext, client *api.Client, store *store.DataRepository, exporter *export.Exporter) *Service {
	return &Service{
		Generator:  gen,
		Client:     client,
		Store:      store,
		Exporter:   exporter,
		TrackIdMap: make(map[string]string),
	}
}

// MockUsers generates mock users through the API and exports the dataset.
func (s *Service) MockUsers(quantity int) error {
	userGenerator := generator.NewUserGenerator(s.Generator)
	if err := userGenerator.Generate(quantity); err != nil {
		return err
	}

	if err := s.pushUsersToAPI(); err != nil {
		return err
	}

	return s.ExportCurrent()
}

// MockProfiles generates mock profiles through the API and exports the dataset.
func (s *Service) MockProfiles() error {
	profileGenerator := generator.NewProfileGenerator(s.Generator)
	if err := profileGenerator.Generate(); err != nil {
		return err
	}

	if err := s.pushProfilesToAPI(); err != nil {
		return err
	}

	return s.ExportCurrent()
}

// MockArtists generates mock artists through the API and exports the dataset.
func (s *Service) MockArtists(quantity int) error {
	artistGenerator := generator.NewArtistGenerator(s.Generator)
	if err := artistGenerator.Generate(quantity); err != nil {
		return err
	}

	if err := s.pushArtistsToAPI(); err != nil {
		return err
	}

	return s.ExportCurrent()
}

// MockTracks generates mock tracks through the API and exports the dataset.
func (s *Service) MockTracks(quantity int) error {
	trackGenerator := generator.NewTrackGenerator(s.Generator)
	if err := trackGenerator.Generate(quantity); err != nil {
		return err
	}

	if err := s.pushTracksToAPI(); err != nil {
		return err
	}

	return s.ExportCurrent()
}

// MockPlaylists generates mock playlists with tracks through the API and exports the dataset.
func (s *Service) MockPlaylists(quantity int, tracksPerPlaylist int) error {
	if len(s.Generator.GetUsers()) == 0 {
		return fmt.Errorf("no users found - mock users first before creating playlists")
	}
	if len(s.Generator.GetTracks()) == 0 {
		return fmt.Errorf("no tracks found - mock tracks first before creating playlists")
	}
	if len(s.TrackIdMap) == 0 {
		return fmt.Errorf("no track mappings found - mock tracks via API first before creating playlists")
	}

	playlistGenerator := generator.NewPlaylistGenerator(s.Generator)
	if err := playlistGenerator.Generate(quantity, tracksPerPlaylist); err != nil {
		return err
	}

	if err := s.pushPlaylistsToAPI(); err != nil {
		return err
	}

	return s.ExportCurrent()
}

// ResetCurrentDataset clears the active dataset's in-memory collections and
// runtime ID mappings so a fresh preset run does not combine with prior data.
func (s *Service) ResetCurrentDataset() error {
	s.TrackIdMap = make(map[string]string)
	return s.Generator.ResetData()
}

// MockPreset executes the full API mocking sequence using counts defined by preset: "minimal", "medium", "large".
func (s *Service) MockPreset(presetName string) error {
	cfg := model.GetPresetConfig(presetName)

	if err := s.ResetCurrentDataset(); err != nil {
		return fmt.Errorf("failed to reset dataset before preset: %w", err)
	}

	if err := s.MockUsers(cfg.UserCount); err != nil {
		return fmt.Errorf("mock users failed: %w", err)
	}

	if err := s.MockProfiles(); err != nil {
		return fmt.Errorf("mock profiles failed: %w", err)
	}

	if err := s.MockArtists(cfg.ArtistCount); err != nil {
		return fmt.Errorf("mock artists failed: %w", err)
	}

	if err := s.MockTracks(cfg.TrackCount); err != nil {
		return fmt.Errorf("mock tracks failed: %w", err)
	}

	if err := s.MockPlaylists(cfg.PlaylistCount, cfg.TracksPerList); err != nil {
		return fmt.Errorf("mock playlists failed: %w", err)
	}

	return s.ExportCurrent()
}

// userError records a per-user signup/signin failure.
type userError struct {
	username string
	err      error
}

// pushUsersToAPI registers and authenticates the generated users.
func (s *Service) pushUsersToAPI() error {
	var failed []userError

	for _, user := range s.Generator.GetUsers() {
		if user.PlainPasswd == "" {
			failed = append(failed, userError{username: user.Username, err: fmt.Errorf("empty password")})
			continue
		}

		signUpRequest := api.SignUpRequest{
			Username: user.Username,
			Email:    user.Email,
			Password: user.PlainPasswd,
		}

		if err := s.Client.SignUp(signUpRequest); err != nil {
			// If already registered in DB (409 Conflict), attempt to sign in directly
			if strings.Contains(err.Error(), "409") || strings.Contains(strings.ToLower(err.Error()), "already exists") {
				token, signInErr := s.Client.SignIn(user.Username, user.PlainPasswd)
				if signInErr == nil {
					s.Generator.UserTokens[user.Username] = token
					continue
				}
				// Try known fallback passwords
				fallbacks := []string{"DefaultPass@123", "password123", "123123", "456", "NF", "joh316", "adminpassword"}
				var signedIn bool
				for _, fb := range fallbacks {
					if t, e := s.Client.SignIn(user.Username, fb); e == nil {
						s.Generator.UserTokens[user.Username] = t
						signedIn = true
						break
					}
				}
				if signedIn {
					continue
				}
			}
			failed = append(failed, userError{username: user.Username, err: fmt.Errorf("signup: %w", err)})
			continue
		}

		token, err := s.Client.SignIn(user.Username, user.PlainPasswd)
		if err != nil {
			failed = append(failed, userError{username: user.Username, err: fmt.Errorf("signin: %w", err)})
			continue
		}

		s.Generator.UserTokens[user.Username] = token
	}

	if len(failed) > 0 {
		s.writeUserErrorLog(failed)
		// Only fail if ALL users failed and we have no tokens at all
		if len(s.Generator.UserTokens) == 0 {
			msg := fmt.Sprintf("failed to mock %d users via API", len(failed))
			for _, fe := range failed {
				msg += fmt.Sprintf("\n  - %s: %v", fe.username, fe.err)
			}
			return fmt.Errorf("%s", msg)
		}
	}

	return nil
}

// writeUserErrorLog appends per-user signup/signin failures to a timestamped log file.
func (s *Service) writeUserErrorLog(failed []userError) {
	logDir := filepath.Join("mock_logs")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		return
	}
	logPath := filepath.Join(logDir, "user_errors.log")
	f, err := os.OpenFile(logPath, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	defer f.Close()

	ts := time.Now().Format("2006-01-02 15:04:05")
	fmt.Fprintf(f, "[%s] %d user signup/signin failures:\n", ts, len(failed))
	for _, fe := range failed {
		fmt.Fprintf(f, "  - %s: %v\n", fe.username, fe.err)
	}
	fmt.Fprintln(f, strings.Repeat("-", 60))
}

// pushProfilesToAPI updates profiles of the generated users.
func (s *Service) pushProfilesToAPI() error {
	avatars, err := s.Client.ListAvatarFiles("./assets/avatars")
	if err != nil {
		return fmt.Errorf("failed to list avatar files: %w", err)
	}

	profiles := s.Generator.GetProfiles()
	if len(profiles) == 0 {
		return fmt.Errorf("no profiles found - generate data first")
	}

	failed := 0
	for _, profile := range profiles {
		user := s.findUserById(profile.UserId)
		if user == nil {
			failed++
			continue
		}

		token, ok := s.Generator.UserTokens[user.Username]
		if !ok && user.PlainPasswd != "" {
			if t, err := s.Client.SignIn(user.Username, user.PlainPasswd); err == nil {
				token = t
				s.Generator.UserTokens[user.Username] = token
				ok = true
			}
		}
		if !ok {
			failed++
			continue
		}

		avatarPath := profile.AvatarUrl
		if avatarPath == "" || strings.HasPrefix(avatarPath, "http://") || strings.HasPrefix(avatarPath, "https://") {
			avatarPath = filepath.Join("./assets/avatars", avatars[rand.Intn(len(avatars))])
		}

		avatarURL, err := s.Client.SendProfile(profile.Name, avatarPath, token)
		if err != nil {
			failed++
			continue
		}
		if avatarURL != "" {
			s.Generator.UpdateProfileAvatarUrl(profile.UserId, avatarURL)
		}
	}

	if failed > 0 && len(profiles) == failed {
		return fmt.Errorf("failed to mock %d profiles via API", failed)
	}

	return nil
}

// pushArtistsToAPI creates artists for the generated users.
func (s *Service) pushArtistsToAPI() error {
	artists := s.Generator.GetArtists()
	if len(artists) == 0 {
		return fmt.Errorf("no artists found - generate data first")
	}

	failed := 0
	for i := range artists {
		var token string
		owner := s.findUserById(artists[i].UserId)
		if owner != nil {
			if t, ok := s.Generator.UserTokens[owner.Username]; ok {
				token = t
			} else if owner.PlainPasswd != "" {
				if t, err := s.Client.SignIn(owner.Username, owner.PlainPasswd); err == nil {
					token = t
					s.Generator.UserTokens[owner.Username] = token
				}
			}
		}

		// Fallback to any active user token if available
		if token == "" {
			for _, t := range s.Generator.UserTokens {
				if t != "" {
					token = t
					break
				}
			}
		}

		newArtistId, err := s.Client.SendArtist(artists[i].Name, token)
		if err != nil {
			failed++
			continue
		}

		s.Generator.UpdateArtistId(artists[i].Id, newArtistId)
		if token != "" {
			s.Generator.ArtistTokens[newArtistId] = token
		}
	}

	if failed > 0 && len(artists) == failed {
		return fmt.Errorf("failed to mock %d artists via API", failed)
	}

	return nil
}

// pushTracksToAPI creates tracks for the generated artists.
func (s *Service) pushTracksToAPI() error {
	tracks := s.Generator.GetTracks()
	if len(tracks) == 0 {
		return fmt.Errorf("no tracks found - generate data first")
	}

	failed := 0
	trackIdMap := make(map[string]string)
	for i := range tracks {
		var token string
		artist := s.findArtistById(tracks[i].ArtistId)
		if artist != nil {
			token = s.Generator.ArtistTokens[artist.Id]
		}
		if token == "" {
			for _, t := range s.Generator.ArtistTokens {
				if t != "" {
					token = t
					break
				}
			}
			if token == "" {
				for _, t := range s.Generator.UserTokens {
					if t != "" {
						token = t
						break
					}
				}
			}
		}

		newTrackId, err := s.Client.SendTrack(tracks[i], token)
		if err != nil {
			failed++
			continue
		}

		trackIdMap[tracks[i].Id] = newTrackId
		s.Generator.UpdateTrackId(tracks[i].Id, newTrackId)
	}
	s.TrackIdMap = trackIdMap

	if failed > 0 && len(tracks) == failed {
		return fmt.Errorf("failed to mock %d tracks via API", failed)
	}

	return nil
}

// pushPlaylistsToAPI creates playlists and adds tracks to them.
func (s *Service) pushPlaylistsToAPI() error {
	playlists := s.Generator.GetPlaylists()
	if len(playlists) == 0 {
		return fmt.Errorf("no playlists found - generate data first")
	}

	playlistTracks := s.Generator.GetPlaylistTracks()
	if len(playlistTracks) == 0 {
		return fmt.Errorf("no playlist tracks found - generate data first")
	}

	playlistIdMap := make(map[string]string)
	failed := 0
	for i := range playlists {
		var token string
		owner := s.findUserById(playlists[i].OwnerId)
		if owner != nil {
			if t, ok := s.Generator.UserTokens[owner.Username]; ok {
				token = t
			} else if owner.PlainPasswd != "" {
				if t, err := s.Client.SignIn(owner.Username, owner.PlainPasswd); err == nil {
					token = t
					s.Generator.UserTokens[owner.Username] = token
				}
			}
		}
		if token == "" {
			for _, t := range s.Generator.UserTokens {
				if t != "" {
					token = t
					break
				}
			}
		}

		newPlaylistId, err := s.Client.SendPlaylist(playlists[i].Name, playlists[i].IsPublic, token)
		if err != nil {
			failed++
			continue
		}

		playlistIdMap[playlists[i].Id] = newPlaylistId
		s.Generator.UpdatePlaylistId(playlists[i].Id, newPlaylistId)
	}

	added := 0
	for i := range playlistTracks {
		newPlaylistId, ok := playlistIdMap[playlistTracks[i].PlaylistId]
		if !ok {
			newPlaylistId = playlistTracks[i].PlaylistId
		}

		newTrackId, ok := s.TrackIdMap[playlistTracks[i].TrackId]
		if !ok {
			newTrackId = playlistTracks[i].TrackId
		}

		playlist := s.findPlaylistById(newPlaylistId)
		if playlist == nil {
			playlist = s.findPlaylistById(playlistTracks[i].PlaylistId)
		}
		if playlist == nil {
			failed++
			continue
		}

		owner := s.findUserById(playlist.OwnerId)
		if owner == nil {
			failed++
			continue
		}
		token, ok := s.Generator.UserTokens[owner.Username]
		if !ok && owner.PlainPasswd != "" {
			if t, err := s.Client.SignIn(owner.Username, owner.PlainPasswd); err == nil {
				token = t
				s.Generator.UserTokens[owner.Username] = token
				ok = true
			}
		}
		if !ok {
			for _, t := range s.Generator.UserTokens {
				if t != "" {
					token = t
					ok = true
					break
				}
			}
		}

		if err := s.Client.SendAddTrackToPlaylist(newPlaylistId, newTrackId, playlistTracks[i].Position, token); err != nil {
			failed++
			continue
		}

		added++
	}

	if failed > 0 && len(playlistTracks) == failed {
		return fmt.Errorf("failed to mock %d playlist entries via API", failed)
	}

	return nil
}

// ExportCurrent compiles the current context into JSON and persists it.
func (s *Service) ExportCurrent() error {
	mockData := s.Generator.CompileToMockData()
	mockData.Metadata.Version = "1.0"
	mockData.Metadata.DatasetName = s.Generator.DatasetName
	stats := s.Generator.GetStats()
	mockData.Metadata.TotalUsers = stats["users"]
	mockData.Metadata.TotalArtists = stats["artists"]
	mockData.Metadata.TotalTracks = stats["tracks"]
	mockData.Metadata.TotalPlaylists = stats["playlists"]

	if err := s.Store.SaveAllData(s.Generator.DatasetName, mockData); err != nil {
		return fmt.Errorf("failed to save dataset: %w", err)
	}

	exportFilename := fmt.Sprintf("dataset_%s.json", s.Generator.DatasetName)
	if err := s.Exporter.ExportAsJSON(mockData, exportFilename); err != nil {
		return fmt.Errorf("failed to export JSON: %w", err)
	}

	return nil
}

// findUserById returns a user by id.
func (s *Service) findUserById(id string) *model.UserJSON {
	users := s.Generator.GetUsers()
	for i := range users {
		if users[i].Id == id {
			return &users[i]
		}
	}
	return nil
}

// findArtistById returns an artist by id.
func (s *Service) findArtistById(id string) *model.ArtistJSON {
	artists := s.Generator.GetArtists()
	for i := range artists {
		if artists[i].Id == id {
			return &artists[i]
		}
	}
	return nil
}

// findPlaylistById returns a playlist by id.
func (s *Service) findPlaylistById(id string) *model.PlaylistJSON {
	playlists := s.Generator.GetPlaylists()
	for i := range playlists {
		if playlists[i].Id == id {
			return &playlists[i]
		}
	}
	return nil
}
