# Resonance API-Driven Mock Data & Application Simulation Tool

A standalone Go TUI client that generates realistic mock datasets and simulates real user workflows **exclusively through the existing NestJS Resonance backend HTTP APIs** — with zero direct database access and zero duplicate business logic.

---

## Architecture

```text
Bubble Tea TUI (internal/ui)
        │
        ▼
API Orchestration Engine (internal/engine)
  ├── Dataset Manifest Manager (internal/dataset)     -> datasets/{small,medium,large,custom}/
  ├── Modular Action Handlers (internal/engine/actions)
  ├── Controlled Concurrency Pool (internal/worker)
  ├── Live Progress Tracker (internal/progress)
  ├── Session History Store (internal/session)        -> sessions/<id>/session.json
  └── Automatic Sanitized Exporter (internal/exporter)-> exports/<YYYY-MM-DD>-<id>/
        │
        ▼
Reusable HTTP Client (internal/apiclient — net/http, retry w/ backoff, 429 handling, multipart)
        │  HTTP/JSON + multipart/form-data
        ▼
Existing NestJS Backend (http://localhost:3000) — Single Source of Truth
```

---

## Backend API Integration Inventory

| Operation | Backend Endpoint | Method | Auth |
|---|---|---|---|
| Backend health check | `/health` | `GET` | Public |
| Register user (+ profile row) | `/auth/signup` | `POST` | Public |
| Sign in user / admin | `/auth/signin` | `POST` | Public |
| Refresh access token | `/auth/refresh` | `POST` | Refresh token |
| Fetch current profile | `/auth/me` | `GET` | User Bearer |
| Update profile & avatar upload | `/auth/profile` | `PUT` (multipart) | User Bearer |
| Submit artist application | `/artist/applications` | `POST` (multipart) | Listener Bearer |
| Approve artist application | `/admin/artist-applications/:id/review` | `POST` | Admin Bearer |
| Create artist directly | `/artist` | `POST` | Admin Bearer |
| Update artist profile | `/artist/profile` | `PUT` | Artist/Admin Bearer |
| List artists | `/artist?page=&pageSize=` | `GET` | Public |
| Follow artist | `/artist/:id/follow` | `POST` | User Bearer |
| Upload track (.mp3 + cover) | `/track` | `POST` (multipart) | Artist/Admin Bearer |
| Update track metadata/artist | `/track/:id` | `PUT` | Artist/Admin Bearer |
| Record listening / playback event | `/track/:id/playback-event` | `POST` | User Bearer |
| Add favorite track | `/favorites/:trackId` | `POST` | User Bearer |
| Create public/private playlist | `/playlist` | `POST` | User Bearer |
| Add track to playlist | `/playlist/:id/tracks` | `POST` | Owner Bearer |
| Update playlist visibility/name | `/playlist/:id` | `PATCH` | Owner Bearer |
| List subscription plans | `/api/subscriptions/plans` | `GET` | Public |
| Initiate Premium checkout | `/api/subscriptions/checkout` | `POST` (Idempotency-Key) | User Bearer |
| Complete mock payment (reconcile) | `/api/admin/payments/:id/reconcile` | `POST` | Admin Bearer |
| Verify active Premium status | `/api/subscriptions/me` | `GET` | User Bearer |
| Admin users & stats | `/admin/users`, `/admin/stats` | `GET` | Admin Bearer |

### Missing Backend Endpoints Identified
- **Albums API (`POST /albums`, `GET /albums`)**: While PostgreSQL has an `albums` table and `PUT /track/:id` accepts `album_id`, the NestJS backend does not currently expose an album creation/listing controller. Per architectural rules, the mock tool does **not** bypass the API to write albums directly to PostgreSQL.

---

## Configuration

Copy `.env.example` to `.env`:

```env
MOCK_API_BASE_URL=http://localhost:3000
MOCK_API_TIMEOUT=30s
MOCK_MAX_CONCURRENCY=6
MOCK_RETRY_ATTEMPTS=3
MOCK_ENV=development
MOCK_ADMIN_USERNAME=admin
MOCK_ADMIN_PASSWORD=your_admin_password
```

> **Note:** For smooth mock user signup without email OTP blocks, ensure `SKIP_EMAIL_VERIFICATION=true` and `DISABLE_RATE_LIMIT=true` are set in `backend/.env` during local development.

---

## Running

```bash
# Run the standalone TUI
go run ./cmd/mock
# or
go run .

# Run all tests
go test -v ./...
```

---

## Automatic Sanitized JSON Exports

Every finalized session automatically exports to `exports/<YYYY-MM-DD>-<session-id>/`:
- `session.json`, `users.json`, `artists.json`, `tracks.json`, `albums.json`, `playlists.json`, `actions.json`, `failures.json`, `summary.json`.
- **Passwords, access tokens, refresh tokens, and payment credentials are never exported.**
