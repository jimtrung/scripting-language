package generator

import (
	"fmt"

	"github.com/jimtrung/music-streaming-mock-data/internal/model"
	"golang.org/x/crypto/bcrypt"
)

// UserGenerator generates mock users.
type UserGenerator struct {
	ctx *GeneratorContext
}

// NewUserGenerator creates a new user generator.
func NewUserGenerator(ctx *GeneratorContext) *UserGenerator {
	return &UserGenerator{ctx: ctx}
}

// Generate creates mock users.
func (ug *UserGenerator) Generate(quantity int) error {
	if quantity <= 0 {
		return fmt.Errorf("invalid quantity: %d", quantity)
	}

	users := make([]model.UserJSON, quantity)
	for i := 0; i < quantity; i++ {
		username := ug.ctx.GetRandomUsername()
		password := ug.ctx.GetRandomPassword()
		email := fmt.Sprintf("%s@example.com", username)

		hashedPassword, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
		if err != nil {
			return fmt.Errorf("failed to hash password for %s: %w", username, err)
		}

		createdAt := randomTimestampLast7Days()
		users[i] = model.UserJSON{
			Id:          newUUIDString(),
			Username:    username,
			Email:       email,
			Password:    string(hashedPassword),
			PlainPasswd: password,
			Role:        "listener",
			Provider:    "local",
			IsVerified:  true,
			IsPremium:   i%10 == 0, // 10% premium users
			CreatedAt:   createdAt,
			UpdatedAt:   createdAt,
		}
	}

	return ug.ctx.AddUsers(users)
}
