package apiclient

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/rs/zerolog"
)

func TestRetryIdempotentAndRateLimitHandling(t *testing.T) {
	var attempts atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := attempts.Add(1)
		if n == 1 {
			w.Header().Set("Retry-After", "1")
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"message":"rate limited"}`))
			return
		}
		if n == 2 {
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = w.Write([]byte(`{"message":"transient 503"}`))
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"status":"ok"}`))
	}))
	defer srv.Close()

	c := New(srv.URL, 5*time.Second, 3, zerolog.Nop())
	ok, err := c.Health(context.Background())
	if err != nil || !ok {
		t.Fatalf("expected Health to succeed after retries, got ok=%v err=%v", ok, err)
	}
	if attempts.Load() != 3 {
		t.Fatalf("expected 3 attempts, got %d", attempts.Load())
	}
}

func TestNonIdempotentPostIsNotRetried(t *testing.T) {
	var attempts atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		attempts.Add(1)
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte(`{"message":"boom"}`))
	}))
	defer srv.Close()

	c := New(srv.URL, 5*time.Second, 3, zerolog.Nop())
	_, err := c.Signup(context.Background(), "alice", "alice@example.com", "MockUser123!")
	if err == nil {
		t.Fatalf("expected error on 500")
	}
	if attempts.Load() != 1 {
		t.Fatalf("non-idempotent POST /auth/signup must not auto-retry; got %d attempts", attempts.Load())
	}
}

func TestIdempotentPostWithIdempotencyKeyRetries(t *testing.T) {
	var attempts atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if attempts.Add(1) == 1 {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		w.WriteHeader(http.StatusCreated)
		_, _ = w.Write([]byte(`{"subscription":{"id":"sub-1","status":"Pending"},"payment":{"id":"pay-1","status":"Pending","reference_code":"REF-1"}}`))
	}))
	defer srv.Close()

	c := New(srv.URL, 5*time.Second, 2, zerolog.Nop())
	resp, err := c.CheckoutSubscription(context.Background(), "tok", "monthly", "idem-123")
	if err != nil {
		t.Fatalf("expected idempotent checkout to succeed on retry: %v", err)
	}
	if resp.Payment.ID != "pay-1" || attempts.Load() != 2 {
		t.Fatalf("unexpected response=%+v attempts=%d", resp, attempts.Load())
	}
}

func TestErrorClassificationAndAdminTokenRefresh(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/auth/signin":
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"message":"invalid credentials"}`))
		case "/artist":
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(`{"message":"admin role required"}`))
		case "/playlist":
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"message":"name is required"}`))
		case "/auth/refresh":
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"access_token":"new-admin-tok","refresh_token":"new-ref-tok"}`))
		case "/slow":
			time.Sleep(150 * time.Millisecond)
			w.WriteHeader(http.StatusOK)
		}
	}))
	defer srv.Close()

	c := New(srv.URL, 60*time.Millisecond, 0, zerolog.Nop())

	if _, err := c.Signin(context.Background(), "bad", "bad"); ClassifyError(err) != ErrCategoryAuth {
		t.Fatalf("expected authentication_error, got %v", ClassifyError(err))
	}
	if _, err := c.CreateArtist(context.Background(), "user-tok", "A"); ClassifyError(err) != ErrCategoryAuthz {
		t.Fatalf("expected authorization_error, got %v", ClassifyError(err))
	}
	if _, err := c.CreatePlaylist(context.Background(), "user-tok", "", true); ClassifyError(err) != ErrCategoryValidation {
		t.Fatalf("expected validation_error, got %v", ClassifyError(err))
	}
	if err := c.DoJSON(context.Background(), http.MethodGet, "/slow", nil, nil, RequestOptions{}); !IsTimeout(err) || ClassifyError(err) != ErrCategoryTimeout {
		t.Fatalf("expected timeout_unknown_outcome, got %v (%v)", ClassifyError(err), err)
	}

	c.SetAdminTokens("expired-tok", "valid-ref")
	newTok, err := c.RefreshAdminToken(context.Background())
	if err != nil || newTok != "new-admin-tok" || c.AdminToken() != "new-admin-tok" {
		t.Fatalf("expected refreshed admin token, got tok=%q err=%v", newTok, err)
	}
}
