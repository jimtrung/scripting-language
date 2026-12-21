# Sao lưu cơ sở dữ liệu (Database Backup)

## Tổng quan

Hệ thống triển khai cơ chế sao lưu tự động **streaming có mã hóa** cho **PostgreSQL** (và cả **RustFS** object storage), kết hợp kiểm tra toàn vẹn bằng **SHA-256**, chính sách lưu giữ **GFS**, lưu trữ **off-site** tương thích S3, phân quyền quản trị chặt chẽ và ghi **audit log**.

## Các thành phần chính

| Thành phần | Đường dẫn | Vai trò |
|---|---|---|
| Script backup PostgreSQL | `backend/scripts/backup-postgres.js` | Thực hiện `pg_dump` dạng streaming, mã hóa AES-256-GCM, băm SHA-256, upload off-site và dọn dẹp theo GFS. |
| Script restore PostgreSQL | `backend/scripts/restore-backup.js` | Khôi phục dữ liệu PostgreSQL từ bản backup đã mã hóa. |
| Script backup/restore RustFS | `backend/scripts/backup-rustfs.js`, `backend/scripts/restore-rustfs.js` | Sao lưu và khôi phục object storage RustFS. |
| Backup Service | `backend/src/security/backup.service.js` | Quản lý danh sách, tạo và xác minh (verify) bản backup. |
| S3 Backup Client | `backend/src/security/s3-backup-client.js` | Upload/xóa object trên kho S3-compatible và tính toán danh sách cần xóa theo GFS. |
| Backup Controller | `backend/src/security/backup.controller.js` | API quản trị `GET/POST /api/admin/backups`, `POST /api/admin/backups/:id/verify` (alias `/admin/backups`). |
| Container tự động | `docker-compose.prod.yml` (service `backup`) | Chạy định kỳ mỗi `BACKUP_INTERVAL_SECONDS` (mặc định `86400s` = 24 giờ), lưu vào volume `backup_data` tại `/var/backups/resonance`. |

## Cơ chế bảo mật

### 1. Mã hóa streaming AES-256-GCM
- `pg_dump -Fc -Z 6 --no-owner --no-acl` được pipe trực tiếp qua cipher **AES-256-GCM** (không nạp toàn bộ file dump vào RAM).
- Khóa mã hóa 32-byte lấy từ biến môi trường `BACKUP_ENCRYPTION_KEY` (bắt buộc phải thiết lập khi `NODE_ENV=production`).
- File đầu ra có tên `postgres_YYYY-MM-DD_HH-mm-ss.dump.enc` kèm sidecar `.meta.json`, được ghi với quyền hạn chế `0o600`.

### 2. Kiểm tra toàn vẹn (Integrity)
- Tính hash **SHA-256** cho cả plaintext dump lẫn ciphertext ngay trong quá trình streaming để phát hiện lỗi hoặc chỉnh sửa trái phép.

### 3. Lưu trữ off-site (S3-compatible)
- Hỗ trợ đẩy bản backup ra ngoài VPS (Cloudflare R2, Backblaze B2, AWS S3) khi cấu hình đủ `BACKUP_ENDPOINT`, `BACKUP_BUCKET`, `BACKUP_ACCESS_KEY`, `BACKUP_SECRET_KEY` (tiền tố `BACKUP_REPOSITORY`, mặc định `postgres-backups`).

### 4. Chính sách lưu giữ GFS (Grandfather-Father-Son)
- Mặc định giữ lại:
  - `BACKUP_RETENTION_DAILY`: `7` bản hằng ngày
  - `BACKUP_RETENTION_WEEKLY`: `4` bản hằng tuần
  - `BACKUP_RETENTION_MONTHLY`: `6` bản hằng tháng

### 5. Phân quyền, Audit Log & Chặn truy cập công khai
- Mọi endpoint quản trị backup đều yêu cầu `requireRole(req, ['admin'])`.
- Hành động tạo (`backup_created`) và xác minh (`backup_verified`) được ghi vào `AdminAuditLog` kèm IP người thực hiện.
- `deploy/nginx/default.conf` chặn hoàn toàn (`return 403`) các đường dẫn `/storage/backups/` và `/backups/`.
- Khi backup lỗi, hệ thống gửi cảnh báo POST webhook tới `BACKUP_ALERT_WEBHOOK_URL` (sự kiện `postgres_backup_failed`).

### 6. Hardening container `backup`
- Chạy với `security_opt: [no-new-privileges:true]` và `cap_drop: [ALL]` trong `docker-compose.prod.yml`.
