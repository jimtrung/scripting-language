package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

// Config holds environment-driven configuration for the API-driven mock client.
type Config struct {
	APIBaseURL     string
	APITimeout     time.Duration
	MaxConcurrency int
	RetryAttempts  int
	Environment    string

	// Optional Admin credentials for admin-protected NestJS endpoints
	// (e.g. POST /artist, POST /admin/artist-applications/:id/review, POST /api/admin/payments/:id/reconcile)
	AdminUsername     string
	AdminPassword     string
	Admin2FACode      string
	AdminRecoveryCode string

	// Local filesystem directories
	DatasetsDir string
	ExportsDir  string
	SessionsDir string
	LogsDir     string
	AssetsDir   string
}

// Load reads configuration from optional .env file and environment variables.
func Load() *Config {
	loadDotEnv(".env")

	baseURL := strings.TrimRight(firstNonEmpty("MOCK_API_BASE_URL"), "/")
	if baseURL == "" {
		scheme := firstNonEmpty("MOCK_API_SCHEME", "API_SCHEME")
		if scheme == "" {
			scheme = "http"
		}
		host := firstNonEmpty("MOCK_IP_ADDRESS", "IP_ADDRESS", "MOCK_API_HOST")
		if host == "" {
			host = "localhost"
		}
		port := firstNonEmpty("MOCK_API_PORT", "API_PORT")
		if port == "" && scheme == "http" {
			port = "3000"
		}
		apiPath := strings.TrimSpace(firstNonEmpty("MOCK_API_PATH", "API_PATH"))
		if apiPath != "" && !strings.HasPrefix(apiPath, "/") {
			apiPath = "/" + apiPath
		}
		apiPath = strings.TrimRight(apiPath, "/")
		if port != "" {
			baseURL = fmt.Sprintf("%s://%s:%s%s", scheme, host, port, apiPath)
		} else {
			baseURL = fmt.Sprintf("%s://%s%s", scheme, host, apiPath)
		}
	}

	timeout := 30 * time.Second
	if raw := firstNonEmpty("MOCK_API_TIMEOUT"); raw != "" {
		if d, err := time.ParseDuration(raw); err == nil && d > 0 {
			timeout = d
		}
	}

	maxConc := parseIntEnv("MOCK_MAX_CONCURRENCY", 6)
	if maxConc < 1 {
		maxConc = 1
	}
	if maxConc > 50 {
		maxConc = 50
	}

	retries := parseIntEnv("MOCK_RETRY_ATTEMPTS", 3)
	if retries < 0 {
		retries = 0
	}

	envName := firstNonEmpty("MOCK_ENV", "NODE_ENV")
	if envName == "" {
		if strings.Contains(baseURL, "localhost") || strings.Contains(baseURL, "127.0.0.1") {
			envName = "development"
		} else {
			envName = "staging"
		}
	}

	return &Config{
		APIBaseURL:     baseURL,
		APITimeout:     timeout,
		MaxConcurrency: maxConc,
		RetryAttempts:  retries,
		Environment:    envName,
		AdminUsername:     firstNonEmpty("MOCK_ADMIN_USERNAME"),
		AdminPassword:     firstNonEmpty("MOCK_ADMIN_PASSWORD"),
		Admin2FACode:      firstNonEmpty("MOCK_ADMIN_2FA_CODE"),
		AdminRecoveryCode: firstNonEmpty("MOCK_ADMIN_RECOVERY_CODE"),
		DatasetsDir:    defaultIfEmpty(firstNonEmpty("MOCK_DATASETS_DIR"), "datasets"),
		ExportsDir:     defaultIfEmpty(firstNonEmpty("MOCK_EXPORTS_DIR"), "exports"),
		SessionsDir:    defaultIfEmpty(firstNonEmpty("MOCK_SESSIONS_DIR"), "sessions"),
		LogsDir:        defaultIfEmpty(firstNonEmpty("MOCK_LOGS_DIR"), "logs"),
		AssetsDir:      defaultIfEmpty(firstNonEmpty("MOCK_ASSETS_DIR"), "assets"),
	}
}

func firstNonEmpty(keys ...string) string {
	for _, k := range keys {
		if v := strings.TrimSpace(os.Getenv(k)); v != "" {
			return v
		}
	}
	return ""
}

func defaultIfEmpty(v, def string) string {
	if v == "" {
		return def
	}
	return v
}

func parseIntEnv(key string, def int) int {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return def
	}
	return n
}

func loadDotEnv(path string) {
	data, err := os.ReadFile(path)
	if err != nil {
		return
	}
	for _, raw := range strings.Split(string(data), "\n") {
		line := strings.TrimSpace(raw)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		idx := strings.IndexByte(line, '=')
		if idx <= 0 {
			continue
		}
		k := strings.TrimSpace(line[:idx])
		v := strings.Trim(strings.TrimSpace(line[idx+1:]), `"'`)
		if k != "" && os.Getenv(k) == "" {
			_ = os.Setenv(k, v)
		}
	}
}
