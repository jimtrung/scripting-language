# Music Streaming Platform (Monorepo)

Nền tảng nghe nhạc trực tuyến full-stack theo kiến trúc monorepo, bao gồm REST API backend viết bằng **NestJS (JavaScript + Babel)** kết hợp **PostgreSQL** và **RustFS (S3-compatible)**, ứng dụng web **React 19 + TypeScript + Vite**, và công cụ sinh dữ liệu giả lập qua API **Go + Bubble Tea TUI**.

![Node.js](https://img.shields.io/badge/Node.js-Backend%20%26%20Frontend-339933?logo=node.js&logoColor=white)
![NestJS](https://img.shields.io/badge/NestJS-12.x%20(JavaScript)-E0234E?logo=nestjs&logoColor=white)
![React](https://img.shields.io/badge/React-19.2-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
![Go](https://img.shields.io/badge/Go-1.25.1-00ADD8?logo=go&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Relational%20DB-4169E1?logo=postgresql&logoColor=white)
![License](https://img.shields.io/badge/License-UNLICENSED-lightgrey)

---

## Mục lục

1. [Tổng quan](#tổng-quan)
2. [Tính năng đã triển khai](#tính-năng-đã-triển-khai)
3. [Công nghệ sử dụng](#công-nghệ-sử-dụng)
4. [Kiến trúc hệ thống](#kiến-trúc-hệ-thống)
5. [Cấu trúc thư mục](#cấu-trúc-thư-mục)
6. [Yêu cầu hệ thống](#yêu-cầu-hệ-thống)
7. [Cài đặt và thiết lập](#cài-đặt-và-thiết-lập)
8. [Biến môi trường](#biến-môi-trường)
9. [Chạy dự án](#chạy-dự-án)
10. [Tài liệu API](#tài-liệu-api)
11. [Thiết kế cơ sở dữ liệu](#thiết-kế-cơ-sở-dữ-liệu)
12. [Kiểm thử](#kiểm-thử)
13. [Triển khai](#triển-khai)
14. [Xử lý sự cố thường gặp](#xử-lý-sự-cố-thường-gặp)
15. [Đóng góp](#đóng-góp)
16. [Giấy phép](#giấy-phép)
17. [Liên hệ](#liên-hệ)

---

## Tổng quan

**Music Streaming Platform** là hệ thống nghe nhạc trực tuyến đa thành phần cho phép người dùng khám phá kho nhạc, phát âm thanh liên tục trên trình duyệt, quản lý danh sách phát, theo dõi nghệ sĩ và quản trị hệ thống.

- **Bài toán giải quyết:** Xây dựng trọn bộ luồng nghiệp vụ cho một nền tảng streaming nhạc từ lưu trữ tệp đa phương tiện (MP3, ảnh bìa, ảnh đại diện) trên object storage tương thích S3, quản lý dữ liệu quan hệ trên PostgreSQL, xác thực phiên bằng JWT (access/refresh token), đến giao diện phát nhạc đa ngôn ngữ và công cụ seed dữ liệu tự động qua REST API.
- **Mục tiêu chính:**
  - Tách biệt rõ ràng 3 thành phần độc lập trong cùng repository: `backend/`, `frontend/`, và `mock/`.
  - Cho phép phát triển và kiểm thử nhanh với hệ thống migration SQL tự động (`node-pg-migrate`), tài khoản demo tự động khởi tạo và công cụ CLI/TUI sinh dữ liệu mẫu theo preset.
- **Đối tượng sử dụng:**
  - **Người nghe (Listener):** Đăng ký/đăng nhập, tìm kiếm nhạc, phát nhạc, tạo playlist, thích bài hát, theo dõi nghệ sĩ, cập nhật hồ sơ.
  - **Nghệ sĩ (Artist):** Tài khoản nghệ sĩ gắn với hồ sơ trên hệ thống.
  - **Quản trị viên (Admin):** Theo dõi thống kê tổng quan, quản lý người dùng, phân quyền, xác minh và quản lý nghệ sĩ/bài hát.

---

## Tính năng đã triển khai

### Xác thực và Quản lý tài khoản
- Đăng ký (`/auth/signup`, `/auth/register`), đăng nhập (`/auth/signin`, `/auth/login`), đăng xuất (`/auth/logout`).
- Cấp phát và làm mới phiên làm việc bằng **JWT**: `access_token` (hết hạn sau `2h`) và `refresh_token` (hết hạn sau `168h` / 7 ngày, lưu trong bảng `refresh_tokens`, hỗ trợ thu hồi khi đăng xuất hoặc đặt lại mật khẩu).
- Tự động làm mới token trên frontend khi gặp HTTP `401` (gộp các request đồng thời qua `refreshPromise` trong `frontend/src/api/http.ts`).
- Quên mật khẩu và đặt lại mật khẩu (`/forgot-password`, `/reset-password?token=...`) với bảng `password_resets` và gửi email qua SMTP TLS (cổng `465`).
- Quản lý hồ sơ cá nhân (`GET/PUT /auth/profile`, `GET /auth/profile/:username`) bao gồm tải ảnh đại diện lên RustFS.
- Tự động khởi tạo 14 tài khoản demo (bao gồm `admin`, `artist_jane` và các tài khoản người nghe) khi backend khởi động (`AuthService.onModuleInit`).

### Kho nhạc, Phát âm thanh và Lưu trữ đa phương tiện
- Quản lý bài hát (`POST/GET/PUT/DELETE /track`, `GET /tracks`) hỗ trợ upload `multipart/form-data` gồm tệp âm thanh (`audio`) và ảnh bìa (`cover`) lên **RustFS (S3-compatible)** với cơ chế fallback đường dẫn cục bộ nếu RustFS không khả dụng.
- Endpoint phát trực tuyến `GET /stream/:trackId` chuyển hướng HTTP `302` tới `audio_url`.
- Trình phát nhạc toàn cục trên web (`PlayerBar` + chế độ toàn màn hình `ExpandedPlayer`): phát/tạm dừng, chuyển bài trước/sau, hàng đợi phát (queue), phát ngẫu nhiên (shuffle), lặp lại (`off` / `all` / `one`), tua thanh tiến trình, điều chỉnh âm lượng/tắt tiếng.
- Tích hợp **Media Session API**, phím tắt bàn phím (`Space`, `ArrowLeft`, `ArrowRight` ±5 giây) và đồng bộ trạng thái phát giữa các tab trình duyệt qua `BroadcastChannel`.
- Yêu thích bài hát (`POST/DELETE /favorites/:trackId`).

### Danh sách phát, Nghệ sĩ và Tìm kiếm
- Tạo, cập nhật, xóa danh sách phát và thêm/xóa bài hát trong playlist (`/playlist/*` và `/playlists/*`).
- Quản lý nghệ sĩ (`POST /artist`, `GET /artist` có phân trang, `GET /artist/:id`) và theo dõi/bỏ theo dõi nghệ sĩ (`POST/DELETE /artist/:id/follow`, `GET /artist/:id/follow/status`).
- Tự động tìm ảnh nghệ sĩ qua **Deezer Public API** (fallback về bộ 12 ảnh Unsplash) và lưu trữ lên RustFS; hỗ trợ script backfill ảnh nghệ sĩ hàng loạt (`npm run artists:avatars`).
- Tìm kiếm bài hát và nghệ sĩ (`GET /search?q=...`) kết hợp tìm kiếm lọc phía client và lưu lịch sử tìm kiếm gần đây trên `SearchPage`.

### Giao diện người dùng và Quản trị
- Đa ngôn ngữ **Tiếng Việt (`vi`, mặc định)** và **Tiếng Anh (`en`)** qua `i18next`, kèm chuyển đổi giao diện **Sáng / Tối (`light` / `dark`)**.
- Bố cục responsive với `Sidebar` (desktop), `MobileNav` (dưới `900px`) và `ContextMenu` toàn cục.
- Bảng điều khiển quản trị `/admin` (bảo vệ bằng `AdminProtectedRoute` trên frontend): thống kê tổng quan, quản lý người dùng (tìm kiếm, lọc, đổi vai trò/trạng thái xác minh, xóa), quản lý nghệ sĩ và bài hát.

### Công cụ sinh dữ liệu mẫu (Mock CLI / TUI)
- Chạy hoàn toàn qua REST API (không chèn SQL trực tiếp): tạo user → cập nhật profile & upload avatar → tạo artist → upload track (MP3 + cover) → tạo playlist & thêm bài hát.
- Hỗ trợ cả giao diện tương tác **Bubble Tea TUI** và các lệnh **Headless CLI** (`minimal`, `medium`, `large`, `e2e`, hoặc mock riêng từng loại dữ liệu).
- Quản lý nhiều dataset cục bộ (`create`, `list`, `delete`) và tự động xuất JSON ra `mock/output/json/`.

> **Lưu ý về các tính năng chưa hoàn thiện / đang ở dạng stub trong mã nguồn:**
> - **Tin nhắn (`MessagesModule` & `useChat.ts`):** `MessagesService` ở backend hiện lưu dữ liệu trong mảng in-memory (chưa dùng bảng `messages` trong PostgreSQL). Frontend `useChat.ts` sử dụng `@microsoft/signalr` trỏ tới `/chathub` (mặc định `VITE_BACKEND_URL=http://127.0.0.1:5213`), nhưng NestJS backend hiện chưa triển khai SignalR hub.
> - **Phân quyền backend:** Các route `/admin/*`, `POST/PUT/DELETE /track` và một số route sửa/xóa playlist chưa có NestJS `CanActivate` guard kiểm tra vai trò/quyền sở hữu ở tầng server.
> - **Google OAuth & gửi lại email xác minh:** `GET /auth/google` sinh URL OAuth, nhưng `/auth/google/callback`, `POST /auth/google` và `POST /auth/resend-verification-email` hiện đang là stub.
> - **Artist Creator & Moderation endpoints:** Các route `/artist/auth/*`, `GET/PUT /artist/profile`, `/artist/tracks/*`, `/artist/albums/*` và `/admin/moderation/*` hiện trả dữ liệu mẫu (stub). Ngoài ra `GET /artist/tracks` bị che khuất bởi `GET /artist/:id` do thứ tự khai báo route.
> - **Library Liked Songs:** Tab bài hát đã thích trên `LibraryPage` mới có khung UI (`likedSongs` hiện rỗng trên client).

---

## Công nghệ sử dụng

### Ngôn ngữ lập trình
- **JavaScript (ES2022 + Babel):** Viết toàn bộ dịch vụ backend NestJS (biên dịch runtime bằng `@babel/register` với legacy decorators).
- **TypeScript (`^5.9.3`):** Phát triển ứng dụng web frontend với `strict: true`.
- **Go (`1.25.1`):** Xây dựng công cụ CLI/TUI sinh dữ liệu mẫu (`mock/`).
- **SQL (PostgreSQL):** Định nghĩa schema và các tệp migration.

### Framework và Thư viện
- **Backend:**
  - `@nestjs/core`, `@nestjs/common`, `@nestjs/platform-express` (`^12.0.1`): Kiến trúc module, controller, service và HTTP server.
  - `@nestjs/observe` (`^0.3.0`): Theo dõi và đo lường ứng dụng NestJS.
  - `pg` (`^8.23.1`): Driver kết nối và truy vấn SQL trực tiếp tới PostgreSQL.
  - `bcryptjs` (`^3.0.3`), `jsonwebtoken` (`^9.0.3`): Băm mật khẩu và ký/xác thực JWT.
  - `multer` (qua `@nestjs/platform-express`): Xử lý `multipart/form-data` trong bộ nhớ.
  - `dotenv` (`^18.0.9`): Nạp biến môi trường cho các script quản trị.
- **Frontend:**
  - `react`, `react-dom` (`^19.2.0`), `vite` (`^7.2.4`): Xây dựng giao diện và bundler tốc độ cao.
  - `@reduxjs/toolkit` (`^2.11.2`), `react-redux` (`^9.2.0`): Quản lý trạng thái toàn cục (`player`, `ui`, `homeData`).
  - `react-router-dom` (`^7.13.0`): Điều hướng SPA và route guard.
  - `axios` (`^1.13.4`): HTTP client tích hợp interceptor tự động gắn Bearer token, refresh token và chuyển đổi `snake_case` → `camelCase`.
  - `i18next` (`^26.0.8`), `react-i18next` (`^17.0.4`), `i18next-browser-languagedetector` (`^8.2.1`): Quốc tế hóa (`vi`, `en`).
  - `@microsoft/signalr` (`^10.0.0`): Client thời gian thực dùng trong `useChat.ts` (yêu cầu cấu hình hub tương thích nếu kích hoạt).
- **Mock Generator:**
  - `bubbletea` (`v1.3.10`), `bubbles` (`v0.21.0`), `lipgloss` (`v1.1.0`): Giao diện terminal tương tác (TUI).
  - `google/uuid` (`v1.6.0`), `golang.org/x/crypto` (`v0.46.0`): Sinh UUID và hỗ trợ mã hóa.

### Cơ sở dữ liệu và Lưu trữ
- **PostgreSQL:** Lưu trữ dữ liệu quan hệ (16 bảng được quản lý qua 20 migration SQL).
- **RustFS (S3-compatible Object Storage):** Lưu trữ tệp âm thanh MP3, ảnh bìa và ảnh đại diện thông qua client AWS SigV4 viết thuần bằng `crypto` + `http` của Node.js (`backend/src/storage/rustfs.js`).

### Công cụ phát triển và Kiểm thử
- **ORM & Khởi tạo Schema:** Sequelize ORM (`backend/src/database/orm.js`, `models/index.js`), lược đồ chuẩn `backend/src/database/schema.sql`, và script khởi tạo an toàn `backend/src/database/initialize.js` (`make db-init`).
- **Testing:** `jest` (`30.4.2`) + `supertest` (`7.2.2`) cho backend; `vitest` (`^4.1.5`) + `@testing-library/react` (`^14.0.0`) + `jsdom` (`^29.1.1`) cho frontend; `go test` cho mock CLI.
- **Chất lượng mã nguồn:** `prettier` (`3.9.6`) ở backend; `eslint` (`^9.39.1`) + `typescript-eslint` (`^8.32.1`) ở frontend; `nodemon` (`3.1.14`) hot-reload backend.

---

## Kiến trúc hệ thống

Hệ thống được tổ chức theo mô hình **Client–Server kết hợp Monorepo**, gồm 3 thành phần độc lập giao tiếp qua HTTP REST API:

```mermaid
flowchart LR
    subgraph Web["Frontend (React 19 + Vite :5173)"]
        Pages["Pages & Audio Player"]
        Redux["Redux Toolkit Store (player, ui, homeData)"]
        Axios["Axios Client (JWT + Refresh + camelCase)"]
        Pages --> Redux
        Pages --> Axios
    end

    subgraph MockTool["Mock CLI / TUI (Go)"]
        TUI["Bubble Tea TUI & Headless CLI"]
        Gen["Generator & Store"]
        TUI --> Gen
    end

    subgraph API["Backend (NestJS JavaScript :3000)"]
        Express["Express + Cookie Parser + Multer"]
        Modules["Modules: Auth, Users, Track, Playlist, Artist, Admin, Messages, Search"]
        Pool["PostgreSQL Pool (pg)"]
        S3Client["RustFS SigV4 Client"]
        Mailer["TLS SMTP Mailer"]
        Express --> Modules
        Modules --> Pool
        Modules --> S3Client
        Modules --> Mailer
    end

    subgraph Infra["External Services"]
        PG[("PostgreSQL :5432")]
        RustFS[("RustFS S3 Storage :9000")]
        SMTP["SMTP Server :465"]
        Deezer["Deezer Public API"]
    end

    Axios -->|"HTTP REST + Bearer/Cookie"| Express
    Gen -->|"HTTP REST Seeding"| Express
    Pool --> PG
    S3Client --> RustFS
    Mailer --> SMTP
    Modules --> Deezer
    Pages -.->|"Audio & Images"| RustFS
```

### Các mẫu thiết kế và đặc điểm kiến trúc chính
- **Kiến trúc mô-đun (NestJS Modular Architecture):** Backend chia thành 8 module nghiệp vụ (`AuthModule`, `UsersModule`, `TrackModule`, `PlaylistModule`, `ArtistModule`, `AdminModule`, `MessagesModule`, `SearchModule`) kết nối qua `AppModule`.
- **Truy vấn SQL tham số hóa trực tiếp:** Không dùng ORM; toàn bộ truy vấn thực thi qua `backend/src/database/pool.js` (`query`, `withTransaction`, `isUuid`).
- **S3 Client không phụ thuộc bên ngoài:** `backend/src/storage/rustfs.js` tự triển khai ký **AWS Signature Version 4** bằng thư viện chuẩn của Node.js để upload trực tiếp lên RustFS và kiểm tra trạng thái qua `/minio/health/live`.
- **Quản lý trạng thái tập trung ở Frontend:** Redux Toolkit quản lý 3 lát cắt (`player`, `ui`, `homeData`), kết hợp `useCatalogue` để nạp dữ liệu khởi tạo và fallback về `dashboardFallback.ts` khi cơ sở dữ liệu trống hoặc API lỗi.
- **Chuẩn hóa dữ liệu tự động:** Interceptor trong `frontend/src/api/http.ts` tự động chuyển khóa JSON `snake_case` từ backend sang `camelCase` cho toàn bộ ứng dụng React.

---

## Cấu trúc thư mục

```text
final_project/
├── Makefile                    # Lệnh quản trị migration & tạo DB (ủy quyền sang backend)
├── README.md                   # Tài liệu tổng quan dự án (tệp này)
├── TODO.md                     # Danh sách kiểm tra tích hợp RustFS, Mock và NestJS
├── backend/                    # Dịch vụ REST API (NestJS JavaScript + Babel)
│   ├── index.js                # Entry point: nạp .env, @babel/register, khởi chạy src/main.js
│   ├── Makefile                # Lệnh khởi tạo CSDL & sao lưu (db-create, db-init, backup-db, backup-rustfs)
│   ├── package.json            # Dependencies và npm scripts
│   ├── .env.example            # Mẫu cấu hình biến môi trường backend
│   ├── jest.config.js          # Cấu hình Jest unit/integration tests
│   ├── scripts/                # Tiện ích CLI (create-db, backup-postgres, restore-backup, backup-rustfs, restore-rustfs)
│   ├── src/
│   │   ├── main.js             # Bootstrap NestJS, CORS, HttpOnly cookies, CSRF, rate limiting, multer
│   │   ├── app.module.js       # Đăng ký ObserveModule, BackupController và các feature modules
│   │   ├── database/           # Sequelize ORM (orm.js, models/), schema.sql & initialize.js
│   │   ├── storage/            # Client RustFS (AWS SigV4)
│   │   ├── auth/               # Đăng ký, đăng nhập, JWT, reset mật khẩu, mailer
│   │   ├── users/              # Endpoint hồ sơ người dùng (/users/profile)
│   │   ├── track/              # CRUD bài hát, stream (/stream/:id), favorites
│   │   ├── playlist/           # CRUD playlist & quản lý bài hát trong playlist
│   │   ├── artist/             # CRUD nghệ sĩ, follow, tìm/upload ảnh nghệ sĩ (Deezer)
│   │   ├── admin/              # Thống kê, quản lý users/artists/tracks
│   │   ├── messages/           # API tin nhắn (hiện dùng bộ nhớ in-memory)
│   │   └── search/             # Tìm kiếm bài hát & nghệ sĩ
│   └── test/                   # Cấu hình và bộ test E2E (Supertest)
├── frontend/                   # Ứng dụng web (React 19 + TypeScript + Vite)
│   ├── index.html              # HTML gốc
│   ├── package.json            # Dependencies và npm scripts
│   ├── vite.config.ts          # Cấu hình Vite, alias @ và Vitest (jsdom)
│   ├── tsconfig.json           # Cấu hình TypeScript (strict mode)
│   ├── eslint.config.js        # Cấu hình ESLint 9
│   └── src/
│       ├── api/                # Axios client (http.ts) và các module gọi API
│       ├── components/         # Layout, Player (PlayerBar, ExpandedPlayer), Shared, Icons
│       ├── constants/          # Hằng số môi trường (env.ts)
│       ├── data/               # Dữ liệu dự phòng khi API trống/lỗi (dashboardFallback.ts)
│       ├── hooks/              # Custom hooks (useAuth, useAudioPlayer, useCatalogue, useChat, ...)
│       ├── i18n/               # Cấu hình i18next và từ điển vi.json, en.json
│       ├── pages/              # Admin, Auth, Home, Library, Messages, Playlist, Profile, Search, Settings
│       ├── routes/             # AppRoutes.tsx, ProtectedRoute, AdminProtectedRoute
│       ├── store/              # Redux Toolkit store và slices (player, ui, homeData)
│       ├── types/              # Định nghĩa kiểu TypeScript (DTOs, models)
│       └── utils/              # Xử lý token, cookie, URL MinIO/RustFS, đồng bộ tab
└── mock/                       # Công cụ sinh dữ liệu mẫu (Go + Bubble Tea TUI)
    ├── main.go                 # Entry point hỗ trợ cả TUI và Headless CLI
    ├── go.mod / go.sum         # Khai báo module Go 1.25.1
    ├── assets/                 # Tài nguyên hạt giống (avatars, covers, songs, danh sách tên)
    └── internal/               # api, export, generator, mock, model, store, tui
```

---

## Yêu cầu hệ thống

| Công cụ / Dịch vụ | Phiên bản tối thiểu | Mục đích |
| :--- | :--- | :--- |
| **Node.js** | `>= 18` (khuyến nghị `>= 20.12` để hỗ trợ `process.loadEnvFile` trong `backend/index.js`) | Chạy Backend NestJS và build/chạy Frontend Vite |
| **npm** | Đi kèm Node.js | Cài đặt gói và chạy scripts |
| **PostgreSQL** | `>= 14` (cần extension `pgcrypto`) | Cơ sở dữ liệu chính cho Backend |
| **RustFS / MinIO** | Bất kỳ phiên bản tương thích S3 | Lưu trữ tệp âm thanh MP3, ảnh bìa và ảnh đại diện (tùy chọn khi chỉ test cơ bản; backend có fallback đường dẫn cục bộ) |
| **Go** | `1.25.1` (theo `mock/go.mod`) | Tùy chọn — chỉ cần khi build/chạy công cụ `mock/` |
| **GNU Make** | Tùy chọn | Tiện chạy nhanh các lệnh migration ở `Makefile` |

---

## Cài đặt và thiết lập

### 1. Clone repository

```bash
git clone https://github.com/jimtrung/scripting-language.git
cd scripting-language
```

*(Nếu làm việc trong thư mục dự án cục bộ đã có sẵn, chuyển thẳng vào thư mục gốc chứa `backend/`, `frontend/`, `mock/`.)*

### 2. Cài đặt dependencies

```bash
# Cài đặt thư viện Backend
cd backend
npm install

# Cài đặt thư viện Frontend
cd ../frontend
npm install
```

*(Với `mock/`, Go sẽ tự tải module theo `mock/go.mod` khi chạy `go run .` hoặc `go build`.)*

### 3. Cấu hình biến môi trường

Sao chép tệp mẫu cho Backend và cập nhật thông tin kết nối phù hợp với máy cục bộ:

```bash
# Từ thư mục gốc dự án
cp backend/.env.example backend/.env
```

Tạo tệp `frontend/.env` (nếu cần ghi đè giá trị mặc định `localhost:3000` và `9000`):

```env
VITE_IP_ADDRESS=localhost
VITE_BACKEND_PORT=3000
VITE_MINIO_PORT=9000
```

### 4. Khởi tạo PostgreSQL và chạy Migration

Đảm bảo dịch vụ PostgreSQL đang chạy và `DATABASE_URL` cùng các biến `DB_*` trong `backend/.env` đã chính xác:

```bash
# Tạo database nếu chưa tồn tại
make db-create
# Hoặc: npm --prefix backend run db:create

# Kiểm tra trạng thái schema (không thay đổi dữ liệu)
make db-check

# Khởi tạo schema chuẩn (backend/src/database/schema.sql) cho CSDL mới
make db-init
# Hoặc: npm --prefix backend run db:init

# Sao lưu mã hóa PostgreSQL & RustFS (xem chi tiết tại BACKUP_AND_RECOVERY.md)
make backup-db
make backup-rustfs
```

### 5. Khởi chạy RustFS / S3 Object Storage (Khuyến nghị)

Backend kết nối tới RustFS mặc định tại `http://127.0.0.1:9000`. Hãy đảm bảo:
1. Dịch vụ RustFS (hoặc MinIO tương thích S3) đang chạy trên cổng `9000`.
2. Bucket trùng khớp với `RUSTFS_BUCKET` trong `backend/.env` đã được tạo và có quyền đọc public (hoặc phù hợp với frontend `VITE_MINIO_PORT`).
3. Kiểm tra kết nối sau khi chạy backend qua `GET http://localhost:3000/health` (trường `services.rustfs` trả `"connected"`).

*(Lưu ý: Repository hiện chưa có tệp `docker-compose.yml` cho RustFS; cần khởi chạy dịch vụ RustFS/MinIO độc lập và xác nhận cấu hình bucket.)*

---

## Biến môi trường

### Backend (`backend/.env`)

Tham khảo mẫu tại [`backend/.env.example`](backend/.env.example).

| Biến | Mô tả | Bắt buộc | Ví dụ |
| :--- | :--- | :---: | :--- |
| `PORT` | Cổng lắng nghe HTTP của NestJS backend | Không (mặc định `3000`) | `3000` |
| `APP_BASE_URL` | URL gốc dùng cho callback Google OAuth và fallback link reset mật khẩu | Không (mặc định `http://localhost:3000`) | `http://localhost:3000` |
| `FRONTEND_URL` | URL gốc của Frontend dùng để tạo đường dẫn đặt lại mật khẩu gửi qua email | Không (fallback `APP_BASE_URL` / `http://localhost:5173`) | `http://localhost:5173` |
| `DATABASE_URL` | Chuỗi kết nối PostgreSQL (bắt buộc cho `node-pg-migrate` và `force-migration.js`) | Có (khi chạy migration) | `postgres://postgres:<password>@localhost:5432/music_streaming` |
| `DB_HOST` | Máy chủ PostgreSQL (dùng khi không đặt `DATABASE_URL` và bởi `db:create`) | Không (mặc định `localhost`) | `localhost` |
| `DB_PORT` | Cổng PostgreSQL | Không (mặc định `5432`) | `5432` |
| `DB_NAME` | Tên cơ sở dữ liệu PostgreSQL | Không (mặc định `scripting-language`) | `local-music-streaming` |
| `DB_USERNAME` | Tên đăng nhập PostgreSQL | Không (mặc định `postgres`) | `postgres` |
| `DB_PASSWORD` | Mật khẩu PostgreSQL | Tùy cấu hình DB | `<your-db-password>` |
| `JWT_SECRET` | Khóa bí mật dùng để ký và xác thực JWT (`access_token` & `refresh_token`) | Khuyến nghị bắt buộc | `<your-strong-jwt-secret>` |
| `RUSTFS_ENDPOINT` / `STORAGE_ENDPOINT` | Địa chỉ endpoint RustFS / S3 | Không (mặc định `http://127.0.0.1:9000`) | `http://127.0.0.1:9000` |
| `RUSTFS_ACCESS_KEY` / `STORAGE_ACCESS_KEY` | Access key xác thực AWS SigV4 với RustFS | Khuyến nghị bắt buộc | `<your-rustfs-access-key>` |
| `RUSTFS_SECRET_KEY` / `STORAGE_SECRET_KEY` | Secret key xác thực AWS SigV4 với RustFS | Khuyến nghị bắt buộc | `<your-rustfs-secret-key>` |
| `RUSTFS_BUCKET` / `STORAGE_BUCKET` | Tên bucket lưu trữ audio, cover, avatar | Không (mặc định `scripting-language`; `.env.example`: `musicstream`) | `musicstream` |
| `EMAIL_HOST` / `SMTP_HOST` | Máy chủ SMTP gửi email đặt lại mật khẩu | Không (mặc định `smtp.gmail.com`) | `smtp.gmail.com` |
| `EMAIL_PORT` / `SMTP_PORT` | Cổng SMTP (lưu ý: `mailer.js` hiện cố định TLS cổng `465`) | Không | `465` |
| `EMAIL_USERNAME` / `SMTP_USERNAME` | Tài khoản đăng nhập SMTP | Chỉ cần khi gửi email thật | `<your-email@example.com>` |
| `EMAIL_PASSWORD` / `SMTP_PASSWORD` | Mật khẩu / App Password SMTP | Chỉ cần khi gửi email thật | `<your-smtp-app-password>` |
| `EMAIL_FROM` / `SMTP_FROM` | Địa chỉ người gửi hiển thị trong email | Không | `<noreply@example.com>` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_WEB_CLIENT_ID` | Client ID cho URL Google OAuth (`GET /auth/google`) | Không | `<your-google-client-id>` |
| `GOOGLE_REDIRECT_URL` | Callback URL cho Google OAuth | Không (mặc định `${APP_BASE_URL}/auth/google/callback`) | `http://localhost:3000/auth/google/callback` |
| `OBSERVE_APP_KEY` | App key cho `@nestjs/observe` | Không | `<your-observe-app-key>` |
| `OBSERVE_APP_SECRET` | App secret cho `@nestjs/observe` | Không | `<your-observe-app-secret>` |
| `VNPAY_TMN_CODE` / `VNPAY_HASH_SECRET` / `VNPAY_URL` / `VNPAY_RETURN_URL` | Cấu hình cổng thanh toán VNPay QR (v2.1.0, HMAC-SHA512) | Khi bật thanh toán VNPay | `https://sandbox.vnpayment.vn/paymentv2/vpcpay.html` |
| `MOMO_PARTNER_CODE` / `MOMO_ACCESS_KEY` / `MOMO_SECRET_KEY` | Thông tin merchant MoMo v2 API (xem [`PAYMENT_INTEGRATION.md`](PAYMENT_INTEGRATION.md)) | Khi bật thanh toán MoMo | `<your-momo-credentials>` |
| `MOMO_ENDPOINT` / `MOMO_REDIRECT_URL` / `MOMO_IPN_URL` | Endpoint MoMo, URL redirect sau thanh toán và URL nhận IPN callback | Khi bật thanh toán MoMo | `https://test-payment.momo.vn/v2/gateway/api/create` |
| `VIETQR_BANK_BIN` / `VIETQR_BANK_NAME` / `VIETQR_ACCOUNT_NO` / `VIETQR_ACCOUNT_NAME` | Thông tin tài khoản ngân hàng tạo mã VietQR | Khi bật thanh toán VietQR | `970422` / `MB Bank` |
| `BANK_WEBHOOK_SECRET` | Khóa bí mật HMAC-SHA256 xác thực webhook chuyển khoản ngân hàng | Khuyến nghị bắt buộc cho VietQR webhook | `<strong-random-secret>` |

> **Hệ thống Premium & Thanh toán:** Chạy `npm --prefix backend run migrate:up` để áp dụng migration `0020` và `0021_simplify_single_premium_plan.sql` (gói duy nhất **Premium** với 2 chu kỳ **Monthly** & **Yearly** có cùng bộ quyền lợi, bảo toàn dữ liệu thanh toán cũ). Xem chi tiết tại [`PREMIUM_SYSTEM.md`](PREMIUM_SYSTEM.md) và [`PAYMENT_INTEGRATION.md`](PAYMENT_INTEGRATION.md).

*(Lưu ý: Các biến `ALLOWED_HOSTS`, `JWT_EXPIRES_IN`, `GOOGLE_CLIENT_SECRET`, `RUSTFS_USE_SSL`, `RUSTFS_URL`, `STORAGE_USE_SSL` có mặt trong `backend/.env.example` nhưng hiện chưa được đọc trực tiếp trong mã nguồn `backend/src/`.)*

### Frontend (`frontend/.env`)

| Biến | Mô tả | Bắt buộc | Ví dụ |
| :--- | :--- | :---: | :--- |
| `VITE_IP_ADDRESS` | Địa chỉ host của Backend API và RustFS/MinIO | Không (mặc định `localhost` / `127.0.0.1`) | `localhost` |
| `VITE_BACKEND_PORT` | Cổng của Backend API | Không (mặc định `3000`) | `3000` |
| `VITE_MINIO_PORT` | Cổng của RustFS/MinIO để dựng URL media (`http://<host>:<port>/musicstream`) | Không (mặc định `9000`) | `9000` |
| `VITE_BACKEND_URL` | Base URL dùng cho kết nối SignalR `/chathub` trong `useChat.ts` | Không (mặc định `http://127.0.0.1:5213`) | `http://localhost:3000` |

### Mock CLI (`mock/`)

| Biến | Mô tả | Bắt buộc | Ví dụ |
| :--- | :--- | :---: | :--- |
| `MOCK_API_BASE_URL` | URL gốc của Backend API dùng để seed dữ liệu | Không (mặc định `http://localhost:3000`) | `http://localhost:3000` |
| `MOCK_DATA_DIR` | Thư mục lưu trữ cục bộ các dataset | Không (mặc định `data`) | `data` |
| `MOCK_OUTPUT_DIR` | Thư mục xuất tệp JSON sau khi mock | Không (mặc định `output/json`) | `output/json` |

---

## Chạy dự án

### Chế độ phát triển (Development)

Mở 2 terminal riêng biệt (đảm bảo PostgreSQL và RustFS đã chạy trước):

**1. Khởi chạy Backend API (cổng `3000`, tự động reload với `nodemon`):**

```bash
cd backend
npm run start:dev
```

- Health check: `http://localhost:3000/health`

**2. Khởi chạy Frontend Web App (cổng `5173`, Vite HMR):**

```bash
cd frontend
npm run dev
```

- Truy cập trình duyệt tại: `http://localhost:5173`

**3. (Tùy chọn) Seed dữ liệu mẫu bằng Mock CLI/TUI:**

```bash
cd mock

# Mở giao diện tương tác TUI
go run .

# Hoặc chạy nhanh theo preset không cần TUI
go run . minimal   # 10 users, 3 artists, 10 tracks, 2 playlists
go run . medium    # 30 users, 10 artists, 50 tracks, 8 playlists
go run . large     # 100 users, 25 artists, 150 tracks, 20 playlists
```

### Chế độ Production (cục bộ)

```bash
# Backend
cd backend
npm start

# Frontend (kiểm tra TypeScript, build ra frontend/dist/ và xem trước)
cd frontend
npm run build
npm run preview
```

### Các lệnh tiện ích khác

| Thành phần | Lệnh | Mô tả |
| :--- | :--- | :--- |
| **Root (`Makefile`)** | `make help` | Xem danh sách lệnh migration |
| **Root (`Makefile`)** | `make db-create` / `make up-all` / `make down` / `make status` | Tạo DB, chạy toàn bộ migration, rollback 1 bước, xem trạng thái |
| **Backend** | `npm run artists:avatars` | Tải và backfill ảnh đại diện cho nghệ sĩ từ Deezer/Unsplash lên RustFS (`--force`, `--limit=N`) |
| **Backend** | `npm run images:migrate` | Chuyển đổi ảnh cũ sang các biến thể WebP tối ưu hóa (`--dry-run`, `--entity=...`, `--limit=N`); xem [`docs/IMAGE_OPTIMIZATION.md`](docs/IMAGE_OPTIMIZATION.md) & [`docs/IMAGE_MIGRATION.md`](docs/IMAGE_MIGRATION.md) |
| **Backend** | `npm run format` | Định dạng mã nguồn bằng Prettier |
| **Frontend** | `npm run lint` / `npm run type-check` | Kiểm tra ESLint và kiểu TypeScript |
| **Mock** | `go run . export -dataset <name>` | Xuất dataset cục bộ ra tệp JSON |

---

## Tài liệu API

- **Base URL mặc định:** `http://localhost:3000`
- **Cơ chế xác thực:** JWT gửi qua header `Authorization: Bearer <access_token>` hoặc cookie `access_token` (một số controller như `playlist`, `artist`, `messages` hiện chỉ đọc header `Authorization: Bearer`).
- **Định dạng lỗi:** NestJS chuẩn HTTP Exception trả JSON `{ "statusCode": <4xx|5xx>, "message": "...", "error": "..." }`.

### 1. Hệ thống (`AppController`)

| Phương thức | Đường dẫn | Xác thực | Mô tả |
| :--- | :--- | :---: | :--- |
| `GET` | `/` | Không | Kiểm tra máy chủ (`"Hello World!"`) |
| `GET` | `/health` | Không | Trả trạng thái dịch vụ và kết nối RustFS (`connected` / `disconnected`) |

### 2. Xác thực và Hồ sơ (`AuthController`, `UsersController`)

| Phương thức | Đường dẫn | Xác thực | Payload / Tham số chính |
| :--- | :--- | :---: | :--- |
| `POST` | `/auth/signup` (alias `/auth/register`) | Không | Body: `{ username, email, password }` → `201 { access_token, refresh_token, user }` |
| `POST` | `/auth/signin` (alias `/auth/login`) | Không | Body: `{ username, password }` → `200 { access_token, refresh_token, user }` |
| `POST` | `/auth/logout` | Tùy chọn | Cookie `refresh_token` hoặc Body `{ refresh_token }` → thu hồi token & xóa cookie |
| `GET` / `POST` | `/auth/refresh` | Refresh token | Cấp mới `access_token` (`2h`) và cập nhật cookie |
| `POST` | `/auth/forgot-password` | Không | Body: `{ email }` → tạo token reset `1h`, gửi email SMTP nếu đã cấu hình |
| `POST` | `/auth/reset-password` | Không | Body: `{ token, password }` (tối thiểu 6 ký tự) → đổi mật khẩu & thu hồi mọi refresh token |
| `GET` | `/auth/me` | Có | Thông tin tài khoản hiện tại (ẩn mật khẩu) |
| `GET` | `/auth/profile` | Có | Hồ sơ cá nhân (`users` + `profiles`) |
| `GET` | `/auth/profile/:username` | Không | Hồ sơ công khai theo `username` |
| `PUT` | `/auth/profile` | Có | JSON `{ name?, avatar? }` hoặc `multipart/form-data` với file `avatar` |
| `GET` / `PUT` | `/users/profile` | Có | Ủy quyền tới `AuthService` (JSON) |
| `GET` / `POST` | `/auth/google`, `/auth/google/callback`, `/auth/resend-verification-email` | Không | Đang ở dạng stub / một phần |

**Ví dụ đăng nhập (`POST /auth/signin`):**

```json
// Request
{
  "username": "admin",
  "password": "<password>"
}

// Response (200 OK)
{
  "access_token": "<jwt-access-token>",
  "refresh_token": "<jwt-refresh-token>",
  "user": {
    "id": "uuid",
    "username": "admin",
    "email": "admin@musicstreaming.local",
    "role": "admin"
  }
}
```

### 3. Bài hát, Stream và Yêu thích (`TrackController`, `TracksController`, `StreamController`, `FavoritesController`)

| Phương thức | Đường dẫn | Xác thực | Payload / Tham số chính |
| :--- | :--- | :---: | :--- |
| `GET` | `/track` (alias `/tracks`) | Không | Danh sách toàn bộ bài hát kèm tên nghệ sĩ |
| `GET` | `/track/:id` (alias `/tracks/:id`) | Không | Chi tiết bài hát theo UUID |
| `POST` | `/track` | Chưa bắt buộc guard | `multipart/form-data` hoặc JSON: `artist_id`, `title`, `album_id?`, `track_number?`, `duration?`, file `audio`, file `cover` |
| `PUT` | `/track/:id` | Chưa bắt buộc guard | Body: `{ title?, track_number?, duration? }` |
| `DELETE` | `/track/:id` | Chưa bắt buộc guard | Xóa bài hát theo UUID |
| `GET` | `/stream/:trackId` | Không | Chuyển hướng `302` tới `audio_url` |
| `POST` / `DELETE` | `/favorites/:trackId` | Có | Thêm / bỏ thích bài hát trong `user_likes_tracks` |

### 4. Danh sách phát (`PlaylistController` `/playlist`, `PlaylistsController` `/playlists`)

| Phương thức | Đường dẫn | Xác thực | Payload / Tham số chính |
| :--- | :--- | :---: | :--- |
| `GET` | `/playlist/all` hoặc `/playlists` | Không | Danh sách tất cả playlist kèm mảng `tracks` |
| `GET` | `/playlist/:id` | Không | Chi tiết playlist kèm danh sách bài hát theo thứ tự `position` |
| `POST` | `/playlist` | Có (Bearer) | Body: `{ name, is_public? }` |
| `PATCH` / `DELETE` | `/playlist/:id` | Chưa bắt buộc guard | Cập nhật `{ name?, is_public? }` hoặc xóa playlist |
| `POST` | `/playlist/add` | Chưa bắt buộc guard | Body: `{ playlist_id, track_id, position? }` |
| `POST` | `/playlist/:id/tracks` | Chưa bắt buộc guard | Body: `{ track_id }` |
| `DELETE` | `/playlist/:id/tracks/:trackId` | Chưa bắt buộc guard | Xóa bài hát khỏi playlist |

*(Toàn bộ route đơn lẻ ngoại trừ `/playlist/all` đều có alias tương ứng dưới tiền tố `/playlists`.)*

### 5. Nghệ sĩ, Tìm kiếm, Quản trị và Tin nhắn

| Nhóm | Phương thức | Đường dẫn | Mô tả |
| :--- | :--- | :--- | :--- |
| **Artist** | `GET` | `/artist?page=1&pageSize=20` | Danh sách nghệ sĩ có phân trang (tối đa `100`) |
| **Artist** | `POST` | `/artist` | Tạo nghệ sĩ mới `{ name }`, tự động lấy ảnh đại diện |
| **Artist** | `GET` | `/artist/:id` | Thông tin nghệ sĩ theo UUID |
| **Artist** | `POST` / `DELETE` / `GET` | `/artist/:id/follow`, `/artist/:id/follow/status` | Theo dõi, bỏ theo dõi (cần Bearer) và kiểm tra trạng thái theo dõi |
| **Search** | `GET` | `/search?q=<keyword>` | Tìm bài hát (SQL `ILIKE`) và nghệ sĩ; trả `{ query, tracks, artists, albums: [] }` |
| **Admin** | `GET` | `/admin/stats` (alias `/admin/analytics/overview`), `/admin/catalog` | Thống kê số lượng users, artists, tracks từ DB (doanh thu/tăng trưởng hiện là giá trị mẫu) |
| **Admin** | `GET` / `PUT` / `PATCH` / `DELETE` | `/admin/users`, `/admin/users/:id`, `/admin/users/:id/role`, `/admin/users/:id/status` | Liệt kê, cập nhật vai trò/`is_verified` và xóa người dùng |
| **Admin** | `GET` / `DELETE` | `/admin/artists`, `/admin/artists/:id`, `/admin/tracks/:id` | Liệt kê nghệ sĩ (kèm số follower), xóa nghệ sĩ / bài hát |
| **Messages** | `GET` / `POST` | `/messages/conversations`, `/messages/:otherUserId` | Đọc và gửi tin nhắn (hiện lưu in-memory) |

---

## Thiết kế cơ sở dữ liệu

Hệ thống sử dụng **PostgreSQL** với extension `pgcrypto` (`gen_random_uuid()`) và 3 kiểu enum:
- `role_type`: `listener`, `artist`, `admin`, `moderator`
- `provider_type`: `local`, `google`
- `subscription_status`: `active`, `expired`, `cancelled`

### Sơ đồ thực thể liên kết (ER Diagram)

```mermaid
erDiagram
    users ||--o| profiles : has
    users ||--o{ refresh_tokens : owns
    users ||--o{ password_resets : requests
    users ||--o{ artists : linked_to
    users ||--o{ playlists : owns
    users ||--o{ user_likes_tracks : likes
    users ||--o{ user_follow_artists : follows
    users ||--o| playback_progress : tracks
    users ||--o{ subscriptions : subscribes
    users ||--o{ listening_events : generates
    users ||--o{ messages : sends_receives

    artists ||--o{ albums : releases
    artists ||--o{ tracks : performs
    artists ||--o{ user_follow_artists : followed_by

    albums ||--o{ tracks : contains

    tracks ||--o{ playlist_tracks : included_in
    tracks ||--o{ user_likes_tracks : liked_by
    tracks ||--o{ listening_events : played_in
    tracks ||--o| track_stats : aggregated_in

    playlists ||--o{ playlist_tracks : contains
```

### Danh sách các bảng (trong `backend/src/database/schema.sql`)

- **Nhóm người dùng & xác thực:** `users`, `profiles`, `refresh_tokens`, `password_resets`, `subscriptions`.
- **Nhóm nội dung âm nhạc:** `artists`, `albums`, `tracks`, `playlists`, `playlist_tracks`.
- **Nhóm tương tác & phân tích:** `user_likes_tracks`, `user_follow_artists`, `playback_progress`, `listening_events`, `track_stats`, `messages`.

*(Lưu ý: Các bảng `playback_progress`, `subscriptions`, `listening_events`, `track_stats`, `messages` đã được tạo qua migration nhưng chưa được truy vấn trong các service hiện tại; bảng `albums` mới được đếm trong `/admin/catalog`. Có hai tệp migration dùng chung tiền tố `0019_`: `0019_add_user_id_to_artists.sql` và `0019_create_password_resets.sql`.)*

### Lệnh quản lý Migration

```bash
make db-create          # Tạo database nếu chưa có
make status             # Kiểm tra các migration chưa áp dụng (--dry-run)
make up-all             # Áp dụng tất cả migration
make up                 # Áp dụng 1 bước migration
make down               # Rollback 1 bước migration
make down-all           # Rollback toàn bộ về trạng thái ban đầu
make new name=ten_mig   # Tạo tệp SQL migration mới
```

---

## Kiểm thử

### Backend (Jest + Supertest)

```bash
cd backend

# Chạy toàn bộ unit & integration tests (src/**/*.spec.js)
# Lưu ý: auth.integration.spec.js kết nối tới PostgreSQL thật theo backend/.env
npm test

# Chạy kèm báo cáo độ phủ (coverage/)
npm run test:cov

# Chạy kiểm thử E2E (test/app.e2e-spec.js)
npm run test:e2e
```

Các bộ test hiện có: `app.controller.spec.js`, `artist-image.spec.js`, `auth.service.spec.js`, `auth.integration.spec.js`, và `test/app.e2e-spec.js`.

### Frontend (Vitest + React Testing Library)

```bash
cd frontend

# Chạy toàn bộ test 1 lần
# Lưu ý: src/api/auth.api.test.ts gọi HTTP thật tới http://localhost:3000/auth/signin
npm run test:run

# Chạy chế độ watch
npm test
```

Các bộ test hiện có: `playerSlice.test.ts`, `PlayerBar.test.tsx`, `auth.api.test.ts`.

### Mock CLI (Go Test)

```bash
cd mock
go test ./...
```

Các bộ test hiện có: `internal/api/client_test.go`, `internal/mock/service_test.go`, `internal/model/config_test.go`, `internal/store/repository_test.go`.

---

## Triển khai

Repository hiện **chưa cấu hình** `Dockerfile`, `docker-compose.yml` hay pipeline CI/CD (`.github/workflows`). Quy trình build và chạy sản phẩm thủ công đã xác minh từ mã nguồn:

1. **Chuẩn bị hạ tầng:** Cài đặt và cấu hình **PostgreSQL** và **RustFS/MinIO**, cấu hình đầy đủ biến môi trường production (`JWT_SECRET`, `DATABASE_URL`, `RUSTFS_*`, `FRONTEND_URL`, `EMAIL_*`).
2. **Chạy Migration:**
   ```bash
   npm --prefix backend run migrate:up-all
   ```
3. **Khởi chạy Backend:**
   ```bash
   cd backend
   npm ci --omit=dev
   npm start
   ```
   *(Lưu ý: `backend/package.json` có script `npm run deploy` gọi `nest deploy`, cần cấu hình nhà cung cấp triển khai tương ứng nếu sử dụng.)*
4. **Build Frontend tĩnh:**
   ```bash
   cd frontend
   npm ci
   npm run build
   ```
   Phục vụ thư mục `frontend/dist/` bằng máy chủ tĩnh (Nginx, Caddy, Cloudflare Pages, v.v.) với cấu hình SPA fallback về `index.html`.

---

## Xử lý sự cố thường gặp

| Vấn đề | Nguyên nhân thường gặp | Cách khắc phục |
| :--- | :--- | :--- |
| `node-pg-migrate` báo lỗi thiếu kết nối | Chưa thiết lập `DATABASE_URL` trong `backend/.env` hoặc chưa tạo DB | Chạy `make db-create` và đảm bảo `DATABASE_URL` trong `backend/.env` đúng thông tin PostgreSQL |
| Upload nhạc / ảnh bìa không lưu lên S3 | RustFS chưa chạy tại `RUSTFS_ENDPOINT` (`http://127.0.0.1:9000`) hoặc sai bucket (`scripting-language` vs `musicstream`) | Kiểm tra `GET http://localhost:3000/health` xem `services.rustfs`, đồng bộ tên bucket giữa `backend/.env` và `frontend/src/constants/env.ts` |
| Frontend không hiển thị ảnh hoặc không phát được nhạc | `VITE_IP_ADDRESS` / `VITE_MINIO_PORT` không khớp hoặc bucket RustFS chưa mở quyền đọc / CORS | Kiểm tra `frontend/.env` và bật chính sách đọc công khai + CORS cho `http://localhost:5173` trên bucket RustFS |
| `auth.api.test.ts` hoặc `auth.integration.spec.js` bị lỗi | Hai tệp test này là integration test gọi trực tiếp backend `localhost:3000` / PostgreSQL | Khởi chạy PostgreSQL và `backend` (`npm run start:dev`) trước khi chạy test |
| Quên mật khẩu không gửi được email | Chưa cấu hình `EMAIL_USERNAME` / `EMAIL_PASSWORD`, hoặc SMTP server không mở cổng TLS `465` | Cấu hình App Password cho SMTP TLS cổng `465`; khi phát triển cục bộ, endpoint `/auth/forgot-password` vẫn trả `resetToken` và `resetUrl` trong JSON response |
| Trang Tin nhắn (`/messages`) không kết nối thời gian thực | `useChat.ts` kết nối SignalR `/chathub` mặc định tới cổng `5213`, trong khi NestJS backend chưa có SignalR hub | Cần triển khai WebSocket/SignalR tương thích ở backend hoặc chỉ sử dụng các endpoint REST `/messages/*` (in-memory) |

---

## Đóng góp

1. Fork repository này về tài khoản GitHub của bạn.
2. Tạo nhánh tính năng mới từ `master`:
   ```bash
   git checkout -b feat/ten-tinh-nang
   ```
3. Tuân thủ quy ước mã nguồn hiện có (`npm run format` ở `backend/`, `npm run lint` và `npm run type-check` ở `frontend/`).
4. Chạy các bộ kiểm thử liên quan trước khi commit.
5. Tạo Pull Request mô tả rõ thay đổi và cách kiểm chứng.

---

## Giấy phép

Repository hiện **chưa có tệp `LICENSE`**. Tệp `backend/package.json` khai báo `"license": "UNLICENSED"` và `"private": true`. Vui lòng xác nhận với chủ sở hữu repository trước khi phân phối lại hoặc sử dụng cho mục đích thương mại.

---

## Liên hệ

- **Repository GitHub:** [https://github.com/jimtrung/scripting-language](https://github.com/jimtrung/scripting-language)
- **Tài liệu chi tiết từng module:**
  - [`backend/README.md`](backend/README.md)
  - [`frontend/README.md`](frontend/README.md) | [`frontend/README.vi.md`](frontend/README.vi.md)
  - [`mock/README.md`](mock/README.md)


---

## Real-Time Messaging System

Resonance includes a private, real-time direct messaging system connecting listeners and artists with built-in music sharing (tracks, playlists, and artist profiles).

### Database Schema & Migrations

Messages and conversations are persisted in PostgreSQL (`conversations`, `conversation_participants`, `messages`) via pure Sequelize ORM models in `backend/src/database/models/index.js`:

- Automatic idempotent schema verification runs on backend startup (`ensureMessagingSchema()`).
- Manual migration command:
  ```bash
  cd backend && npm run db:migrate:messaging
  ```

### REST API Endpoints (`/api/*`, proxied via `/backend/api/*`)

All endpoints require a valid authenticated JWT (`access_token` HttpOnly cookie or `Authorization: Bearer <token>`). Cookie-authenticated mutations require the `X-CSRF-Token` double-submit header.

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/conversations` | List user's conversations (`?search=<username>`) with unread counts and presence |
| `POST` | `/api/conversations` | Start or retrieve existing 1:1 conversation (`targetUserId`, `username`, or `artistId`) |
| `GET` | `/api/conversations/:id` | Get a single conversation (membership verified) |
| `DELETE` | `/api/conversations/:id` | Hide/delete conversation from the caller's inbox |
| `GET` | `/api/conversations/:id/messages` | Cursor-paginated message history (`?cursor=&limit=30`) |
| `POST` | `/api/conversations/:id/messages` | Send a `TEXT`, `TRACK`, `PLAYLIST`, or `ARTIST` message |
| `PATCH` | `/api/messages/:id` | Edit own message content |
| `DELETE` | `/api/messages/:id?scope=self\|everyone` | Delete message for self or for everyone (sender only) |
| `POST` | `/api/messages/:id/read` | Mark message and prior messages as read |
| `POST` | `/api/conversations/:id/read` | Mark conversation as read |
| `POST` | `/api/conversations/:id/pin` | Toggle or set pinned status |
| `POST` | `/api/conversations/:id/mute` | Toggle or set muted status |
| `POST` | `/api/conversations/:id/unread` | Mark conversation as unread |
| `GET` | `/api/users/:id/messaging-status` | Check online status, last seen, and existing conversation ID |
| `GET` | `/api/messaging/users/search?q=` | Search listeners and artists to start a new chat |

### WebSocket Events (Socket.IO)

- **Endpoint**: `/socket.io` (proxied behind Nginx/Cloudflare at `/backend/socket.io/` and `/socket.io/` with `Upgrade` / `Connection: upgrade` headers).
- **Scaling**: Automatically attaches `@socket.io/redis-adapter` using the configured Redis instance when available, falling back to the in-memory adapter in single-instance / test environments.
- **Client → Server**: `conversation:join`, `conversation:leave`, `message:send`, `message:edit`, `message:delete`, `typing:start`, `typing:stop`, `message:read`, `presence:heartbeat`.
- **Server → Client**: `message:new`, `message:updated`, `message:deleted`, `conversation:updated`, `conversation:state`, `typing:update`, `read:update`, `presence:update`, `notification:message`.

### Messaging Security Controls

- **Authentication**: Every REST request and Socket.IO handshake verifies the JWT access token; unauthenticated sockets are disconnected before joining any room.
- **Sender Integrity**: `sender_id` is always derived from the verified JWT session — client-supplied sender IDs are ignored.
- **Authorization & Anti-Enumeration**: Every conversation/message read or mutation checks `conversation_participants` membership. Unauthorized and non-existent conversation UUIDs return identical `403` responses to prevent conversation enumeration.
- **Content Sanitization & Size Limits**: Message text is sanitized against `<script>`/HTML injection and control characters, and capped at 2,000 characters (Socket.IO payload limit: 100 KB).
- **Rate Limiting**: Dedicated per-user rate limiters guard both REST (`POST /api/conversations*`, configurable via `RATE_LIMIT_MESSAGING_MAX`) and WebSocket (`message:send`, configurable via `RATE_LIMIT_MSG_WS_MAX`) traffic.
- **Scoped Presence & Privacy**: Online/offline broadcasts are emitted only to peers who share an existing conversation, and sensitive user fields (email, password hash, tokens) are never included in REST or WebSocket messaging payloads.
