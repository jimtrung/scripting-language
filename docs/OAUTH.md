# OAuth 2.0 & OpenID Connect (OIDC)

## Tổng quan

Hệ thống triển khai đăng nhập **OAuth 2.0 / OIDC** trong `backend/src/auth/oauth.service.js`, hỗ trợ hai nhà cung cấp là **Google** và **GitHub**. Thiết kế tập trung phòng chống CSRF, authorization code interception, token giả mạo và chiếm đoạt tài khoản (account takeover) qua email.

## Các nhà cung cấp hỗ trợ

| Provider | Biến môi trường cấu hình | Redirect URL mặc định |
|---|---|---|
| Google | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URL` | `${APP_BASE_URL}/auth/oauth/google/callback` |
| GitHub | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_REDIRECT_URL` | `${APP_BASE_URL}/auth/oauth/github/callback` |

## Các cơ chế bảo mật chính

### 1. Authorization Code Flow + PKCE (S256)
- `generatePkcePair()` sinh `code_verifier` (32 bytes ngẫu nhiên, mã hóa Base64URL) và `code_challenge = SHA-256(verifier)` cho luồng Google OAuth.
- Quá trình đổi `code` lấy token luôn diễn ra ở phía server bằng `client_secret` và `code_verifier` (không lộ token ra trình duyệt qua URL).

### 2. Chống CSRF bằng `state` dùng một lần (Single-use)
- `state` (24 bytes ngẫu nhiên) được lưu trong **Redis** với TTL **10 phút** (`OAUTH_STATE_TTL_SEC = 600`), fallback in-memory nếu Redis chưa sẵn sàng.
- Ngay khi callback đọc `state`, khóa sẽ bị xóa lập tức (`_consumeState`) để không thể tái sử dụng.
- Nếu `state` không tồn tại, hết hạn hoặc sai provider, request bị từ chối (`401`) và ghi log `oauth_invalid_state` (mức `high`).

### 3. Xác thực chữ ký OIDC ID Token (Google)
- Hàm `verifyGoogleIdToken()` xác minh trực tiếp chữ ký `RS256` bằng public key lấy từ **Google JWKS** (`https://www.googleapis.com/oauth2/v3/certs`, cache 1 giờ).
- Kiểm tra đầy đủ các claim:
  - `alg === 'RS256'` và có `kid`
  - `iss` ∈ `['https://accounts.google.com', 'accounts.google.com']`
  - `aud === GOOGLE_CLIENT_ID`
  - `exp` chưa hết hạn (dung sai 60s)
  - `nonce` khớp với giá trị đã lưu trong `state` (chống replay)
  - `email_verified === true`

### 4. Bắt buộc email đã xác minh (GitHub)
- Sau khi đổi token, server gọi `/user` và `/user/emails` trên GitHub API.
- Chỉ chấp nhận email có `verified: true` (ưu tiên `primary`).

### 5. Chống Account Takeover khi liên kết tài khoản
- **Không tự động liên kết theo email:** Nếu email trả về từ OAuth đã tồn tại ở một tài khoản local chưa liên kết, hệ thống **từ chối** với HTTP `409 Conflict` và ghi log `oauth_unsafe_email_link_blocked`.
- Người dùng phải đăng nhập bằng mật khẩu trước rồi chủ động liên kết provider (chế độ `linkUserId` có xác thực).
- Không cho phép liên kết một tài khoản OAuth đã gắn với người dùng khác.
- Tạo mới `User`, `Profile`, và `UserOAuthAccount` được thực hiện nguyên tử trong `withOrmTransaction`.

### 6. Rate Limiting
- Các route `/auth/oauth` và `/auth/google` được bảo vệ bởi limiter riêng `auth-oauth` (mặc định `20` request / `15` phút).

## Ghi chú cải thiện

- Luồng **GitHub OAuth** hiện dùng `state` (single-use) và `client_secret`, nhưng chưa gửi PKCE (`code_challenge` / `code_verifier`) như luồng Google.
