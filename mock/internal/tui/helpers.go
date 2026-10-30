package tui

import (
	"fmt"
	"strconv"
	"strings"
)

// trimSpaceValue removes surrounding whitespace from a user input value.
func trimSpaceValue(value string) string {
	return strings.TrimSpace(value)
}

// parsePositiveInt parses a strictly positive integer from a user input value.
func parsePositiveInt(value string) (int, error) {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return 0, fmt.Errorf("empty value")
	}

	quantity, err := strconv.Atoi(trimmed)
	if err != nil || quantity <= 0 {
		return 0, fmt.Errorf("invalid value: %s", trimmed)
	}

	return quantity, nil
}

// parseNonNegativeInt parses a non-negative integer from a user input value.
func parseNonNegativeInt(value string) (int, error) {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return 0, fmt.Errorf("empty value")
	}

	tracksPerPlaylist, err := strconv.Atoi(trimmed)
	if err != nil || tracksPerPlaylist < 0 {
		return 0, fmt.Errorf("invalid value: %s", trimmed)
	}

	return tracksPerPlaylist, nil
}
