# Rate Limiting (Giới hạn tần suất request)

## Tổng quan

Hiện tại hệ thống **không** áp dụng đồng thời hai lớp IP rate limit và account rate limit độc lập cho cùng một request. Thay vào đó, backend sử dụng **một bộ rate limiter duy nhất theo thứ tự ưu tiên** — ưu tiên định danh **tài khoản / người dùng** trước, và chỉ fallback về **IP** khi request hoàn toàn ẩn danh.

Mục tiêu thiết kế này là tránh ảnh hưởng chéo giữa các người dùng dùng chung mạng NAT/Wi-Fi.

## Thứ tự xác định đối tượng giới hạn (`resolveRateLimitSubject`)

Trong `backend/src/security/rate-limit.js`, mỗi request sẽ được gán **một** khóa (key) theo thứ tự ưu tiên:

1. **Người dùng đã đăng nhập:** `user:<userId>` (lấy từ JWT)
2. **Định danh tài khoản:** `account:<username|email|identifier>` (lấy từ `req.body` ở các endpoint xác thực)
3. **MFA challenge:** `mfa:<jti|sub>` (từ `mfaToken` hoặc cookie `mfa_challenge` hợp lệ)
4. **Phiên trình duyệt:** `session:<sha256-prefix>` (từ cookie `csrf_token`)
5. **IP fallback:** `anon:<ip>` — **chỉ** dùng khi không có bất kỳ thông tin định danh nào ở trên

## Lưu trữ & chặn tạm thời

- **Backend lưu trữ:** Dùng **Redis** (hoạt động phân tán khi chạy nhiều instance), có fallback sang bộ nhớ in-memory khi Redis chưa sẵn sàng.
- **Chặn tạm thời (temporary block):** Sau `RATE_LIMIT_BLOCK_STRIKES` lần vi phạm (mặc định `5`) trong cửa sổ 15 phút, đối tượng (`subject`) sẽ bị chặn tạm thời trong `RATE_LIMIT_BLOCK_MINUTES` phút (mặc định `30`).
- **Headers phản hồi:** Trả về HTTP `429 Too Many Requests` kèm `Retry-After`, `X-RateLimit-Limit`, `X-RateLimit-Remaining`.
- **Biến môi trường tắt/bật:** `DISABLE_RATE_LIMIT` (phải giữ `false` ở production).

## Các bộ limiter theo endpoint (`backend/src/main.js`)

| Limiter | Endpoint áp dụng | Cửa sổ mặc định | Số request tối đa |
|---|---|---|---|
| `auth-signin` | `/auth/signin`, `/auth/login`, `/auth/refresh` | 15 phút | 20 |
| `auth-signup` | `/auth/signup`, `/auth/register` | 15 phút | 15 |
| `auth-recovery` | `/auth/forgot-password`, `/auth/reset-password`, `/auth/verify-email`, `/auth/resend-verification-email` | 15 phút | 10 |
| `auth-2fa` | `/auth/2fa` | 15 phút | 10 |
| `auth-oauth` | `/auth/oauth`, `/auth/google` | 15 phút | 20 |
| `api-search` | `/search` | 1 phút | 60 |
| `api-upload` | `POST /track` | 15 phút | 20 |
| `api-messaging-send` | `POST /api/conversations` | 1 phút | 60 |
| `api-music-reports` | `POST /api/tracks/*/reports` | 15 phút | 10 |
| `api-payment-create` | `POST /api/payments/create`, `/api/subscriptions/(checkout\|renew\|switch-interval)` | 15 phút | 20 |
| `api-general` | Toàn bộ các route còn lại | 1 phút | 200 |

## Các giới hạn bổ sung khác

- **Email OTP** (`backend/src/auth/otp-store.js`): tối đa `5` lần nhập sai / email, thời gian chờ gửi lại `60` giây.
- **MFA challenge** (`backend/src/auth/two-factor.service.js`): tối đa `5` lần nhập sai / challenge (TTL 5 phút).
- **CAPTCHA khi đăng nhập sai** (`backend/src/auth/auth.controller.js`, `backend/src/security/captcha.service.js`): kích hoạt sau `3` lần đăng nhập thất bại trong `15` phút.
- **WebSocket messaging** (`backend/src/messaging/messaging.gateway.js`): mặc định `20` tin nhắn / `10` giây.

## Hạn chế bảo mật cần lưu ý

Vì khóa tài khoản / phiên **thay thế** khóa IP thay vì xếp chồng cùng nhau — và cả `deploy/nginx/default.conf` lẫn `deploy/Caddyfile` đều **chưa** cấu hình giới hạn theo IP (`limit_req`) — một địa chỉ IP tấn công vẫn có thể:

- Thử nhiều `username`/`email` khác nhau (password spraying / credential stuffing) mà không bị chặn bởi trần IP cứng.
- Gửi cookie `csrf_token` giả khác nhau để xoay khóa `session:<hash>` khi gọi các endpoint không yêu cầu đăng nhập.

Để khắc phục triệt để, nên bổ sung thêm một lớp **IP rate limit song song** (ở Nginx/Caddy hoặc middleware riêng) bên cạnh giới hạn theo tài khoản hiện tại.
