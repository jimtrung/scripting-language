# Backup, Integrity Verification & Disaster Recovery Guide

This document describes the production backup and recovery architecture for the Resonance Music Streaming Platform (PostgreSQL database + RustFS media storage).

## 1. Backup Architecture
The platform maintains **two independent backup streams** because PostgreSQL stores metadata/accounts/payments while RustFS stores audio files, cover art, and user avatars:

1. **PostgreSQL Logical Backups (`backend/scripts/backup-postgres.js` & `backend/src/security/backup.service.js`)**
   - Uses PostgreSQL custom format (`pg_dump -Fc -Z 6 --no-owner --no-acl`) streamed directly through **AES-256-GCM** encryption and **SHA-256** integrity hashing (no full-dump RAM buffering).
   - Output naming: `postgres_YYYY-MM-DD_HH-mm-ss.dump.enc` + `.meta.json` sidecar.
   - Stored in private Docker volume `backup_data` (`/var/backups/resonance`, mode `0700`, files `0600`) — never under any public web root.
   - Automatically uploaded to remote S3-compatible off-site storage (Cloudflare R2, Backblaze B2, AWS S3) when `BACKUP_ENDPOINT`, `BACKUP_BUCKET`, `BACKUP_ACCESS_KEY`, and `BACKUP_SECRET_KEY` are configured.
2. **RustFS Object-Storage Incremental Backups (`backend/scripts/backup-rustfs.js`)**
   - Incrementally backs up all audio files, cover images, and avatars (`audio/`, `images/`, `users/`, `artists/`, `albums/`), skipping unchanged objects via ETag/size comparison.
   - Preserves exact object keys, content types, and records per-object **SHA-256** checksums in `manifest.json`.
   - Syncs to remote off-site S3-compatible storage when configured.

## 2. Schedule & Retention Policy (GFS)
- **Scheduled Docker Service:** `docker-compose.prod.yml` defines a dedicated `backup` service running `backup-postgres.js` and `backup-rustfs.js` every `BACKUP_INTERVAL_SECONDS` (default `86400` = daily) when `BACKUP_ENABLED=true`.
- **On-Demand Admin Backups:** Administrators can trigger and verify backups from `/admin/backups` (`POST /api/admin/backups`, `POST /api/admin/backups/:id/verify`).
- **Default Grandfather-Father-Son (GFS) Retention:**
  - `BACKUP_RETENTION_DAILY=7` (7 daily snapshots)
  - `BACKUP_RETENTION_WEEKLY=4` (4 weekly snapshots)
  - `BACKUP_RETENTION_MONTHLY=6` (6 monthly snapshots)
- **Failure Handling:** Retries transient failures (`BACKUP_RETRIES=3`) with backoff and sends structured failure alerts to `BACKUP_ALERT_WEBHOOK_URL` without exposing credentials or keys.

## 3. Environment Configuration
| Variable | Purpose |
|---|---|
| `BACKUP_ENABLED` | Enable/disable scheduled backups (`true`/`false`) |
| `BACKUP_SCHEDULE` | Cron documentation reference (`0 2 * * *`) |
| `BACKUP_ENCRYPTION_KEY` | 32-byte hex/passphrase for AES-256-GCM encryption (store **outside** PostgreSQL and `BACKUP_DIR`) |
| `BACKUP_DIR` | Local private backup directory (`/var/backups/resonance`) |
| `RUSTFS_BACKUP_DIR` | Local RustFS mirror directory (`/var/backups/resonance/rustfs`) |
| `BACKUP_RETENTION_DAILY` / `_WEEKLY` / `_MONTHLY` | GFS retention counts (`7` / `4` / `6`) |
| `BACKUP_ENDPOINT` / `BACKUP_BUCKET` / `BACKUP_REGION` | Off-site S3/R2/B2 endpoint, bucket, and region |
| `BACKUP_ACCESS_KEY` / `BACKUP_SECRET_KEY` | Off-site S3/R2/B2 credentials |
| `BACKUP_REPOSITORY` | Remote prefix (`postgres-backups`) |
| `BACKUP_ALERT_WEBHOOK_URL` | Optional webhook URL for backup failure alerts |

## 4. Database Initialization (Fresh vs Existing Installations)
The legacy `node-pg-migrate` system has been removed and replaced by a canonical schema:
- **Existing installations:** Retain their existing PostgreSQL database intact; schema initialization never auto-runs on backend startup.
- **Fresh installations:** Run explicitly:
  ```bash
  npm --prefix backend run db:create
  npm --prefix backend run db:init
  ```
  `backend/src/database/initialize.js` refuses to modify a partially initialized or already initialized database and never executes `DROP TABLE`.

## 5. Verified Restoration Procedures

### 5.1 Verify Backup Integrity (Dry-Run)
```bash
BACKUP_ENCRYPTION_KEY="<your-key>" node backend/scripts/restore-backup.js \
  --file /var/backups/resonance/postgres_2026-12-11_02-00-00.dump.enc \
  --verify-only
```

### 5.2 Restore PostgreSQL into an Isolated Test Database
```bash
createdb resonance_restore_test
BACKUP_ENCRYPTION_KEY="<your-key>" node backend/scripts/restore-backup.js \
  --file /var/backups/resonance/postgres_2026-12-11_02-00-00.dump.enc \
  --target-url "postgresql://postgres:<password>@127.0.0.1:5432/resonance_restore_test"
psql "postgresql://postgres:<password>@127.0.0.1:5432/resonance_restore_test" -c "\dt"
dropdb resonance_restore_test
```
> **Safety guard:** Restoring into a non-empty database requires explicitly passing `--confirm-destructive`.

### 5.3 Verify & Restore RustFS Media Objects
```bash
# Integrity dry-run (checks every object SHA-256 against manifest.json)
node backend/scripts/restore-rustfs.js --dir /var/backups/resonance/rustfs --verify-only

# Restore objects back to RustFS preserving keys and content types
node backend/scripts/restore-rustfs.js --dir /var/backups/resonance/rustfs
```

## 6. Complete VPS Disaster Recovery Checklist
1. Provision a new Ubuntu VPS and run `deploy/setup-vps.sh`.
2. Restore `.env.production` from your offline secret manager (including `BACKUP_ENCRYPTION_KEY`, `TOTP_ENCRYPTION_KEY`, `JWT_SECRET`).
3. Start infrastructure containers: `docker compose -f docker-compose.prod.yml --env-file .env.production up -d postgres redis rustfs`.
4. Download the latest `.dump.enc` + `.meta.json` and `rustfs-backups/` from your off-site S3/R2/B2 bucket.
5. Run `restore-backup.js` against PostgreSQL and `restore-rustfs.js` against RustFS.
6. Start `backend`, `web`, and `backup` containers and verify `/health` and audio playback.

## 7. Optional Point-in-Time Recovery (PITR) & Limitations
- **Current RPO:** Up to 24 hours (daily scheduled logical snapshots).
- **PITR (Optional Advanced Setup):** For sub-minute RPO, enable PostgreSQL WAL archiving (`archive_mode = on`, `wal_level = replica`, `archive_command = 'pgbackrest --stanza=resonance archive-push %p'`) with `pgBackRest` writing WAL segments to your S3/R2/B2 bucket. PITR is documented as an optional infrastructure extension and is **not** enabled by default until WAL archiving and recovery-to-timestamp have been validated on your target VPS.
