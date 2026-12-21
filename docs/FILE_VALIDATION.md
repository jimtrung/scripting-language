# Kiểm tra tệp tải lên (File Validation)

## Tổng quan

Hệ thống xác thực file upload theo nhiều lớp tại `backend/src/security/file-validation.js`, kết hợp giới hạn của **Multer** (`backend/src/main.js`) và **Nginx** (`deploy/nginx/default.conf`) nhằm ngăn chặn file giả mạo định dạng, mã độc/stored XSS (như `.svg`, `.html`, `.js`) và tấn công làm cạn tài nguyên (DoS qua file quá lớn).

## 1. Kiểm tra ảnh (`validateImageUpload`)

- **Đuôi file cho phép (allowlist):** `.jpg`, `.jpeg`, `.png`, `.webp` (từ chối `.svg`, `.html`, `.js`, ...).
- **MIME type cho phép:** `image/jpeg`, `image/png`, `image/webp` (cho phép `application/octet-stream` chỉ khi nội dung vượt qua bước kiểm tra magic bytes).
- **Dung lượng tối đa:** `MAX_IMAGE_BYTES = 10 MB`.
- **Kiểm tra chữ ký nhị phân (Magic Bytes):**
  - **JPEG:** `FF D8 FF`
  - **PNG:** `89 50 4E 47 0D 0A 1A 0A`
  - **WebP:** `RIFF` (byte `0..4`) + `WEBP` (byte `8..12`)

## 2. Kiểm tra âm thanh (`validateAudioUpload`)

- **Đuôi file cho phép (allowlist):** `.mp3`, `.wav`, `.ogg`, `.flac`, `.m4a`.
- **MIME type cho phép:** `audio/mpeg`, `audio/mp3`, `audio/wav`, `audio/x-wav`, `audio/ogg`, `audio/flac`, `audio/mp4`, `audio/x-m4a`.
- **Dung lượng tối đa:** `MAX_AUDIO_BYTES = 20 MB`.
- **Kiểm tra chữ ký nhị phân (Magic Bytes):**
  - **MP3:** `ID3` (byte `0..3`) hoặc MPEG frame sync (`buf[0] === 0xFF && (buf[1] & 0xE0) === 0xE0`)
  - **WAV:** `RIFF` (byte `0..4`) + `WAVE` (byte `8..12`)
  - **OGG:** `OggS` (byte `0..4`)
  - **FLAC:** `fLaC` (byte `0..4`)
  - **M4A/MP4:** `ftyp` (byte `4..8`)

## 3. Giới hạn ở tầng Middleware, Proxy & URL

| Tầng | File | Cấu hình |
|---|---|---|
| Multer | `backend/src/main.js` | `memoryStorage()`, `fileSize: MAX_AUDIO_BYTES` (`20 MB`), `files: 5`, `fields: 50`. |
| Nginx | `deploy/nginx/default.conf` | `client_max_body_size 55M;`. |
| Rate Limit | `backend/src/main.js` | `api-upload` cho `POST /track` (mặc định `20` request / `15` phút). |
| URL Validation | `backend/src/security/file-validation.js` (`isSafeMediaUrl`) | Chỉ cho phép đường dẫn tương đối bắt đầu bằng `/` (trừ `//`) hoặc giao thức `http:` / `https:`; chặn `javascript:`, `data:` và ký tự điều khiển. |

## Lưu ý cần đồng bộ

- Trong `backend/src/security/file-validation.js`, hằng số `MAX_AUDIO_BYTES` là **`20 MB`**, nhưng thông báo lỗi ở `validateAudioUpload` lại ghi `"Audio file exceeds maximum size of 50 MB"`. Nên đồng bộ lại thông báo lỗi hoặc hằng số.
