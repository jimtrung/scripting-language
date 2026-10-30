package main

import (
	"fmt"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/jimtrung/music-streaming-mock-data/internal/api"
	"github.com/jimtrung/music-streaming-mock-data/internal/export"
	"github.com/jimtrung/music-streaming-mock-data/internal/generator"
	"github.com/jimtrung/music-streaming-mock-data/internal/mock"
	"github.com/jimtrung/music-streaming-mock-data/internal/model"
	"github.com/jimtrung/music-streaming-mock-data/internal/store"
	"github.com/jimtrung/music-streaming-mock-data/internal/tui"
)

func main() {
	cfg := model.LoadConfig()

	dataRepo, err := store.NewDataRepository(cfg.DatasetsPath)
	if err != nil {
		fmt.Println("Không thể khởi tạo kho dữ liệu: ", err)
		return
	}

	generatorContext, err := generator.NewGeneratorContext(dataRepo, "default")
	if err != nil {
		fmt.Println("Không thể khởi tạo generator context: ", err)
		return
	}

	apiClient := api.NewClient(cfg.APIBaseURL)
	jsonExporter := export.NewExporter(cfg.OutputDir)

	mockService := mock.NewService(generatorContext, apiClient, dataRepo, jsonExporter)
	program := tea.NewProgram(tui.NewModel(mockService), tea.WithAltScreen())

	if _, err := program.Run(); err != nil {
		fmt.Println("Lỗi chương trình:", err)
	}
}
