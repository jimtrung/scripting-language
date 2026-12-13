package logger

import (
	"io"
	"os"
	"path/filepath"
	"time"

	"github.com/rs/zerolog"
)

// New creates a structured zerolog.Logger writing JSON logs to logs/mock-system.log
// and optionally pretty console logs when consoleOutput is true.
// It returns an optional io.Closer for the log file so callers can release handles cleanly.
func New(logsDir string, consoleOutput bool) (zerolog.Logger, io.Closer) {
	var writers []io.Writer
	var closer io.Closer
	if logsDir != "" {
		if err := os.MkdirAll(logsDir, 0o755); err == nil {
			f, err := os.OpenFile(
				filepath.Join(logsDir, "mock-system.log"),
				os.O_APPEND|os.O_CREATE|os.O_WRONLY,
				0o644,
			)
			if err == nil {
				writers = append(writers, f)
				closer = f
			}
		}
	}
	if consoleOutput {
		writers = append(writers, zerolog.ConsoleWriter{
			Out:        os.Stderr,
			TimeFormat: time.RFC3339,
		})
	}
	if len(writers) == 0 {
		writers = append(writers, io.Discard)
	}
	multi := zerolog.MultiLevelWriter(writers...)
	return zerolog.New(multi).With().Timestamp().Logger(), closer
}
