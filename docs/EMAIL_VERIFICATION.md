# Xác minh Email (Email Verification)

## Tổng quan

Hệ thống xác minh email sử dụng mã **OTP 6 chữ số** được sinh an toàn bằng CSPRNG và lưu trên **Redis** dưới dạng băm **SHA-256**, kết hợp giới hạn thử sai, cooldown gửi lại, rate limiting, chống timing attack và chống dò tìm tài khoản (email enumeration).

## Các file chính

| Thành phần | Đường dẫn | Vai trò |
|---|---|---|
| OTP Store (Redis) | `backend/src/auth/otp-store.js` | Sinh OTP 6 chữ số, băm SHA-256, lưu vào Redis với TTL, theo dõi số lần thử sai và cooldown gửi lại. |
| Auth Service | `backend/src/auth/auth.service.js` | Xử lý `verifyEmail()`, `resendVerificationEmail()`, gửi email OTP (có escape HTML) và tích hợp 2FA. |
| Mailer | `backend/src/auth/mailer.js` | Gửi email qua SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM`). |
| Rate Limiter | `backend/src/main.js` | Áp dụng limiter `auth-recovery` (`10` request / `15` phút) cho `/auth/verify-email` và `/auth/resend-verification-email`. |

## Cấu trúc khóa Redis

| Mục đích | Key | Thời hạn (TTL) |
|---|---|---|
| Mã OTP đã băm SHA-256 | `otp:verify:<email>` | `600` giây (10 phút) |
| Số lần nhập sai | `otp:verify:attempts:<email>` | `600` giây (10 phút) |
| Thời gian chờ gửi lại | `otp:verify:cooldown:<email>` | `60` giây |

## Cơ chế bảo mật chính

1. **Sinh OTP an toàn mật mã:** Sử dụng `crypto.randomInt(100000, 1000000)` thay vì `Math.random()`.
2. **Không lưu plaintext:** Chỉ lưu bản băm **SHA-256** của OTP trong Redis.
3. **Chống brute-force:** Giới hạn tối đa **`5` lần nhập sai** (`OTP_MAX_ATTEMPTS = 5`). Khi vượt ngưỡng, OTP và bộ đếm lập tức bị xóa khỏi Redis; người dùng buộc phải yêu cầu mã mới.
4. **Chống Timing Attack:** So sánh hash bằng `crypto.timingSafeEqual()`.
5. **Chống spam gửi lại:**
   - Cooldown **`60` giây** giữa các lần gửi lại (`OTP_RESEND_COOLDOWN_SECONDS = 60`), trả HTTP `429` nếu chưa hết chờ.
   - Kết hợp với rate limiter `auth-recovery` (`10` request / `15` phút).
6. **Chống dò email (Anti-enumeration):**
   - `verifyEmail()` trả thông báo lỗi chung `"Invalid or expired verification code"` khi email không tồn tại hoặc OTP sai.
   - `resendVerificationEmail()` chỉ gửi email khi tài khoản tồn tại và `is_verified = false`.
7. **Dùng một lần (Single-use):** Sau khi xác minh thành công, xóa ngay cả 3 key (`otp`, `attempts`, `cooldown`) trên Redis.
8. **Fail-secure:** Khi Redis gặp sự cố, hệ thống trả HTTP `503 Service Unavailable` thay vì bỏ qua bước xác minh.
9. **Tích hợp 2FA:** Nếu tài khoản đã bật 2FA, sau khi xác minh email thành công hệ thống phát hành `mfa_challenge` thay vì cấp access/refresh token ngay.
10. **Cấu hình production:** Biến môi trường `SKIP_EMAIL_VERIFICATION` phải đặt `false` trong `.env.production`.
