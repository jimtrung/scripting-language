# Báo cáo Khắc phục Bảo mật & Hướng dẫn Triển khai (Security Remediation)

**Ngày cập nhật:** 2026-12-21  
**Liên kết báo cáo kiểm toán:** `docs/SECURITY_AUDIT.md`

---

## 1. Các bản vá đã triển khai trong phiên này

### SEC-01 (Critical): Chặn giả mạo số tiền thanh toán & gắn chéo subscription
- **File đã sửa:**
  - `backend/src/premium/payment.controller.js`
  - `backend/src/premium/payment.service.js`
- **Thay đổi:**
  - Tại `POST /api/payments/create`, loại bỏ hoàn toàn việc spread `...(body || {})` và **không tin tưởng `amount` / `currency` từ client**.
  - Bắt buộc suy diễn giá authoritative từ `UserSubscription` (sau khi kiểm tra `sub.user_id === userId`) hoặc từ bảng `SubscriptionPlan` đang active.
  - Bổ sung kiểm tra quyền sở hữu `subscriptionId` và định dạng UUID ngay bên trong `PaymentService.createPayment()` (defense-in-depth).
- **Test hồi quy mới:** `backend/src/premium/payment-security.spec.js` (4 test case: bỏ qua `amount=0`, chặn thanh toán subscription của user khác ở controller & service, chặn UUID không hợp lệ).

### SEC-03 (High): Sửa test hồi quy bảo mật bị lỗi
- **File đã sửa:** `backend/src/security/security.spec.js`
- **Thay đổi:** Cập nhật test `does not leak SMTP credentials in resendVerificationEmail` truyền đúng cặp tham số `(req, body)` và mock `captchaService`.

### SEC-06 (Medium): Bổ sung CSP & HSTS cho React SPA trên Nginx
- **File đã sửa:** `deploy/nginx/default.conf`
- **Thay đổi:** Thêm `Strict-Transport-Security: max-age=31536000; includeSubDomains` và `Content-Security-Policy` tương thích với Cloudflare Turnstile, `media.jimtrung.xyz`, `vietqr.app`, Google/GitHub avatars, WebSocket `wss://jimtrung.xyz`, và font Google.

### SEC-08 (Medium): Đồng bộ thông báo giới hạn kích thước audio
- **File đã sửa:** `backend/src/security/file-validation.js`
- **Thay đổi:** Sửa thông báo lỗi từ `"50 MB"` thành `"20 MB"` cho khớp với `MAX_AUDIO_BYTES = 20 * 1024 * 1024`.

---

## 2. Kết quả kiểm thử tự động

Lệnh đã chạy:
```powershell
npm --prefix backend test -- --testPathIgnorePatterns=auth.integration.spec.js
```

| Chỉ số | Trước khi vá | Sau khi vá |
|---|---|---|
| Test Suites | `1 failed, 22 passed / 23 total` | **`24 passed / 24 total`** |
| Tests | `1 failed, 218 passed / 219 total` | **`223 passed / 223 total`** |
| Thời gian chạy | ~16.8s | ~14.6s |

Các bộ kiểm thử bảo mật đã pass:
- `src/premium/payment-security.spec.js` (mới thêm)
- `src/security/security.spec.js`
- `src/security/production-security.spec.js`
- `src/security/turnstile.spec.js`
- `src/database/orm-guard.spec.js`
- `src/auth/two-factor.spec.js`
- `src/auth/otp-store.spec.js`
- `src/moderation/moderation-rbac.spec.js`
- `src/admin/admin-role.spec.js`
- `src/premium/sepay-vietqr.spec.js`
- `src/premium/premium.spec.js`

> **Lưu ý:** Kết quả pass test tự động **không chứng minh** ứng dụng miễn nhiễm với mọi lỗ hổng; các cấu hình production (Turnstile, firewall, Cloudflare WAF, xoay secrets) vẫn phải được thực hiện và xác minh trực tiếp trên VPS.

---

## 3. Các mục cần hoàn tất thủ công trước/khi deploy Production

1. **Bật Cloudflare Turnstile (SEC-02 — High):**  
   Bổ sung vào `/opt/resonance/.env.production`:
   ```env
   TURNSTILE_ENABLED=true
   CAPTCHA_PROVIDER=turnstile
   TURNSTILE_SITE_KEY=<site-key-tu-cloudflare-dashboard>
   TURNSTILE_SECRET_KEY=<secret-key-tu-cloudflare-dashboard>
   TURNSTILE_EXPECTED_HOSTNAME=jimtrung.xyz
   CAPTCHA_EXPECTED_HOSTNAME=jimtrung.xyz
   ```
   Đồng thời đảm bảo `frontend` được build với `VITE_TURNSTILE_SITE_KEY` nếu frontend đọc key ở build-time.

2. **Kiểm tra an toàn secret (SEC-04 — High):**
   - Xác nhận `.env.production` nằm trong `.gitignore` và chưa bao giờ được push lên Git.
   - Nếu có nghi ngờ lộ credential (DB, JWT, SMTP, OAuth, Cloudflare API Token, SePay secret), hãy xoay (rotate) toàn bộ.

3. **Bổ sung IP Rate Limit song song (SEC-05 — Medium):**
   - Thiết lập rate limit rule trên **Cloudflare WAF** cho `/backend/auth/*` (10–20 req/phút/IP) **hoặc** bổ sung `limit_req_zone` theo IP trong `deploy/nginx/default.conf`.

4. **Bật mật khẩu Redis & giới hạn tài nguyên container (SEC-07, SEC-10):**
   - Đặt `REDIS_PASSWORD` và thêm `--requirepass ${REDIS_PASSWORD}` trong `docker-compose.prod.yml`.
   - Bổ sung `deploy.resources.limits` cho các container còn lại (`web`, `postgres`, `redis`, `rustfs`, `backup`).

5. **Bảo vệ Origin IP trên VPS (SEC-11):**
   - Cấu hình UFW / Cloud Firewall chỉ chấp nhận kết nối tới cổng `80`/`443` từ dải IP của Cloudflare (hoặc chuyển sang Cloudflare Tunnel).

---

## 4. Hướng dẫn triển khai Production

```bash
cd /opt/resonance

# 1. Cập nhật mã nguồn mới nhất
git pull origin master

# 2. Kiểm tra .env.production đã bật TURNSTILE_ENABLED=true & CAPTCHA_PROVIDER=turnstile
grep -E '^(CAPTCHA_PROVIDER|TURNSTILE_ENABLED|DISABLE_RATE_LIMIT|SKIP_EMAIL_VERIFICATION)=' .env.production

# 3. Rebuild và khởi động lại stack
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build

# 4. Kiểm tra Nginx config & reload Caddy
docker compose -f docker-compose.prod.yml exec web nginx -t
sudo systemctl reload caddy

# 5. Kiểm tra nhanh health & CAPTCHA config công khai
curl -fsS https://jimtrung.xyz/health
curl -fsS https://jimtrung.xyz/backend/auth/captcha/config
```

Kết quả mong đợi của `/backend/auth/captcha/config` phải là `"enabled": true` và `"provider": "turnstile"`.
