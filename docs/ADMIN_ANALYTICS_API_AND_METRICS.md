# Admin Music Analytics & Content Management — API & Metric Definitions

## 1. Metric Definitions & Calculation Rules

All dashboard metrics are calculated directly from PostgreSQL records (`users`, `tracks`, `albums`, `artists`, `playlists`, `playlist_tracks`, `user_likes_tracks`, `user_follow_artists`, `listening_events`, `track_stats`, `database_backups`, `admin_audit_logs`). No synthetic or hardcoded data is used.

| Metric | Definition | Source & Rule |
|---|---|---|
| **Qualified Stream** | A playback event with accumulated listening duration `>= 30s` (or `>= 50%` of track duration for tracks shorter than 60s, minimum `5s`). | `listening_events.is_qualified_stream = TRUE`, deduplicated by `dedupe_key = "{sessionId}:{trackId}:{playIndex}"`. |
| **Unique Listener** | Distinct authenticated user (`user_id IS NOT NULL`) with at least one listening event in the selected date range. | `COUNT(DISTINCT user_id)` on `listening_events`. Anonymous plays are recorded with `user_id = NULL` and counted toward streams/duration without inflating authenticated listener counts. |
| **Listening Duration** | Actual accumulated playback time in seconds (excluding pauses and seek jumps), not simply track length. | `SUM(listening_events.listen_duration)`. |
| **Completion Rate** | Percentage of playback events reaching `>= 80%` of track duration or firing `complete`. | `(completed_events / total_events) * 100`. |
| **Skip Rate** | Percentage of playback events ending early (`event_type = 'skip'`) with `< 30s` and `< 30%` of track duration. | `(skipped_events / total_events) * 100`. |
| **DAU / WAU / MAU** | Distinct authenticated listeners active in the last 1 day, 7 days, and 30 days. | `listening_events.listened_at` rolling windows. |
| **Period Change (%)** | `((current - previous) / previous) * 100` compared against the immediately preceding window of equal duration. | `computeDelta(current, previous)`. |
| **Storage Usage** | Sum of tracked audio file sizes (`tracks.file_size_bytes`) plus database backup archive sizes (`database_backups.size_bytes`). | Tracks uploaded prior to `file_size_bytes` tracking default to `0` until backfilled. |

### Limitations & Historical Data Notes
- Legacy rows inserted into `listening_events` prior to the playback telemetry upgrade default to `is_qualified_stream = TRUE`, `completed = FALSE`, `skipped = FALSE`, `playlist_id = NULL`.
- Private playlists owned by other users are masked (`[Private Playlist]`) with track lists hidden in admin analytics to respect private playlist visibility rules.

---

## 2. Playback Telemetry Endpoint

### `POST /track/:id/playback-event`
Records deduplicated playback telemetry from the web player (`useAudioPlayer.ts`). Works for both authenticated and anonymous sessions.

**Body:**
```json
{
  "session_id": "uuid-or-session-key",
  "play_index": 1,
  "playlist_id": "optional-uuid",
  "event_type": "stream_qualified | progress | complete | skip",
  "listen_duration": 42,
  "playback_position": 45,
  "track_duration": 210
}
```

---

## 3. Admin Analytics & Content Management Endpoints

All endpoints require a valid admin session (`role === 'admin'`, verified against PostgreSQL via `requireRole`). Playlist moderation (`PATCH /admin/playlists/:id`) also allows `moderator`.

### Common Query Parameters
- `range`: `today | 7d | 30d | 90d | 12m | custom` (default: `30d`)
- `startDate`, `endDate`: ISO 8601 dates (required when `range=custom`, max span 2 years)
- `granularity`: `day | week | month` (optional; auto-selected from range)
- `page` (>= 1), `limit` (1–100)

### Endpoints
- `GET /admin/analytics/overview` — 10 platform KPIs with previous-period deltas & metric definitions.
- `GET /admin/analytics/streams` — Time-series streams, listening duration, registrations, active users, track uploads, playlist creations, and 7×24 UTC activity heatmap.
- `GET /admin/analytics/listeners` — DAU, WAU, MAU, stickiness %, new registrations, returning listeners, average listening time & sessions per user, most active users, and 8-week retention cohorts.
- `GET /admin/analytics/genres` — Top genres by qualified streams, track count, unique listeners, and duration.
- `GET /admin/tracks` — Server-side paginated, searchable, filterable (`status`, `genre`, `artistId`, `albumId`), sortable track analytics + performance leaderboards.
- `GET /admin/tracks/:id/analytics` — Track metadata, stream/listener history, duration distribution, likes over time, public playlists, and recent listening activity.
- `PATCH /admin/tracks/:id` — Update track metadata (`title`, `genre`, `status`, `is_premium_only`), audited to `admin_audit_logs`.
- `GET /admin/playlists` — Paginated playlist analytics + top creators.
- `GET /admin/playlists/:id/analytics` — Playlist metadata, engagement trends, and track popularity (masked if private & non-owner).
- `PATCH /admin/playlists/:id` / `DELETE /admin/playlists/:id` — Moderate status/visibility or soft-remove playlist (audited).
- `GET /admin/artists/:id/analytics` — Artist streams, listeners, duration, likes, playlist additions, monthly trends, top tracks, and top albums.
- `GET /admin/albums` & `GET /admin/albums/:id/analytics` & `PATCH /admin/albums/:id` — Album performance analytics and publication status management (audited).
- `GET /admin/audit-logs` — Paginated, filterable (`action`, `targetType`) audit trail of administrative actions.
