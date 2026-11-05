package generator

import (
	"fmt"
	"math/rand"
	"time"

	"github.com/jimtrung/music-streaming-mock-data/internal/model"
)

// PlaylistGenerator generates mock playlists with tracks.
type PlaylistGenerator struct {
	ctx *GeneratorContext
}

// NewPlaylistGenerator creates a new playlist generator.
func NewPlaylistGenerator(ctx *GeneratorContext) *PlaylistGenerator {
	return &PlaylistGenerator{ctx: ctx}
}

// Generate creates mock playlists with tracks.
func (pg *PlaylistGenerator) Generate(quantity int, tracksPerPlaylist int) error {
	if quantity <= 0 {
		return fmt.Errorf("invalid quantity: %d", quantity)
	}
	if tracksPerPlaylist < 0 {
		return fmt.Errorf("invalid tracksPerPlaylist: %d", tracksPerPlaylist)
	}

	users := pg.ctx.GetUsers()
	if len(users) == 0 {
		userGen := NewUserGenerator(pg.ctx)
		if err := userGen.Generate(quantity); err != nil {
			return fmt.Errorf("failed to auto-generate users for playlists: %w", err)
		}
		users = pg.ctx.GetUsers()
	}

	tracks := pg.ctx.GetTracks()
	if len(tracks) == 0 {
		trackGen := NewTrackGenerator(pg.ctx)
		if err := trackGen.Generate(quantity * 2); err != nil {
			return fmt.Errorf("failed to auto-generate tracks for playlists: %w", err)
		}
		tracks = pg.ctx.GetTracks()
	}

	playlists := make([]model.PlaylistJSON, quantity)
	var playlistTracks []model.PlaylistTrackJSON

	for i := 0; i < quantity; i++ {
		user := users[i%len(users)]
		playlistName := pg.ctx.GetRandomPlaylistName()
		playlistID := newUUIDString()

		trackIDsForPlaylist := make([]string, 0, tracksPerPlaylist)
		selectedTrackIndices := make(map[int]bool)
		actualTracksPerPlaylist := tracksPerPlaylist
		if actualTracksPerPlaylist > len(tracks) {
			actualTracksPerPlaylist = len(tracks)
		}

		for j := 0; j < actualTracksPerPlaylist; j++ {
			trackIdx := rand.Intn(len(tracks))
			for retries := 0; retries < 10 && selectedTrackIndices[trackIdx]; retries++ {
				trackIdx = rand.Intn(len(tracks))
			}
			selectedTrackIndices[trackIdx] = true
			trackIDsForPlaylist = append(trackIDsForPlaylist, tracks[trackIdx].Id)

			playlistTracks = append(playlistTracks, model.PlaylistTrackJSON{
				PlaylistId: playlistID,
				TrackId:    tracks[trackIdx].Id,
				Position:   j + 1,
				AddedAt:    time.Now().UTC().Format(time.RFC3339),
			})
		}

		now := time.Now().UTC().Format(time.RFC3339)
		playlists[i] = model.PlaylistJSON{
			Id:          playlistID,
			OwnerId:     user.Id,
			Name:        playlistName,
			IsPublic:    i%2 == 0, // 50% public
			Description: fmt.Sprintf("A great playlist with %d tracks", len(trackIDsForPlaylist)),
			CoverUrl:    "",
			TrackIds:    trackIDsForPlaylist,
			CreatedAt:   now,
			UpdatedAt:   now,
		}
	}

	if err := pg.ctx.AddPlaylists(playlists); err != nil {
		return err
	}

	if err := pg.ctx.AddPlaylistTracks(playlistTracks); err != nil {
		return err
	}

	return nil
}
