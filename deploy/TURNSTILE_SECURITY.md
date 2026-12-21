# Cloudflare Turnstile Bot Protection & Security Guide

Resonance uses **Cloudflare Turnstile** with strict server-side verification (`https://challenges.cloudflare.com/turnstile/v0/siteverify`) in [`backend/src/security/captcha.service.js`](../backend/src/security/captcha.service.js) and a reusable explicit-render React widget in [`frontend/src/components/common/TurnstileWidget/`](../frontend/src/components/common/TurnstileWidget/).

---

## 1. Protected Endpoints & Enforcement Rules

### Always Required (when Turnstile is enabled)
| Endpoint | Action | Purpose |
|---|---|---|
| `POST /auth/signup`, `POST /auth/register` | `signup` | User registration |
| `POST /auth/forgot-password` | `forgot_password` | Password recovery email |
| `POST /auth/reset-password` | `reset_password` | Password reset completion |
| `POST /auth/resend-verification-email` | `resend_verification` | Email verification / OTP resend |
| `POST /artist/applications` | `artist_application` | Artist registration application |

### Conditional / Risk-Triggered (Zero friction for normal traffic)
| Endpoint | Action | Trigger Rule |
|---|---|---|
| `POST /auth/signin`, `POST /auth/login` | `login` | Required after **3 consecutive failed login attempts** (per account + IP, 15-minute window; cleared on successful login) |
| `GET /auth/oauth/:provider/start`, `GET /auth/google` | `oauth_start` | Triggered after **5 starts / 5 min** per provider + IP |
| `GET /search` | `search` | Triggered after **25 requests / 60 s** per user or IP |
| `POST /api/payments/create` | `payment_create` | Triggered after **5 creations / 5 min** per user |
| `POST /api/tracks/:trackId/reports` | `track_report` | Triggered after **3 submissions / 5 min** per user |

### Explicitly Exempt
Music streaming (`/stream`, `/tracks`, `/play-events`), catalog browsing, playlists, favorites, and ordinary authenticated interactions never require CAPTCHA.

---

## 2. Backend Security Guarantees
- **Server-side verification only:** Every protected endpoint validates tokens directly against Cloudflare's `siteverify` API with a 10-second timeout (`AbortSignal.timeout`).
- **Single-use replay protection:** Consumed token SHA-256 digests are stored in Redis (`captcha:used:<sha256>`, 5-minute TTL) with an in-memory fallback.
- **Expiration validation:** Rejects both Cloudflare `timeout-or-duplicate` errors and `challenge_ts` timestamps older than 5 minutes.
- **Strict hostname & action enforcement:** Validates `hostname` against the configured allowlist (`TURNSTILE_EXPECTED_HOSTNAME` / `CAPTCHA_EXPECTED_HOSTNAME`, supports comma-separated hostnames) and `action` against each endpoint's expected action.
- **Fail-secure:** Returns `503 Service Unavailable` (`CAPTCHA_UNAVAILABLE`) if Cloudflare's verification API is unreachable or times out.
- **Independent rate limiting:** Redis-backed rate limiters in `backend/src/main.js` always execute independently of CAPTCHA.
- **No secret/token logging:** Raw secrets and Turnstile tokens are never written to logs.

---

## 3. Environment Configuration

```env
# Primary Cloudflare Turnstile variables
TURNSTILE_ENABLED=true
TURNSTILE_SITE_KEY=<your-site-key>
TURNSTILE_SECRET_KEY=<your-secret-key>
TURNSTILE_EXPECTED_HOSTNAME=jimtrung.xyz,www.jimtrung.xyz

# Backward-compatible aliases (automatically used as fallback if TURNSTILE_* is unset)
CAPTCHA_PROVIDER=turnstile
CAPTCHA_SITE_KEY=<your-site-key>
CAPTCHA_SECRET_KEY=<your-secret-key>
CAPTCHA_EXPECTED_HOSTNAME=jimtrung.xyz,www.jimtrung.xyz
```

> **Never commit `.env`, `.env.production`, or real `TURNSTILE_SECRET_KEY` / `CAPTCHA_SECRET_KEY` values to Git.**

---

## 4. Cloudflare Dashboard Setup
1. Open **Cloudflare Dashboard → Turnstile** and select your widget.
2. Under **Hostname Management**, add your production domains (`jimtrung.xyz`, `www.jimtrung.xyz`). For local testing, either use a separate dev widget with `localhost` / `127.0.0.1` or Cloudflare's official test keys.
3. Keep the widget mode set to **Managed** (recommended).
4. Copy the **Site Key** (`TURNSTILE_SITE_KEY`) and **Secret Key** (`TURNSTILE_SECRET_KEY`) into your git-ignored `.env.production` (and `backend/.env` for local dev).

---

## 5. Local Development Configuration
- To disable Turnstile locally: set `TURNSTILE_ENABLED=false` (and `CAPTCHA_PROVIDER=none`). The frontend automatically hides `<TurnstileWidget />` when `GET /auth/captcha/config` returns `enabled: false`.
- To test Turnstile locally without touching production keys, use Cloudflare's official dummy keys in `backend/.env`:
  - Always passes: Site Key `1x00000000000000000000AA`, Secret Key `1x0000000000000000000000000000000AA`
  - Always blocks: Site Key `2x00000000000000000000AB`, Secret Key `2x0000000000000000000000000000000AA`
  - Leave `TURNSTILE_EXPECTED_HOSTNAME=localhost` (never include `localhost` in production `.env.production`).

---

## 6. Production Deployment
1. Ensure `.env.production` sets `TURNSTILE_ENABLED=true`, `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` (or `CAPTCHA_*`), and `TURNSTILE_EXPECTED_HOSTNAME=jimtrung.xyz,www.jimtrung.xyz`.
2. Rebuild and restart the stack:
   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
   ```
3. Verify public config (should return `enabled: true`, `provider: "turnstile"`, and your site key — never the secret):
   ```bash
   curl -s https://jimtrung.xyz/backend/auth/captcha/config
   ```

---

## 7. Troubleshooting
- **`CAPTCHA_HOSTNAME_MISMATCH`:** Confirm `TURNSTILE_EXPECTED_HOSTNAME` / `CAPTCHA_EXPECTED_HOSTNAME` matches the exact browser hostname (e.g. `jimtrung.xyz,www.jimtrung.xyz`) and that the hostname is listed on the widget in Cloudflare Dashboard.
- **`CAPTCHA_ACTION_MISMATCH`:** Ensure the frontend `<TurnstileWidget action="..." />` matches the backend controller's `expectedAction`.
- **`CAPTCHA_EXPIRED` / `CAPTCHA_REPLAY`:** Turnstile tokens are single-use and valid for 5 minutes. The frontend automatically refreshes expired tokens and resets the widget after failed submissions.
- **`503 CAPTCHA_UNAVAILABLE`:** Backend could not reach `https://challenges.cloudflare.com/turnstile/v0/siteverify` within 10 seconds. Check outbound HTTPS/DNS from the `backend` container.
- **Widget not appearing on forms:** Check `GET /backend/auth/captcha/config` — it must return `enabled: true`, `provider: "turnstile"`, and a non-empty `siteKey`.
