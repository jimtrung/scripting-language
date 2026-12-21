# Báo cáo Kiểm toán Bảo mật Toàn diện (Security Audit)

**Dự án:** Resonance Music Streaming (`jimtrung/scripting-language`)  
**Ngày kiểm toán:** 2026-12-21  
**Phạm vi:** Backend (NestJS + Sequelize + PostgreSQL + Redis + RustFS), Frontend (React/Vite), Docker/Nginx/Caddy, Thanh toán (SePay & MoMo), Cloudflare Turnstile & WAF.

> **Lưu ý quan trọng:** Việc toàn bộ test tự động vượt qua (`24/24` suites, `223/223` tests) **không đồng nghĩa** ứng dụng hoàn toàn an toàn. Báo cáo phân biệt rõ **lỗ hổng đã xác nhận (Confirmed)**, **rủi ro tiềm ẩn (Potential Risk)** và **giả định chưa xác minh trực tiếp trên VPS (Unverified Assumption)**.

---

## 1. Tóm tắt các phát hiện theo mức độ nghiêm trọng

| ID | Mức độ | Phân loại | Tiêu đề | File ảnh hưởng | Trạng thái |
|---|---|---|---|---|---|
| SEC-01 | **Critical** | Confirmed | Tin tưởng `amount` / `currency` và `subscriptionId` từ client tại `POST /api/payments/create` (cho phép kích hoạt Premium miễn phí với `amount: 0` hoặc gắn thanh toán vào subscription của người dùng khác) | `backend/src/premium/payment.controller.js`, `backend/src/premium/payment.service.js` | **Đã vá** |
| SEC-02 | **High** | Confirmed | Cloudflare Turnstile bị **tắt ở production** dù có `CAPTCHA_SECRET_KEY` (thiếu `CAPTCHA_PROVIDER=turnstile` / `TURNSTILE_ENABLED=true` và `SITE_KEY` trong `.env.production`) | `.env.production`, `docker-compose.prod.yml`, `backend/src/security/captcha.service.js` | **Cần cấu hình VPS** |
| SEC-03 | **High** | Confirmed | Test hồi quy `security.spec.js` bị lỗi do không đồng bộ chữ ký hàm `AuthController.resendVerificationEmail(req, body)` | `backend/src/security/security.spec.js` | **Đã vá** |
| SEC-04 | **High** | Unverified Assumption | Cần xác nhận `.env.production` (chứa credential thật) chưa từng bị commit vào lịch sử Git và đã được xoay khóa nếu từng lộ | `.env.production`, `.gitignore` | **Cần kiểm tra thủ công** |
| SEC-05 | **Medium** | Confirmed | Rate limiter ưu tiên khóa `account`/`session` thay thế khóa `IP` — một IP có thể spray nhiều username/email hoặc xoay cookie `csrf_token` giả | `backend/src/security/rate-limit.js`, `deploy/nginx/default.conf`, `deploy/Caddyfile` | **Khuyến nghị bổ sung** |
| SEC-06 | **Medium** | Confirmed | Nginx phục vụ React SPA thiếu header `Content-Security-Policy` và `Strict-Transport-Security` | `deploy/nginx/default.conf` | **Đã vá** |
| SEC-07 | **Medium** | Potential Risk | Redis trong `docker-compose.prod.yml` chưa bật mật khẩu (`--requirepass`); an toàn tương đối trong Docker bridge nội bộ nhưng thiếu lớp phòng thủ chiều sâu | `docker-compose.prod.yml`, `.env.production` | **Khuyến nghị bổ sung** |
| SEC-08 | **Medium** | Confirmed | Không nhất quán giữa `MAX_AUDIO_BYTES = 20 MB` và thông báo lỗi `"50 MB"` trong `file-validation.js` | `backend/src/security/file-validation.js` | **Đã vá** |
| SEC-09 | **Low** | Confirmed | Luồng GitHub OAuth chưa dùng PKCE (`code_challenge` / `code_verifier`) như luồng Google OAuth | `backend/src/auth/oauth.service.js` | **Khuyến nghị bổ sung** |
| SEC-10 | **Low** | Potential Risk | Container `web` (Nginx) và `postgres`/`redis`/`rustfs`/`backup` chưa đặt `deploy.resources.limits` (chỉ `backend` đã có `512M` / `1.0 CPU`) | `docker-compose.prod.yml` | **Khuyến nghị bổ sung** |
| SEC-11 | **Informational** | Unverified Assumption | Firewall VPS (UFW / Cloud Firewall) chặn truy cập trực tiếp IP gốc ngoài dải IP Cloudflare chưa thể xác minh từ mã nguồn local | VPS / Cloudflare Dashboard | **Cần xác minh trên VPS** |

---

## 2. Chi tiết kiểm toán theo hạng mục

### 2.1 Authorization & RBAC
- **Điểm tốt đã xác minh:**
  - `requireRole()` tại `backend/src/auth/jwt-auth.guard.js` luôn truy vấn lại `role` và `is_suspended` từ bảng `User` trong database (chống giữ quyền cũ từ JWT chưa hết hạn).
  - `AdminController`, `AdminPremiumController`, `AdminDiscountController`, `AdminRbacController`, `BackupController`, `MediaController` (route `/api/admin/*`) đều bảo vệ bằng `requireRole(req, ['admin'])` (hoặc `['admin', 'moderator']` đối với queue/review).
  - `ModerationController.reviewTrack()` kiểm tra `PERMISSIONS.TRACKS_READ` ở controller, và kiểm tra quyền chi tiết (`TRACKS_APPROVE`, `TRACKS_REJECT`, `TRACKS_DISABLE`, `TRACKS_RESTORE`, `TRACKS_REQUEST_CHANGES`, `REPORTS_ESCALATE`) bên trong `ModerationService.reviewTrack()`.
  - `PlaylistController` & `PlaylistsController` kiểm tra `playlist.owner_id === actor.userId` bằng `assertPlaylistOwner()`.
  - `TrackController` kiểm tra quyền sở hữu track/artist hoặc role `admin` qua `assertTrackOwnerOrAdmin()` và `assertArtistOwnerOrAdmin()`.
  - `ReportingController` giới hạn hành động xóa vĩnh viễn `REMOVE_TRACK` chỉ cho `admin`.
  - `UsersController`, `FavoritesController`, `SubscriptionController`, `MessagingController` đều gọi `requireAuth(req)`.
- **Lỗ hổng đã phát hiện & đã vá:** **SEC-01** (`POST /api/payments/create` không kiểm tra quyền sở hữu `subscriptionId` và tin tưởng `amount` từ client).

### 2.2 CAPTCHA (Cloudflare Turnstile)
- **Đã triển khai tốt trong code (`backend/src/security/captcha.service.js`):**
  - Hỗ trợ `siteverify` phía server, timeout 10s, **fail-secure (`503`)** khi API lỗi.
  - Chống replay token qua Redis (`SET captcha:used:<sha256> 1 EX 300 NX`).
  - Kiểm tra `challenge_ts` (tối đa 5 phút), `hostname` allowlist, `action` và `score`.
  - Đã gắn trên: `/auth/signup`, `/auth/signin` (sau 3 lần sai), `/auth/forgot-password`, `/auth/reset-password`, `/auth/resend-verification-email`, `POST /artist/applications`, và conditional trên `search`, `payment_create`, `track_report`, OAuth.
- **Lỗ hổng cấu hình (SEC-02):** `.env.production` hiện chỉ có `CAPTCHA_SECRET_KEY`, thiếu `CAPTCHA_PROVIDER=turnstile` (hoặc `TURNSTILE_ENABLED=true`) và `CAPTCHA_SITE_KEY` / `TURNSTILE_SITE_KEY`, khiến `CaptchaService.getConfig()` trả về `enabled: false`.

### 2.3 Cloudflare WAF & Bảo vệ Origin IP (Tài liệu hướng dẫn)
> Không tự động thay đổi cài đặt Cloudflare hoặc hiển thị API token.

1. **Free Managed Ruleset:**
   - Bật **Cloudflare Free Managed Ruleset** trong **Security → WAF → Managed rules**.
   - **Tương thích:** Đảm bảo không chặn nhầm các request upload audio/ảnh (`multipart/form-data` tại `/backend/track` và `/backend/artist/tracks/upload`) hoặc webhook JSON của SePay/MoMo.
2. **Custom Rules khuyến nghị (Free Plan hỗ trợ tối đa 5 rule):**
   - **Rule 1 (Skip Managed WAF cho payment webhook đã ký HMAC):** `(http.request.uri.path eq "/api/payments/webhook/sepay") or (http.request.uri.path eq "/api/payments/momo/callback")` — hành động `Skip` Managed Rules (backend vẫn xác thực nghiêm ngặt bằng HMAC-SHA256 / Apikey).
   - **Rule 2 (Bảo vệ đường dẫn nhạy cảm):** Chặn truy cập `.env`, `.git`, `/wp-admin`, `/storage/backups`, `/storage/private`.
   - **Rule 3 (Rate limiting trên auth endpoints):** Áp dụng Cloudflare Rate Limiting rule (ví dụ `10–20` request / `1` phút theo IP) cho `/backend/auth/signin`, `/backend/auth/signup`, `/backend/auth/forgot-password`, `/backend/auth/reset-password`.
3. **Bảo toàn Media Streaming & Uploads:**
   - Giữ proxy **Orange Cloud** cho `media.jimtrung.xyz` với quy tắc cache immutable cho `/audio/`, `/images/`, `/covers/`, `/avatars/` (hỗ trợ HTTP Range `206`).
4. **Chống bypass Cloudflare qua IP gốc (Origin Protection):**
   - Trên VPS firewall (UFW / cloud security group), chỉ cho phép kết nối vào cổng `80`/`443` từ **dải IP chính thức của Cloudflare** (hoặc dùng **Cloudflare Tunnel / Authenticated Origin Pulls**).

### 2.4 Application Security
- **SQL Injection:** Phòng chống mạnh mẽ bằng **Sequelize ORM** + `orm-guard.spec.js` quét tĩnh (cấm raw `pg`, `pool`, `sequelize.query`, và nối chuỗi SQL).
- **XSS:** React auto-escape, không dùng `dangerouslySetInnerHTML`/`innerHTML`, JWT lưu **HttpOnly cookie** (không lưu `localStorage`), `escapeHtml()` cho email, `sanitizeMessageContent()` cho chat, CSP trên API và đã bổ sung CSP cho SPA trên Nginx (**SEC-06**).
- **CSRF:** Double-Submit Cookie (`csrf_token` + header `X-CSRF-Token`) so sánh bằng `crypto.timingSafeEqual()`, miễn trừ request dùng header `Authorization: Bearer` và webhook có chữ ký.
- **File Uploads & Path Traversal:** Allowlist extension + MIME + magic bytes (`file-validation.js`), giới hạn Multer (`fileSize: 20 MB`, `files: 5`, `fields: 50`), sinh tên file bằng UUID ngẫu nhiên. Đã đồng bộ thông báo lỗi `20 MB` (**SEC-08**).
- **SSRF & Open Redirect:** `isSafeMediaUrl()` chặn `javascript:`/`data:`/`//evil.com`. Các lời gọi `fetch()` ở backend chỉ nhắm tới endpoint cố định (Google JWKS/OAuth, GitHub API, MoMo, Cloudflare Turnstile, S3 endpoint cấu hình qua env).
- **JWT & Refresh Token:** Khóa cứng `HS256`, kiểm tra `iss`/`aud`, `getJwtSecret()` fail-closed nếu thiếu hoặc ngắn hơn 32 ký tự ở production; từ chối `refresh`/`mfa_challenge` token tại API access.

### 2.5 Infrastructure
- **`docker-compose.prod.yml`:**
  - `postgres` và `redis` **không** mở port ra host (chỉ giao tiếp nội bộ).
  - `rustfs` chỉ bind console `127.0.0.1:9001:9001`.
  - `web` (Nginx) chỉ bind `127.0.0.1:${HTTP_PORT:-80}:80` (sau Caddy).
  - `backend` và `backup` có `no-new-privileges:true` và `cap_drop: [ALL]`. `backend` có `memory: 512M`, `cpus: 1.0`.
- **`backend/Dockerfile`:** Chạy bằng user non-root `USER node`, Node 24 Alpine.
- **`deploy/nginx/default.conf`:** Chặn request theo IP trực tiếp/Host lạ (`return 444`), chặn `/storage/(private|backups|exports)/` (`return 403`), tắt `server_tokens off`.

### 2.6 Payment Security (SePay & MoMo)
- **SePay Webhook (`POST /api/payments/webhook/sepay`):**
  - Fail-closed `401` khi thiếu `SEPAY_WEBHOOK_SECRET`.
  - Hỗ trợ HMAC-SHA256 trên `rawBody` kèm `X-SePay-Timestamp` (cửa sổ replay 5 phút) hoặc `Authorization: Apikey`.
  - Idempotency trên `sepay:<id>` trong `PaymentWebhookEvent`.
  - Khớp chính xác theo `payload.code` (không regex `content`), kiểm tra `transferType === 'in'`, tài khoản nhận, trạng thái chưa hết hạn, số tiền VND nguyên khớp tuyệt đối, chống trùng `provider_trans_id`, khóa hàng `LOCK.UPDATE` và chuyển trạng thái nguyên tử `Pending → Succeeded`.
- **MoMo IPN (`POST /api/payments/momo/callback`):**
  - Xác thực chữ ký HMAC-SHA256 bằng `timingSafeEqual`, fail-closed khi chưa cấu hình secret.
- **Tạo thanh toán (`POST /api/payments/create`):**
  - **Đã vá SEC-01:** Không bao giờ tin tưởng `amount`/`currency` từ client và bắt buộc kiểm tra quyền sở hữu `subscriptionId`.
- **Frontend redirect:** Không kích hoạt Premium dựa trên tham số URL redirect; quyền lợi chỉ kích hoạt qua webhook đã xác thực ở backend.

---

## 3. Checklist bao phủ OWASP Top 10

| Hạng mục OWASP | Tình trạng | Ghi chú |
|---|---|---|
| A01: Broken Access Control | **Tốt (đã vá SEC-01)** | RBAC DB-backed, ownership checks cho playlist/track/subscription/payment, CSRF double-submit. |
| A02: Cryptographic Failures | **Tốt** | HTTPS qua Caddy/Let's Encrypt, AES-256-GCM cho TOTP & backup, `scrypt` cho recovery codes, `bcrypt` cho password, SHA-256 cho OTP/CAPTCHA replay. |
| A03: Injection | **Tốt** | Sequelize ORM + static guard `orm-guard.spec.js`, sanitize chat, parameterized queries. |
| A04: Insecure Design | **Trung bình (đã vá SEC-01)** | Đã chặn client tự định giá thanh toán; còn lưu ý SEC-02 (bật Turnstile ở prod) & SEC-05 (IP rate limit song song). |
| A05: Security Misconfiguration | **Cần cải thiện** | Đã thêm CSP/HSTS Nginx (SEC-06). Cần bật `CAPTCHA_PROVIDER=turnstile` (SEC-02) và cân nhắc Redis password (SEC-07). |
| A06: Vulnerable Components | **Chưa xác minh CI** | Có `.github/dependabot.yml` và `.github/workflows/security.yml`; cần kiểm tra định kỳ `npm audit`. |
| A07: Identification & Auth Failures | **Tốt** | 2FA TOTP chống replay, OAuth state single-use + Google PKCE/OIDC RS256, Email OTP, JWT `HS256` fail-closed. |
| A08: Software & Data Integrity Failures | **Tốt** | Backup có SHA-256 + AES-256-GCM, webhook SePay/MoMo xác thực chữ ký HMAC-SHA256. |
| A09: Security Logging & Monitoring | **Tốt** | `logSecurityEvent()` dạng JSON structured, `AdminAuditLog`, webhook cảnh báo backup lỗi, không log secrets/tokens. |
| A10: SSRF | **Tốt** | `isSafeMediaUrl()`, allowlist các external API endpoint cố định, không fetch URL tự do từ người dùng. |
