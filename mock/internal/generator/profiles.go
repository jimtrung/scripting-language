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

	existingProfiles := pg.ctx.GetProfiles()
	existingByUser := make(map[string]struct{}, len(existingProfiles))
	for _, p := range existingProfiles {
		existingByUser[p.UserId] = struct{}{}
	}

	avatarFiles := pg.ctx.AvatarFiles
	profiles := make([]model.ProfileJSON, 0, len(users))
	for i, user := range users {
		if _, exists := existingByUser[user.Id]; exists {
			continue
		}

		avatarUrl := ""
		if len(avatarFiles) > 0 {
			avatarUrl = avatarFiles[i%len(avatarFiles)]
		}

		profiles = append(profiles, model.ProfileJSON{
			UserId:    user.Id,
			Name:      fmt.Sprintf("%s Profile", user.Username),
			AvatarUrl: avatarUrl,
			Bio:       fmt.Sprintf("This is the profile of %s", user.Username),
		})
	}

	if len(profiles) == 0 {
		return nil
	}

	return pg.ctx.AddProfiles(profiles)
}
