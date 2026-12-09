# TODO — RustFS, Mock, NestJS Migration & Project Verification

Created: 2026-11-05
Last updated: 2026-12-09
Root: `D:\Projects\javascript\scripting-language\final_project`

Current codebase state:
- **RustFS S3 client:** Implemented as a zero-dependency AWS SigV4 HTTP client in `backend/src/storage/rustfs.js` (`isRustFSAvailable`, `uploadToRustFS`, `getRustFSPublicUrl`), wired into `track.controller.js`, `auth.controller.js`, `artist-image.js`, and `GET /health`.
- **Auth & Password Reset:** JWT access (`2h`) + refresh (`168h`) with DB revocation (`refresh_tokens`), password reset flow (`password_resets`, `backend/src/auth/mailer.js`, `frontend/src/pages/Auth/ResetPasswordPage.tsx`), and cookie + `localStorage` sync in `frontend/src/api/http.ts`.
- **Mock tool:** `mock/` — Go `1.25.1` + Bubble Tea TUI + Headless CLI (`minimal`, `medium`, `large`, `e2e`). Swagger (`mock/cmd/swagger`, `mock/docs/`, `mock/swagger.*`) has been removed.
- **Docs & Repo hygiene:** Root Vietnamese `README.md` created; `.gitignore` updated across root, `backend/`, `frontend/`, `mock/` and runtime mock artifacts untracked.

---

## 1. RustFS connected — upload images, MP3s, videos

Goal: persist media on RustFS (S3-compatible) object storage with validation and reliable playback.

### 1.1 RustFS server & config
- [x] `RUSTFS_*` and `STORAGE_*` env var aliases wired in `backend/src/storage/rustfs.js`
- [ ] Align default bucket name between `backend/src/storage/rustfs.js` (`scripting-language`) and `backend/.env.example` / `frontend/src/constants/env.ts` (`musicstream`)
- [ ] RustFS instance verified live (`GET http://localhost:3000/health` → `services.rustfs: "connected"`)
- [ ] Bucket exists, is writable, and CORS allows frontend (`http://localhost:5173`) GET/PUT
- [ ] Add `docker-compose.yml` (or documented container setup) for PostgreSQL + RustFS

### 1.2 NestJS storage integration (`backend/src/storage/rustfs.js`)
- [x] Implemented S3-compatible upload client (`uploadToRustFS`, `isRustFSAvailable`, `getStorageBaseUrl`, `getRustFSPublicUrl`) using Node `crypto` + `http` (AWS SigV4)
- [x] Object key naming uses UUIDs instead of raw `originalname`: `audio/tracks/<id>.<ext>`, `images/covers/<id>.<ext>`, `images/avatars/<id>.<ext>`
- [x] Persisted RustFS URLs stored in `tracks.audio_url`, `tracks.cover_url`, `profiles.avatar_url`, `artists.avatar_url`
- [ ] Add `delete`, `exists`, and presigned URL (`getSignedUrl`) helpers for private buckets & cleanup
- [ ] Support HTTPS (`RUSTFS_USE_SSL` / `STORAGE_USE_SSL`) — `rustfs.js` currently uses Node `http` only
- [ ] Validate required storage env vars at startup with clear warnings/errors

### 1.3 Image uploads (covers + avatars)
- [x] `POST /track` — cover image uploaded to RustFS (`images/covers/<id>.<ext>`)
- [x] `PUT /auth/profile` — avatar uploaded to RustFS (`images/avatars/<userId>.<ext>`)
- [x] Artist avatars auto-resolved via Deezer/fallback and uploaded to RustFS (`artist-image.js` + `npm run artists:avatars`)
- [ ] Validate MIME types (`image/jpeg`, `image/png`, `image/webp`) and reject invalid files with `400`
- [ ] Enforce file size limit (e.g. 10 MB) with clear error responses
- [ ] Decide on old avatar/cover deletion or orphan-cleanup strategy

### 1.4 MP3 uploads (track audio)
- [x] `POST /track` — audio MP3 uploaded to RustFS (`audio/tracks/<id>.<ext>`)
- [x] `GET /stream/:trackId` redirects (`302`) to `track.audio_url`
- [ ] Validate audio MIME types (`audio/mpeg`, `audio/mp3`) and reject invalid files with `400`
- [ ] Enforce size limit (e.g. 100 MB) and verify HTTP Range requests for `<audio>` seeking
- [ ] Verify end-to-end playback in frontend player after upload

### 1.5 Video uploads
- [ ] Confirm whether video uploads are in scope for this release (no video fields exist in `tracks` or controllers)
- [ ] If in scope: add migration, upload handler, and frontend player support; otherwise record decision here

### 1.6 End-to-end storage verification
- [ ] `curl -F "audio=@test.mp3" -F "cover=@test.jpg" -F "artist_id=<uuid>" POST http://localhost:3000/track` returns RustFS URLs
- [ ] `curl -H "Authorization: Bearer <token>" -F "avatar=@test.png" PUT http://localhost:3000/auth/profile` returns RustFS avatar URL
- [ ] Frontend renders cover/avatar and plays MP3 from RustFS after page reload

---

## 2. Make sure `mock/` works

Location: `mock/` (Go `1.25.1` + Bubble Tea TUI + Headless CLI, API-based only).

### 2.1 Prerequisites & build
- [x] Go `1.25.1` module (`mock/go.mod`) and unit tests (`internal/api`, `internal/mock`, `internal/model`, `internal/store`)
- [x] Runtime directories (`mock/data/`, `mock/output/`, `mock/mock_logs/`) ignored in Git
- [ ] Verify `cd mock && go test ./...` and `go build -o mock.exe .` pass cleanly
- [ ] Verify TUI launches (`go run .`) and Main Menu (`1` datasets, `2` start API mock, `3` export JSON, `0` exit) works without panic

### 2.2 API seeding & presets verification (against live Backend + PostgreSQL + RustFS)
- [ ] `go run . minimal` succeeds end-to-end (`POST /auth/signup`, `/auth/signin`, `PUT /auth/profile`, `POST /artist`, `POST /track`, `POST /playlist`, `POST /playlist/add`)
- [ ] `medium` and `large` presets complete without errors and export `output/json/dataset_<name>.json`
- [ ] Frontend (`http://localhost:5173`) displays seeded artists, tracks, and playlists with working audio/images

---

## 3. NestJS Backend Parity, Security & Incomplete Features

### 3.1 Completed core modules
- [x] **Auth (core):** signup, signin, logout, refresh token rotation/revocation, forgot-password, reset-password, TLS SMTP mailer, profile get/update (`backend/src/auth/`)
- [x] **Migrations:** 20 SQL migrations (`0001`–`0019`) + `Makefile` helpers (`db-create`, `status`, `up-all`, `down`)
- [x] **Frontend Auth & i18n:** `/signin`, `/signup`, `/forgot-password`, `/reset-password`, cookie+localStorage token sync, auto-refresh interceptor, `vi`/`en` locales

### 3.2 Security & RBAC gaps
- [ ] Implement real NestJS `CanActivate` auth & role guards (`JwtAuthGuard`, `RolesGuard`)
- [ ] Protect all `/admin/*` endpoints with `admin` role guard (currently unauthenticated)
- [ ] Enforce auth/ownership checks on `POST/PUT/DELETE /track`, `PATCH/DELETE /playlist/:id`, and playlist track mutations
- [ ] Unify `extractUserId` across `playlist`, `artist`, and `messages` controllers to support both `Authorization: Bearer` and `access_token` cookie
- [ ] Avoid returning raw `resetToken` / `resetUrl` in `POST /auth/forgot-password` HTTP response in production mode

### 3.3 Stubbed / incomplete endpoints & modules
- [ ] **Google OAuth:** Implement real token exchange/verification in `GET /auth/google/callback` and `POST /auth/google` (currently creates/logs in hardcoded user)
- [ ] **Email Verification:** Wire `POST /auth/resend-verification-email` to actual mailer and read `EMAIL_PORT` / `SMTP_PORT` in `backend/src/auth/mailer.js` (currently hardcoded port `465`)
- [ ] **Messages & Real-time Chat:** Persist `MessagesService` to PostgreSQL `messages` table (currently in-memory) and align `frontend/src/hooks/useChat.ts` (currently SignalR `/chathub` on legacy port `5213` reading `localStorage.getItem('token')`)
- [ ] **Artist Creator Endpoints:** Replace stubs in `ArtistController` (`/artist/profile`, `/artist/tracks/*`, `/artist/albums/*`) with real DB + RustFS logic, and fix route order so `GET /artist/tracks` is not shadowed by `GET /artist/:id`
- [ ] **Admin Analytics & Moderation:** Replace hardcoded revenue/growth in `GET /admin/stats` and stubbed `/admin/moderation/*` endpoints
- [ ] **Search & Albums:** Populate `albums` in `GET /search` and query artists via SQL `ILIKE` instead of in-memory filtering of first 50 artists
- [ ] **Library Liked Songs:** Wire `frontend/src/pages/Library/LibraryPage.tsx` `Liked Songs` tab to real backend favorites data
- [ ] **Unused DB Tables:** Wire or document plan for `albums`, `playback_progress`, `subscriptions`, `listening_events`, `track_stats`
- [ ] **Migration numbering:** Resolve duplicate `0019_` prefix (`0019_add_user_id_to_artists.sql` vs `0019_create_password_resets.sql`) if needed for fresh tooling

### 3.4 Tests & documentation
- [x] Root Vietnamese `README.md` written and verified against source code
- [ ] Update `backend/README.md` and `frontend/README.md` to match current NestJS/PostgreSQL/RustFS/auth implementation
- [ ] Run full verification suite:
  - `cd backend && npm test && npm run test:e2e`
  - `cd frontend && npm run test:run && npm run type-check && npm run lint && npm run build`
  - `cd mock && go test ./...`

---

## Sign-off
- [ ] §1 RustFS complete — images & MP3s validated, uploaded, and playable end-to-end
- [ ] §2 `mock/` complete — presets & TUI seed live backend + RustFS and display in frontend
- [ ] §3 Backend security, stubbed modules & full test suites green
