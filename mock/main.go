package main

import (
	"flag"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"runtime/debug"
	"strings"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/jimtrung/music-streaming-mock-data/internal/api"
	"github.com/jimtrung/music-streaming-mock-data/internal/apiclient"
	"github.com/jimtrung/music-streaming-mock-data/internal/config"
	"github.com/jimtrung/music-streaming-mock-data/internal/dataset"
	"github.com/jimtrung/music-streaming-mock-data/internal/engine"
	"github.com/jimtrung/music-streaming-mock-data/internal/export"
	"github.com/jimtrung/music-streaming-mock-data/internal/exporter"
	"github.com/jimtrung/music-streaming-mock-data/internal/generator"
	"github.com/jimtrung/music-streaming-mock-data/internal/logger"
	"github.com/jimtrung/music-streaming-mock-data/internal/mock"
	"github.com/jimtrung/music-streaming-mock-data/internal/model"
	"github.com/jimtrung/music-streaming-mock-data/internal/session"
	"github.com/jimtrung/music-streaming-mock-data/internal/store"
	"github.com/jimtrung/music-streaming-mock-data/internal/tui"
	"github.com/jimtrung/music-streaming-mock-data/internal/ui"
)

func printUsage() {
	fmt.Print(`Music Streaming Mock Data Generator & API CLI

SỬ DỤNG:
  mock [lệnh] [tùy chọn]
  go run . [lệnh] [tùy chọn]

CÁC LỆNH (COMMANDS):
  (không có tham số)    Khởi động giao diện TUI tương tác (Terminal UI)
  tui, run              Khởi động giao diện TUI tương tác

  minimal               Mock nhanh toàn bộ dữ liệu qua API theo preset Minimal
                        (10 users, 3 artists, 10 tracks, 2 playlists)
  medium                Mock toàn bộ dữ liệu qua API theo preset Medium
                        (30 users, 10 artists, 50 tracks, 8 playlists)
  large                 Mock toàn bộ dữ liệu qua API theo preset Large
                        (100 users, 25 artists, 150 tracks, 20 playlists)
  preset <tên>          Mock toàn bộ dữ liệu theo preset chỉ định (minimal | medium | large | e2e)

  datasets, dataset     Quản lý tập dữ liệu:
    dataset list        Liệt kê các tập dữ liệu hiện có
    dataset create <tên> Tạo một tập dữ liệu tùy chỉnh mới
    dataset delete <tên> Xóa một tập dữ liệu cũ khỏi kho lưu trữ

  create <tên>          Tạo tập dữ liệu tùy chỉnh mới (viết tắt)
  delete <tên>          Xóa tập dữ liệu cũ (viết tắt)

  users                 Mock người dùng qua API (/auth/signup, /auth/signin)
  profiles              Mock hồ sơ qua API (/auth/profile - name & avatar)
  artists               Mock nghệ sĩ qua API (/artist)
  tracks                Mock bài hát qua API (/track - audio MP3 & cover JPG)
  playlists             Mock danh sách phát qua API (/playlist, /playlist/add)
  export                Xuất tập dữ liệu ra file JSON (output/json)

CÁC CỜ TÙY CHỌN (FLAGS):
  -n int                Số lượng phần tử cần mock (cho users, artists, tracks, playlists)
  -tracks int           Số bài hát mỗi playlist (cho playlists, mặc định: 3)
  -dataset string       Tên dataset để lưu trữ / thao tác (mặc định theo preset hoặc 'default')
  -preset string        Flag chỉ định preset (minimal, medium, large)
  -h, --help, help      Hiển thị hướng dẫn sử dụng

VÍ DỤ (EXAMPLES):
  go run .                            # Chạy giao diện TUI tương tác
  go run . minimal                    # Mock nhanh preset Minimal qua API
  go run . medium                     # Mock preset Medium qua API
  go run . large                      # Mock preset Large qua API
  go run . create my-dataset          # Tạo một custom dataset mới
  go run . delete old-dataset         # Xóa một dataset cũ
  go run . dataset list               # Liệt kê tất cả dataset hiện có
  go run . users -n 20                # Mock 20 users
  go run . artists -n 5               # Mock 5 nghệ sĩ
  go run . tracks -n 15               # Mock 15 bài hát
  go run . playlists -n 3 -tracks 5   # Mock 3 playlist, mỗi list 5 bài
  go run . export -dataset minimal    # Xuất JSON cho dataset 'minimal'
`)
}

func main() {
	if len(os.Args) > 1 {
		cmd := strings.ToLower(os.Args[1])
		switch cmd {
		case "help", "--help", "-h":
			printUsage()
			return
		case "minimal", "medium", "large":
			runPresetCli(cmd, os.Args[2:])
			return
		case "preset":
			presetName := "minimal"
			rest := os.Args[2:]
			if len(os.Args) > 2 && !strings.HasPrefix(os.Args[2], "-") {
				presetName = os.Args[2]
				rest = os.Args[3:]
			}
			runPresetCli(presetName, rest)
			return
		case "dataset", "datasets":
			runDatasetCli(os.Args[2:])
			return
		case "create":
			if len(os.Args) < 3 {
				fmt.Println("Lỗi: Vui lòng nhập tên dataset cần tạo. Ví dụ: go run . create my-dataset")
				os.Exit(1)
			}
			runCreateDatasetCli(os.Args[2])
			return
		case "delete":
			if len(os.Args) < 3 {
				fmt.Println("Lỗi: Vui lòng nhập tên dataset cần xóa. Ví dụ: go run . delete old-dataset")
				os.Exit(1)
			}
			runDeleteDatasetCli(os.Args[2])
			return
		case "users":
			runUsersCli(os.Args[2:])
			return
		case "profiles":
			runProfilesCli(os.Args[2:])
			return
		case "artists":
			runArtistsCli(os.Args[2:])
			return
		case "tracks":
			runTracksCli(os.Args[2:])
			return
		case "playlists":
			runPlaylistsCli(os.Args[2:])
			return
		case "export":
			runExportCli(os.Args[2:])
			return
		case "legacy-tui":
			runLegacyTui()
			return
		case "tui", "run":
			runTui()
			return
		}
	}

	presetFlag := flag.String("preset", "", "Chạy mock trực tiếp qua API theo preset (minimal, medium, large)")
	flag.Usage = printUsage
	flag.Parse()

	if *presetFlag != "" {
		runPresetCli(*presetFlag, nil)
		return
	}

	runTui()
}

func initService(datasetName string) (*mock.Service, *generator.GeneratorContext, *store.DataRepository, error) {
	cfg := model.LoadConfig()
	dataRepo, err := store.NewDataRepository(cfg.DatasetsPath)
	if err != nil {
		return nil, nil, nil, fmt.Errorf("lỗi khởi tạo kho dữ liệu: %w", err)
	}

	if datasetName == "" {
		datasetName = "default"
	}

	if _, exists := dataRepo.GetDatasetMetadata(datasetName); !exists {
		_ = dataRepo.CreateDataset(datasetName)
	}

	genCtx, err := generator.NewGeneratorContext(dataRepo, datasetName)
	if err != nil {
		return nil, nil, nil, fmt.Errorf("lỗi khởi tạo generator context: %w", err)
	}

	apiClient := api.NewClient(cfg.APIBaseURL)
	jsonExporter := export.NewExporter(cfg.OutputDir)
	service := mock.NewService(genCtx, apiClient, dataRepo, jsonExporter)

	return service, genCtx, dataRepo, nil
}

func runPresetCli(presetName string, args []string) {
	fs := flag.NewFlagSet("preset", flag.ExitOnError)
	datasetFlag := fs.String("dataset", presetName, "Tên tập dữ liệu")
	_ = fs.Parse(args)

	service, genCtx, dataRepo, err := initService(*datasetFlag)
	if err != nil {
		log.Fatalf("Khởi tạo thất bại: %v", err)
	}
	_ = genCtx.SetDataset(*datasetFlag)
	_ = dataRepo.CreateDataset(*datasetFlag)

	fmt.Printf("🚀 Đang chạy mock preset '%s' qua API (dataset: %s)...\n", presetName, *datasetFlag)
	if err := service.MockPreset(presetName); err != nil {
		log.Fatalf("❌ Mock preset thất bại: %v", err)
	}
	fmt.Printf("✓ Hoàn thành mock preset '%s' thành công!\n✓ File JSON đã được lưu tại: %s/dataset_%s.json\n", presetName, service.Exporter.OutputDir, *datasetFlag)
}

func runDatasetCli(args []string) {
	cfg := model.LoadConfig()
	dataRepo, err := store.NewDataRepository(cfg.DatasetsPath)
	if err != nil {
		log.Fatalf("Lỗi kho dữ liệu: %v", err)
	}

	if len(args) == 0 || args[0] == "list" {
		datasets := dataRepo.ListDatasets()
		fmt.Printf("Danh sách tập dữ liệu hiện có (%d datasets):\n", len(datasets))
		fmt.Printf("  %-20s %-12s %-8s %-8s %-8s\n", "NAME", "STATUS", "USERS", "TRACKS", "PLAYLISTS")
		fmt.Println("  " + strings.Repeat("-", 60))
		for _, d := range datasets {
			fmt.Printf("  %-20s %-12s %-8d %-8d %-8d\n", d.Name, d.Status, d.UserCount, d.TrackCount, d.PlaylistCount)
		}
		return
	}

	sub := strings.ToLower(args[0])
	switch sub {
	case "create", "new", "add":
		if len(args) < 2 {
			fmt.Println("Lỗi: Vui lòng nhập tên dataset. Ví dụ: mock dataset create <tên>")
			return
		}
		runCreateDatasetCli(args[1])
	case "delete", "rm", "remove":
		if len(args) < 2 {
			fmt.Println("Lỗi: Vui lòng nhập tên dataset cần xóa. Ví dụ: mock dataset delete <tên>")
			return
		}
		runDeleteDatasetCli(args[1])
	default:
		fmt.Printf("Lệnh dataset không hợp lệ: %s. Các lệnh hỗ trợ: list, create <tên>, delete <tên>\n", sub)
	}
}

func runCreateDatasetCli(name string) {
	name = strings.TrimSpace(name)
	if name == "" {
		fmt.Println("Lỗi: Tên dataset không được để trống.")
		return
	}

	cfg := model.LoadConfig()
	dataRepo, err := store.NewDataRepository(cfg.DatasetsPath)
	if err != nil {
		log.Fatalf("Lỗi kho dữ liệu: %v", err)
	}

	if _, exists := dataRepo.GetDatasetMetadata(name); exists {
		fmt.Printf("ℹ Tập dữ liệu '%s' đã tồn tại sẵn trong kho lưu trữ.\n", name)
		return
	}

	if err := dataRepo.CreateDataset(name); err != nil {
		log.Fatalf("❌ Lỗi khi tạo tập dữ liệu: %v", err)
	}

	fmt.Printf("✓ Đã tạo thành công tập dữ liệu mới: '%s'\n", name)
}

func runDeleteDatasetCli(name string) {
	name = strings.TrimSpace(name)
	if name == "" {
		fmt.Println("Lỗi: Tên dataset không được để trống.")
		return
	}

	cfg := model.LoadConfig()
	dataRepo, err := store.NewDataRepository(cfg.DatasetsPath)
	if err != nil {
		log.Fatalf("Lỗi kho dữ liệu: %v", err)
	}

	if _, exists := dataRepo.GetDatasetMetadata(name); !exists {
		fmt.Printf("ℹ Tập dữ liệu '%s' không tồn tại trong kho lưu trữ.\n", name)
		return
	}

	if err := dataRepo.DeleteDataset(name); err != nil {
		log.Fatalf("❌ Lỗi khi xóa tập dữ liệu: %v", err)
	}

	fmt.Printf("✓ Đã xóa thành công tập dữ liệu: '%s'\n", name)
}

func runUsersCli(args []string) {
	fs := flag.NewFlagSet("users", flag.ExitOnError)
	n := fs.Int("n", 10, "Số lượng người dùng cần mock")
	dataset := fs.String("dataset", "default", "Tên dataset")
	_ = fs.Parse(args)

	service, _, _, err := initService(*dataset)
	if err != nil {
		log.Fatalf("Khởi tạo thất bại: %v", err)
	}

	fmt.Printf("🚀 Đang mock %d người dùng qua API (dataset: %s)...\n", *n, *dataset)
	if err := service.MockUsers(*n); err != nil {
		log.Fatalf("❌ Mock users thất bại: %v", err)
	}
	fmt.Printf("✓ Hoàn thành mock %d users thành công!\n", *n)
}

func runProfilesCli(args []string) {
	fs := flag.NewFlagSet("profiles", flag.ExitOnError)
	dataset := fs.String("dataset", "default", "Tên dataset")
	_ = fs.Parse(args)

	service, _, _, err := initService(*dataset)
	if err != nil {
		log.Fatalf("Khởi tạo thất bại: %v", err)
	}

	fmt.Printf("🚀 Đang mock hồ sơ qua API (dataset: %s)...\n", *dataset)
	if err := service.MockProfiles(); err != nil {
		log.Fatalf("❌ Mock profiles thất bại: %v", err)
	}
	fmt.Printf("✓ Hoàn thành mock profiles thành công!\n")
}

func runArtistsCli(args []string) {
	fs := flag.NewFlagSet("artists", flag.ExitOnError)
	n := fs.Int("n", 3, "Số lượng nghệ sĩ cần mock")
	dataset := fs.String("dataset", "default", "Tên dataset")
	_ = fs.Parse(args)

	service, _, _, err := initService(*dataset)
	if err != nil {
		log.Fatalf("Khởi tạo thất bại: %v", err)
	}

	fmt.Printf("🚀 Đang mock %d nghệ sĩ qua API (dataset: %s)...\n", *n, *dataset)
	if err := service.MockArtists(*n); err != nil {
		log.Fatalf("❌ Mock artists thất bại: %v", err)
	}
	fmt.Printf("✓ Hoàn thành mock %d artists thành công!\n", *n)
}

func runTracksCli(args []string) {
	fs := flag.NewFlagSet("tracks", flag.ExitOnError)
	n := fs.Int("n", 10, "Số lượng bài hát cần mock")
	dataset := fs.String("dataset", "default", "Tên dataset")
	_ = fs.Parse(args)

	service, _, _, err := initService(*dataset)
	if err != nil {
		log.Fatalf("Khởi tạo thất bại: %v", err)
	}

	fmt.Printf("🚀 Đang mock %d bài hát qua API (dataset: %s)...\n", *n, *dataset)
	if err := service.MockTracks(*n); err != nil {
		log.Fatalf("❌ Mock tracks thất bại: %v", err)
	}
	fmt.Printf("✓ Hoàn thành mock %d tracks thành công!\n", *n)
}

func runPlaylistsCli(args []string) {
	fs := flag.NewFlagSet("playlists", flag.ExitOnError)
	n := fs.Int("n", 2, "Số lượng danh sách phát cần mock")
	tracksPerList := fs.Int("tracks", 3, "Số bài hát mỗi danh sách phát")
	dataset := fs.String("dataset", "default", "Tên dataset")
	_ = fs.Parse(args)

	service, _, _, err := initService(*dataset)
	if err != nil {
		log.Fatalf("Khởi tạo thất bại: %v", err)
	}

	fmt.Printf("🚀 Đang mock %d danh sách phát (%d bài/list) qua API (dataset: %s)...\n", *n, *tracksPerList, *dataset)
	if err := service.MockPlaylists(*n, *tracksPerList); err != nil {
		log.Fatalf("❌ Mock playlists thất bại: %v", err)
	}
	fmt.Printf("✓ Hoàn thành mock %d playlists thành công!\n", *n)
}

func runExportCli(args []string) {
	fs := flag.NewFlagSet("export", flag.ExitOnError)
	dataset := fs.String("dataset", "default", "Tên dataset")
	_ = fs.Parse(args)

	service, _, _, err := initService(*dataset)
	if err != nil {
		log.Fatalf("Khởi tạo thất bại: %v", err)
	}

	fmt.Printf("🚀 Đang xuất JSON cho dataset '%s'...\n", *dataset)
	if err := service.ExportCurrent(); err != nil {
		log.Fatalf("❌ Xuất JSON thất bại: %v", err)
	}
	fmt.Printf("✓ Đã xuất JSON thành công vào: %s/dataset_%s.json\n", service.Exporter.OutputDir, *dataset)
}

func runTui() {
	cfg := config.Load()
	zlog, closer := logger.New(cfg.LogsDir, false)
	if closer != nil {
		defer closer.Close()
	}

	dsMgr, err := dataset.NewManager(cfg.DatasetsDir, cfg.APIBaseURL, cfg.Environment)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to initialize datasets: %v\n", err)
		os.Exit(1)
	}
	sessMgr, err := session.NewManager(cfg.SessionsDir)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to initialize sessions: %v\n", err)
		os.Exit(1)
	}
	exp, err := exporter.New(cfg.ExportsDir)
	if err != nil {
		fmt.Fprintf(os.Stderr, "Failed to initialize exporter: %v\n", err)
		os.Exit(1)
	}

	apiClient := apiclient.New(cfg.APIBaseURL, cfg.APITimeout, cfg.RetryAttempts, zlog)
	eng := engine.New(cfg, apiClient, dsMgr, sessMgr, exp)

	program := tea.NewProgram(ui.NewModel(eng), tea.WithAltScreen())
	if _, err := program.Run(); err != nil {
		fmt.Fprintf(os.Stderr, "TUI error: %v\n", err)
	}
}

func runLegacyTui() {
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

	service, _, _, err := initService("default")
	if err != nil {
		log.Printf("Lỗi khởi tạo dịch vụ: %v", err)
		fmt.Println("Không thể khởi tạo dịch vụ:", err)
		return
	}

	program := tea.NewProgram(tui.NewModel(service), tea.WithAltScreen())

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
