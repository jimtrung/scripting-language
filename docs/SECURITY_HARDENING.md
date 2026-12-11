# Production Security Hardening & Database Backup Runbook

This document summarizes the production security controls implemented across the Resonance Music Streaming Web Application (`backend/` and `frontend/`).

## 1. Two-Factor Authentication (TOTP 2FA)
- **Implementation:** `backend/src/security/totp.js`, `backend/src/auth/two-factor.service.js`, `backend/src/auth/auth.controller.js`.
- **Protocol:** RFC 6238 TOTP (SHA-1, 6 digits, 30s period, ±1 step skew window) compatible with Google Authenticator, Microsoft Authenticator, and Authy.
- **Secret Protection:** TOTP secrets are encrypted at rest with **AES-256-GCM** using `TOTP_ENCRYPTION_KEY` stored outside PostgreSQL.
- **Replay Protection:** `user_two_factor.last_used_step` is atomically checked and updated inside a PostgreSQL transaction so the same OTP cannot be replayed within its validity window.
- **Recovery Codes:** 8 single-use recovery codes are generated on enrollment, hashed with `crypto.scryptSync` + per-code salt, and stored in `user_recovery_codes`. Regenerating codes invalidates all prior unused codes. Disabling 2FA requires password + live OTP/recovery code re-authentication.
- **Endpoints:**
  - `GET /auth/2fa/status`
  - `POST /auth/2fa/setup`
  - `POST /auth/2fa/verify-setup`
  - `POST /auth/2fa/verify-login`
  - `POST /auth/2fa/recovery-codes/regenerate`
  - `POST /auth/2fa/disable`

## 2. OAuth 2.0 & OpenID Connect (Google & GitHub)
- **Implementation:** `backend/src/auth/oauth.service.js`, `backend/src/auth/auth.controller.js`.
- **Security Controls:**
  - Authorization Code Flow with **PKCE (`S256`)** for Google OIDC.
  - Single-use CSRF `state` and OIDC `nonce` stored in Redis (10-minute TTL, consumed atomically on callback).
  - Google ID tokens are cryptographically verified (`RS256` against Google's JWKS `https://www.googleapis.com/oauth2/v3/certs`), validating `iss`, `aud`, `exp`, and `nonce`.
  - **Account Takeover Prevention:** OAuth login **never** auto-links to an existing unlinked local account by email. Users must sign in with their password first and explicitly link Google/GitHub in **Settings → Security & Authentication**.
- **Endpoints:**
  - `GET /auth/oauth/providers`
  - `GET /auth/oauth/:provider/start`
  - `POST /auth/oauth/:provider/link`
  - `GET /auth/oauth/:provider/callback`
  - `GET /auth/oauth/accounts`
  - `DELETE /auth/oauth/:provider/unlink`

## 3. Distributed IP Rate Limiting & Anti-Spoofing
- **Implementation:** `backend/src/security/rate-limit.js`, `backend/src/security/security-logger.js`, `backend/src/main.js`.
- **Spoof-Resistant IP Extraction:** `getClientIp(req)` only trusts `X-Forwarded-For` when the direct TCP peer matches `TRUSTED_PROXIES` (CIDR/IP list) and walks right-to-left to pick the first untrusted hop.
- **Redis Distributed Store:** Uses Redis `INCR` + `PEXPIRE` across backend replicas (with automatic in-memory fallback when Redis is unavailable).
- **Per-Endpoint Limits (configurable via env):**
  - Login (`/auth/signin`, `/auth/login`, `/auth/refresh`): `RATE_LIMIT_LOGIN_MAX` (default 20 / 15 min)
  - Registration (`/auth/signup`, `/auth/register`): `RATE_LIMIT_SIGNUP_MAX` (default 15 / 15 min)
  - Recovery & Email OTP (`/auth/forgot-password`, `/auth/reset-password`, `/auth/verify-email`): `RATE_LIMIT_RECOVERY_MAX` (default 10 / 15 min)
  - 2FA (`/auth/2fa/*`): `RATE_LIMIT_2FA_MAX` (default 10 / 15 min)
  - OAuth (`/auth/oauth/*`, `/auth/google*`): `RATE_LIMIT_OAUTH_MAX` (default 20 / 15 min)
  - General API: `RATE_LIMIT_GENERAL_MAX` (default 200 / 1 min)
- **Abuse Blocking:** Repeated rate-limit violations increment a per-IP strike counter (`RATE_LIMIT_BLOCK_THRESHOLD`, default 5) and temporarily block the IP (`RATE_LIMIT_BLOCK_DURATION_MS`, default 15 min) with `HTTP 429` + `Retry-After`.

## 4. CAPTCHA / Bot Protection
- **Implementation:** `backend/src/security/captcha.service.js`.
- **Supported Providers:** Cloudflare Turnstile (`CAPTCHA_PROVIDER=turnstile`) and Google reCAPTCHA (`CAPTCHA_PROVIDER=recaptcha`).
- **Controls:** Server-side `siteverify` validation of `success`, `hostname` (`CAPTCHA_EXPECTED_HOSTNAME`), `action`, and score (`CAPTCHA_MIN_SCORE`), Redis single-use token replay guard, and **fail-secure (`503`)** when enabled but unreachable.
- **Protected Endpoints:** `/auth/signup`, `/auth/forgot-password`, `/auth/reset-password`.

## 5. Session Management & HTTP Hardening
- **Refresh-Token Rotation & Reuse Detection:** `backend/src/auth/session.service.js` tracks refresh-token families in `user_sessions`. Reusing an already-rotated or revoked refresh token immediately revokes the entire session family and logs a `critical` security alert.
- **Password Reset / Logout Invalidation:** Revokes all active refresh tokens and session families for the user.
- **Cookies:** `refresh_token` is set with `HttpOnly`, `SameSite=Lax`, and `Secure` in production.
- **HTTP Headers (`backend/src/main.js` & `deploy/nginx/default.conf`):** `Content-Security-Policy`, `Strict-Transport-Security` (production), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, and explicit CORS origin allowlist.

## 6. Sequelize ORM & SQL Injection Prevention
- **ORM Layer:** The backend uses **Sequelize ORM** (`backend/src/database/orm.js`, `backend/src/database/models/index.js`) with 19 modeled PostgreSQL entities (`User`, `Profile`, `Artist`, `Album`, `Track`, `Playlist`, `PlaylistTrack`, `UserLikesTrack`, `UserFollowArtist`, `RefreshToken`, `PasswordReset`, `SubscriptionPlan`, `UserSubscription`, `Payment`, `UserTwoFactor`, `UserRecoveryCode`, `UserOAuthAccount`, `UserSession`, `DatabaseBackup`) and full entity associations.
- All database queries and transactions (`backend/src/database/pool.js` and ORM model services) execute through Sequelize's parameterized `bind` queries and managed ACID transactions, with zero raw user-input SQL concatenation.

---

## 7. Encrypted Database Backups & Restoration Procedure

### Architecture
- **Implementation:** `backend/src/security/backup.service.js`, `backend/src/security/backup.controller.js`, `backend/scripts/restore-backup.js`.
- **Encryption:** **AES-256-GCM** (authenticated encryption) using `BACKUP_ENCRYPTION_KEY` stored outside PostgreSQL and outside `BACKUP_DIR`.
- **Integrity:** **SHA-256** digests are recorded for both ciphertext and plaintext SQL dumps in `database_backups` (hashes are used strictly for integrity verification, never as encryption).
- **Storage:** Backups are stored in private directory `BACKUP_DIR` (Docker volume `/var/backups/resonance`, mode `0700`, files `0600`) — never exposed under public static directories.
- **Admin UI & API:**
  - `GET /api/admin/backups` — list backup metadata and retention policy
  - `POST /api/admin/backups` — trigger an on-demand encrypted backup
  - `POST /api/admin/backups/:id/verify` — decrypt in memory and verify ciphertext SHA-256, AES-256-GCM auth tag, and plaintext SHA-256
  - Frontend Admin page: `/admin/backups`

### Isolated Restoration Verification Procedure
1. **Generate a backup key** (keep in your VPS secrets manager / `.env.production`, never inside `BACKUP_DIR` or Git):
   ```bash
   openssl rand -hex 32
   ```
2. **Create a backup** via Admin UI (`/admin/backups`) or `POST /api/admin/backups`.
3. **Verify integrity** (dry-run without touching any database):
   ```bash
   BACKUP_ENCRYPTION_KEY="<your-key>" node backend/scripts/restore-backup.js \
     --file /var/backups/resonance/<backup-file>.sql.enc \
     --sha256-ciphertext "<ciphertext-sha256>" \
     --sha256-plaintext "<plaintext-sha256>" \
     --verify-only
   ```
4. **Test restoration into an isolated scratch database** before restoring production:
   ```bash
   createdb resonance_restore_test
   BACKUP_ENCRYPTION_KEY="<your-key>" node backend/scripts/restore-backup.js \
     --file /var/backups/resonance/<backup-file>.sql.enc \
     --sha256-ciphertext "<ciphertext-sha256>" \
     --sha256-plaintext "<plaintext-sha256>" \
     --target-url "postgresql://postgres:<password>@127.0.0.1:5432/resonance_restore_test"
   psql "postgresql://postgres:<password>@127.0.0.1:5432/resonance_restore_test" -c "\dt"
   dropdb resonance_restore_test
   ```
