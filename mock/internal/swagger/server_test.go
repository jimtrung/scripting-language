package swagger

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSwaggerServerEndpoints(t *testing.T) {
	server := NewServer(8088)
	handler := server.Handler()

	tests := []struct {
		name           string
		path           string
		expectedStatus int
		containsBody   string
	}{
		{
			name:           "Root redirects to /docs/",
			path:           "/",
			expectedStatus: http.StatusFound,
		},
		{
			name:           "Swagger JSON spec",
			path:           "/swagger.json",
			expectedStatus: http.StatusOK,
			containsBody:   "Music Streaming Platform",
		},
		{
			name:           "Swagger YAML spec",
			path:           "/swagger.yaml",
			expectedStatus: http.StatusOK,
			containsBody:   "3.0.3",
		},
		{
			name:           "Swagger UI HTML",
			path:           "/docs/",
			expectedStatus: http.StatusOK,
			containsBody:   "SwaggerUIBundle",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, tc.path, nil)
			rec := httptest.NewRecorder()

			handler.ServeHTTP(rec, req)

			if rec.Code != tc.expectedStatus {
				t.Fatalf("expected status %d, got %d", tc.expectedStatus, rec.Code)
			}

			if tc.containsBody != "" {
				body := rec.Body.String()
				if !strings.Contains(body, tc.containsBody) {
					t.Fatalf("expected body to contain %q, but got %d bytes: %s", tc.containsBody, len(body), body[:min(len(body), 200)])
				}
			}
		})
	}
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
