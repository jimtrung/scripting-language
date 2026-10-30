package mock

import (
	"fmt"
	"math/rand"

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
	playlistGenerator := generator.NewPlaylistGenerator(s.Generator)
	if err := playlistGenerator.Generate(quantity, tracksPerPlaylist); err != nil {
		return err
	}

	if err := s.pushPlaylistsToAPI(); err != nil {
		return err
	}

	return s.ExportCurrent()
}

// pushUsersToAPI registers and authenticates the generated users.
func (s *Service) pushUsersToAPI() error {
	failed := 0

	for _, user := range s.Generator.GetUsers() {
		if user.PlainPasswd == "" {
			failed++
			continue
		}

		signUpRequest := api.SignUpRequest{
			Username: user.Username,
			Email:    user.Email,
			Password: user.PlainPasswd,
		}

		if err := s.Client.SignUp(signUpRequest); err != nil {
			failed++
			continue
		}

		token, err := s.Client.SignIn(user.Username, user.PlainPasswd)
		if err != nil {
			failed++
			continue
		}

		s.Generator.UserTokens[user.Username] = token
	}

	if failed > 0 {
		return fmt.Errorf("failed to mock %d users via API", failed)
	}

	return nil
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
		if !ok {
			failed++
			continue
		}

		avatarPath := "./assets/avatars/" + avatars[rand.Intn(len(avatars))]
		if err := s.Client.SendProfile(profile.Name, avatarPath, token); err != nil {
			failed++
			continue
		}
	}

	if failed > 0 {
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
		owner := s.findUserById(artists[i].UserId)
		if owner == nil {
			failed++
			continue
		}

		token, ok := s.Generator.UserTokens[owner.Username]
		if !ok {
			failed++
			continue
		}

		newArtistId, err := s.Client.SendArtist(artists[i].Name, token)
		if err != nil {
			failed++
			continue
		}

		s.Generator.UpdateArtistId(artists[i].Id, newArtistId)
		s.Generator.ArtistTokens[newArtistId] = token
	}

	if failed > 0 {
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
		artist := s.findArtistById(tracks[i].ArtistId)
		if artist == nil {
			failed++
			continue
		}

		token, ok := s.Generator.ArtistTokens[artist.Id]
		if !ok {
			failed++
			continue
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

	if failed > 0 {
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
		owner := s.findUserById(playlists[i].OwnerId)
		if owner == nil {
			failed++
			continue
		}

		token, ok := s.Generator.UserTokens[owner.Username]
		if !ok {
			failed++
			continue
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
			failed++
			continue
		}

		newTrackId, ok := s.TrackIdMap[playlistTracks[i].TrackId]
		if !ok {
			failed++
			continue
		}

		playlist := s.findPlaylistById(playlistTracks[i].PlaylistId)
		if playlist == nil {
			failed++
			continue
		}

		owner := s.findUserById(playlist.OwnerId)
		token, ok := s.Generator.UserTokens[owner.Username]
		if !ok {
			failed++
			continue
		}

		if err := s.Client.SendAddTrackToPlaylist(newPlaylistId, newTrackId, playlistTracks[i].Position, token); err != nil {
			failed++
			continue
		}

		added++
	}

	if failed > 0 {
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
