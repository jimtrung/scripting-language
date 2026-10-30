package generator

import "github.com/google/uuid"

// newUUIDString generates a new random UUID string.
func newUUIDString() string {
	id, err := uuid.NewRandom()
	if err != nil {
		return "00000000-0000-0000-0000-000000000000"
	}

	return id.String()
}
