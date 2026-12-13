package apiclient

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/rs/zerolog"
)

// ErrorCategory classifies API and transport failures distinctly.
type ErrorCategory string

const (
	ErrCategoryMissingCreds ErrorCategory = "missing_credentials"
	ErrCategoryAuth         ErrorCategory = "authentication_error"
	ErrCategoryAuthz        ErrorCategory = "authorization_error"
	ErrCategoryValidation   ErrorCategory = "validation_error"
	ErrCategoryConflict     ErrorCategory = "conflict"
	ErrCategoryRateLimit    ErrorCategory = "rate_limited"
	ErrCategoryTimeout      ErrorCategory = "timeout_unknown_outcome"
	ErrCategoryNetwork      ErrorCategory = "network_error"
	ErrCategoryServer       ErrorCategory = "server_error"
)

// APIError captures structured backend HTTP errors for accurate failure reporting.
type APIError struct {
	Category   ErrorCategory
	StatusCode int
	Method     string
	Path       string
	Message    string
	RetryAfter time.Duration
}

func (e *APIError) Error() string {
	if e.StatusCode > 0 {
		return fmt.Sprintf("[%s] %s %s -> HTTP %d: %s", e.Category, e.Method, e.Path, e.StatusCode, e.Message)
	}
	return fmt.Sprintf("[%s] %s %s: %s", e.Category, e.Method, e.Path, e.Message)
}

// IsConflict reports whether the backend returned HTTP 409 Conflict.
func IsConflict(err error) bool {
	var ae *APIError
	return errors.As(err, &ae) && ae.StatusCode == http.StatusConflict
}

// IsTimeout reports whether an error indicates a request timeout whose server-side
// outcome cannot be confirmed (used to classify operations as Unknown Outcome).
func IsTimeout(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return true
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return true
	}
	var ae *APIError
	return errors.As(err, &ae) && ae.Category == ErrCategoryTimeout
}

// ClassifyError returns the structured ErrorCategory for any client error.
func ClassifyError(err error) ErrorCategory {
	if err == nil {
		return ""
	}
	var ae *APIError
	if errors.As(err, &ae) && ae.Category != "" {
		return ae.Category
	}
	if IsTimeout(err) {
		return ErrCategoryTimeout
	}
	return ErrCategoryNetwork
}

// Client is a reusable HTTP client for the Resonance NestJS backend.
// It supports configurable timeouts, context cancellation, controlled retries
// with exponential backoff (only for safe/idempotent requests), HTTP 429 rate-limit
// backoff, token management, and redacted structured logging.
type Client struct {
	BaseURL       string
	HTTPClient    *http.Client
	RetryAttempts int
	Logger        zerolog.Logger

	mu           sync.RWMutex
	adminToken   string
	adminRefresh string
}

// New creates a configured NestJS API Client.
func New(baseURL string, timeout time.Duration, retryAttempts int, log zerolog.Logger) *Client {
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
	transport := &http.Transport{
		DialContext: (&net.Dialer{
			Timeout:   8 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		MaxIdleConns:        100,
		MaxIdleConnsPerHost: 32,
		IdleConnTimeout:     60 * time.Second,
	}
	return &Client{
		BaseURL:       strings.TrimRight(baseURL, "/"),
		HTTPClient:    &http.Client{Timeout: timeout, Transport: transport},
		RetryAttempts: retryAttempts,
		Logger:        log,
	}
}

// SetAdminTokens stores admin Bearer and refresh tokens in memory (never exported).
func (c *Client) SetAdminTokens(access, refresh string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.adminToken = access
	c.adminRefresh = refresh
}

// AdminToken returns the current admin Bearer token.
func (c *Client) AdminToken() string {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.adminToken
}

// RefreshAdminToken refreshes the in-memory admin access token via POST /auth/refresh.
func (c *Client) RefreshAdminToken(ctx context.Context) (string, error) {
	c.mu.RLock()
	ref := c.adminRefresh
	c.mu.RUnlock()
	if ref == "" {
		return "", &APIError{Category: ErrCategoryAuth, Method: http.MethodPost, Path: "/auth/refresh", Message: "no admin refresh token available"}
	}
	resp, err := c.RefreshToken(ctx, ref)
	if err != nil {
		return "", err
	}
	c.SetAdminTokens(resp.AccessToken, resp.RefreshToken)
	return resp.AccessToken, nil
}

// RequestOptions controls per-request auth, idempotency, and retry safety.
type RequestOptions struct {
	Token          string
	Idempotent     bool // true for GET/PUT/DELETE or POST carrying an idempotencyKey
	IdempotencyKey string
}

// DoJSON sends a JSON HTTP request with safe retry + exponential backoff + 429 handling.
func (c *Client) DoJSON(ctx context.Context, method, path string, body any, out any, opts RequestOptions) error {
	var rawBody []byte
	if body != nil {
		var err error
		rawBody, err = json.Marshal(body)
		if err != nil {
			return fmt.Errorf("marshal request body: %w", err)
		}
	}

	canRetry := opts.Idempotent || method == http.MethodGet || method == http.MethodPut || method == http.MethodDelete || opts.IdempotencyKey != ""
	maxAttempts := 1
	if canRetry {
		maxAttempts = 1 + c.RetryAttempts
	}

	var lastErr error
	for attempt := 0; attempt < maxAttempts; attempt++ {
		if attempt > 0 {
			backoff := computeBackoff(attempt, lastErr)
			select {
			case <-time.After(backoff):
			case <-ctx.Done():
				return ctx.Err()
			}
		}

		var reader io.Reader
		if rawBody != nil {
			reader = bytes.NewReader(rawBody)
		}
		req, err := http.NewRequestWithContext(ctx, method, c.BaseURL+path, reader)
		if err != nil {
			return err
		}
		if rawBody != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		req.Header.Set("Accept", "application/json")
		if opts.Token != "" {
			req.Header.Set("Authorization", "Bearer "+opts.Token)
		}
		if opts.IdempotencyKey != "" {
			req.Header.Set("Idempotency-Key", opts.IdempotencyKey)
		}

		start := time.Now()
		resp, err := c.HTTPClient.Do(req)
		if err != nil {
			cat := ErrCategoryNetwork
			if IsTimeout(err) {
				cat = ErrCategoryTimeout
			}
			wrapped := &APIError{Category: cat, Method: method, Path: path, Message: err.Error()}
			lastErr = wrapped
			c.Logger.Warn().Str("method", method).Str("path", path).Str("category", string(cat)).Int("attempt", attempt+1).Msg("backend_request_transport_error")
			if !canRetry || ctx.Err() != nil {
				return wrapped
			}
			continue
		}

		respBytes, readErr := io.ReadAll(resp.Body)
		resp.Body.Close()
		c.Logger.Debug().
			Str("method", method).
			Str("path", path).
			Int("status", resp.StatusCode).
			Dur("latency", time.Since(start)).
			Msg("backend_http_call")

		if readErr != nil {
			lastErr = readErr
			if !canRetry {
				return readErr
			}
			continue
		}

		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			if out != nil && len(bytes.TrimSpace(respBytes)) > 0 {
				if err := json.Unmarshal(respBytes, out); err != nil {
					return fmt.Errorf("decode %s %s response: %w", method, path, err)
				}
			}
			return nil
		}

		apiErr := parseAPIError(method, path, resp.StatusCode, resp.Header, respBytes)
		lastErr = apiErr

		// Retry on 429 Too Many Requests or transient 5xx only when safe
		if canRetry && (resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500) {
			continue
		}
		return apiErr
	}
	return lastErr
}

// MultipartFile specifies a local file to attach to a multipart/form-data upload.
type MultipartFile struct {
	FieldName string
	FilePath  string
}

// DoMultipart uploads form fields and local files (e.g. .mp3 audio, .png/.jpg avatars/covers).
func (c *Client) DoMultipart(
	ctx context.Context,
	method, path string,
	fields map[string]string,
	files []MultipartFile,
	out any,
	token string,
) error {
	var buf bytes.Buffer
	writer := multipart.NewWriter(&buf)

	for k, v := range fields {
		if err := writer.WriteField(k, v); err != nil {
			return fmt.Errorf("write multipart field %s: %w", k, err)
		}
	}
	for _, mf := range files {
		if mf.FilePath == "" {
			continue
		}
		f, err := os.Open(mf.FilePath)
		if err != nil {
			continue // skip missing asset gracefully
		}
		part, err := writer.CreateFormFile(mf.FieldName, filepath.Base(mf.FilePath))
		if err != nil {
			f.Close()
			return err
		}
		_, copyErr := io.Copy(part, f)
		f.Close()
		if copyErr != nil {
			return copyErr
		}
	}
	if err := writer.Close(); err != nil {
		return err
	}

	req, err := http.NewRequestWithContext(ctx, method, c.BaseURL+path, &buf)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())
	req.Header.Set("Accept", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}

	start := time.Now()
	resp, err := c.HTTPClient.Do(req)
	if err != nil {
		cat := ErrCategoryNetwork
		if IsTimeout(err) {
			cat = ErrCategoryTimeout
		}
		return &APIError{Category: cat, Method: method, Path: path, Message: err.Error()}
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(resp.Body)
	if err != nil {
		return err
	}
	c.Logger.Debug().
		Str("method", method).
		Str("path", path).
		Int("status", resp.StatusCode).
		Dur("latency", time.Since(start)).
		Msg("backend_multipart_call")

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return parseAPIError(method, path, resp.StatusCode, resp.Header, respBytes)
	}
	if out != nil && len(bytes.TrimSpace(respBytes)) > 0 {
		if err := json.Unmarshal(respBytes, out); err != nil {
			return fmt.Errorf("decode %s %s response: %w", method, path, err)
		}
	}
	return nil
}

func parseAPIError(method, path string, status int, headers http.Header, body []byte) *APIError {
	msg := strings.TrimSpace(string(body))
	var parsed map[string]any
	if json.Unmarshal(body, &parsed) == nil {
		if m, ok := parsed["message"]; ok {
			switch v := m.(type) {
			case string:
				msg = v
			case []any:
				parts := make([]string, 0, len(v))
				for _, item := range v {
					parts = append(parts, fmt.Sprint(item))
				}
				msg = strings.Join(parts, "; ")
			}
		} else if e, ok := parsed["error"].(string); ok {
			msg = e
		}
	}
	if len(msg) > 240 {
		msg = msg[:240] + "..."
	}
	var retryAfter time.Duration
	if ra := headers.Get("Retry-After"); ra != "" {
		if secs, err := strconv.Atoi(strings.TrimSpace(ra)); err == nil && secs > 0 {
			retryAfter = time.Duration(secs) * time.Second
		}
	}
	cat := ErrCategoryServer
	switch status {
	case http.StatusUnauthorized:
		cat = ErrCategoryAuth
	case http.StatusForbidden:
		cat = ErrCategoryAuthz
	case http.StatusBadRequest, http.StatusUnprocessableEntity:
		cat = ErrCategoryValidation
	case http.StatusConflict:
		cat = ErrCategoryConflict
	case http.StatusTooManyRequests:
		cat = ErrCategoryRateLimit
	case http.StatusRequestTimeout, http.StatusGatewayTimeout:
		cat = ErrCategoryTimeout
	}
	return &APIError{
		Category:   cat,
		StatusCode: status,
		Method:     method,
		Path:       path,
		Message:    msg,
		RetryAfter: retryAfter,
	}
}

func computeBackoff(attempt int, lastErr error) time.Duration {
	var ae *APIError
	if errors.As(lastErr, &ae) && ae.RetryAfter > 0 {
		if ae.RetryAfter > 10*time.Second {
			return 10 * time.Second
		}
		return ae.RetryAfter
	}
	d := time.Duration(1<<uint(attempt-1)) * 250 * time.Millisecond
	if d > 5*time.Second {
		d = 5 * time.Second
	}
	return d
}
