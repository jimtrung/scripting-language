# VPS Production Deployment Guide (Ubuntu / Debian)

This guide deploys the complete **Resonance Music Streaming** stack (PostgreSQL, Redis, RustFS S3 storage, NestJS Backend, and React SPA behind Nginx) on a single Linux VPS using Docker Compose.

---

## 1. VPS Prerequisites
- **OS:** Ubuntu 22.04 / 24.04 LTS or Debian 12 (minimum 2 vCPU, 2 GB RAM, 20 GB SSD).
- **Domain:** Point `A` records for `odersport.click` and `www.odersport.click` to your VPS IPv4 address.
- **Software:** Docker Engine + Docker Compose plugin (`docker compose version`).

```bash
# Install Docker & Compose plugin on Ubuntu
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
# Log out and back in, then verify:
docker compose version
```

---

## 2. Firewall Setup (`ufw`)
Only expose SSH (`22`), HTTP (`80`), and HTTPS (`443`). PostgreSQL (`5432`), Redis (`6379`), RustFS (`9000`), and NestJS (`3000`) stay strictly inside the private Docker network.

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
```

---

## 3. Configure Production Environment
Clone the repo on the VPS and create `.env.production`:

```bash
git clone <your-repo-url> resonance
cd resonance
cp .env.production.example .env.production
nano .env.production
```

Generate strong secrets for `JWT_SECRET`, `DB_PASSWORD`, `RUSTFS_SECRET_KEY`, and `BANK_WEBHOOK_SECRET`:
```bash
openssl rand -hex 32
```

Set `APP_BASE_URL`, `FRONTEND_URL`, and `ALLOWED_HOSTS` to `https://odersport.click` (already configured in `.env.production`).

---

## 4. Build & Launch Stack
```bash
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

What happens automatically:
1. **PostgreSQL**, **Redis**, and **RustFS** start with persistent Docker volumes (`postgres_data`, `redis_data`, `rustfs_data`).
2. **`backend`** waits for healthy DB/Redis and RustFS, runs all pending SQL migrations (`npx node-pg-migrate up`), and starts NestJS on `0.0.0.0:3000` with `TRUST_PROXY=1` and graceful shutdown hooks.
3. **`web`** builds the React SPA (`VITE_API_BASE_URL=/backend`, `VITE_STORAGE_PUBLIC_URL=/storage`) and serves it via Nginx on port `80` with gzip, HTTP Range streaming, and zero SPA/API route collisions.

Verify health:
```bash
docker compose -f docker-compose.prod.yml ps
curl -s http://127.0.0.1/health
```

---

## 5. Enable HTTPS (TLS) — Recommended with Caddy
Run Caddy on the host (or host Nginx + Certbot) to terminate HTTPS automatically with Let's Encrypt:

1. In `.env.production`, set `HTTP_PORT=8080` and restart `web`.
2. Install Caddy and copy `deploy/Caddyfile` to `/etc/caddy/Caddyfile`:
   ```caddyfile
   www.odersport.click {
       redir https://odersport.click{uri} permanent
   }

   odersport.click {
       encode gzip zstd
       reverse_proxy 127.0.0.1:8080
   }
   ```
3. Reload Caddy: `sudo systemctl reload caddy`.

Your VNPay IPN URL is now `https://odersport.click/api/payments/vnpay/ipn` (and MoMo IPN is `https://odersport.click/api/payments/momo/callback`).

---

## 6. Automated CI/CD (GitHub Actions)

The workflow [`.github/workflows/ci-cd.yml`](../.github/workflows/ci-cd.yml) runs backend tests, frontend type-check/tests/build, and automatically deploys to `/opt/resonance` on every push to `master`.

Add these **Repository Secrets** in GitHub (`Settings → Secrets and variables → Actions`):

| Secret | Value |
|---|---|
| `VPS_HOST` | Your VPS IPv4 address |
| `VPS_USER` | `root` (or your deploy user) |
| `VPS_SSH_KEY` | Private SSH key (recommended) |
| `VPS_PASSWORD` | SSH password (optional fallback if `VPS_SSH_KEY` is not set) |
| `VPS_PORT` | `22` (optional) |

> **Security:** Never commit VPS passwords or `.env.production` to Git. Prefer `VPS_SSH_KEY` and rotate any shared passwords immediately after initial setup.

---

## 7. Routine Operations

### Updating the Application
```bash
git pull origin master
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

### Viewing Logs
```bash
docker compose -f docker-compose.prod.yml logs -f backend web
```

### PostgreSQL Backup
```bash
docker compose -f docker-compose.prod.yml exec -T postgres \
  pg_dump -U postgres music_streaming > backup_$(date +%F).sql
```
