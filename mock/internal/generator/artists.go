package generator

import (
	"fmt"
	"time"

	"github.com/jimtrung/music-streaming-mock-data/internal/model"
)

// ArtistGenerator generates mock artists owned by existing users.
type ArtistGenerator struct {
	ctx *GeneratorContext
}

// NewArtistGenerator creates a new artist generator.
func NewArtistGenerator(ctx *GeneratorContext) *ArtistGenerator {
	return &ArtistGenerator{ctx: ctx}
}

// Generate creates mock artists from users.
func (ag *ArtistGenerator) Generate(quantity int) error {
	if quantity <= 0 {
		return fmt.Errorf("invalid quantity: %d", quantity)
	}

	users := ag.ctx.GetUsers()
	if len(users) == 0 {
		userGen := NewUserGenerator(ag.ctx)
		if err := userGen.Generate(quantity); err != nil {
			return fmt.Errorf("failed to auto-generate users for artists: %w", err)
		}
		users = ag.ctx.GetUsers()
	}

	if quantity > len(users) {
		quantity = len(users)
	}

	artists := make([]model.ArtistJSON, quantity)
	for i := 0; i < quantity; i++ {
		user := users[i]
		artistName := ag.ctx.GetRandomArtistName()
		now := time.Now().UTC().Format(time.RFC3339)

		artists[i] = model.ArtistJSON{
			Id:         newUUIDString(),
			UserId:     user.Id,
			Name:       artistName,
			IsVerified: i%20 == 0, // 5% verified artists
			CreatedAt:  now,
			UpdatedAt:  now,
		}
	}

	return ag.ctx.AddArtists(artists)
}
