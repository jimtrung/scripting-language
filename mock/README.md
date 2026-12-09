# Music Streaming Mock Data Generator (mock CLI)

Clean, organized mock data generator for the Music Streaming platform,
focused on **API-based mocking** with an interactive terminal UI (TUI) and powerful headless CLI commands.

## Features

- **Terminal UI (TUI)** built with [Bubble Tea](https://github.com/charmbracelet/bubbletea) and [Bubbles](https://github.com/charmbracelet/bubbles).
- **Headless CLI Support** — Chạy trực tiếp các lệnh mock (`minimal`, `medium`, `large`), tạo/xóa dataset, mock từng thành phần mà không cần vào TUI.
- **Quản lý Dataset linh hoạt**:
  - Tạo dataset tùy chỉnh (custom dataset) ngay trên TUI hoặc qua CLI (`mock create <tên>`).
  - Xóa dataset cũ dễ dàng trên TUI (phím `d` / `Del`) hoặc qua CLI (`mock delete <tên>`).
  - Tự động fallback về dataset mặc định an toàn khi xóa dataset đang dùng.
- **3 Cấu hình Preset chuẩn**:
  - `minimal`: 10 users, 3 artists, 10 tracks, 2 playlists (3 bài/list) — test nhanh.
  - `medium`: 30 users, 10 artists, 50 tracks, 8 playlists (5 bài/list) — test chức năng & UI.
  - `large`: 100 users, 25 artists, 150 tracks, 20 playlists (8 bài/list) — test tải & phân trang.
- **Run Flow rõ ràng & an toàn** — Các thao tác quản lý dataset cục bộ không gọi API; chỉ khi chọn **"Bắt đầu mock dữ liệu qua API"** (hoặc chạy lệnh CLI mock) thì chương trình mới gửi HTTP request tới Backend.
- **Mock through API only** — Mock hoàn toàn qua tầng REST API, không chèn SQL trực tiếp:
  - Users: đăng ký & xác thực qua `/auth/signup`, `/auth/signin`.
  - Profiles: cập nhật thông tin & upload file ảnh avatar qua `/auth/profile`.
  - Artists: tạo hồ sơ nghệ sĩ qua `/artist`.
  - Tracks: upload bài hát (multipart/form-data gồm audio MP3 + cover JPG) qua `/track`.
  - Playlists: tạo playlist qua `/playlist`, gắn bài hát tuần tự qua `/playlist/add`.
- **Automatic JSON export** — Sau mỗi bước mock, dữ liệu được tự động lưu trữ và xuất ra file `output/json/dataset_<name>.json`.

---

## Requirements

- Go 1.25+
- Backend API đang chạy (mặc định: `http://localhost:3000`).
- RustFS / MinIO S3 storage đang chạy (mặc định cổng 9000).

## Configuration

| Environment variable | Default | Description |
| --- | --- | --- |
| `MOCK_API_BASE_URL` | `http://localhost:3000` | URL gốc của Backend API. |
| `MOCK_DATA_DIR` | `data` | Thư mục lưu trữ datasets. |
| `MOCK_OUTPUT_DIR` | `output/json` | Thư mục xuất file JSON dataset. |

---

## Usage

```bash
# Biên dịch binary
cd mock
go build -o mock.exe .

# 1. Chạy giao diện TUI tương tác
go run .
# Hoặc: .\mock.exe

# 2. Chạy mock nhanh theo Preset (không cần TUI):
go run . minimal     # Preset Minimal (10 users, 10 tracks)
go run . medium      # Preset Medium (30 users, 50 tracks)
go run . large       # Preset Large (100 users, 150 tracks)

# 3. Quản lý Dataset qua CLI:
go run . dataset list          # Xem danh sách các dataset hiện có
go run . create my-custom-db   # Tạo tập dữ liệu mới
go run . delete old-db         # Xóa một tập dữ liệu cũ

# 4. Mock từng thành phần tùy chỉnh:
go run . users -n 25                 # Mock 25 users
go run . artists -n 5                # Mock 5 nghệ sĩ
go run . tracks -n 20                # Mock 20 bài hát
go run . playlists -n 5 -tracks 4    # Mock 5 playlists, mỗi list 4 bài
go run . export -dataset my-custom-db # Xuất JSON cho dataset chỉ định
```

---

## 🎮 Menu & TUI Flow

Chương trình phân định rạch ròi giữa quản lý dữ liệu cục bộ và tương tác với Backend API.

### 🏠 1. Menu chính (Main Menu)

```text
1. Quản lý dataset (chọn, tạo, xóa)    Quản lý tập dữ liệu cục bộ (chọn, tạo mới hoặc xóa)
2. Bắt đầu mock dữ liệu qua API        Mở menu sinh dữ liệu và gọi API backend (chọn Minimal, Medium, Large...)
3. Xuất JSON                          Xuất tập dữ liệu hiện tại ra file JSON
0. Thoát                              Kết thúc chương trình
```

*Các phím tắt hỗ trợ: `1` - `3`, `0`, `q`, phím mũi tên `↑` / `↓` và `Enter`.*

---

### 📂 2. Màn hình quản lý Dataset (Khi nhấn [1])

```text
Dataset hiện tại: default

Tập dữ liệu hiện có:
  ▸ default                 [complete] [ĐANG CHỌN] 2 users, 2 tracks, 1 playlists
    large                   [in-progress] 0 users, 0 tracks, 0 playlists
    medium                  [in-progress] 0 users, 0 tracks, 0 playlists
    minimal                 [complete] 2 users, 2 tracks, 1 playlists
    c. Tạo tập dữ liệu mới (tùy chỉnh tên)
    1. Preset MINIMAL (10 users, 3 artists, 10 tracks, 2 playlists)
    2. Preset MEDIUM  (30 users, 10 artists, 50 tracks, 8 playlists)
    3. Preset LARGE   (100 users, 25 artists, 150 tracks, 20 playlists)

Phím thao tác:
  • Enter       : Chọn dataset đang highlight
  • c           : Tạo dataset tùy chỉnh mới
  • d / Del     : Xóa dataset đang highlight
  • 1 - 3       : Chọn nhanh preset Minimal / Medium / Large
  • Esc / 0     : Quay lại menu chính
```

---

### ⚡ 3. Menu phụ: "Bắt đầu mock dữ liệu qua API" (Khi nhấn [2])

Menu này chứa các tùy chọn Mock Preset và Mock từng thành phần qua API:

```text
1. Mock Preset: Minimal     Full flow: 10 người dùng, 3 nghệ sĩ, 10 bài hát, 2 playlist (test nhanh)
2. Mock Preset: Medium      Full flow: 30 người dùng, 10 nghệ sĩ, 50 bài hát, 8 playlist (test chức năng & UI)
3. Mock Preset: Large       Full flow: 100 người dùng, 25 nghệ sĩ, 150 bài hát, 20 playlist (test tải & phân trang)
4. Mock người dùng          Đăng ký & đăng nhập qua /auth/signup, /auth/signin (nhập số lượng)
5. Mock hồ sơ               Cập nhật tên & upload avatar qua /auth/profile
6. Mock nghệ sĩ             Đăng ký nghệ sĩ mới qua /artist (nhập số lượng)
7. Mock bài hát             Upload file MP3 & cover qua /track (nhập số lượng)
8. Mock danh sách phát      Tạo playlist & thêm bài hát qua /playlist (nhập số lượng & tracks/list)
0. Quay lại                 Trở về menu chính
```

---

## Project layout

```text
mock/
├── main.go                     # Entry point (CLI subcommands + TUI)
├── internal/
│   ├── api/                    # Client HTTP gọi Backend API + DTOs
│   ├── export/                 # Xuất JSON datasets
│   ├── generator/              # Sinh dữ liệu mock in-memory
│   ├── mock/                   # Điều phối nghiệp vụ mock API & presets
│   ├── model/                  # Config, preset & cấu trúc model dữ liệu
│   ├── store/                  # Quản lý repository & index dataset
│   └── tui/                    # Giao diện dòng lệnh Bubble Tea TUI
├── assets/                     # Dữ liệu hạt giống (avatars, covers, songs, name lists)
├── data/                       # Dữ liệu dataset đã lưu trữ
└── output/                     # File JSON kết quả xuất ra
```
