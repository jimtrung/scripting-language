# Existing Image Migration Guide

This guide explains how to migrate existing legacy images (`profiles.avatar_url`, `artists.avatar_url`, and `tracks.cover_url`) to the versioned WebP variant architecture safely and idempotently.

---

## Prerequisites

1. PostgreSQL is running and `backend/.env` is configured (`DATABASE_URL` or `DB_*`).
2. RustFS / MinIO is running and reachable at `RUSTFS_ENDPOINT` with valid `RUSTFS_ACCESS_KEY` / `RUSTFS_SECRET_KEY`.
3. Backend dependencies (`sharp`) are installed:
   ```bash
   cd backend
   npm install
   ```

---

## Running the Migration

The migration script (`backend/scripts/migrate-images.js`) is **idempotent and resumable**:
- Records already pointing to an optimized versioned `.webp` URL are automatically skipped.
- Original images in RustFS are **preserved** (never deleted by the migration script).
- Errors on individual records are logged and counted without aborting the entire batch.

### 1. Preview with Dry Run (Recommended First)

```bash
cd backend
npm run images:migrate -- --dry-run
```

### 2. Run on a Small Batch First

```bash
npm run images:migrate -- --entity=profiles --limit=10
```

### 3. Migrate All Entities

```bash
# Migrate all profiles, artists, and tracks
npm run images:migrate

# Or target a single entity table
npm run images:migrate -- --entity=profiles
npm run images:migrate -- --entity=artists
npm run images:migrate -- --entity=tracks
```

---

## Verification After Migration

1. Check the summary table printed at the end of the run (`scanned`, `migrated`, `skipped`, `failed`).
2. Re-run `npm run images:migrate -- --dry-run` — migrated records should now appear under `skipped`.
3. Open the frontend (`http://localhost:5173`) and inspect Network DevTools:
   - Avatars should load `64.webp`, `128.webp`, or `256.webp` with `Cache-Control: public, max-age=31536000, immutable`.
   - Track/playlist covers should load `160.webp`, `300.webp`, or `600.webp` depending on display size and DPR.
4. Only after verifying all images render properly should any old unversioned legacy objects in RustFS be pruned manually.
