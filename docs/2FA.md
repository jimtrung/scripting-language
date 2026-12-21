# Xác thực hai yếu tố (2FA / TOTP)

## Tổng quan

Hệ thống **2FA (Two-Factor Authentication)** được triển khai theo chuẩn **TOTP (RFC 6238)**, tương thích với Google Authenticator, Microsoft Authenticator, Authy và 1Password, kết hợp với **10 mã khôi phục dùng một lần (recovery codes)**.

## Các file chính

| Thành phần | Đường dẫn | Vai trò |
|---|---|---|
| TOTP & Crypto helpers | `backend/src/security/totp.js` | Sinh secret Base32, xác thực TOTP, tạo URI `otpauth://` và QR code nội bộ, mã hóa/giải mã secret bằng AES-256-GCM, sinh và băm recovery codes bằng `scrypt`. |
| 2FA Service | `backend/src/auth/two-factor.service.js` | Quản lý vòng đời đăng ký 2FA (pending → active), xác thực mã TOTP / recovery code, chống replay, quản lý MFA login challenge và gửi email cảnh báo. |

## Cơ chế mã hóa & lưu trữ

- **TOTP Secret:**
  - Sinh ngẫu nhiên 160-bit (`crypto.randomBytes(20)`), mã hóa Base32.
  - Chuẩn TOTP: `SHA1`, `6` chữ số, chu kỳ `30` giây (`window = ±1`).
  - Được mã hóa trước khi lưu DB bằng **AES-256-GCM** theo định dạng `v1:<ivHex>:<tagHex>:<ctHex>`.
  - Khóa mã hóa 32-byte được lấy từ biến môi trường `TOTP_ENCRYPTION_KEY` (lưu ngoài database). Ở production bắt buộc phải cấu hình biến này.
- **QR Code:**
  - Sinh trực tiếp trên backend dưới dạng PNG data URL bằng thư viện `qrcode`.
  - Không gửi secret hoặc `otpauth://` URI sang dịch vụ QR bên thứ ba.
- **Recovery Codes:**
  - Sinh **10 mã** định dạng `XXXXX-XXXXX` (40-bit entropy).
  - Chỉ hiển thị **1 lần duy nhất** khi bật 2FA.
  - Băm bằng **`scrypt`** với salt ngẫu nhiên 16-byte riêng cho từng mã (`scrypt:<saltHex>:<derivedHex>`).
  - Đánh dấu `used_at` khi đã dùng; không thể tái sử dụng.

## Quy trình hoạt động & cơ chế bảo vệ

### 1. Đăng ký 2FA (2 bước an toàn)
1. `beginSetup(userId)`: Sinh secret mới và lưu vào `two_factor_pending_secret_encrypted` (không ghi đè hoặc tắt cấu hình 2FA đang bật).
2. `verifyAndEnable(userId, code)`: Xác thực một mã TOTP 6 chữ số hợp lệ đối với pending secret. Khi đúng, chạy **transaction** để bật `two_factor_enabled = true`, chuyển secret sang `two_factor_secret_encrypted`, xóa pending secret, lưu `two_factor_last_used_step`, và tạo 10 recovery codes mới.

### 2. Chống Replay Attack & Race Condition
- Mỗi lần xác thực TOTP thành công, hệ thống lưu `two_factor_last_used_step`.
- Cập nhật **nguyên tử (atomic update)** với điều kiện `two_factor_last_used_step IS NULL OR two_factor_last_used_step < matchedStep`.
- Nếu hai request gửi cùng một mã TOTP đồng thời hoặc gửi lại mã cũ, request thứ hai sẽ bị từ chối và ghi log `2fa_replay_blocked` (mức `high`).

### 3. MFA Login Challenge
- `mfa_challenge` là JWT thời hạn ngắn **5 phút** (`MFA_CHALLENGE_TTL_SEC = 300`).
- Giới hạn tối đa **5 lần nhập sai** (`MFA_CHALLENGE_MAX_ATTEMPTS = 5`); vượt ngưỡng sẽ xóa challenge, ghi log `2fa_challenge_locked` và trả HTTP `429`.
- Endpoint `/auth/2fa` có rate limiter riêng (`auth-2fa`: mặc định `10` request / `15` phút).

### 4. Chống Timing Attack & Bảo vệ log
- So sánh mã TOTP và hash recovery code bằng `crypto.timingSafeEqual()`.
- Không bao giờ ghi raw secret hoặc recovery code vào log.
- Gửi email cảnh báo người dùng khi bật 2FA hoặc khi có recovery code được sử dụng.
