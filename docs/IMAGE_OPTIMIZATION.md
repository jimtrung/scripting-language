# Image Optimization Architecture

This document describes the end-to-end image processing, RustFS/MinIO storage layout, responsive frontend delivery, and caching strategy implemented in the Music Streaming Platform.

> **Backend Stack Note:** This repository runs a **NestJS (Node.js / JavaScript)** backend rather than ASP.NET Core, so image processing is implemented using [`sharp`](https://sharp.pixelplumbing.com/) (libvips) in a single centralized `@Injectable()` service (`backend/src/storage/image-optimization.service.js`).

---

## 1. Processing Pipeline

All image uploads (`PUT /auth/profile`, `POST /track`, and artist avatar resolution via `artist-image.js`) pass through `ImageOptimizationService`:

1. **Security & Format Validation (`validateBuffer`):**
   - Maximum file size: **10 MB**.
   - Decodes actual image headers and dimensions via `sharp` (`failOn: 'error'`, `limitInputPixels: 40_000_000` to block decompression bombs, max dimension `10,000 px`).
   - Accepts only verified **JPEG**, **PNG**, and **WebP** content (ignores spoofed extensions/MIME types).
   - Sanitizes entity IDs (`sanitizeEntityId`) to prevent path traversal.
2. **Variant Generation (`generateVariants`):**
   - Applies `.rotate()` to honor EXIF orientation and strips EXIF metadata automatically.
   - Resizes with `fit: 'inside'` and `withoutEnlargement: true` (preserves aspect ratio, **never upscales** smaller images).
   - Converts all delivery variants to **WebP** (`quality: 82–84`, `alphaQuality: 90` to preserve transparency).
   - Retains the original image (`original.<ext>`) for future reprocessing.
3. **Atomic Storage Upload (`processAndUpload`):**
   - Uploads original + variants to RustFS/MinIO under a unique versioned prefix with `Cache-Control: public, max-age=31536000, immutable`.
   - If any variant upload fails mid-flight, all already-uploaded keys in that batch are automatically rolled back via `deleteFromRustFS`.
4. **Cleanup on Replacement / Deletion (`deleteVariantsByUrl`):**
   - Replacing a user avatar (`PUT /auth/profile`) or deleting a track (`DELETE /track/:id`) removes the previous version's variants and original from RustFS.

---

## 2. Image Categories & Variants

| Category | Target WebP Variants (max px) | Primary DB URL | Use Cases |
| :--- | :--- | :--- | :--- |
| `user-avatar` | `64.webp`, `128.webp`, `256.webp` + `original.<ext>` | `256.webp` | Navbar/Sidebar avatar (`64`), lists (`128`), Profile header (`256`) |
| `artist-avatar` | `64.webp`, `128.webp`, `256.webp` + `original.<ext>` | `256.webp` | Home/Search artist rows (`64`/`128`), Artist profile (`256`) |
| `track-cover` | `160.webp`, `300.webp`, `600.webp` + `original.<ext>` | `300.webp` | Track rows & cards (`160`), Playlist detail (`300`), Hero / Expanded player (`600`) |
| `album-cover` | `160.webp`, `300.webp`, `600.webp` + `original.<ext>` | `300.webp` | Album cards (`160`), Album detail (`300`), Hero (`600`) |

---

## 3. RustFS / MinIO Storage Structure

```text
<RUSTFS_BUCKET>/
  images/
    users/{userId}/avatar/{version}/
      original.{jpg|png|webp}
      64.webp
      128.webp
      256.webp
    artists/{artistId}/avatar/{version}/
      original.{jpg|png|webp}
      64.webp
      128.webp
      256.webp
    tracks/{trackId}/cover/{version}/
      original.{jpg|png|webp}
      160.webp
      300.webp
      600.webp
    albums/{albumId}/cover/{version}/
      original.{jpg|png|webp}
      160.webp
      300.webp
      600.webp
```

---

## 4. Database & API Backward Compatibility

- **Zero breaking schema changes:** Existing `profiles.avatar_url`, `artists.avatar_url`, and `tracks.cover_url` columns store the primary versioned WebP URL (e.g., `.../256.webp` or `.../300.webp`).
- **Predictable sibling derivation:** Because every versioned directory contains the full variant set, both backend (`deriveImageVariants`) and frontend (`buildImageSrcSet`, `getImageVariantUrl`) derive all variant URLs deterministically without extra DB columns or duplicate metadata.
- **Legacy URLs:** Unmigrated or external URLs continue rendering as-is until migrated via `npm run images:migrate`.

### Example API Response (`PUT /auth/profile`)
```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "username": "alice",
  "name": "Alice",
  "avatar_url": "http://127.0.0.1:9000/musicstream/images/users/550e8400-e29b-41d4-a716-446655440000/avatar/a1b2c3d4e5f6/256.webp"
}
```

---

## 5. Frontend Responsive Delivery & Caching

- [`frontend/src/utils/imageVariants.ts`](../frontend/src/utils/imageVariants.ts) generates `srcSet` (`64w, 128w, 256w` for avatars; `160w, 300w, 600w` for covers) and swaps variant sizes for CSS backgrounds.
- [`frontend/src/components/common/CachedImage/CachedImage.tsx`](../frontend/src/components/common/CachedImage/CachedImage.tsx) renders native `<img>` with `srcSet`, `sizes`, explicit `width`/`height` (preventing CLS), `decoding="async"`, `loading="lazy"` by default, and `priority` (`loading="eager"`, `fetchPriority="high"`) for above-the-fold hero/profile/player images.
- **Caching:** Every upload receives a unique `{version}` path segment and `Cache-Control: public, max-age=31536000, immutable`, eliminating stale-cache issues while enabling long-term browser/CDN caching.
