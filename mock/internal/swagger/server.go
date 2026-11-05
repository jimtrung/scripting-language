package swagger

import (
	"context"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os/exec"
	"runtime"
	"time"

	"github.com/jimtrung/music-streaming-mock-data/docs"
)

// DefaultPort is the standard HTTP port for the Swagger documentation server.
const DefaultPort = 8088

// Server wraps the HTTP server serving Swagger UI and OpenAPI specifications.
type Server struct {
	port       int
	httpServer *http.Server
	listener   net.Listener
}

// NewServer creates a new documentation server instance.
func NewServer(port int) *Server {
	if port <= 0 {
		port = DefaultPort
	}
	return &Server{port: port}
}

// Handler returns the HTTP handler configuring Swagger UI routes and CORS.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()

	// Redirect root to /docs/
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" || r.URL.Path == "" {
			http.Redirect(w, r, "/docs/", http.StatusFound)
			return
		}
		http.NotFound(w, r)
	})

	// Redirect /docs to /docs/
	mux.HandleFunc("/docs", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/docs/", http.StatusMovedPermanently)
	})

	// Redirect /swagger to /docs/
	mux.HandleFunc("/swagger", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/docs/", http.StatusMovedPermanently)
	})
	mux.HandleFunc("/swagger/", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/docs/", http.StatusMovedPermanently)
	})

	// Raw OpenAPI JSON endpoint
	mux.HandleFunc("/swagger.json", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(docs.SwaggerJSON)
	})

	// Raw OpenAPI YAML endpoint
	mux.HandleFunc("/swagger.yaml", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Content-Type", "application/x-yaml; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(docs.SwaggerYAML)
	})

	// Swagger UI static files from embedded filesystem
	subFS, err := fs.Sub(docs.FS, ".")
	if err == nil {
		fileServer := http.FileServer(http.FS(subFS))
		mux.Handle("/docs/", http.StripPrefix("/docs/", fileServer))
	} else {
		mux.HandleFunc("/docs/", func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			f, err := docs.FS.ReadFile("index.html")
			if err != nil {
				http.Error(w, "Cannot load swagger documentation", http.StatusInternalServerError)
				return
			}
			_, _ = w.Write(f)
		})
	}

	return mux
}

// Start runs the HTTP documentation server synchronously on the configured port.
func (s *Server) Start() error {
	addr := fmt.Sprintf(":%d", s.port)
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return fmt.Errorf("failed to bind swagger server on %s: %w", addr, err)
	}
	s.listener = ln

	s.httpServer = &http.Server{
		Handler:      s.Handler(),
		ReadTimeout:  15 * time.Second,
		WriteTimeout: 15 * time.Second,
	}

	url := fmt.Sprintf("http://localhost:%d/docs/", s.port)
	fmt.Printf("\n=======================================================\n")
	fmt.Printf("📖 Swagger API Documentation running at: %s\n", url)
	fmt.Printf("📄 OpenAPI 3.0 JSON spec: http://localhost:%d/swagger.json\n", s.port)
	fmt.Printf("📄 OpenAPI 3.0 YAML spec: http://localhost:%d/swagger.yaml\n", s.port)
	fmt.Printf("🎯 Target API Base URL:   http://localhost:3000\n")
	fmt.Printf("=======================================================\n\n")

	return s.httpServer.Serve(ln)
}

// StartAsync starts the HTTP documentation server in a background goroutine.
// Returns the documentation URL and a shutdown function.
func (s *Server) StartAsync() (string, func(), error) {
	addr := fmt.Sprintf(":%d", s.port)
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return "", nil, fmt.Errorf("failed to listen on %s: %w", addr, err)
	}
	s.listener = ln

	s.httpServer = &http.Server{
		Handler:      s.Handler(),
		ReadTimeout:  15 * time.Second,
		WriteTimeout: 15 * time.Second,
	}

	docURL := fmt.Sprintf("http://localhost:%d/docs/", s.port)

	go func() {
		if err := s.httpServer.Serve(ln); err != nil && err != http.ErrServerClosed {
			log.Printf("Swagger server error: %v", err)
		}
	}()

	shutdown := func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = s.httpServer.Shutdown(ctx)
	}

	return docURL, shutdown, nil
}

// OpenBrowser attempts to open the specified URL in the system's default web browser.
func OpenBrowser(url string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	return cmd.Start()
}

