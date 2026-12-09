package generator

import (
	"fmt"
	"math/rand"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/jimtrung/music-streaming-mock-data/internal/model"
	"github.com/jimtrung/music-streaming-mock-data/internal/store"
)

// GeneratorContext holds the shared in-memory state for mock data generation.
type GeneratorContext struct {
	Repository  *store.DataRepository
	DatasetName string
	Status      string
	Mutex       sync.RWMutex

	// In-memory collections.
	Users          []model.UserJSON
	Profiles       []model.ProfileJSON
	Artists        []model.ArtistJSON
	Tracks         []model.TrackJSON
	Playlists      []model.PlaylistJSON
	PlaylistTracks []model.PlaylistTrackJSON

	// Asset pools used during generation.
	Usernames     []string
	Passwords     []string
	ArtistNames   []string
	TrackTitles   []string
	PlaylistNames []string
	AvatarFiles   []string
	SongFiles     []string
	CoverFiles    []string

	// Runtime tokens and API id mappings.
	UserTokens   map[string]string
	ArtistTokens map[string]string
	TrackIdMap   map[string]string
}

// NewGeneratorContext creates a new generator context for a dataset.
func NewGeneratorContext(repo *store.DataRepository, datasetName string) (*GeneratorContext, error) {
	ctx := &GeneratorContext{
		Repository:     repo,
		DatasetName:    datasetName,
		Status:         "in-progress",
		Mutex:          sync.RWMutex{},
		Users:          []model.UserJSON{},
		Profiles:       []model.ProfileJSON{},
		Artists:        []model.ArtistJSON{},
		Tracks:         []model.TrackJSON{},
		Playlists:      []model.PlaylistJSON{},
		PlaylistTracks: []model.PlaylistTrackJSON{},
		UserTokens:     make(map[string]string),
		ArtistTokens:   make(map[string]string),
		TrackIdMap:     make(map[string]string),
	}

	if err := ctx.loadAssets(); err != nil {
		return nil, fmt.Errorf("failed to load assets: %w", err)
	}

	return ctx, nil
}

// SetDataset resets the context and loads an existing dataset when present.
func (ctx *GeneratorContext) SetDataset(datasetName string) error {
	ctx.DatasetName = datasetName
	ctx.Mutex.Lock()
	ctx.Users = []model.UserJSON{}
	ctx.Profiles = []model.ProfileJSON{}
	ctx.Artists = []model.ArtistJSON{}
	ctx.Tracks = []model.TrackJSON{}
	ctx.Playlists = []model.PlaylistJSON{}
	ctx.PlaylistTracks = []model.PlaylistTrackJSON{}
	ctx.UserTokens = make(map[string]string)
	ctx.ArtistTokens = make(map[string]string)
	ctx.TrackIdMap = make(map[string]string)
	ctx.Mutex.Unlock()

	if err := ctx.loadAssets(); err != nil {
		return fmt.Errorf("failed to load assets: %w", err)
	}

	if ctx.Repository != nil {
		if meta, exists := ctx.Repository.GetDatasetMetadata(datasetName); exists {
			mockData, err := ctx.Repository.LoadAllData(datasetName)
			if err == nil && mockData != nil {
				ctx.Mutex.Lock()
				ctx.Users = mockData.Users
				ctx.Profiles = mockData.Profiles
				ctx.Artists = mockData.Artists
				ctx.Tracks = mockData.Tracks
				ctx.Playlists = mockData.Playlists
				ctx.PlaylistTracks = mockData.PlaylistTracks
				ctx.Mutex.Unlock()
			}
			ctx.Status = meta.Status
		} else {
			ctx.Status = "in-progress"
		}
	}

	return nil
}

// ResetData clears all in-memory collections and tokens for the active dataset
// and reloads the asset pools, without loading previously saved records from disk.
func (ctx *GeneratorContext) ResetData() error {
	ctx.Mutex.Lock()
	ctx.Users = []model.UserJSON{}
	ctx.Profiles = []model.ProfileJSON{}
	ctx.Artists = []model.ArtistJSON{}
	ctx.Tracks = []model.TrackJSON{}
	ctx.Playlists = []model.PlaylistJSON{}
	ctx.PlaylistTracks = []model.PlaylistTrackJSON{}
	ctx.UserTokens = make(map[string]string)
	ctx.ArtistTokens = make(map[string]string)
	ctx.TrackIdMap = make(map[string]string)
	ctx.Status = "in-progress"
	ctx.Mutex.Unlock()

	if err := ctx.loadAssets(); err != nil {
		return fmt.Errorf("failed to load assets: %w", err)
	}

	return nil
}

// findAssetsDir locates the assets directory from current or parent directories.
func findAssetsDir() string {
	candidates := []string{
		"./assets",
		"../assets",
		"../../assets",
		"./mock/assets",
		"../mock/assets",
	}
	for _, c := range candidates {
		if fi, err := os.Stat(filepath.Join(c, "usernames.txt")); err == nil && !fi.IsDir() {
			return c
		}
	}
	return "./assets"
}

// loadAssets loads all asset pools required for generation.
func (ctx *GeneratorContext) loadAssets() error {
	ctx.Mutex.Lock()
	defer ctx.Mutex.Unlock()

	baseDir := findAssetsDir()

	ctx.Usernames = ctx.readAssetLines(filepath.Join(baseDir, "usernames.txt"))
	ctx.Passwords = ctx.readAssetLines(filepath.Join(baseDir, "passwords.txt"))
	ctx.ArtistNames = ctx.readAssetLines(filepath.Join(baseDir, "artist_names.txt"))
	ctx.TrackTitles = ctx.readAssetLines(filepath.Join(baseDir, "track_titles.txt"))
	ctx.PlaylistNames = ctx.readAssetLines(filepath.Join(baseDir, "playlist_names.txt"))
	ctx.AvatarFiles = ctx.readImageAssetPaths(filepath.Join(baseDir, "avatars"))
	ctx.SongFiles = ctx.readAssetPaths(filepath.Join(baseDir, "songs"), ".mp3")
	ctx.CoverFiles = ctx.readAssetPaths(filepath.Join(baseDir, "covers"), ".jpg")

	if len(ctx.Usernames) == 0 {
		return fmt.Errorf("no usernames found in %s/usernames.txt", baseDir)
	}

	return nil
}

func (ctx *GeneratorContext) readAssetLines(path string) []string {
	content, err := os.ReadFile(path)
	if err != nil {
		return []string{}
	}

	var lines []string
	for _, line := range splitLines(string(content)) {
		if trimmed := trimSpace(line); trimmed != "" {
			lines = append(lines, trimmed)
		}
	}

	return lines
}

func (ctx *GeneratorContext) readAssetPaths(dir string, ext string) []string {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return []string{}
	}

	var files []string
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		if filepath.Ext(entry.Name()) == ext {
			files = append(files, filepath.Join(dir, entry.Name()))
		}
	}

	return files
}

func (ctx *GeneratorContext) readImageAssetPaths(dir string) []string {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return []string{}
	}

	var files []string
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		switch filepath.Ext(entry.Name()) {
		case ".png", ".jpg", ".jpeg", ".webp", ".gif":
			files = append(files, filepath.Join(dir, entry.Name()))
		}
	}

	return files
}

func splitLines(content string) []string {
	var lines []string
	start := 0
	for i := 0; i < len(content); i++ {
		if content[i] == '\n' {
			lines = append(lines, content[start:i])
			start = i + 1
		}
	}
	if start < len(content) {
		lines = append(lines, content[start:])
	}

	return lines
}

func trimSpace(s string) string {
	start := 0
	for start < len(s) && (s[start] == ' ' || s[start] == '\t' || s[start] == '\r') {
		start++
	}
	end := len(s)
	for end > start && (s[end-1] == ' ' || s[end-1] == '\t' || s[end-1] == '\r') {
		end--
	}
	return s[start:end]
}

// AddUser adds a user to the collection.
func (ctx *GeneratorContext) AddUser(user model.UserJSON) error {
	ctx.Mutex.Lock()
	ctx.Users = append(ctx.Users, user)
	ctx.Mutex.Unlock()

	return nil
}

// AddUsers adds multiple users to the collection.
func (ctx *GeneratorContext) AddUsers(users []model.UserJSON) error {
	ctx.Mutex.Lock()
	ctx.Users = append(ctx.Users, users...)
	ctx.Mutex.Unlock()

	return nil
}

// AddProfile adds a profile to the collection.
func (ctx *GeneratorContext) AddProfile(profile model.ProfileJSON) error {
	ctx.Mutex.Lock()
	ctx.Profiles = append(ctx.Profiles, profile)
	ctx.Mutex.Unlock()

	return nil
}

// AddProfiles adds multiple profiles to the collection.
func (ctx *GeneratorContext) AddProfiles(profiles []model.ProfileJSON) error {
	ctx.Mutex.Lock()
	ctx.Profiles = append(ctx.Profiles, profiles...)
	ctx.Mutex.Unlock()

	return nil
}

// AddArtist adds an artist to the collection.
func (ctx *GeneratorContext) AddArtist(artist model.ArtistJSON) error {
	ctx.Mutex.Lock()
	ctx.Artists = append(ctx.Artists, artist)
	ctx.Mutex.Unlock()

	return nil
}

// AddArtists adds multiple artists to the collection.
func (ctx *GeneratorContext) AddArtists(artists []model.ArtistJSON) error {
	ctx.Mutex.Lock()
	ctx.Artists = append(ctx.Artists, artists...)
	ctx.Mutex.Unlock()

	return nil
}

// AddTrack adds a track to the collection.
func (ctx *GeneratorContext) AddTrack(track model.TrackJSON) error {
	ctx.Mutex.Lock()
	ctx.Tracks = append(ctx.Tracks, track)
	ctx.Mutex.Unlock()

	return nil
}

// AddTracks adds multiple tracks to the collection.
func (ctx *GeneratorContext) AddTracks(tracks []model.TrackJSON) error {
	ctx.Mutex.Lock()
	ctx.Tracks = append(ctx.Tracks, tracks...)
	ctx.Mutex.Unlock()

	return nil
}

// AddPlaylist adds a playlist to the collection.
func (ctx *GeneratorContext) AddPlaylist(playlist model.PlaylistJSON) error {
	ctx.Mutex.Lock()
	ctx.Playlists = append(ctx.Playlists, playlist)
	ctx.Mutex.Unlock()

	return nil
}

// AddPlaylists adds multiple playlists to the collection.
func (ctx *GeneratorContext) AddPlaylists(playlists []model.PlaylistJSON) error {
	ctx.Mutex.Lock()
	ctx.Playlists = append(ctx.Playlists, playlists...)
	ctx.Mutex.Unlock()

	return nil
}

// AddPlaylistTracks adds playlist-track relationships.
func (ctx *GeneratorContext) AddPlaylistTracks(playlistTracks []model.PlaylistTrackJSON) error {
	ctx.Mutex.Lock()
	ctx.PlaylistTracks = append(ctx.PlaylistTracks, playlistTracks...)
	ctx.Mutex.Unlock()

	return nil
}

// GetUsers returns a copy of the current users.
func (ctx *GeneratorContext) GetUsers() []model.UserJSON {
	ctx.Mutex.RLock()
	defer ctx.Mutex.RUnlock()

	users := make([]model.UserJSON, len(ctx.Users))
	copy(users, ctx.Users)
	return users
}

// GetProfiles returns a copy of the current profiles.
func (ctx *GeneratorContext) GetProfiles() []model.ProfileJSON {
	ctx.Mutex.RLock()
	defer ctx.Mutex.RUnlock()

	profiles := make([]model.ProfileJSON, len(ctx.Profiles))
	copy(profiles, ctx.Profiles)
	return profiles
}

// GetArtists returns a copy of the current artists.
func (ctx *GeneratorContext) GetArtists() []model.ArtistJSON {
	ctx.Mutex.RLock()
	defer ctx.Mutex.RUnlock()

	artists := make([]model.ArtistJSON, len(ctx.Artists))
	copy(artists, ctx.Artists)
	return artists
}

// GetTracks returns a copy of the current tracks.
func (ctx *GeneratorContext) GetTracks() []model.TrackJSON {
	ctx.Mutex.RLock()
	defer ctx.Mutex.RUnlock()

	tracks := make([]model.TrackJSON, len(ctx.Tracks))
	copy(tracks, ctx.Tracks)
	return tracks
}

// GetPlaylists returns a copy of the current playlists.
func (ctx *GeneratorContext) GetPlaylists() []model.PlaylistJSON {
	ctx.Mutex.RLock()
	defer ctx.Mutex.RUnlock()

	playlists := make([]model.PlaylistJSON, len(ctx.Playlists))
	copy(playlists, ctx.Playlists)
	return playlists
}

// GetPlaylistTracks returns a copy of the current playlist tracks.
func (ctx *GeneratorContext) GetPlaylistTracks() []model.PlaylistTrackJSON {
	ctx.Mutex.RLock()
	defer ctx.Mutex.RUnlock()

	playlistTracks := make([]model.PlaylistTrackJSON, len(ctx.PlaylistTracks))
	copy(playlistTracks, ctx.PlaylistTracks)
	return playlistTracks
}

// GetRandomUsername returns a random username from the pool.
func (ctx *GeneratorContext) GetRandomUsername() string {
	if len(ctx.Usernames) == 0 {
		return fmt.Sprintf("user_%d", time.Now().UnixNano())
	}

	index := rand.Intn(len(ctx.Usernames))
	username := ctx.Usernames[index]
	ctx.Usernames = append(ctx.Usernames[:index], ctx.Usernames[index+1:]...)

	return username
}

// GetRandomPassword returns a random password from the pool.
func (ctx *GeneratorContext) GetRandomPassword() string {
	if len(ctx.Passwords) == 0 {
		return "DefaultPass@123"
	}

	return ctx.Passwords[rand.Intn(len(ctx.Passwords))]
}

// GetRandomArtistName returns a random artist name from the pool.
func (ctx *GeneratorContext) GetRandomArtistName() string {
	if len(ctx.ArtistNames) == 0 {
		return fmt.Sprintf("Artist_%d", time.Now().UnixNano())
	}

	index := rand.Intn(len(ctx.ArtistNames))
	name := ctx.ArtistNames[index]
	ctx.ArtistNames = append(ctx.ArtistNames[:index], ctx.ArtistNames[index+1:]...)

	return name
}

// GetRandomTrackTitle returns a random track title from the pool.
func (ctx *GeneratorContext) GetRandomTrackTitle() string {
	if len(ctx.TrackTitles) == 0 {
		return fmt.Sprintf("Track_%d", time.Now().UnixNano())
	}

	index := rand.Intn(len(ctx.TrackTitles))
	title := ctx.TrackTitles[index]
	ctx.TrackTitles = append(ctx.TrackTitles[:index], ctx.TrackTitles[index+1:]...)

	return title
}

// GetRandomPlaylistName returns a random playlist name from the pool.
func (ctx *GeneratorContext) GetRandomPlaylistName() string {
	if len(ctx.PlaylistNames) == 0 {
		return fmt.Sprintf("Playlist_%d", time.Now().UnixNano())
	}

	index := rand.Intn(len(ctx.PlaylistNames))
	name := ctx.PlaylistNames[index]
	ctx.PlaylistNames = append(ctx.PlaylistNames[:index], ctx.PlaylistNames[index+1:]...)

	return name
}

// GetStats returns statistics about the generated data.
func (ctx *GeneratorContext) GetStats() map[string]int {
	ctx.Mutex.RLock()
	defer ctx.Mutex.RUnlock()

	return map[string]int{
		"users":          len(ctx.Users),
		"profiles":       len(ctx.Profiles),
		"artists":        len(ctx.Artists),
		"tracks":         len(ctx.Tracks),
		"playlists":      len(ctx.Playlists),
		"playlistTracks": len(ctx.PlaylistTracks),
	}
}

// UpdateProfileAvatarUrl updates the avatar URL for a user's profile.
func (ctx *GeneratorContext) UpdateProfileAvatarUrl(userId string, avatarUrl string) {
	ctx.Mutex.Lock()
	defer ctx.Mutex.Unlock()

	for i := range ctx.Profiles {
		if ctx.Profiles[i].UserId == userId {
			ctx.Profiles[i].AvatarUrl = avatarUrl
			return
		}
	}
}

// UpdateArtistId replaces the id of an artist.
func (ctx *GeneratorContext) UpdateArtistId(oldId string, newId string) {
	ctx.Mutex.Lock()
	defer ctx.Mutex.Unlock()

	for i := range ctx.Artists {
		if ctx.Artists[i].Id == oldId {
			ctx.Artists[i].Id = newId
			return
		}
	}
}

// UpdateTrackId replaces the id of a track.
func (ctx *GeneratorContext) UpdateTrackId(oldId string, newId string) {
	ctx.Mutex.Lock()
	defer ctx.Mutex.Unlock()

	for i := range ctx.Tracks {
		if ctx.Tracks[i].Id == oldId {
			ctx.Tracks[i].Id = newId
			return
		}
	}
}

// UpdatePlaylistId replaces the id of a playlist.
func (ctx *GeneratorContext) UpdatePlaylistId(oldId string, newId string) {
	ctx.Mutex.Lock()
	defer ctx.Mutex.Unlock()

	for i := range ctx.Playlists {
		if ctx.Playlists[i].Id == oldId {
			ctx.Playlists[i].Id = newId
			return
		}
	}
}

// CompileToMockData creates a complete MockDataJSON from all collections.
func (ctx *GeneratorContext) CompileToMockData() *model.MockDataJSON {
	ctx.Mutex.RLock()
	defer ctx.Mutex.RUnlock()

	mockData := model.NewMockData(ctx.DatasetName, "")
	mockData.Users = ctx.Users
	mockData.Profiles = ctx.Profiles
	mockData.Artists = ctx.Artists
	mockData.Tracks = ctx.Tracks
	mockData.Playlists = ctx.Playlists
	mockData.PlaylistTracks = ctx.PlaylistTracks
	mockData.RefreshTokens = []model.RefreshTokenJSON{}

	return mockData
}
