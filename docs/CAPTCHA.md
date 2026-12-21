# CAPTCHA & Chống Bot (Cloudflare Turnstile / reCAPTCHA)

## Tổng quan

Hệ thống chống bot được cài đặt tại `backend/src/security/captcha.service.js`, hỗ trợ **Cloudflare Turnstile** (ưu tiên chính) và **Google reCAPTCHA** (tương thích dự phòng). Cơ chế hoạt động theo mô hình **kích hoạt theo rủi ro (risk-based)**, chống dùng lại token (replay protection) và **fail-secure** khi dịch vụ xác minh gián đoạn.

## Các file liên quan

| Thành phần | Đường dẫn | Vai trò |
|---|---|---|
| Captcha Service | `backend/src/security/captcha.service.js` | Giải quyết cấu hình, trích xuất token, chống replay qua Redis, theo dõi đăng nhập sai và xác minh token với provider. |
| Auth Controller | `backend/src/auth/auth.controller.js` | Gọi `recordFailedLogin(username, remoteIp)` khi đăng nhập sai và `clearFailedLogin()` khi thành công. |
| Docker Compose | `docker-compose.prod.yml` | Truyền các biến `CAPTCHA_*` vào container `backend` (`CAPTCHA_PROVIDER` mặc định là `none`). |

## Cơ chế bảo mật chính

### 1. Trích xuất token linh hoạt
`extractToken()` chấp nhận token từ:
- Body: `cf-turnstile-response`, `turnstileToken`, `captchaToken`, `captcha_token`
- Header: `x-turnstile-token`, `x-captcha-token`
- Query: `turnstileToken`, `captchaToken`

### 2. Chống Replay Attack (Single-use token)
- Token được băm **SHA-256** và đánh dấu đã sử dụng trên Redis bằng lệnh nguyên tử:
  `SET captcha:used:<sha256> 1 EX 300 NX` (TTL `5` phút, fallback in-memory nếu Redis chưa sẵn sàng).
- Mọi lần gửi lại cùng một token sẽ bị từ chối.

### 3. Kích hoạt theo rủi ro (Risk-based Trigger)
- Theo dõi số lần đăng nhập thất bại theo cặp **`identifier | remoteIp`** (`captcha:login_fail:<sha256>`, TTL `15` phút).
- Khi đạt ngưỡng **`3` lần sai** (`LOGIN_FAILURE_THRESHOLD = 3`), response trả về `code: 'CAPTCHA_REQUIRED'` và `captchaRequired: true`.
- Xóa bộ đếm ngay khi đăng nhập thành công.

### 4. Xác minh chặt chẽ phía server
- Kiểm tra `success === true` từ API nhà cung cấp.
- Kiểm tra `challenge_ts` còn hạn (tối đa **`5` phút**).
- Kiểm tra allowlist `hostname` (`TURNSTILE_EXPECTED_HOSTNAME` / `CAPTCHA_EXPECTED_HOSTNAME`).
- Kiểm tra `action` khớp ngữ cảnh (nếu có yêu cầu).
- Kiểm tra `score >= CAPTCHA_MIN_SCORE` (mặc định `0.5` đối với reCAPTCHA).

### 5. Fail-secure & Bảo vệ log
- Timeout khi gọi endpoint xác minh là **`10` giây**; nếu provider lỗi hoặc không phản hồi, trả HTTP `503 Service Unavailable` (`CAPTCHA_UNAVAILABLE`) thay vì cho qua.
- Không bao giờ ghi raw secret key hoặc raw CAPTCHA token vào log.

## Lưu ý quan trọng trong cấu hình `.env.production`

Trong `docker-compose.prod.yml`, `CAPTCHA_PROVIDER` mặc định là `none`. Hiện tại `.env.production` **chỉ khai báo `CAPTCHA_SECRET_KEY`**, chưa có `CAPTCHA_PROVIDER=turnstile`, `TURNSTILE_ENABLED=true`, `TURNSTILE_SECRET_KEY`, hay `CAPTCHA_SITE_KEY`.

Theo logic `getConfig()` trong `backend/src/security/captcha.service.js`, CAPTCHA hiện đang **tắt (`enabled: false`)** ở production. Để kích hoạt đầy đủ, cần bổ sung:
- `CAPTCHA_PROVIDER=turnstile` (hoặc `TURNSTILE_ENABLED=true`)
- `CAPTCHA_SITE_KEY` (hoặc `TURNSTILE_SITE_KEY`)
- `CAPTCHA_EXPECTED_HOSTNAME=jimtrung.xyz` (khuyến nghị)
