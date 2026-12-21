# Phòng chống CSRF (Cross-Site Request Forgery)

## Tổng quan

Hệ thống phòng chống **CSRF** bằng mô hình **Double-Submit Cookie**, được cài đặt trong `backend/src/security/csrf.middleware.js` và đăng ký toàn cục (global middleware) tại `backend/src/main.js` (`app.use(createCsrfMiddleware())`).

## Các file liên quan

| Thành phần | Đường dẫn | Vai trò |
|---|---|---|
| CSRF Middleware | `backend/src/security/csrf.middleware.js` | Sinh token, set cookie `csrf_token`, xác thực header `X-CSRF-Token` bằng `timingSafeEqual` và ghi log vi phạm. |
| Đăng ký toàn cục | `backend/src/main.js` | Kích hoạt middleware cho toàn bộ request vào backend. |
| Endpoint cấp token | `backend/src/auth/auth.controller.js` (`GET /auth/csrf`) | Cấp hoặc trả về `csrf_token` hiện tại cho SPA frontend. |

## Cơ chế hoạt động

1. **Cấp phát token:** `GET /auth/csrf` sinh token ngẫu nhiên 24 bytes (hex) và lưu vào cookie `csrf_token` với các thuộc tính:
   - `httpOnly: false` (để JavaScript phía SPA đọc và gửi lại trong header)
   - `sameSite: 'lax'`
   - `secure: true` (khi `NODE_ENV=production`)
   - `maxAge`: 7 ngày
   - `path: '/'`
2. **Xác thực trên các request thay đổi dữ liệu:** Với các method không an toàn (`POST`, `PUT`, `PATCH`, `DELETE`), nếu request có cookie xác thực (`access_token` hoặc `refresh_token`), middleware bắt buộc header `X-CSRF-Token` phải khớp với cookie `csrf_token`.
3. **Chống Timing Attack:** So sánh cookie và header bằng `crypto.timingSafeEqual()`.
4. **Xử lý khi không hợp lệ:** Trả HTTP `403 Invalid or missing CSRF token` và ghi sự kiện bảo mật `csrf_validation_failed` (mức `high`).

## Các trường hợp miễn trừ

- **Safe HTTP methods:** `GET`, `HEAD`, `OPTIONS`.
- **Header `Authorization: Bearer ...`:** Không được trình duyệt gửi tự động nên không chịu rủi ro CSRF.
- **Request không có auth cookie:** Không gắn `access_token` hay `refresh_token`.
- **Endpoint công khai & webhook đã ký:**
  - `/auth/signin`, `/auth/login`, `/auth/signup`, `/auth/register`
  - `/auth/forgot-password`, `/auth/reset-password`
  - `/auth/verify-email`, `/auth/resend-verification-email`
  - `/auth/2fa/verify`, `/auth/2fa/recovery`, `/auth/2fa/verify-login`
  - `/api/payments/momo/callback`, `/api/payments/webhook/sepay`
