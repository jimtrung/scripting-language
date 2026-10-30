package generator

import (
	"fmt"

	"github.com/jimtrung/music-streaming-mock-data/internal/model"
)

// ProfileGenerator generates mock user profiles for the current users.
type ProfileGenerator struct {
	ctx *GeneratorContext
}

// NewProfileGenerator creates a new profile generator.
func NewProfileGenerator(ctx *GeneratorContext) *ProfileGenerator {
	return &ProfileGenerator{ctx: ctx}
}

// Generate creates profiles for existing users.
func (pg *ProfileGenerator) Generate() error {
	users := pg.ctx.GetUsers()
	if len(users) == 0 {
		return fmt.Errorf("no users found in context")
	}

	profiles := make([]model.ProfileJSON, len(users))
	for i, user := range users {
		profiles[i] = model.ProfileJSON{
			UserId:    user.Id,
			Name:      fmt.Sprintf("%s Profile", user.Username),
			AvatarUrl: "",
			Bio:       fmt.Sprintf("This is the profile of %s", user.Username),
		}
	}

	return pg.ctx.AddProfiles(profiles)
}
