# Music Streaming Mock Data Generator (new-mock)

Clean, organized rewrite of the mock data generator for the Music Streaming platform,
focused on **API-based mocking** with a terminal UI and **interactive Swagger / OpenAPI 3.0 documentation**.

## Features

- **Terminal UI** built with [Bubble Tea](https://github.com/charmbracelet/bubbletea) and [Bubbles](https://github.com/charmbracelet/bubbles).
- **Phím tắt nhanh** — Nhấn trực tiếp các phím số `1`, `2`, `3`, `4`, `0` trên bàn phím để kích hoạt chức năng mà không cần dùng phím mũi tên.
- **Run Flow rõ ràng & an toàn** — Các thao tác quản lý dataset và xem tài liệu API không gọi API; chỉ khi người dùng chọn **"Bắt đầu mock dữ liệu qua API"** thì chương trình mới thực hiện gửi request mock qua Backend API.
- **Interactive Swagger / OpenAPI 3.0 Documentation** — Tài liệu API đầy đủ với Swagger UI trực quan, schema DTOs, file mẫu và viewer HTML offline.
- **Mock through API only** — Mock hoàn toàn qua tầng REST API, không chèn SQL trực tiếp:
  - Users: đăng ký & xác thực qua `/auth/signup`, `/auth/signin`.
  - Profiles: cập nhật thông tin & upload file ảnh avatar qua `/auth/profile`.
  - Artists: tạo hồ sơ nghệ sĩ qua `/artist`.
  - Tracks: upload bài hát (multipart/form-data gồm audio MP3 + cover image) qua `/track`.
  - Playlists: tạo playlist qua `/playlist`, gắn bài hát tuần tự qua `/playlist/add`.
- **Automatic JSON export** — Sau mỗi bước mock, dữ liệu được tự động đồng bộ vào kho lưu trữ và xuất ra file `output/json/dataset_<name>.json`.
- **Dataset management** — Hỗ trợ quản lý nhiều dataset độc lập và các preset mẫu (`minimal`, `medium`, `large`).

---

## 📖 Swagger & OpenAPI 3.0 API Documentation

Thư mục `mock/` cung cấp đầy đủ tài liệu API chuẩn **OpenAPI 3.0** và **Swagger UI**:

### 1. Xem trực tiếp trên trình duyệt (Offline - không cần bật server)
Mở file sau trong trình duyệt web:
- [`mock/swagger.html`](./swagger.html) (hoặc `mock/docs/index.html`)

### 2. Khởi chạy Swagger Server bằng Go
```bash
cd mock

# Chạy máy chủ Swagger UI cổng 8088
go run . -swagger

# Hoặc dùng binary đã build
.\swagger-docs.exe
```
Truy cập tại:
- **Swagger UI Interactive**: [http://localhost:8088/docs/](http://localhost:8088/docs/)
- **OpenAPI 3.0 JSON Spec**: [http://localhost:8088/swagger.json](http://localhost:8088/swagger.json)
- **OpenAPI 3.0 YAML Spec**: [http://localhost:8088/swagger.yaml](http://localhost:8088/swagger.yaml)

### 3. Mở nhanh từ TUI Menu
Trong giao diện terminal, nhấn phím **`4`** (`Xem Swagger API Docs`).

---

## Requirements

- Go 1.25+
- Backend API đang chạy (mặc định: `http://localhost:3000`).

## Configuration

| Environment variable | Default | Description |
| --- | --- | --- |
| `MOCK_API_BASE_URL` | `http://localhost:3000` | URL gốc của Backend API. |
| `MOCK_DATA_DIR` | `data` | Thư mục lưu trữ datasets. |
| `MOCK_OUTPUT_DIR` | `output/json` | Thư mục xuất file JSON dataset. |

## Usage

```bash
# Biên dịch binary
go build -o new-mock.exe .
go build -o swagger-docs.exe ./cmd/swagger

# Chạy TUI mock generator
go run .
# Hoặc: .\new-mock.exe

# Chạy riêng máy chủ tài liệu Swagger UI
go run . -swagger
```

---

## 🎮 Menu & Run Flow

Chương trình phân định rạch ròi giữa quản lý dữ liệu cục bộ và tương tác với Backend API. **Chỉ khi người dùng chọn mục [2] "Bắt đầu mock dữ liệu qua API" thì các request HTTP mới được gửi đi**.

### 🏠 1. Menu chính (Main Menu)

```text
1. Chọn / tạo dataset              Quản lý tập dữ liệu cục bộ (chọn preset hoặc tạo mới)
2. Bắt đầu mock dữ liệu qua API     Mở menu sinh dữ liệu và gọi API backend
3. Xuất JSON                       Xuất tập dữ liệu hiện tại ra file JSON
4. Xem Swagger API Docs            Mở tài liệu API Swagger UI (cổng :8088)
0. Thoát                           Kết thúc chương trình
```

*Các phím tắt hỗ trợ: `1` - `4`, `0`, `q`, phím mũi tên `↑` / `↓` và `Enter`.*

---

### ⚡ 2. Menu phụ: "Bắt đầu mock dữ liệu qua API" (Khi nhấn [2])

Menu này chứa đầy đủ các chức năng mock qua API:

```text
1. Mock tất cả (Toàn bộ 5 bước)    Chạy tuần tự đầy đủ: user → profile → artist → track → playlist
2. Mock người dùng                  Đăng ký & đăng nhập qua /auth/signup, /auth/signin
3. Mock hồ sơ                       Cập nhật tên & upload avatar qua /auth/profile
4. Mock nghệ sĩ                     Đăng ký nghệ sĩ mới qua /artist
5. Mock bài hát                     Upload file MP3 & cover qua /track
6. Mock danh sách phát              Tạo playlist & thêm bài hát qua /playlist
0. Quay lại menu chính              Trở về màn hình chính
```

*Nhấn `Esc` hoặc `0` bất kỳ lúc nào để trở về menu chính an toàn.*

---

## Workflow

```text
1. Backend API đang chạy (http://localhost:3000)
        ↓
2. [Tùy chọn] Chọn hoặc tạo dataset ([1] Chọn / tạo dataset)
        ↓
3. Bắt đầu mock dữ liệu ([2] Bắt đầu mock dữ liệu qua API)
   → Chọn [1] Mock tất cả HOẶC chạy từng bước [2]..[6]
        ↓
4. Tự động xuất JSON (output/json/dataset_<name>.json)
        ↓
5. Sử dụng dataset đã mock trong Frontend / Tests / API Docs
```

## Project layout

```text
mock/
├── main.go                     # Entry point (TUI + CLI flags -swagger, -docs, -port)
├── swagger.html                # Swagger UI viewer độc lập (offline)
├── swagger.json                # Đặc tả OpenAPI 3.0 (JSON)
├── swagger.yaml                # Đặc tả OpenAPI 3.0 (YAML)
├── cmd/
│   └── swagger/
│       └── main.go             # Standalone Swagger doc server CLI
├── docs/
│   ├── docs.go                 # Go embed package cho Swagger specs & UI
│   ├── index.html              # Swagger UI web interface
│   ├── swagger.json            # Đặc tả OpenAPI 3.0 (JSON)
│   └── swagger.yaml            # Đặc tả OpenAPI 3.0 (YAML)
├── internal/
│   ├── api/                    # Client HTTP gọi Backend API + DTOs
│   ├── export/                 # Xuất JSON datasets
│   ├── generator/              # Sinh dữ liệu mock in-memory
│   ├── mock/                   # Điều phối nghiệp vụ mock API & lưu trữ
│   ├── model/                  # Config, preset & cấu trúc model dữ liệu
│   ├── store/                  # Quản lý repository lưu dataset
│   ├── swagger/                # Máy chủ HTTP phục vụ Swagger UI
│   └── tui/                    # Giao diện dòng lệnh Bubble Tea TUI
├── assets/                     # Dữ liệu hạt giống (avatars, covers, songs, name lists)
├── data/                       # Dữ liệu dataset đã lưu
└── output/                     # File JSON kết quả xuất ra
```
