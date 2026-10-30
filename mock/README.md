# Music Streaming Mock Data Generator (new-mock)

Clean, organized rewrite of the mock data generator for the Music Streaming platform,
focused on **API-based mocking** with a terminal UI.

## Features

- **Terminal UI** built with [Bubble Tea](https://github.com/charmbracelet/bubbletea) and [Bubbles](https://github.com/charmbracelet/bubbles).
- **Mock through API only** — no SQL mocking.
  - Users: register + authenticate via `/auth/signup`, `/auth/signin`.
  - Profiles: update via `/auth/profile` with avatar.
  - Artists: create via `/artist`.
  - Tracks: upload via `/track` (multipart with audio + cover).
  - Playlists: create via `/playlist`, add tracks via `/playlist/add`.
- **Automatic JSON export** — after a mock run completes, the dataset is compiled and
  exported to `output/json/dataset_<name>.json` and persisted to the data store.
- **Dataset management** — select or create datasets; generated data is persisted per dataset.

## Requirements

- Go 1.25+
- Running Music Streaming backend API (default: `http://localhost:5255`).

## Configuration

| Environment variable | Default | Description |
| --- | --- | --- |
| `MOCK_API_BASE_URL` | `http://localhost:5255` | Backend API base URL. |
| `MOCK_DATA_DIR` | `data` | Directory for stored datasets. |
| `MOCK_OUTPUT_DIR` | `output/json` | Directory for exported JSON files. |

## Usage

```bash
go build -o new-mock.exe .
go run .
```

## Menu

1. Chọn / tạo dataset
2. Mock người dùng qua API
3. Mock hồ sơ qua API
4. Mock nghệ sĩ qua API
5. Mock bài hát qua API
6. Mock danh sách phát via API
7. Xuất JSON
8. Thoát

## Workflow

```
Backend API running
        ↓
Mock users / profiles / artists / tracks / playlists via API
        ↓
Automatic export to JSON (output/json/dataset_<name>.json)
        ↓
Use exported JSON in tests / documentation
```

## Project layout

```
new-mock/
├── main.go               # Entry point, wires services
├── internal/
│   ├── api/              # Backend API client + DTOs
│   ├── export/           # JSON exporter
│   ├── generator/        # In-memory generator context + generators
│   ├── mock/             # Orchestration: generate → mock via API → export
│   ├── model/            # Mock data models + generation config
│   ├── store/            # Dataset persistence
│   └── tui/              # Bubble Tea terminal UI
├── assets/               # Seed data + media files
├── data/                 # Stored mock datasets
└── output/               # Exported JSON files
```
