package main

import (
	"flag"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"runtime/debug"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/jimtrung/music-streaming-mock-data/internal/api"
	"github.com/jimtrung/music-streaming-mock-data/internal/export"
	"github.com/jimtrung/music-streaming-mock-data/internal/generator"
	"github.com/jimtrung/music-streaming-mock-data/internal/mock"
	"github.com/jimtrung/music-streaming-mock-data/internal/model"
	"github.com/jimtrung/music-streaming-mock-data/internal/store"
	"github.com/jimtrung/music-streaming-mock-data/internal/swagger"
	"github.com/jimtrung/music-streaming-mock-data/internal/tui"
)

func main() {
	swaggerFlag := flag.Bool("swagger", false, "Chạy máy chủ Swagger API documentation")
	docsFlag := flag.Bool("docs", false, "Chạy máy chủ Swagger API documentation (alias)")
	portFlag := flag.Int("port", swagger.DefaultPort, "Cổng máy chủ Swagger UI (mặc định: 8088)")
	openFlag := flag.Bool("open", true, "Tự động mở trình duyệt xem Swagger UI")
	flag.Parse()

	if *swaggerFlag || *docsFlag {
		server := swagger.NewServer(*portFlag)
		if *openFlag {
			go func() {
				_ = swagger.OpenBrowser(fmt.Sprintf("http://localhost:%d/docs/", *portFlag))
			}()
		}
		if err := server.Start(); err != nil {
			log.Fatalf("Lỗi máy chủ Swagger: %v", err)
		}
		return
	}

	logFile := setupLogging("traceback.txt")
	defer logFile.Close()

	defer func() {
		if r := recover(); r != nil {
			log.Printf("PANIC recovered: %v", r)
			log.Printf("Stack trace:\n%s", debug.Stack())
			fmt.Fprintf(os.Stderr, "Chương trình bị lỗi nghiêm trọng. Xem traceback.txt để xem chi tiết.\n")
			os.Exit(1)
		}
	}()

	log.Println("=== Khởi động chương trình mock data ===")

	cfg := model.LoadConfig()
	log.Printf("Cấu hình: APIBaseURL=%s DatasetsPath=%s OutputDir=%s", cfg.APIBaseURL, cfg.DatasetsPath, cfg.OutputDir)

	dataRepo, err := store.NewDataRepository(cfg.DatasetsPath)
	if err != nil {
		log.Printf("Lỗi khởi tạo kho dữ liệu: %v", err)
		fmt.Println("Không thể khởi tạo kho dữ liệu: ", err)
		return
	}

	generatorContext, err := generator.NewGeneratorContext(dataRepo, "default")
	if err != nil {
		log.Printf("Lỗi khởi tạo generator context: %v", err)
		fmt.Println("Không thể khởi tạo generator context: ", err)
		return
	}

	apiClient := api.NewClient(cfg.APIBaseURL)
	jsonExporter := export.NewExporter(cfg.OutputDir)

	mockService := mock.NewService(generatorContext, apiClient, dataRepo, jsonExporter)
	program := tea.NewProgram(tui.NewModel(mockService), tea.WithAltScreen())

	if _, err := program.Run(); err != nil {
		log.Printf("Lỗi chương trình: %v", err)
		fmt.Println("Lỗi chương trình:", err)
	}

	log.Println("=== Kết thúc chương trình mock data ===")
}

func setupLogging(filename string) *os.File {
	logDir := filepath.Join("mock_logs")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		fmt.Printf("Cảnh báo: không thể tạo thư mục log: %v\n", err)
		return os.Stdout
	}

	logPath := filepath.Join(logDir, filename)
	f, err := os.OpenFile(logPath, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		fmt.Printf("Cảnh báo: không thể mở file log: %v\n", err)
		return os.Stdout
	}

	log.SetOutput(f)
	log.SetFlags(log.Ldate | log.Ltime | log.Lshortfile)
	return f
}
