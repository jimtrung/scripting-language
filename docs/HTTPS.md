# HTTPS (TLS / SSL)

## Tổng quan

HTTPS trong dự án được cài đặt và xử lý ở tầng **Caddy reverse proxy** chạy trực tiếp trên VPS (tự động cấp và gia hạn chứng chỉ SSL/TLS từ **Let's Encrypt**). Bên trong Docker, các dịch vụ (`web`, `backend`, `rustfs`) chỉ giao tiếp bằng HTTP nội bộ.

## Luồng kết nối

```text
Internet (HTTPS :443)
  → Cloudflare CDN (phía trước media.jimtrung.xyz)
  → Caddy trên VPS (terminates TLS / Let's Encrypt)
  → 127.0.0.1:8080 (container Nginx "web", listen :80)
  → backend:3000 / rustfs:9000 (HTTP nội bộ trong Docker)
```

## Các file cấu hình liên quan

| Thành phần | Đường dẫn | Vai trò |
|---|---|---|
| Caddyfile | `deploy/Caddyfile` | Khai báo reverse proxy HTTPS tự động cho `jimtrung.xyz`, `www.jimtrung.xyz` (redirect vĩnh viễn sang `https://jimtrung.xyz{uri}`), và `media.jimtrung.xyz`, chuyển tiếp về `127.0.0.1:8080`. Trên VPS được đặt tại `/etc/caddy/Caddyfile`. |
| VPS Bootstrap | `deploy/setup-vps.sh` | Cài đặt Caddy, mở cổng `80/tcp` và `443/tcp` qua UFW firewall, sao chép `deploy/Caddyfile` vào `/etc/caddy/Caddyfile`, kích hoạt và reload dịch vụ `caddy`. |
| Docker Compose | `docker-compose.prod.yml` | Bind container `web` ra `127.0.0.1:${HTTP_PORT:-80}:80` (chỉ lắng nghe loopback). Đặt `TRUST_PROXY: "1"` cho `backend` để tin tưởng header `X-Forwarded-Proto`. |
| Nginx | `deploy/nginx/default.conf` | Chỉ lắng nghe `listen 80`, không cấu hình chứng chỉ SSL; forward `X-Forwarded-Proto` về `backend:3000`. |
| Env Production | `.env.production` | Đặt `HTTP_PORT=8080` và khai báo các URL công khai dùng `https://` (`APP_BASE_URL`, `FRONTEND_URL`, `GOOGLE_REDIRECT_URL`, `RUSTFS_PUBLIC_URL`, `MEDIA_CDN_BASE_URL`, callback VNPay/MoMo). Giữ `RUSTFS_USE_SSL=false` và `STORAGE_USE_SSL=false` cho kết nối nội bộ. |

## Ghi chú bảo mật

- Cổng HTTP nội bộ `8080` chỉ được bind vào `127.0.0.1`, không mở trực tiếp ra Internet.
- Mọi lưu lượng từ `www.jimtrung.xyz` được redirect vĩnh viễn (301/308) sang `https://jimtrung.xyz`.
- Chứng chỉ TLS được Caddy tự động cấp phát và gia hạn qua Let's Encrypt.
- `media.jimtrung.xyz` đi qua Cloudflare CDN phía trước origin và Nginx chỉ cho phép các prefix công khai (`/audio/`, `/images/`, `/covers/`, `/avatars/`).
