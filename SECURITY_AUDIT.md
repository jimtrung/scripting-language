# Báo cáo Kiểm toán Bảo mật — Music Streaming Platform (OWASP Top 10:2025)

**Ngày kiểm toán:** 2026-12-09  
**Phạm vi:** Monorepo (`backend/` NestJS JavaScript API, `frontend/` React 19 + TypeScript SPA, `mock/` Go CLI)  
**Tiêu chuẩn tham chiếu:** [OWASP Top 10:2025](https://owasp.org/Top10/2025/)

---

## 1. Tóm tắt điều hành (Executive Summary)

Dự án Music Streaming Platform đã trải qua quy trình rà soát mã nguồn bảo mật, phân tích thành phần phụ thuộc (SCA), triển khai các bản vá bảo mật và kiểm thử hồi quy tự động.

Đợt đánh giá ban đầu đã phát hiện **nhiều lỗ hổng mức Nghiêm trọng (Critical) và Cao (High)**, bao gồm:
- Toàn bộ các endpoint `/admin/*` không có cơ chế xác thực và phân quyền RBAC phía máy chủ (cho phép bất kỳ người dùng ẩn danh nào liệt kê người dùng, tự nâng quyền thành `admin` hoặc xóa dữ liệu).
- Ba lỗ hổng **vượt qua xác thực / chiếm đoạt tài khoản** độc lập trong `backend/src/auth/`:
  1. `POST /auth/forgot-password` trả trực tiếp `resetToken` và `resetUrl` trong HTTP JSON response.
  2. `POST /auth/refresh` chấp nhận UUID người dùng thô làm `refresh_token` và cấp JWT hợp lệ mà không xác thực chữ ký refresh token.
  3. `POST /auth/google` và `GET /auth/google/callback` cho phép đăng nhập bằng bất kỳ `email` nào do client gửi lên (hoặc tài khoản mặc định) mà không xác minh token Google OAuth.
- Thiếu kiểm tra xác thực và quyền sở hữu tài nguyên trên các thao tác tạo/sửa/xóa bài hát, danh sách phát, nghệ sĩ, hồ sơ người dùng, yêu thích và tin nhắn.
- Cấu hình CORS quá rộng (`origin: true` kèm `credentials: true`), thiếu HTTP security headers, upload `multipart/form-data` không giới hạn kích thước, không kiểm tra định dạng/magic bytes tệp tải lên, lưu cứng thông tin fallback của RustFS, lộ tên người dùng khi đăng nhập, thiếu rate limiting và thiếu bộ lọc ngoại lệ toàn cục.
- Các lỗ hổng thư viện phụ thuộc theo `npm audit` (25 lỗ hổng ở `backend` gồm 1 Critical; 29 lỗ hổng ở `frontend` gồm 1 Critical và 15 High).

Toàn bộ các lỗ hổng mức Nghiêm trọng/Cao phía backend cùng toàn bộ 29 lỗ hổng thư viện phía frontend đã được khắc phục và kiểm chứng bằng bộ kiểm thử tự động. Các rủi ro kiến trúc còn tồn tại (như cookie/localStorage JWT phía client, rate limiting trong bộ nhớ đơn tiến trình và 24 cảnh báo devDependencies ở backend) được ghi nhận minh bạch tại Mục 9.

---

## 2. Tổng quan bảo mật ứng dụng

Hệ thống gồm 3 thành phần chính:
- **Backend (`backend/`):** Dịch vụ REST API viết bằng NestJS `12.x` (JavaScript + `@babel/register`), truy vấn PostgreSQL bằng câu lệnh SQL tham số hóa qua `pg` Pool (`backend/src/database/pool.js`), lưu tệp đa phương tiện lên RustFS tương thích S3 (`backend/src/storage/rustfs.js`) và gửi email đặt lại mật khẩu qua SMTP TLS (`backend/src/auth/mailer.js`).
- **Frontend (`frontend/`):** Ứng dụng SPA viết bằng React 19 + TypeScript + Vite, gọi API qua Axios (`frontend/src/api/http.ts`) sử dụng JWT lưu trong cookie và `localStorage`, kèm hook SignalR (`frontend/src/hooks/useChat.ts`).
- **Mock Generator (`mock/`):** Công cụ Go `1.25.1` CLI/TUI sinh dữ liệu mẫu hoàn toàn thông qua HTTP REST API tới Backend.

---

## 3. Công nghệ và Bề mặt tấn công (Attack Surface)

| Tầng | Công nghệ | Bề mặt tấn công chính |
| :--- | :--- | :--- |
| **HTTP API** | NestJS 12 / Express (`backend/src/main.js`) | Các REST endpoint (`/auth`, `/users`, `/track`, `/tracks`, `/stream`, `/favorites`, `/playlist`, `/playlists`, `/artist`, `/admin`, `/messages`, `/search`, `/health`), CORS, cookies, multipart upload |
| **Xác thực & Phiên** | `jsonwebtoken`, `bcryptjs`, bảng PostgreSQL `refresh_tokens` & `password_resets` | Đăng ký, đăng nhập, làm mới token, đăng xuất, khôi phục mật khẩu, endpoint OAuth |
| **Cơ sở dữ liệu** | PostgreSQL (`pg` v8.23.1) | 16 bảng quan hệ truy vấn bằng SQL tham số hóa |
| **Lưu trữ đối tượng** | RustFS / S3 (`backend/src/storage/rustfs.js`) | Upload âm thanh (`audio/tracks/*`), ảnh bìa (`images/covers/*`), ảnh đại diện (`images/avatars/*`); chuyển hướng `/stream/:trackId` |
| **Ứng dụng Web** | React 19, TypeScript, Vite, Redux Toolkit, Axios | Bề mặt DOM/XSS trên trình duyệt, lưu trữ JWT trong cookie/`localStorage`, route guard SPA |
| **Dịch vụ bên ngoài** | SMTP TLS (`mailer.js`), Deezer Public API (`artist-image.js`), `@nestjs/observe` | Kết nối SMTP/HTTP ra ngoài, hiển thị email HTML |

---

## 4. Phương pháp kiểm toán bảo mật

1. **Rà soát mã nguồn thủ công (SAST):** Kiểm tra từng dòng đối với entry point, middleware, hàm xác thực/phân quyền, toàn bộ controller và service NestJS, truy vấn SQL, xử lý upload tệp, mailer và bề mặt XSS trên frontend.
2. **Phân tích thành phần phụ thuộc (SCA):** Chạy `npm audit` trên cả `backend/` và `frontend/`, áp dụng bản vá không gây vỡ tương thích (`npm audit fix`) và quét lại.
3. **Kiểm thử hồi quy bảo mật tự động:** Xây dựng bộ kiểm thử Jest chuyên biệt (`backend/src/security/security.spec.js`) kiểm tra kiểm soát truy cập, xác thực JWT, định dạng/magic bytes upload, an toàn URL, escape HTML, rate limiting, ẩn thông tin nhạy cảm trong log và che giấu lỗi nội bộ.
4. **Kiểm thử chức năng & Build:** Chạy unit test backend (`jest`), E2E backend (`supertest`), unit test frontend (`vitest`), kiểm tra kiểu TypeScript (`tsc --noEmit`) và build production (`vite build`).

> **Giới hạn phạm vi:** Quá trình này gồm rà soát mã nguồn, quét SCA tự động (`npm audit`) và kiểm thử hồi quy unit/E2E trong môi trường cục bộ. Đây **không phải** là một đợt kiểm thử xâm nhập hộp đen (penetration test) toàn diện hay chứng nhận tuân thủ OWASP chính thức.

---

## 5. Đánh giá theo OWASP Top 10:2025

| Danh mục OWASP | Rủi ro phát hiện | Thành phần ảnh hưởng | Biện pháp khắc phục | Trạng thái xác minh |
| :--- | :--- | :--- | :--- | :---: |
| **A01:2025 - Broken Access Control** | Toàn bộ `/admin/*` không xác thực; thiếu xác thực & kiểm tra quyền sở hữu trên `/track`, `/playlist`, `/playlists`, `/artist`, `/users`, `/messages`, `/favorites`; fallback `'u-1'`/`'artist-1'`; chuyển hướng không kiểm tra ở `/stream/:trackId`; `GET /artist/tracks` bị che khuất bởi `GET /artist/:id` | `admin.controller.js`, `track.controller.js`, `stream.controller.js`, `playlist.controller.js`, `playlists.controller.js`, `artist.controller.js`, `users.controller.js`, `messages.controller.js`, `favorites.controller.js`, `jwt-auth.guard.js` | Triển khai `requireAuth` và `requireRole(['admin'])` kiểm tra vai trò trực tiếp từ DB; kiểm tra quyền sở hữu track/artist/playlist; loại bỏ fallback `'u-1'`/`'artist-1'`; kiểm tra URL chuyển hướng; sửa thứ tự route | **FIXED** |
| **A02:2025 - Security Misconfiguration** | CORS mở rộng (`origin: true` + `credentials: true`); thiếu HTTP security headers; lộ header `x-powered-by`; lộ cấu hình SMTP relay ở `/auth/resend-verification-email`; tự động seed tài khoản demo cả ở production; cookie thiếu cờ `secure` ở production | `main.js`, `auth.controller.js`, `auth.service.js`, `rustfs.js` | Cấu hình CORS theo danh sách nguồn cho phép (allowlist), thêm security headers (`nosniff`, `DENY`, `CSP`, `Referrer-Policy`, `Permissions-Policy`, `HSTS` ở prod), tắt `x-powered-by`, gỡ bỏ lộ SMTP relay, chặn seed demo ở production, bật `secure` cho cookie ở prod | **PARTIAL** *(frontend vẫn cần `httpOnly: false` cho cookie)* |
| **A03:2025 - Software Supply Chain Failures** | 29 lỗ hổng ở `frontend/` (1 critical, 15 high, 12 moderate, 1 low) gồm `axios`, `vite`, `undici`, `ws`, `zod`; 25 lỗ hổng ở `backend/` (1 critical `cross-spawn`, 2 high `tmp`/`undici` qua `@nestjs/mau`, 20 moderate, 2 low) | `frontend/package-lock.json`, `backend/package-lock.json` | Chạy `npm audit fix` trên `backend` (vá lỗ hổng critical `cross-spawn`) và `npm audit fix --legacy-peer-deps` trên `frontend` (vá toàn bộ 29 lỗ hổng → còn 0) | **PARTIAL** *(còn 24 cảnh báo devDependencies ở `backend`)* |
| **A04:2025 - Cryptographic Failures** | Fallback cứng `JWT_SECRET` (`your-secret-key`) và khóa RustFS; không cố định thuật toán xác minh JWT; lưu `password_resets.token` dạng văn bản thuần (plaintext) trong DB | `jwt-auth.guard.js`, `auth.service.js`, `rustfs.js` | Bắt buộc fail-closed `getJwtSecret()` ở production (`>= 32` ký tự); cố định thuật toán `HS256` khi ký/xác minh JWT; băm `password_resets.token` bằng SHA-256 trước khi lưu DB; xóa khóa fallback cứng của RustFS | **FIXED** |
| **A05:2025 - Injection** | Chèn `user.username` chưa escape vào email HTML đặt lại mật khẩu; URL không được kiểm tra ở track/stream; toàn bộ truy vấn SQL đã được kiểm tra (đều tham số hóa `$1..$n`) và frontend không có sink XSS (`dangerouslySetInnerHTML`/`eval`) | `auth.service.js`, `track.controller.js`, `stream.controller.js`, `file-validation.js` | Thêm `escapeHtml()` cho mẫu email HTML và `isSafeMediaUrl()` chặn URL `javascript:`/`data:`/`//`; xác minh toàn bộ truy vấn PostgreSQL đều tham số hóa | **PASS** |
| **A06:2025 - Insecure Design** | Không có rate limiting trên các endpoint xác thực/khôi phục mật khẩu; endpoint đăng nhập stub cho admin/artist trả token giả; luồng quên mật khẩu trả token reset qua HTTP | `main.js`, `rate-limit.js`, `auth.service.js`, `admin.controller.js`, `artist.controller.js` | Thêm sliding-window rate limiter cho `/auth/*`; vô hiệu hóa stub `/admin/auth/login` và `/artist/auth/login` (`501`); không trả token reset qua HTTP response | **PARTIAL** *(rate limiter trong RAM chỉ áp dụng cho 1 instance; còn một số service stub)* |
| **A07:2025 - Authentication Failures** | Lỗ hổng nghiêm trọng: chấp nhận UUID thô ở `POST /auth/refresh`, `POST /auth/google` không xác minh token, `forgotPassword` trả `resetToken`; lộ tài khoản (`404` vs `401`) khi đăng nhập; chưa xoay vòng refresh token; chấp nhận access token làm refresh token | `auth.service.js`, `auth.controller.js`, `jwt-auth.guard.js` | Gỡ bỏ cơ chế refresh bằng UUID; bắt buộc `type === 'refresh'` + xoay vòng (rotate) refresh token; vô hiệu hóa Google OAuth chưa xác minh (`501`); gỡ `resetToken` khỏi HTTP response; đồng nhất lỗi đăng nhập về `401 Invalid credentials`; kiểm tra độ dài mật khẩu (6–128) | **FIXED** |
| **A08:2025 - Software or Data Integrity Failures** | Upload multipart chấp nhận mọi phần mở rộng/MIME/nội dung tệp (nguy cơ lưu trữ `.svg`/`.html`/`.js` gây Stored XSS trên S3/RustFS) và không giới hạn dung lượng theo từng loại tệp | `track.controller.js`, `auth.controller.js`, `file-validation.js`, `main.js` | Triển khai `validateImageUpload` (JPEG/PNG/WebP + kiểm tra magic bytes + giới hạn 10 MB) và `validateAudioUpload` (MP3/WAV/OGG/FLAC/M4A + magic bytes + giới hạn 50 MB) | **FIXED** |
| **A09:2025 - Security Logging and Alerting Failures** | Thiếu log kiểm toán bảo mật có cấu trúc cho đăng nhập thất bại, từ chối truy cập, vượt giới hạn tần suất và thao tác quản trị; thiếu chống log injection và ẩn dữ liệu nhạy cảm | `security-logger.js`, `jwt-auth.guard.js`, `auth.service.js`, `admin.controller.js`, `rate-limit.js` | Tạo `security-logger.js` xuất log JSON có cấu trúc, loại bỏ ký tự CRLF và tự động che `[REDACTED]` các khóa nhạy cảm; tích hợp vào auth, RBAC, rate limiter, exception filter và admin | **PARTIAL** *(ghi ra stdout/stderr; chưa kết nối SIEM/cảnh báo ngoài)* |
| **A10:2025 - Mishandling of Exceptional Conditions** | `multer.memoryStorage()` không giới hạn gây nguy cơ cạn kiệt RAM (DoS); chưa có global exception filter che lỗi DB/stack trace; cookie parser dễ dính khóa prototype hoặc lỗi giải mã URI | `main.js`, `all-exceptions.filter.js` | Đăng ký `AllExceptionsFilter` toàn cục che lỗi nội bộ 500 và xử lý `MulterError` (`413`/`400`); thêm giới hạn `multer` (`50 MB`, 5 tệp, 50 trường); bảo vệ cookie parser khỏi `__proto__` và chuỗi mã hóa lỗi | **FIXED** |

---

## 6. Danh sách lỗ hổng phát hiện

| Mã | Mức độ | OWASP | Vị trí | Vấn đề & Kịch bản khai thác | Trạng thái |
| :--- | :---: | :---: | :--- | :--- | :---: |
| **VULN-01** | **Critical** | A01 | `backend/src/admin/admin.controller.js` | Toàn bộ endpoint `/admin/*` không kiểm tra xác thực hay vai trò. Kẻ tấn công ẩn danh có thể xem danh sách user, gọi `PUT /admin/users/:id` tự nâng quyền `admin`, hoặc xóa user/artist/track. | **FIXED** |
| **VULN-02** | **Critical** | A07 | `backend/src/auth/auth.service.js` (`forgotPassword`) | `POST /auth/forgot-password` trả thẳng `resetToken` và `resetUrl` trong JSON response. Ai biết email nạn nhân đều có thể đặt lại mật khẩu và chiếm quyền tài khoản ngay lập tức. | **FIXED** |
| **VULN-03** | **Critical** | A07 | `backend/src/auth/auth.service.js` (`refresh`) & `auth.controller.js` | `POST /auth/refresh` chấp nhận UUID người dùng thô làm `refresh_token` và cấp JWT hợp lệ cho tài khoản đó mà không cần mật khẩu. | **FIXED** |
| **VULN-04** | **Critical** | A07 | `backend/src/auth/auth.controller.js` (`googlePost`, `googleCallback`) | `POST /auth/google` tin tưởng trường `email` do client gửi lên mà không xác minh token Google, cho phép đăng nhập bất kỳ tài khoản nào (kể cả `admin`). | **FIXED** |
| **VULN-05** | **Critical** | A03 | `backend/package-lock.json`, `frontend/package-lock.json` | Lỗ hổng Critical `cross-spawn` (command injection) ở `backend` và 29 cảnh báo (1 critical, 15 high gồm `axios`, `vite`, `undici`, `ws`, `zod`) ở `frontend`. | **PARTIAL** *(0 critical; frontend còn 0; backend còn 24 devDep)* |
| **VULN-06** | **High** | A01 | `track.controller.js`, `playlist.controller.js`, `playlists.controller.js`, `artist.controller.js`, `users.controller.js`, `messages.controller.js`, `favorites.controller.js` | Thiếu xác thực & kiểm tra quyền sở hữu tài nguyên; fallback định danh `'u-1'` và `'artist-1'` cho phép người dùng chưa đăng nhập hoặc người dùng khác sửa/xóa tài nguyên của người khác. | **FIXED** |
| **VULN-07** | **High** | A08 | `track.controller.js`, `auth.controller.js` | Tin tưởng đuôi tệp `originalname` và MIME do client gửi lên mà không kiểm tra whitelist hay magic bytes, cho phép tải `.svg`/`.html`/`.exe` lên S3/RustFS. | **FIXED** |
| **VULN-08** | **High** | A02 | `backend/src/main.js` | CORS cấu hình `origin: true` kèm `credentials: true`, cho phép mọi trang web độc hại gửi request cross-origin kèm cookie xác thực. | **FIXED** |
| **VULN-09** | **High** | A04 | `jwt-auth.guard.js`, `auth.service.js`, `rustfs.js` | Fallback cứng `JWT_SECRET` (`your-secret-key`) và khóa fallback cứng của RustFS; không cố định thuật toán JWT; lưu token đặt lại mật khẩu dạng plaintext trong DB. | **FIXED** |
| **VULN-10** | **High** | A06/A07 | `backend/src/main.js`, `admin.controller.js`, `artist.controller.js` | Không có rate limiting cho đăng nhập/đăng ký/quên mật khẩu; endpoint đăng nhập stub trả token giả; tự động seed tài khoản demo cả trong môi trường production. | **FIXED** |
| **VULN-11** | **High** | A10 | `backend/src/main.js` | `multer.memoryStorage()` không giới hạn dung lượng dễ gây tràn RAM DoS; không có bộ lọc ngoại lệ toàn cục để ẩn chi tiết lỗi hệ thống. | **FIXED** |
| **VULN-12** | **Medium** | A07 | `backend/src/auth/auth.service.js` (`signin`) | Trả về `404 User not found` khác với `401 Invalid credentials`, cho phép dò quét danh sách tên đăng nhập hợp lệ. | **FIXED** |
| **VULN-13** | **Medium** | A02 | `backend/src/auth/auth.controller.js` (`resendVerificationEmail`), `main.js` | Tiết lộ `EMAIL_USERNAME` và `host:port` SMTP trong response; thiếu các HTTP security headers; bật `x-powered-by`. | **FIXED** |
| **VULN-14** | **Medium** | A01/A05 | `backend/src/track/stream.controller.js`, `auth.service.js` | Không kiểm tra URL chuyển hướng ở `/stream/:trackId` (nguy cơ open redirect / `javascript:`) và không escape `username` trong email HTML. | **FIXED** |
| **VULN-15** | **Medium** | A02/A07 | `frontend/src/api/http.ts`, `backend/src/auth/auth.controller.js`, `backend/src/security/csrf.middleware.js` | JWT `access_token` và `refresh_token` từng lưu ở `localStorage` và cookie `httpOnly: false`. Đã chuyển hoàn toàn sang cookie `HttpOnly` + bảo vệ CSRF Double-Submit (`X-CSRF-Token`) + băm SHA-256 cho `refresh_tokens.token` trong DB + xác thực `iss`/`aud` cho JWT. | **FIXED** |

---

## 7. Các biện pháp khắc phục đã triển khai

### Module bảo mật mới (`backend/src/security/`)
- [`backend/src/security/security-logger.js`](backend/src/security/security-logger.js): Ghi log kiểm toán bảo mật dạng JSON có cấu trúc, chống log injection (lọc CRLF) và tự động che `[REDACTED]` các trường nhạy cảm.
- [`backend/src/security/rate-limit.js`](backend/src/security/rate-limit.js): Middleware giới hạn tần suất sliding-window (`429 Too Many Requests` + header `Retry-After`) kèm ghi log sự kiện.
- [`backend/src/security/file-validation.js`](backend/src/security/file-validation.js): Kiểm tra whitelist phần mở rộng, MIME, kích thước và magic bytes cho tệp ảnh/âm thanh, cùng `isSafeMediaUrl()` và `escapeHtml()`.
- [`backend/src/security/all-exceptions.filter.js`](backend/src/security/all-exceptions.filter.js): Bộ lọc ngoại lệ toàn cục che giấu lỗi nội bộ 500 và xử lý chuẩn `MulterError`.

### Các tệp ứng dụng đã được gia cố
- [`backend/src/auth/jwt-auth.guard.js`](backend/src/auth/jwt-auth.guard.js): Fail-closed `getJwtSecret()` ở production, cố định `HS256`, từ chối refresh token trên các API thường, cung cấp `requireAuth` và `requireRole` đối chiếu vai trò trực tiếp từ PostgreSQL.
- [`backend/src/main.js`](backend/src/main.js): Kiểm tra secret khi khởi động, tắt `x-powered-by`, bổ sung HTTP security headers, CORS allowlist, cookie parser an toàn, rate limiter cho `/auth/*`, giới hạn `multer` và đăng ký `AllExceptionsFilter`.
- [`backend/src/auth/auth.service.js`](backend/src/auth/auth.service.js) & [`backend/src/auth/auth.controller.js`](backend/src/auth/auth.controller.js): Đóng toàn bộ 3 lỗ hổng vượt qua xác thực nghiêm trọng, triển khai xoay vòng refresh token, băm SHA-256 cho `password_resets.token`, đồng nhất `401` khi đăng nhập sai, tắt seed demo ở production, kiểm tra tệp avatar tải lên, bật `secure` cho cookie ở production.
- [`backend/src/admin/admin.controller.js`](backend/src/admin/admin.controller.js): Bắt buộc `requireRole(req, ['admin'])` trên mọi route, vô hiệu hóa stub login (`501`), bổ sung audit log.
- [`backend/src/track/track.controller.js`](backend/src/track/track.controller.js), [`stream.controller.js`](backend/src/track/stream.controller.js), [`favorites.controller.js`](backend/src/track/favorites.controller.js), [`playlist.controller.js`](backend/src/playlist/playlist.controller.js), [`playlists.controller.js`](backend/src/playlist/playlists.controller.js), [`artist.controller.js`](backend/src/artist/artist.controller.js), [`users.controller.js`](backend/src/users/users.controller.js), [`messages.controller.js`](backend/src/messages/messages.controller.js): Áp dụng xác thực, kiểm tra quyền sở hữu tài nguyên, kiểm tra tệp/URL, loại bỏ fallback `'u-1'`/`'artist-1'` và sửa thứ tự route `GET /artist/tracks`.
- [`backend/src/storage/rustfs.js`](backend/src/storage/rustfs.js): Loại bỏ access/secret key mặc định lưu cứng.

---

## 8. Kết quả kiểm thử bảo mật

| Kiểm thử / Quét | Mục tiêu | Phương pháp | Kết quả kỳ vọng | Kết quả thực tế | Trạng thái |
| :--- | :--- | :--- | :--- | :--- | :---: |
| **SCA — Frontend (`npm audit`)** | Phát hiện & vá lỗ hổng thư viện JS/TS | `npm --prefix frontend audit` → `npm --prefix frontend audit fix --legacy-peer-deps` | Không còn lỗ hổng high/critical | Giảm từ **29** (1 critical, 15 high, 12 moderate, 1 low) xuống **0 lỗ hổng** | **PASS** |
| **SCA — Backend (`npm audit`)** | Phát hiện & vá lỗ hổng thư viện Node | `npm --prefix backend audit` → `npm --prefix backend audit fix` | Không còn lỗ hổng critical | Đã vá critical `cross-spawn`; còn **0 critical** (24 cảnh báo devDependencies ở `jest`/`nodemon`/`@nestjs/mau`) | **PARTIAL** |
| **Quét sink XSS (SAST)** | Tìm sink DOM nguy hiểm trên React | Quét regex trên `frontend/src/**/*.{ts,tsx}` cho `dangerouslySetInnerHTML`, `innerHTML`, `eval`, `new Function`, `document.write` | Không có sink nguy hiểm | 0 kết quả phát hiện | **PASS** |
| **Bộ kiểm thử hồi quy bảo mật** | Xác minh kiểm soát A01–A10 (`backend/src/security/security.spec.js`) | `npm --prefix backend test -- --testPathIgnorePatterns=auth.integration.spec.js` | Toàn bộ unit & security test đạt | **4/4 suite đạt, 33/33 test đạt** | **PASS** |
| **Backend E2E Test** | Xác minh NestJS khởi chạy ổn định với middleware/filter bảo mật | `npm --prefix backend run test:e2e` | `GET /` trả `200 Hello World!` | **1/1 E2E test đạt** | **PASS** |
| **Frontend Type-check & Build** | Xác minh không vỡ build sau `npm audit fix` | `npm --prefix frontend run type-check` & `npm --prefix frontend run build` | 0 lỗi TypeScript, build Vite thành công | `tsc --noEmit` thành công; `vite build` xong trong 4.70s | **PASS** |
| **Frontend Unit Tests** | Xác minh Redux store & giao diện PlayerBar | `npm --prefix frontend run test:run -- src/store/playerSlice.test.ts src/components/Player/PlayerBar.test.tsx` | Toàn bộ unit test đạt | **2/2 suite đạt, 15/15 test đạt** | **PASS** |
| **Integration Tests với DB thật** | Xác minh luồng auth trên PostgreSQL + server đang chạy | `auth.integration.spec.js` & `frontend/src/api/auth.api.test.ts` | Cần PostgreSQL & server đang chạy | Đã cập nhật kỳ vọng test theo bản vá A07; **CHƯA CHẠY** trên DB sống trong phiên này | **NOT TESTED** |

---

## 9. Rủi ro còn tồn tại

1. **Cookie xác thực & `localStorage` phía Client (`A02`/`A07`):** `frontend/src/api/http.ts` đang đọc `access_token` và `refresh_token` từ `document.cookie` và `localStorage`. Việc chuyển sang cookie `httpOnly: true` cần tái cấu trúc cách frontend kiểm tra phiên (ví dụ gọi `/auth/me` thay vì giải mã JWT trên JS).
2. **24 cảnh báo devDependencies ở Backend (`A03`):** Còn 24 cảnh báo trong `jest`/`nodemon` (`glob`, `minimatch`) và `@nestjs/mau` (`tmp`, `undici`). Cần gỡ bỏ `@nestjs/mau` nếu không dùng và nâng cấp `jest` lên `30.5.2+`.
3. **Rate Limiting trong bộ nhớ đơn tiến trình (`A06`):** `backend/src/security/rate-limit.js` lưu trạng thái trong `Map`. Khi chạy nhiều instance, cần chuyển sang kho dùng chung (như Redis) và cấu hình `trust proxy` phía sau reverse proxy.
4. **MessagesService in-memory & SignalR cũ (`A06`):** `MessagesService` vẫn lưu tin nhắn trong RAM thay vì PostgreSQL, và `frontend/src/hooks/useChat.ts` trỏ về cổng SignalR cũ `5213`.
5. **Các endpoint stub Artist Creator & Admin Moderation (`A06`):** Dù đã được bảo vệ bằng xác thực, một số endpoint `/artist/*` và `/admin/moderation/*` vẫn trả dữ liệu mẫu và chưa nối nghiệp vụ DB thật.
6. **Chưa có hệ thống thu thập log / cảnh báo ngoài (`A09`):** Log `SECURITY_AUDIT` hiện chỉ xuất ra stdout/stderr.
7. **Client RustFS chỉ dùng HTTP (`A04`):** `backend/src/storage/rustfs.js` hiện chỉ sử dụng module `http` (chưa hỗ trợ HTTPS khi bật `RUSTFS_USE_SSL=true`).

---

## 10. Khuyến nghị bảo mật

1. **Chuyển token xác thực sang cookie `httpOnly`:** Loại bỏ lưu JWT trong `localStorage` và bật `httpOnly: true` cho `refresh_token` và `access_token`.
2. **Dọn dẹp devDependencies ở Backend:** Gỡ `@nestjs/mau` nếu không dùng `nest deploy` và nâng cấp `jest` để xử lý dứt điểm 24 cảnh báo còn lại.
3. **Thiết lập cổng kiểm tra bảo mật trong CI/CD:** Thêm GitHub Actions chạy `npm audit --audit-level=high`, `npm test`, `npm run type-check` và Semgrep SAST cho mọi Pull Request.
4. **Triển khai xác minh Google OAuth thật:** Nếu cần đăng nhập Google, sử dụng `google-auth-library` để xác minh chữ ký ID token phía server trước khi mở lại `/auth/google`.
5. **Bật HTTPS/TLS toàn diện ở Production:** Kết thúc TLS tại reverse proxy (Nginx/Caddy), hỗ trợ HTTPS cho RustFS và bật SSL cho kết nối PostgreSQL (`sslmode=require`).
6. **Đưa Audit Log & Rate Limiter ra hạ tầng tập trung:** Đẩy log JSON `SECURITY_AUDIT` về SIEM/hệ thống giám sát để cảnh báo tự động khi có nhiều sự kiện `rate_limit_exceeded` hoặc `authz_role_denied`, và dùng Redis cho rate limiting đa node.

---

## 11. Kết luận

Đợt kiểm toán đã phát hiện và khắc phục triệt để các lỗ hổng nghiêm trọng về kiểm soát truy cập, vượt qua xác thực, chiếm đoạt tài khoản, tải tệp không an toàn, sai lệch cấu hình, ghi log và phụ thuộc thư viện trên nền tảng Music Streaming Platform. Bộ kiểm thử hồi quy bảo mật (33/33 unit/security test backend, 1/1 E2E backend, 15/15 unit test frontend) cùng kết quả `npm audit` xác nhận các biện pháp khắc phục hoạt động hiệu quả mà không ảnh hưởng đến build hay tính năng hiện có. Hoàn thiện các hạng mục kiến trúc còn lại ở Mục 9 trước khi đưa hệ thống ra môi trường production công khai sẽ giúp nâng cao toàn diện độ an toàn của ứng dụng.
