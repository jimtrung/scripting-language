# TODO — RustFS, Mock, NestJS Migration Verification

Created: 2026-11-05
Root: `D:\Projects\javascript\scripting-language\final_project`

Notes on current locations (before this file is checked off):
- `TODO.md` (this file): project root — `D:\Projects\javascript\scripting-language\final_project\TODO.md`
- **RustFS config (env only, no upload code yet):** `backend/.env.example:47-62` (`RUSTFS_*` + `STORAGE_*` aliases)
- **Current fake upload logic:** `backend/src/main.js:17-29` (multer memory storage), `backend/src/track/track.controller.js:32-39` (builds `/audio/<name>`, `/covers/<name>`), `backend/src/auth/auth.controller.js:210-217` (builds `/avatars/<name>`)
- **Mock tool:** `mock/` — entry `mock/main.go`, client `mock/internal/api/`, TUI `mock/internal/tui/`, docs `mock/README.md`, Swagger `mock/swagger.html` / `mock/docs/`
- **NestJS backend (ASP.NET port):** `backend/src/` — `auth/`, `users/`, `track/`, `playlist/`, `artist/`, `admin/`, `messages/`, `search/` + `app.module.js`, wired in `backend/src/app.module.js`
- **Original ASP.NET source:** no `**/*.cs` files found in this repo — keep the ASP.NET repo path handy for parity checks below

---

## 1. RustFS connected — upload images, MP3s, videos

Goal: replace fake local paths (`/audio/...`, `/covers/...`, `/avatars/...`) with real RustFS (S3-compatible) object storage.

### 1.1 RustFS server & config
- [ ] RustFS instance reachable: `RUSTFS_ENDPOINT=http://127.0.0.1:9000` (`backend/.env.example:50`)
- [ ] Bucket exists and is writable: `RUSTFS_BUCKET=musicstream` (create if missing)
- [ ] Credentials verified: `RUSTFS_ACCESS_KEY` / `RUSTFS_SECRET_KEY` in `backend/.env` (not committed)
- [ ] `STORAGE_*` aliases match `RUSTFS_*` (or remove duplication and standardize on one set)
- [ ] Public URL serving works: `RUSTFS_URL=http://127.0.0.1:9000` returns uploaded objects; presigned URLs if bucket is private
- [ ] CORS allows frontend (`localhost:5173`) GET/PUT through RustFS
- [ ] Document docker/compose command for RustFS in `backend/README.md` or root `README.md`

### 1.2 NestJS storage integration (new code — add `backend/src/storage/` module)
Current state: **not implemented** — `grep rustfs|S3|PutObject|presign|bucket` in `backend/src` finds nothing. `backend/src/main.js:18` only buffers files in memory via multer; controllers construct URLs without storing bytes anywhere.
- [ ] Add S3-compatible client dependency (e.g. `@aws-sdk/client-s3`) to `backend/package.json`
- [ ] Create `StorageModule` / `StorageService` in `backend/src/storage/` — `upload(buffer, key, contentType)`, `getSignedUrl`, `delete`, `exists`
- [ ] Register `StorageModule` in `backend/src/app.module.js`
- [ ] Wire env vars via a config helper (validate required vars at startup, fail fast with clear message)
- [ ] Object key naming convention: `covers/<uuid>.<ext>`, `audio/<uuid>.<ext>`, `avatars/<uuid>.<ext>`, `videos/<uuid>.<ext>` (no raw `originalname` to avoid collisions/path traversal)
- [ ] Return persisted URL from RustFS (public or presigned) — update `audio_url`, `cover_url`, `avatar_url` in DB, not `/audio/<originalname>`

### 1.3 Image uploads (covers + avatars)
- [ ] `POST /track` — cover image → RustFS, `cover_url` persisted, playable in frontend `frontend/src/` (check track card rendering)
- [ ] `PUT /auth/profile` — avatar → RustFS (`backend/src/auth/auth.controller.js:204-217`), `avatar_url` persisted, shown in profile UI
- [ ] Accept `image/jpeg`, `image/png`, `image/webp` only; reject others with 400
- [ ] Size limit enforced (e.g. 10 MB); error message surfaced to frontend
- [ ] Old avatar/cover deleted or orphan-cleanup job decided

### 1.4 MP3 uploads (track audio)
- [ ] `POST /track` — audio MP3 → RustFS (`backend/src/track/track.controller.js:32-39`), `audio_url` persisted
- [ ] Verify playback end-to-end: upload → play in frontend player → stream controller (`backend/src/track/stream.controller.js:24-25`) redirects to RustFS URL correctly
- [ ] Accept `audio/mpeg` (and `audio/mp3`) only; reject others with 400
- [ ] Size limit enforced (e.g. 100 MB); mention range-request support for <audio> seeking
- [ ] Duration / metadata extraction verified (or confirm manual duration field is intentional)

### 1.5 Video uploads
- [ ] Confirm if videos are in scope for this release — no video fields exist in `track/` controllers/services today
- [ ] If in scope: add field/endpoint (e.g. `video_url` on track or separate `videos/` bucket prefix), `POST` handler, frontend player, migration (`backend/migrations/`)
- [ ] If out of scope: record decision here with date + owner

### 1.6 Verification script
- [ ] `curl -F "audio=@test.mp3" -F "cover=@test.jpg" POST $API/track` → returns RustFS URLs (not `/audio/...`)
- [ ] `curl -F "avatar=@test.png" PUT $API/auth/profile` → returns RustFS avatar URL
- [ ] Object visible in RustFS console / `mc ls` / presigned GET returns 200
- [ ] Frontend can display cover, play MP3, and show new avatar after reload

---

## 2. Make sure `mock/` works

Location: `mock/` (Go + Bubble Tea TUI, API-based only — no direct SQL)

### 2.1 Prerequisites
- [ ] Go 1.25+ installed (`mock/go.mod`)
- [ ] Backend running: `cd backend && npm run start:dev` → `http://localhost:3000`
- [ ] DB migrated: `make status` then `make up-all` (see `Makefile:20-24`)
- [ ] RustFS up (for track/avatar uploads during mocking) — see §1

### 2.2 Build & launch
- [ ] Build: `cd mock && go build -o new-mock.exe .` succeeds
- [ ] Swagger server: `make mock-docs` → Swagger UI at `http://localhost:8088/docs/`, spec at `http://localhost:8088/swagger.json`
- [ ] TUI: `make mock-run` (or `go run .`) launches without panic

### 2.3 TUI flows (keys from `mock/README.md:85-113`)
- [ ] Main menu: `1` select/create dataset, `2` start API mocking, `3` export JSON, `4` Swagger docs, `0` exit
- [ ] API mock menu (`2` →): `1` mock-all (user→profile→artist→track→playlist), `2` users, `3` profiles, `4` artists, `5` tracks, `6` playlists, `0` back
- [ ] `Esc` / `0` returns to main menu safely at any step

### 2.4 API mock steps — verify against NestJS endpoints
Endpoints used (from `mock/README.md:12-17`):
- [ ] Users: `POST /auth/signup`, `POST /auth/signin` — check `mock/internal/api/` client matches `backend/src/auth/auth.controller.js`
- [ ] Profiles: `PUT /auth/profile` with avatar file — depends on RustFS §1.3
- [ ] Artists: `POST /artist` — check against `backend/src/artist/artist.controller.js`
- [ ] Tracks: `POST /track` multipart (MP3 + cover) — depends on RustFS §1.3–1.4, check `backend/src/track/track.controller.js`
- [ ] Playlists: `POST /playlist`, `POST /playlist/add` — check `backend/src/playlist/playlist.controller.js` (note both `playlists.controller.js` + `playlist.controller.js` exist — confirm which is registered in `playlist.module.js`)

### 2.5 Export & datasets
- [ ] After mock-all, `output/json/dataset_<name>.json` is produced (`mock/output/`)
- [ ] Dataset presets work: `minimal`, `medium`, `large`
- [ ] Seeded accounts from root `README.md:126-138` can log in (`admin`, `artist_jane`, `aretha`, etc.)
- [ ] Frontend (`npm run dev`, `http://localhost:5173`) shows mocked users/tracks/playlists, images/MP3s play via RustFS URLs

---

## 3. All logic integrated from ASP.NET backend → NestJS works

Location: NestJS modules under `backend/src/` (registered in `backend/src/app.module.js:24-31`). No ASP.NET `.cs` sources in this repo — run this section against the original ASP.NET repo.

### 3.1 Module-by-module parity checklist
For each module: compare every controller action in ASP.NET against `backend/src/<module>/`, plus service rules, validation, and error codes.
- [ ] **Auth** — `backend/src/auth/`: signup, signin, JWT, Google OAuth (`auth.controller.js:124`), profile get/update
- [ ] **Users** — `backend/src/users/`: profile get/update (delegates to `authService` — verify no ASP.NET `UsersController` action is missing)
- [ ] **Track** — `backend/src/track/`: CRUD, `stream.controller.js` (redirect to `audio_url`), `favorites.controller.js`
- [ ] **Playlist** — `backend/src/playlist/`: CRUD, add/remove track, favorites; note duplicate controllers `playlist.controller.js` + `playlists.controller.js` — dedupe or confirm intended
- [ ] **Artist** — `backend/src/artist/`: profile, `tracks/upload`, artist CRUD
- [ ] **Admin** — `backend/src/admin/`: moderation actions, user management
- [ ] **Messages** — `backend/src/messages/`: chat/send/receive
- [ ] **Search** — `backend/src/search/`: query endpoints match ASP.NET filters/pagination

### 3.2 Cross-cutting behavior
- [ ] Route names, HTTP verbs, and URL casing match ASP.NET (frontend `frontend/src/` axios callers + `camilizeKeys` interceptor depend on this)
- [ ] Request/response JSON field naming (camelCase vs PascalCase) matches; frontend `Axios` interceptor handles remainder
- [ ] JWT claims, expiry (`JWT_EXPIRES_IN`), and guard behavior (`backend/src/auth/jwt-auth.guard.js`) match ASP.NET
- [ ] Validation rules and status codes (400/401/403/404/409) match ASP.NET exactly
- [ ] DB schema parity: every ASP.NET entity/column has a migration in `backend/migrations/`; run `make status` → all `up` clean
- [ ] CORS + multipart handling (`backend/src/main.js:10-29`) matches ASP.NET upload pipeline, except RustFS replaces local disk (see §1)
- [ ] Email/SMTP + Google OAuth env vars (`backend/.env.example:24-45`) wired and tested (outbound mail, callback flow)

### 3.3 Tests & verification
- [ ] Backend: `cd backend && npm test` (Jest) — all suites pass
- [ ] Backend E2E: `npm run test:e2e` — covers auth → track upload → playlist flow
- [ ] Frontend: `cd frontend && npm run test:run` (46 tests per root `README.md:161`), `npm run type-check`, `npm run build` — 0 errors
- [ ] Manual smoke (frontend `http://localhost:5173`): login (`admin`/`adminpassword`), browse catalog, play track, create playlist, admin dashboard redirect
- [ ] Swagger docs in `mock/docs/` / `mock/swagger.json` updated to match final NestJS routes (run `cd mock && go run . -swagger` to verify)
- [ ] Observe: traces/errors visible in NestJS Observe dashboard per `backend/AGENTS.md` (`ObserveModule` in `backend/src/app.module.js:19-23`)

---

## Sign-off
- [ ] §1 RustFS complete — images, MP3s (, videos if in scope) upload + play end-to-end
- [ ] §2 `mock/` complete — TUI mock-all → export → frontend shows seeded data
- [ ] §3 ASP.NET → NestJS parity complete — all modules + tests green, docs updated
