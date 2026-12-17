# Resonance — Cloudflare Media CDN & RustFS Production Deployment Guide

This guide documents the manual Cloudflare DNS, SSL/TLS, Cache Rules, and VPS environment steps required to serve Resonance public media (audio tracks, cover artwork, avatars) through Cloudflare CDN in front of internal RustFS object storage.

```
Frontend (https://jimtrung.xyz)
    │
    ▼
Cloudflare CDN (https://media.jimtrung.xyz)
    │
    ▼
Caddy (TLS) -> Nginx (media.jimtrung.xyz origin, Range Requests + Prefix ACL)
    │
    ▼
RustFS Object Storage (internal Docker network, port 9000; console 9001 bound to 127.0.0.1 only)
```

---

## 1. Cloudflare DNS Configuration

In the Cloudflare Dashboard for `jimtrung.xyz` → **DNS → Records**:

1. Add a DNS record for the dedicated media subdomain:
   - **Type**: `A` (pointing to your VPS public IPv4) or `CNAME` (pointing to `jimtrung.xyz`)
   - **Name**: `media`
   - **Proxy status**: **Proxied** (orange cloud enabled)
   - **TTL**: Auto

2. Verify RustFS management console port (`9001`) is **NOT** exposed publicly (in `docker-compose.prod.yml` it is bound strictly to `127.0.0.1:9001:9001`).

---

## 2. SSL/TLS Configuration

In Cloudflare Dashboard → **SSL/TLS**:

1. Set **Encryption Mode** to **Full (strict)** (Caddy automatically provisions Let's Encrypt certificates for both `jimtrung.xyz` and `media.jimtrung.xyz` via `deploy/Caddyfile`).
2. Enable **Always Use HTTPS** and **Automatic HTTPS Rewrites**.

---

## 3. Cloudflare Cache Rules

In Cloudflare Dashboard → **Caching → Cache Rules**, create two targeted rules:

### Rule 1: Immutable Public Media (`media.jimtrung.xyz`)
- **When incoming requests match**:
  - `Hostname equals media.jimtrung.xyz` AND (`URI Path starts with /audio/` OR `URI Path starts with /images/` OR `URI Path starts with /covers/` OR `URI Path starts with /avatars/`)
- **Then**:
  - **Cache eligibility**: Eligible for cache
  - **Edge TTL**: Respect origin (`Cache-Control: public, max-age=31536000, immutable`)
  - **Browser TTL**: Respect origin

### Rule 2: Never Cache Authenticated APIs or Private Data
- **When incoming requests match**:
  - `Hostname equals jimtrung.xyz` AND (`URI Path starts with /backend/` OR `URI Path starts with /api/`)
- **Then**:
  - **Cache eligibility**: Bypass cache

> **Note on HTTP Range Requests**: Cloudflare natively supports `Range` / `206 Partial Content` on cached audio objects when the origin returns `Accept-Ranges: bytes` and `Content-Length` (configured in `deploy/nginx/default.conf`).

---

## 4. Cloudflare API Token for Targeted Cache Invalidation

When tracks, covers, or avatars are replaced or deleted, Resonance's `MediaCdnService` purges only the affected URLs (never the entire zone).

1. In Cloudflare Dashboard → **My Profile → API Tokens → Create Token**.
2. Create a custom token with minimal permissions:
   - **Permissions**: `Zone` → `Cache Purge` → `Purge`
   - **Zone Resources**: `Include` → `Specific zone` → `jimtrung.xyz`
3. Copy the token and your Zone ID (from the domain Overview page) into `.env.production` on the VPS (**never commit `.env.production` to Git** and **never expose `CLOUDFLARE_API_TOKEN` to `VITE_*` frontend variables**):

```env
MEDIA_CDN_BASE_URL=https://media.jimtrung.xyz
RUSTFS_INTERNAL_ENDPOINT=http://rustfs:9000
RUSTFS_PUBLIC_URL=https://media.jimtrung.xyz
CLOUDFLARE_ZONE_ID=<your-zone-id>
CLOUDFLARE_API_TOKEN=<your-cache-purge-only-token>
```

---

## 5. Database Migrations & Redeploy

On the VPS:

```bash
# 1. Run idempotent migrations (preserves all existing production data)
docker compose -f docker-compose.prod.yml exec backend npm run db:migrate:messaging
docker compose -f docker-compose.prod.yml exec backend npm run db:migrate:reporting

# 2. Rebuild web (picks up VITE_MEDIA_CDN_BASE_URL) and backend
docker compose -f docker-compose.prod.yml up -d --build backend web

# 3. Reload Caddy if Caddyfile was updated
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

---

## 6. Production Verification Checklist

```bash
# 1. Verify HTTPS + HTTP Range Request (206 Partial Content) on audio via CDN
curl -sI -H "Range: bytes=0-1023" https://media.jimtrung.xyz/audio/tracks/<track-id>.mp3
# Expected: HTTP/2 206, accept-ranges: bytes, content-range: bytes 0-1023/..., cache-control: public, max-age=31536000, immutable, cf-cache-status: HIT (on 2nd request)

# 2. Verify private/backup paths are blocked (403 Forbidden)
curl -sI https://media.jimtrung.xyz/private/test.txt
curl -sI https://media.jimtrung.xyz/backups/test.sql.enc
# Expected: HTTP/2 403

# 3. Verify optimized WebP image delivery
curl -sI https://media.jimtrung.xyz/images/tracks/<track-id>/cover/<version>/300.webp
# Expected: HTTP/2 200, content-type: image/webp, cf-cache-status: HIT
```
