package generator

import (
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/jimtrung/music-streaming-mock-data/internal/model"
)

// TrackGenerator generates mock tracks from artists.
type TrackGenerator struct {
	ctx *GeneratorContext
}

// NewTrackGenerator creates a new track generator.
func NewTrackGenerator(ctx *GeneratorContext) *TrackGenerator {
	return &TrackGenerator{ctx: ctx}
}

// Generate creates mock tracks from artists.
func (tg *TrackGenerator) Generate(quantity int) error {
	if quantity <= 0 {
		return fmt.Errorf("invalid quantity: %d", quantity)
	}

	artists := tg.ctx.GetArtists()
	if len(artists) == 0 {
		artistGen := NewArtistGenerator(tg.ctx)
		if err := artistGen.Generate(quantity); err != nil {
			return fmt.Errorf("failed to auto-generate artists for tracks: %w", err)
		}
		artists = tg.ctx.GetArtists()
	}

	songFiles := tg.ctx.SongFiles
	if len(songFiles) == 0 {
		return fmt.Errorf("no MP3 files found in ./assets/songs")
	}

	coverFiles := tg.ctx.CoverFiles
	if len(coverFiles) == 0 {
		return fmt.Errorf("no cover images found in ./assets/covers")
	}

	genres := []string{"Pop", "Rock", "Hip-Hop", "Jazz", "Classical", "Electronic", "Country", "Reggae"}

	tracks := make([]model.TrackJSON, quantity)
	for i := 0; i < quantity; i++ {
		artist := artists[i%len(artists)]
		now := time.Now().UTC().Format(time.RFC3339)

		tracks[i] = model.TrackJSON{
			Id:        newUUIDString(),
			ArtistId:  artist.Id,
			Title:     tg.ctx.GetRandomTrackTitle(),
			AudioUrl:  songFiles[i%len(songFiles)],
			CoverUrl:  coverFiles[i%len(coverFiles)],
			TrackNum:  (i % 20) + 1,
			Duration:  180 + (i * 5 % 120), // 3-5 minutes
			Genre:     genres[i%len(genres)],
			CreatedAt: now,
			UpdatedAt: now,
		}
	}

	return tg.ctx.AddTracks(tracks)
}

// ListSongFiles returns all MP3 files from a directory.
func ListSongFiles(dir string) ([]string, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, fmt.Errorf("failed to read directory %s: %w", dir, err)
	}

	var files []string
	for _, entry := range entries {
		if !entry.IsDir() && filepath.Ext(entry.Name()) == ".mp3" {
			files = append(files, filepath.Join(dir, entry.Name()))
		}
	}

	if len(files) == 0 {
		return nil, fmt.Errorf("no MP3 files found in %s", dir)
	}

	return files, nil
}

// ListCoverFiles returns all cover image files from a directory.
func ListCoverFiles(dir string) ([]string, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, fmt.Errorf("failed to read directory %s: %w", dir, err)
	}

	var files []string
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		ext := filepath.Ext(entry.Name())
		if ext == ".jpg" || ext == ".jpeg" || ext == ".png" || ext == ".gif" {
			files = append(files, filepath.Join(dir, entry.Name()))
		}
	}

	if len(files) == 0 {
		return nil, fmt.Errorf("no cover image files found in %s", dir)
	}

	return files, nil
}
