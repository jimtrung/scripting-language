package generator

import (
	"math/rand"
	"time"
)

const simulatedHistoryWindow = 7 * 24 * time.Hour

// randomTimestampLast7Days returns an RFC3339 UTC timestamp uniformly distributed
// between 7 days ago and now.
func randomTimestampLast7Days() string {
	offset := time.Duration(rand.Int63n(int64(simulatedHistoryWindow) + 1))
	return time.Now().UTC().Add(-offset).Format(time.RFC3339)
}
