# Phòng chống XSS (Cross-Site Scripting)

## Tổng quan

Dự án áp dụng nhiều lớp bảo vệ (defense-in-depth) để phòng chống **XSS** từ frontend, backend cho đến HTTP security headers, đồng thời giảm thiểu thiệt hại (blast radius) nếu xảy ra XSS bằng cách không lưu JWT trong `localStorage`.

## 1. Frontend (React)

- **Auto-escaping mặc định của React:** Toàn bộ mã nguồn trong `frontend/src/` không sử dụng `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, hoặc `document.write`.
- **Bảo vệ token xác thực:** Trong `frontend/src/utils/authTokenUtil.ts`, các hàm lưu JWT vào `localStorage` bị vô hiệu hóa hoàn toàn (no-op). `access_token` và `refresh_token` chỉ được lưu trong **HttpOnly cookie** do backend thiết lập, nên JavaScript phía trình duyệt không thể đọc/đánh cắp token.

## 2. Backend — Làm sạch & kiểm tra dữ liệu

| Thành phần | Đường dẫn | Cơ chế |
|---|---|---|
| Escape HTML email | `backend/src/security/file-validation.js` (`escapeHtml`) | Chuyển các ký tự `&`, `<`, `>`, `"`, `'` thành HTML entity trước khi nhúng vào email template (`auth.service.js`, `two-factor.service.js`). |
| Kiểm tra URL an toàn | `backend/src/security/file-validation.js` (`isSafeMediaUrl`) | Chỉ cho phép đường dẫn tương đối bắt đầu bằng `/` (không phải `//`) hoặc giao thức `http:` / `https:`; chặn `javascript:`, `data:` và các ký tự điều khiển. |
| Sanitize tin nhắn | `backend/src/messaging/messaging.security.js` (`sanitizeMessageContent`) | Loại bỏ null byte và ký tự điều khiển ASCII nguy hiểm, đồng thời mã hóa `<` và `>` thành `&lt;` và `&gt;`. |

## 3. HTTP Security Headers

### API Backend (`backend/src/main.js`)
- `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: no-referrer`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- `Strict-Transport-Security: max-age=31536000; includeSubDomains` (khi `NODE_ENV=production`)

### Nginx phục vụ SPA (`deploy/nginx/default.conf`)
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`

## Lưu ý cải thiện

- **Thiếu CSP cho trang SPA trên Nginx:** Hiện tại chỉ có response từ API backend trả về `Content-Security-Policy`. `deploy/nginx/default.conf` chưa thiết lập `Content-Security-Policy` cho ứng dụng React. Bổ sung CSP ở tầng Nginx sẽ giúp giảm thiểu thêm rủi ro thực thi script trái phép phía trình duyệt.
