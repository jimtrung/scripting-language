# OWASP Top 10:2025 — Tài liệu Kỹ thuật & Ứng dụng cho Music Streaming Platform

Tài liệu này giải thích chi tiết từng danh mục trong chuẩn **[OWASP Top 10:2025](https://owasp.org/Top10/2025/)** và ánh xạ trực tiếp vào kiến trúc, tệp mã nguồn, API endpoint, biện pháp đã triển khai cũng như các khoảng trống bảo mật còn lại của dự án (`backend/` NestJS JavaScript API, `frontend/` React 19 + TypeScript SPA và `mock/` Go CLI).

---

## A01:2025 — Broken Access Control (Kiểm soát truy cập bị phá vỡ)

### Thông tin danh mục
- **Ý nghĩa:** Ứng dụng không thực thi chặt chẽ giới hạn về những gì người dùng (đã đăng nhập hoặc ẩn danh) được phép làm, dẫn đến truy cập trái phép, sửa/xóa dữ liệu của người khác, leo thang đặc quyền hoặc SSRF.
- **Tầm quan trọng:** Kiểm soát truy cập là tuyến phòng thủ cốt lõi bảo vệ chức năng quản trị và dữ liệu riêng tư. Các guard ở giao diện React (như ẩn trang `/admin`) chỉ mang tính trải nghiệm, hoàn toàn không thay thế kiểm tra phía server.
- **Kịch bản tấn công phổ biến:** Gọi trực tiếp `/admin/users` không cần token; đoán UUID để sửa/xóa playlist hoặc bài hát của người khác (IDOR); tự gọi `PUT /admin/users/:id` để nâng quyền lên `admin`; lợi dụng endpoint chuyển hướng để điều hướng độc hại.
- **Hậu quả:** Chiếm toàn quyền hệ thống, rò rỉ dữ liệu hàng loạt, phá hoại nội dung và mạo danh người dùng.

### Ngữ cảnh trong dự án
- **Thành phần liên quan:** `backend/src/auth/jwt-auth.guard.js`, `admin/admin.controller.js`, `track/track.controller.js`, `track/stream.controller.js`, `track/favorites.controller.js`, `playlist/playlist.controller.js`, `playlist/playlists.controller.js`, `artist/artist.controller.js`, `users/users.controller.js`, `messages/messages.controller.js` và `frontend/src/routes/guards/AdminProtectedRoute.tsx`.
- **Kiểm soát đã triển khai:**
  - Tập trung hóa `requireAuth(req)` và `requireRole(req, ['admin'])` (kiểm tra trực tiếp vai trò hiện hành trong PostgreSQL) tại `backend/src/auth/jwt-auth.guard.js`.
  - Bảo vệ toàn bộ route `/admin/*` bằng vai trò `admin`.
  - Kiểm tra quyền sở hữu (`artist.user_id`, `playlist.owner_id`) hoặc vai trò `admin` trước khi cho phép sửa/xóa track và playlist.
  - Gỡ bỏ các định danh fallback nguy hiểm (`'u-1'`, `'artist-1'`) và kiểm tra an toàn URL trong `stream.controller.js`.
- **Cải tiến cần tiếp tục:** Bổ sung kiểm tra quyền sở hữu cho các endpoint creator của `artist` khi nối DB thật; cân nhắc áp dụng NestJS `@UseGuards()` khai báo tập trung.

### Ví dụ thực tế

```javascript
// KHÔNG AN TOÀN (trước khi vá — backend/src/admin/admin.controller.js)
@Delete('users/:id')
@Bind(Param('id'))
async deleteUser(id) {
  // Bất kỳ ai trên internet đều có thể xóa tài khoản người dùng!
  return this.adminService.deleteUser(id);
}

// AN TOÀN (sau khi vá — backend/src/admin/admin.controller.js)
@Delete('users/:id')
@Bind(Param('id'), Req())
async deleteUser(id, req) {
  const actor = await requireRole(req, ['admin']); // Xác minh JWT + vai trò trong DB
  const result = await this.adminService.deleteUser(id);
  logSecurityEvent('admin_user_deleted', { actorId: actor.userId, targetUserId: id });
  return result;
}
```
*Vì sao ngăn chặn được lỗ hổng:* Mọi yêu cầu phải kèm access JWT hợp lệ và tài khoản tương ứng phải đang giữ vai trò `admin` trong PostgreSQL; người không đủ quyền nhận `403 Forbidden`, người chưa đăng nhập nhận `401 Unauthorized`.

---

## A02:2025 — Security Misconfiguration (Cấu hình bảo mật sai lệch)

### Thông tin danh mục
- **Ý nghĩa:** Thiếu cấu hình gia cố bảo mật hoặc cấu hình quá lỏng lẻo ở máy chủ, framework, CORS, cookie, HTTP headers, chế độ debug hoặc tài khoản mặc định.
- **Tầm quan trọng:** Sai lệch cấu hình thường vô hiệu hóa các lớp bảo vệ có sẵn của trình duyệt (SOP/CORS) hoặc làm lộ thông tin hạ tầng nội bộ.
- **Kịch bản tấn công phổ biến:** Website độc hại gửi request cross-origin kèm cookie khi CORS bật `origin: true`; tấn công clickjacking do thiếu `X-Frame-Options`; đăng nhập bằng tài khoản demo mặc định còn sót trên production; đọc thông tin SMTP bị trả về trong API.
- **Hậu quả:** Đánh cắp dữ liệu phiên cross-origin, chiếm tài khoản mặc định, clickjacking và lộ thông tin dịch vụ nội bộ.

### Ngữ cảnh trong dự án
- **Thành phần liên quan:** `backend/src/main.js`, `backend/src/auth/auth.controller.js`, `backend/src/auth/auth.service.js`, `backend/.env.example`.
- **Kiểm soát đã triển khai:**
  - Thay `origin: true` bằng danh sách origin cho phép (`ALLOWED_HOSTS` / `FRONTEND_URL` + localhost mặc định).
  - Tắt header `x-powered-by` và thêm `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Content-Security-Policy` và `HSTS` (ở production).
  - Chỉ tự động seed `DEMO_USERS` khi `NODE_ENV !== 'production'`.
  - Xóa trường `relay` chứa thông tin SMTP khỏi `POST /auth/resend-verification-email` và bật `secure: true` cho cookie ở production.
- **Cải tiến cần tiếp tục:** Tái cấu trúc `frontend/src/api/http.ts` để cookie xác thực có thể bật `httpOnly: true`.

### Ví dụ thực tế

```javascript
// KHÔNG AN TOÀN (trước khi vá — backend/src/main.js)
app.enableCors({ origin: true, credentials: true });

// AN TOÀN (sau khi vá — backend/src/main.js)
const allowedOrigins = buildAllowedOrigins();
app.enableCors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.has(origin.replace(/\/$/, ''))) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  credentials: true,
});
```
*Vì sao ngăn chặn được lỗ hổng:* Chỉ các origin frontend tin cậy được khai báo rõ ràng mới được phép gửi yêu cầu kèm thông tin xác thực; mọi tên miền lạ đều bị trình duyệt chặn.

---

## A03:2025 — Software Supply Chain Failures (Lỗi chuỗi cung ứng phần mềm)

### Thông tin danh mục
- **Ý nghĩa:** Rủi ro phát sinh từ thư viện bên thứ ba có lỗ hổng, gói lỗi thời, mã độc trong dependency, hoặc quy trình build/lockfile không được kiểm soát.
- **Tầm quan trọng:** Ứng dụng Node.js/React phụ thuộc vào hàng trăm gói bắc cầu; một lỗ hổng nghiêm trọng trong HTTP client, bundler hoặc trình chạy tiến trình có thể ảnh hưởng trực tiếp tới máy phát triển và máy chủ.
- **Kịch bản tấn công phổ biến:** Prototype pollution hoặc DoS trong `axios`/`undici`; command injection trong `cross-spawn`; đọc tệp trái phép qua dev server `vite`.
- **Hậu quả:** Thực thi mã từ xa (RCE), rò rỉ bí mật, từ chối dịch vụ (DoS) hoặc nhiễm mã độc vào bản build.

### Ngữ cảnh trong dự án
- **Thành phần liên quan:** `backend/package.json`, `backend/package-lock.json`, `frontend/package.json`, `frontend/package-lock.json`, `mock/go.mod`, `mock/go.sum`.
- **Kiểm soát đã triển khai:**
  - Quét lỗ hổng trên cả `backend` và `frontend` bằng `npm audit`.
  - Cập nhật `frontend` bằng `npm audit fix --legacy-peer-deps` (giảm 29 lỗ hổng xuống **0**).
  - Vá lỗ hổng Critical `cross-spawn` trên `backend` bằng `npm audit fix` (còn **0 Critical**).
  - Duy trì lockfile (`package-lock.json`, `go.sum`) trong Git.
- **Cải tiến cần tiếp tục:** Gỡ devDependency `@nestjs/mau` nếu không sử dụng và nâng cấp `jest` để xử lý 24 cảnh báo devDependencies còn lại ở `backend`; tích hợp quét tự động trong CI.

### Ví dụ thực tế

```bash
# Kiểm tra lỗ hổng đã biết theo lockfile
npm --prefix backend audit
npm --prefix frontend audit

# Áp dụng bản vá tương thích (không ép nâng major gây vỡ ứng dụng)
npm --prefix backend audit fix
npm --prefix frontend audit fix --legacy-peer-deps
```
*Vì sao ngăn chặn được lỗ hổng:* Cập nhật phiên bản đã vá trong `package-lock.json` loại bỏ các CVE đã biết nhưng vẫn giữ tính nhất quán của bản build.

---

## A04:2025 — Cryptographic Failures (Lỗi mật mã học)

### Thông tin danh mục
- **Ý nghĩa:** Thiếu hoặc triển khai sai các cơ chế mật mã dẫn đến lộ mật khẩu, token, khóa bí mật hoặc dữ liệu nhạy cảm.
- **Tầm quan trọng:** Khóa bí mật yếu/mặc định, thuật toán JWT không cố định, hoặc token khôi phục lưu dạng văn bản thuần cho phép kẻ tấn công giả mạo phiên đăng nhập hoặc giải mã dữ liệu.
- **Kịch bản tấn công phổ biến:** Giả mạo JWT `admin` bằng chuỗi mặc định `your-secret-key`; vượt qua kiểm tra chữ ký bằng `alg: none`; đánh cắp `password_resets.token` từ bản sao lưu DB; lộ khóa RustFS lưu cứng trong mã nguồn.
- **Hậu quả:** Giả mạo danh tính toàn hệ thống, lộ mật khẩu và truy cập trái phép kho lưu trữ S3.

### Ngữ cảnh trong dự án
- **Thành phần liên quan:** `backend/src/auth/jwt-auth.guard.js`, `backend/src/auth/auth.service.js`, `backend/src/storage/rustfs.js`.
- **Kiểm soát đã triển khai:**
  - Mật khẩu băm bằng `bcryptjs` (10 vòng salt).
  - `getJwtSecret()` dừng khởi động (fail-closed) ở production nếu `JWT_SECRET` bị thiếu, dùng giá trị mặc định hoặc ngắn hơn 32 ký tự.
  - Cố định thuật toán `HS256` (`algorithms: ['HS256']`) khi ký và xác minh JWT.
  - Băm `password_resets.token` bằng **SHA-256** trước khi lưu vào PostgreSQL.
  - Xóa khóa fallback lưu cứng trong `backend/src/storage/rustfs.js`.
- **Cải tiến cần tiếp tục:** Bổ sung hỗ trợ HTTPS (`RUSTFS_USE_SSL`) cho `rustfs.js` và bật TLS cho PostgreSQL ở production.

### Ví dụ thực tế

```javascript
// KHÔNG AN TOÀN (trước khi vá — lưu token reset dạng plaintext trong DB)
const resetToken = crypto.randomBytes(32).toString('hex');
await query('INSERT INTO password_resets (user_id, email, token, expires_at) VALUES ($1, $2, $3, $4)',
  [user.id, user.email, resetToken, expiresAt]);

// AN TOÀN (sau khi vá — lưu mã băm SHA-256 trong DB, chỉ gửi token gốc qua email)
const resetToken = crypto.randomBytes(32).toString('hex');
const tokenHash = crypto.createHash('sha256').update(resetToken).digest('hex');
await query('INSERT INTO password_resets (user_id, email, token, expires_at) VALUES ($1, $2, $3, $4)',
  [user.id, user.email, tokenHash, expiresAt]);
```
*Vì sao ngăn chặn được lỗ hổng:* Ngay cả khi bảng `password_resets` bị đọc lén, kẻ tấn công cũng không thể đảo ngược hàm băm SHA-256 để sử dụng token đặt lại mật khẩu.

---

## A05:2025 — Injection (Tấn công chèn mã)

### Thông tin danh mục
- **Ý nghĩa:** Dữ liệu đầu vào không tin cậy bị trình thông dịch hiểu nhầm thành lệnh SQL, mã HTML/JavaScript hoặc lệnh hệ thống.
- **Tầm quan trọng:** Lỗ hổng SQL Injection có thể làm lộ toàn bộ CSDL; XSS cho phép thực thi JavaScript trái phép trên trình duyệt người dùng.
- **Kịch bản tấn công phổ biến:** Nối chuỗi trực tiếp vào mệnh đề SQL `WHERE`; chèn thẻ `<script>` vào email HTML hoặc DOM; chèn URL `javascript:` vào liên kết phát nhạc/chuyển hướng.
- **Hậu quả:** Đánh cắp hoặc xóa CSDL, chiếm phiên người dùng qua XSS và chèn nội dung lừa đảo.

### Ngữ cảnh trong dự án
- **Thành phần liên quan:** `backend/src/database/pool.js`, toàn bộ `*.service.js`, `backend/src/auth/auth.service.js` (mẫu email HTML), `backend/src/track/stream.controller.js`, `frontend/src/**/*.tsx`.
- **Kiểm soát đã triển khai:**
  - Toàn bộ truy vấn PostgreSQL đều dùng tham số hóa (`$1`, `$2`, ...) kết hợp kiểm tra `isUuid()`.
  - Frontend sử dụng cơ chế tự động escape JSX của React và không có bất kỳ sink nguy hiểm nào (`dangerouslySetInnerHTML`, `innerHTML`, `eval`).
  - Thêm `escapeHtml()` để mã hóa `user.username` trong email đặt lại mật khẩu.
  - Thêm `isSafeMediaUrl()` chặn URL `javascript:`, `data:`, CRLF và `//evil.com`.
- **Cải tiến cần tiếp tục:** Cấu hình thêm header CSP chặt chẽ tại máy chủ tĩnh phục vụ frontend ở môi trường production.

### Ví dụ thực tế

```javascript
// KHÔNG AN TOÀN (trước khi vá — chèn thẳng vào HTML email)
const html = `<p>Hello <strong>${user.username}</strong>,</p>`;

// AN TOÀN (sau khi vá — escape HTML theo ngữ cảnh)
const safeUsername = escapeHtml(user.username);
const html = `<p>Hello <strong>${safeUsername}</strong>,</p>`;
```
*Vì sao ngăn chặn được lỗ hổng:* Các ký tự đặc biệt (`<`, `>`, `&`, `"`, `'`) được chuyển thành thực thể HTML, đảm bảo tên người dùng chỉ hiển thị như văn bản thuần.

---

## A06:2025 — Insecure Design (Thiết kế không an toàn)

### Thông tin danh mục
- **Ý nghĩa:** Thiếu sót ở tầng thiết kế kiến trúc và luồng nghiệp vụ bảo mật (khác với lỗi lập trình đơn thuần).
- **Tầm quan trọng:** Ngay cả khi mã nguồn không có lỗi cú pháp, thiết kế luồng yếu (không giới hạn số lần thử, endpoint đăng nhập stub, trả token khôi phục qua HTTP) vẫn cho phép lạm dụng hệ thống.
- **Kịch bản tấn công phổ biến:** Thử mật khẩu tự động hàng loạt (brute-force/credential stuffing); lạm dụng stub `/admin/auth/login`; spam yêu cầu đặt lại mật khẩu.
- **Hậu quả:** Chiếm đoạt tài khoản, quá tải tài nguyên và phá vỡ ranh giới tin cậy.

### Ngữ cảnh trong dự án
- **Thành phần liên quan:** `backend/src/main.js`, `backend/src/security/rate-limit.js`, `backend/src/admin/admin.controller.js`, `backend/src/artist/artist.controller.js`, `backend/src/auth/auth.service.js`.
- **Kiểm soát đã triển khai:**
  - Bổ sung sliding-window rate limiter cho `/auth/signin`, `/auth/login`, `/auth/signup`, `/auth/register`, `/auth/forgot-password`, `/auth/reset-password` và `/auth/refresh`.
  - Vô hiệu hóa các endpoint đăng nhập stub (`POST /admin/auth/login`, `POST /artist/auth/login`) trả `501 Not Implemented`.
  - Loại bỏ `resetToken`/`resetUrl` khỏi HTTP response của `POST /auth/forgot-password`.
- **Cải tiến cần tiếp tục:** Sử dụng Redis cho rate limiting khi mở rộng nhiều instance; thay thế `MessagesService` in-memory và các stub creator/moderation bằng luồng lưu trữ DB đầy đủ.

### Ví dụ thực tế

```javascript
// AN TOÀN (backend/src/main.js — giới hạn tần suất yêu cầu khôi phục mật khẩu)
const authRecoveryLimiter = createRateLimiter({
  name: 'auth-recovery',
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many password reset requests. Please try again later.',
});
app.use('/auth/forgot-password', authRecoveryLimiter);
app.use('/auth/reset-password', authRecoveryLimiter);
```
*Vì sao ngăn chặn được lỗ hổng:* Chặn các cuộc tấn công thử mật khẩu hoặc spam email theo từng IP bằng mã `429 Too Many Requests` kèm `Retry-After` và tự động ghi log cảnh báo.

---

## A07:2025 — Authentication Failures (Lỗi xác thực)

### Thông tin danh mục
- **Ý nghĩa:** Điểm yếu trong quá trình xác minh danh tính người dùng, quản lý phiên/JWT hoặc khôi phục tài khoản.
- **Tầm quan trọng:** Lỗi xác thực cho phép kẻ tấn công mạo danh bất kỳ người dùng hoặc quản trị viên nào mà không cần biết mật khẩu.
- **Kịch bản tấn công phổ biến:** Gửi UUID người dùng vào `/auth/refresh`; gửi email bất kỳ vào `POST /auth/google`; lấy `resetToken` trực tiếp từ `/auth/forgot-password`; dò tên đăng nhập qua sự khác biệt giữa mã `404` và `401`; tái sử dụng refresh token đã bị đánh cắp.
- **Hậu quả:** Chiếm đoạt hoàn toàn tài khoản người nghe, nghệ sĩ và quản trị viên.

### Ngữ cảnh trong dự án
- **Thành phần liên quan:** `backend/src/auth/auth.service.js`, `backend/src/auth/auth.controller.js`, `backend/src/auth/jwt-auth.guard.js`, `frontend/src/api/http.ts`.
- **Kiểm soát đã triển khai:**
  - Xóa bỏ lỗ hổng refresh bằng UUID thô trong `AuthService.refresh()` và `AuthController._handleRefresh()`.
  - Bắt buộc `payload.type === 'refresh'` và triển khai **xoay vòng refresh token** (thu hồi token cũ mỗi lần làm mới).
  - Vô hiệu hóa `GET /auth/google/callback` và `POST /auth/google` chưa xác minh (`501`).
  - Không trả `resetToken`/`resetUrl` trong response của `forgotPassword`.
  - Đồng nhất phản hồi lỗi đăng nhập thành `401 Invalid credentials` (chống dò quét tên đăng nhập).
- **Cải tiến cần tiếp tục:** Chuyển lưu trữ token frontend sang cookie `httpOnly`; cân nhắc tăng độ phức tạp mật khẩu và bổ sung MFA cho tài khoản `admin`.

### Ví dụ thực tế

```javascript
// KHÔNG AN TOÀN (trước khi vá — UUID thô được cấp ngay JWT hợp lệ!)
if (isUuid(refreshTokenOrUserId)) {
  const user = await this._findUserById(refreshTokenOrUserId);
  return { access_token: this._generateToken(user), refresh_token: await this._generateRefreshToken(user), user };
}

// AN TOÀN (sau khi vá — bắt buộc refresh JWT có chữ ký, kiểm tra thu hồi DB và xoay vòng)
const payload = jwt.verify(refreshToken, getJwtSecret(), { algorithms: [JWT_ALGORITHM] });
if (payload.type !== 'refresh') throw new HttpException('Invalid refresh token', HttpStatus.UNAUTHORIZED);
// Kiểm tra chưa bị revoked trong refresh_tokens, thu hồi dòng cũ, cấp cặp token mới
```
*Vì sao ngăn chặn được lỗ hổng:* Kẻ tấn công không thể tự tạo phiên từ UUID công khai, cũng không thể dùng access token hay refresh token đã thu hồi để xin token mới.

---

## A08:2025 — Software or Data Integrity Failures (Lỗi toàn vẹn phần mềm hoặc dữ liệu)

### Thông tin danh mục
- **Ý nghĩa:** Tin tưởng vào tính toàn vẹn của tệp tải lên, dữ liệu tuần tự hóa hoặc phản hồi bên ngoài mà không kiểm tra xác thực.
- **Tầm quan trọng:** Cho phép tải tệp không kiểm soát giúp kẻ tấn công lưu trữ mã độc (như `.svg`/`.html` chứa XSS) ngay trên tên miền lưu trữ media tin cậy.
- **Kịch bản tấn công phổ biến:** Tải `payload.svg` hoặc `shell.html` làm ảnh bìa/avatar; đổi đuôi tệp HTML thành `.png` để vượt qua kiểm tra tên tệp đơn giản.
- **Hậu quả:** Stored XSS trên tên miền lưu trữ media, phát tán mã độc và làm hỏng dữ liệu.

### Ngữ cảnh trong dự án
- **Thành phần liên quan:** `backend/src/security/file-validation.js`, `backend/src/track/track.controller.js`, `backend/src/auth/auth.controller.js`, `backend/src/main.js`.
- **Kiểm soát đã triển khai:**
  - `validateImageUpload()` kiểm tra whitelist `.jpg/.jpeg/.png/.webp`, MIME hợp lệ, giới hạn 10 MB và **magic bytes** nhị phân (`FF D8 FF`, `89 50 4E 47`, `RIFF....WEBP`).
  - `validateAudioUpload()` kiểm tra whitelist `.mp3/.wav/.ogg/.flac/.m4a`, MIME hợp lệ, giới hạn 50 MB và **magic bytes** (`ID3`/MPEG sync, `RIFF....WAVE`, `OggS`, `fLaC`, `ftyp`).
  - Sinh khóa đối tượng bằng UUID để ngăn path traversal và ghi đè tên tệp.
- **Cải tiến cần tiếp tục:** Bổ sung quét mã độc tệp tải lên nếu mở rộng cho công chúng; kiểm tra tính toàn vẹn artifact khi thiết lập CI/CD.

### Ví dụ thực tế

```javascript
// KHÔNG AN TOÀN (trước khi vá — tin tưởng trực tiếp đuôi tệp từ client)
const fileExt = (path.extname(coverFile.originalname) || '.jpg').toLowerCase(); // lọt .svg, .html!

// AN TOÀN (sau khi vá — whitelist + MIME + magic bytes + giới hạn dung lượng)
const { ext: fileExt, contentType } = validateImageUpload(coverFile, 'cover');
```
*Vì sao ngăn chặn được lỗ hổng:* Các tệp giả mạo định dạng (như HTML đổi tên thành `.png` hoặc `<svg onload=...>`) bị từ chối với mã `400 Bad Request` trước khi tải lên RustFS.

---

## A09:2025 — Security Logging and Alerting Failures (Lỗi ghi log và cảnh báo bảo mật)

### Thông tin danh mục
- **Ý nghĩa:** Ghi nhận, giám sát hoặc cảnh báo không đầy đủ các sự kiện liên quan đến bảo mật, hoặc ghi log thiếu an toàn làm lộ bí mật / dính log injection.
- **Tầm quan trọng:** Nếu không có nhật ký kiểm toán, các cuộc tấn công brute-force, dò quyền hoặc thao tác xóa dữ liệu quản trị sẽ không thể phát hiện và điều tra.
- **Kịch bản tấn công phổ biến:** Hàng trăm lần đăng nhập sai không để lại dấu vết; chèn ký tự xuống dòng `\r\n` vào username để làm giả dòng log; vô tình in `password` hoặc `Authorization` header ra console.
- **Hậu quả:** Phát hiện sự cố chậm trễ, không thể truy vết điều tra và làm rò rỉ thông tin đăng nhập qua kho log.

### Ngữ cảnh trong dự án
- **Thành phần liên quan:** `backend/src/security/security-logger.js`, `backend/src/auth/auth.service.js`, `backend/src/auth/jwt-auth.guard.js`, `backend/src/admin/admin.controller.js`, `backend/src/security/rate-limit.js`, `backend/src/security/all-exceptions.filter.js`.
- **Kiểm soát đã triển khai:**
  - Ghi log kiểm toán bảo mật JSON (`category: "SECURITY_AUDIT"`) cho đăng nhập thành công/thất bại, đăng ký, yêu cầu đặt lại mật khẩu, từ chối xác thực/RBAC, vượt rate limit, ngoại lệ chưa xử lý và các thao tác quản trị.
  - `sanitizeLogValue()` loại bỏ `\r`, `\n`, ký tự điều khiển và tự động thay thế `[REDACTED]` cho các trường nhạy cảm (`password`, `token`, `secret`, `authorization`, `cookie`, `credential`).
- **Cải tiến cần tiếp tục:** Kết nối log ra hệ thống SIEM/giám sát tập trung và thiết lập ngưỡng cảnh báo tự động.

### Ví dụ thực tế

```javascript
// AN TOÀN (backend/src/security/security-logger.js)
logSecurityEvent('authz_role_denied', {
  userId: payload.userId,
  role: effectiveRole,
  requiredRoles: allowedRoles,
  ip: getClientIp(request),
  path: request?.originalUrl,
}, 'warn');
// Kết quả: {"timestamp":"...","category":"SECURITY_AUDIT","severity":"warn","event":"authz_role_denied",...}
```
*Vì sao ngăn chặn được lỗ hổng:* Tạo bản ghi chuẩn hóa dễ phân tích cho hệ thống giám sát, đồng thời tự động ngăn log injection và che giấu dữ liệu nhạy cảm.

---

## A10:2025 — Mishandling of Exceptional Conditions (Xử lý sai các tình huống ngoại lệ)

### Thông tin danh mục
- **Ý nghĩa:** Xử lý lỗi, giới hạn tài nguyên, trạng thái bất thường hoặc rollback giao dịch không an toàn — dẫn đến rò rỉ thông tin nội bộ, treo dịch vụ hoặc rơi vào trạng thái fail-open.
- **Tầm quan trọng:** Ngoại lệ không được bắt có thể trả thẳng truy vấn SQL/stack trace cho client; bộ nhớ upload không giới hạn tạo ra lỗ hổng DoS dễ khai thác.
- **Kịch bản tấn công phổ biến:** Gửi tệp multipart 2 GB vào `multer.memoryStorage()` làm sập tiến trình Node.js; kích hoạt lỗi ràng buộc PostgreSQL để đọc tên bảng/cột; gửi cookie chứa khóa `__proto__` hoặc chuỗi URL lỗi.
- **Hậu quả:** Gián đoạn dịch vụ (DoS), lộ cấu trúc CSDL nội bộ và hành vi bỏ qua kiểm tra bảo mật.

### Ngữ cảnh trong dự án
- **Thành phần liên quan:** `backend/src/security/all-exceptions.filter.js`, `backend/src/main.js`, `backend/src/database/pool.js`.
- **Kiểm soát đã triển khai:**
  - Đăng ký `AllExceptionsFilter` toàn cục bắt mọi lỗi chưa xử lý, ghi log an toàn phía server và chỉ trả `{ statusCode: 500, message: 'Internal server error' }` cho client.
  - Xử lý riêng `MulterError` trả về `413 Payload Too Large` / `400 Bad Request`.
  - Giới hạn `multer`: `fileSize: 50 MB`, tối đa 5 tệp và 50 trường.
  - Bảo vệ cookie parser khỏi `__proto__`/`constructor`/`prototype` và lỗi `decodeURIComponent`.
  - Dùng `withTransaction()` đảm bảo rollback nguyên tử khi đăng ký và đặt lại mật khẩu.
- **Cải tiến cần tiếp tục:** Thêm giới hạn kích thước JSON body (`express.json({ limit: '1mb' })`) và thống nhất timeout cho mọi lời gọi mạng ra ngoài.

### Ví dụ thực tế

```javascript
// AN TOÀN (backend/src/security/all-exceptions.filter.js)
if (exception instanceof HttpException) {
  return response.status(exception.getStatus()).json(/* payload HttpException an toàn */);
}
logSecurityEvent('unhandled_exception', { errorName: exception?.name, path: request?.url }, 'high');
return response.status(500).json({ statusCode: 500, message: 'Internal server error' });
```
*Vì sao ngăn chặn được lỗ hổng:* Mọi lỗi runtime hoặc lỗi CSDL bất ngờ đều đóng an toàn mà không để lộ stack trace, câu lệnh SQL hay đường dẫn tệp nội bộ.

---

## Bảng tổng hợp & Ánh xạ tham chiếu

### 1. Bảng tóm tắt OWASP Top 10:2025

| Danh mục | Rủi ro cốt lõi | Trạng thái trong dự án |
| :--- | :--- | :---: |
| **A01:2025** | Broken Access Control | **FIXED** |
| **A02:2025** | Security Misconfiguration | **PARTIAL** |
| **A03:2025** | Software Supply Chain Failures | **PARTIAL** |
| **A04:2025** | Cryptographic Failures | **FIXED** |
| **A05:2025** | Injection | **PASS** |
| **A06:2025** | Insecure Design | **PARTIAL** |
| **A07:2025** | Authentication Failures | **FIXED** |
| **A08:2025** | Software or Data Integrity Failures | **FIXED** |
| **A09:2025** | Security Logging and Alerting Failures | **PARTIAL** |
| **A10:2025** | Mishandling of Exceptional Conditions | **FIXED** |

### 2. Ánh xạ giữa OWASP Top 10:2025 và các thành phần dự án

| Thành phần dự án | Danh mục OWASP liên quan |
| :--- | :--- |
| `backend/src/main.js` | A02, A06, A10 |
| `backend/src/auth/*` | A01, A02, A04, A05, A06, A07, A08, A09 |
| `backend/src/admin/*` | A01, A06, A09 |
| `backend/src/track/*`, `playlist/*`, `artist/*`, `users/*`, `messages/*` | A01, A05, A08 |
| `backend/src/storage/rustfs.js` | A02, A04, A08 |
| `backend/src/database/pool.js` | A05, A10 |
| `backend/src/security/*` | A05, A06, A08, A09, A10 |
| `frontend/src/api/http.ts`, `frontend/src/routes/guards/*` | A01, A02, A05, A07 |
| `backend/package-lock.json`, `frontend/package-lock.json` | A03 |

### 3. Các kiểm soát bảo mật đã triển khai
- Cơ chế `requireAuth` và `requireRole(['admin'])` kiểm tra vai trò trực tiếp từ PostgreSQL trên toàn bộ controller cần bảo vệ.
- Kiểm tra quyền sở hữu tài nguyên cho bài hát, nghệ sĩ và danh sách phát.
- Gia cố JWT (cố định `HS256`, fail-closed `JWT_SECRET` ở production, xoay vòng refresh token, gỡ bỏ cơ chế refresh bằng UUID).
- Băm SHA-256 cho token đặt lại mật khẩu (không bao giờ trả qua HTTP response) và escape HTML trong email.
- Rate limiting sliding-window cho toàn bộ endpoint `/auth/*`.
- Kiểm tra whitelist đuôi tệp, MIME, kích thước và magic bytes khi upload ảnh/nhạc + kiểm tra `isSafeMediaUrl()` trước khi chuyển hướng.
- CORS theo allowlist, HTTP security headers, giới hạn `multer`, cookie parser an toàn và `AllExceptionsFilter` toàn cục.
- Ghi log kiểm toán bảo mật JSON có lọc CRLF và tự động che dữ liệu nhạy cảm.
- Vá phụ thuộc (`frontend`: 0 lỗ hổng; `backend`: 0 critical) và bổ sung bộ kiểm thử hồi quy bảo mật Jest (`backend/src/security/security.spec.js`).

### 4. Các khoảng trống bảo mật còn lại
- JWT phía frontend vẫn lưu trong `localStorage` và cookie `httpOnly: false` (`frontend/src/api/http.ts`).
- 24 cảnh báo devDependencies ở `backend/` (`jest`, `nodemon`, `@nestjs/mau`).
- Rate limiter lưu trong RAM (chỉ dùng cho 1 instance) và audit log xuất ra stdout/stderr (chưa tích hợp SIEM/cảnh báo).
- `MessagesService` (in-memory), hook SignalR `/chathub` cũ phía frontend, các endpoint stub creator của artist và moderation của admin.
- `rustfs.js` hiện chỉ hỗ trợ HTTP (chưa bật HTTPS).

### 5. Tài liệu tham khảo chính thức từ OWASP
- [OWASP Top 10:2025](https://owasp.org/Top10/2025/)
- [OWASP Cheat Sheet Series](https://cheatsheetseries.owasp.org/) (Authentication, Access Control, File Upload, REST Security, Logging, Error Handling)
