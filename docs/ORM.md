# ORM & Phòng chống SQL Injection

## Tổng quan

Dự án sử dụng **Sequelize ORM** (`sequelize ^6.37.8` với driver `pg ^8.23.1` cho PostgreSQL) cho toàn bộ thao tác truy cập cơ sở dữ liệu nhằm chuẩn hóa truy vấn và phòng chống **SQL Injection**. Raw SQL bị cấm trong tất cả service, controller, guard và background job.

## Các thành phần chính

| Thành phần | Đường dẫn | Vai trò |
|---|---|---|
| Sequelize instance | `backend/src/database/orm.js` | Khởi tạo kết nối PostgreSQL qua `DATABASE_URL` hoặc `DB_HOST`/`DB_PORT`/`DB_NAME`/`DB_USERNAME`/`DB_PASSWORD`. Cấu hình connection pool (`max: DB_POOL_MAX \|\| 20`, `min: 0`, `acquire: 30000`, `idle: 10000`), tắt SQL logging mặc định (chỉ bật khi `SQL_LOGGING=true`), dùng `underscored: true` và `freezeTableName: true`. Export `Op`, `DataTypes`, `QueryTypes`, `isUuid()`, `withOrmTransaction()`, `checkOrmConnection()`. |
| Models | `backend/src/database/models/index.js` | Định nghĩa toàn bộ Sequelize model và quan hệ (associations). Mọi code nghiệp vụ bắt buộc truy vấn qua các model này. |
| Parameterized wrapper | `backend/src/database/pool.js` | Wrapper chỉ dùng cho các script khởi tạo schema (`analytics-schema.js`, `messaging-schema.js`, `reporting-schema.js`). Chặn multi-statement SQL qua `STACKED_QUERY_PATTERN` và truyền tham số qua `bind`. |
| Static guard test | `backend/src/database/orm-guard.spec.js` | Kiểm tra tĩnh toàn bộ mã nguồn trong `backend/src/` khi chạy Jest test. |
| Quy tắc nội bộ | `.agents/rules/backend-orm-security.md` | Quy định bắt buộc sử dụng thuần Sequelize ORM cho code hiện có và code mới. |

## Cơ chế bảo vệ chống SQL Injection

1. **Chỉ dùng Sequelize Model cho logic nghiệp vụ:** Mọi thao tác CRUD, filter (`Op`) và transaction (`withOrmTransaction`) đều được ORM tham số hóa tự động.
2. **Chặn stacked queries (multi-statement SQL):** `backend/src/database/pool.js` kiểm tra regex `STACKED_QUERY_PATTERN` để chặn các câu lệnh dạng `; SELECT|INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE`.
3. **Truyền tham số an toàn (`bind`):** Các câu lệnh qua `pool.js` luôn sử dụng tham số `bind`, không nối chuỗi dữ liệu đầu vào.
4. **Kiểm tra kiểu UUID:** Helper `isUuid()` xác thực định dạng UUID trước khi dùng trong truy vấn.
5. **Tắt log SQL ở production:** `logging` mặc định là `false`, tránh lộ dữ liệu nhạy cảm trong log.

## Kiểm tra tự động (`orm-guard.spec.js`)

Khi chạy test Jest, `backend/src/database/orm-guard.spec.js` quét tất cả file `.js` (trừ `*.spec.js`) trong `backend/src/` và **fail build/test** nếu vi phạm một trong các điều kiện sau:

- Import trực tiếp driver `pg` ngoài `database/initialize.js`.
- Import `database/pool` ngoài `database/analytics-schema.js`, `database/messaging-schema.js`, `database/reporting-schema.js`.
- Gọi `sequelize.query()` trực tiếp ngoài `database/orm.js` và `database/pool.js`.
- Nối chuỗi (string concatenation) trong lời gọi `query()` / `sequelize.query()` / `client.query()`.
