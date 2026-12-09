#!/usr/bin/env bash
# One-time Ubuntu / Debian VPS bootstrap script for Resonance (odersport.click)
# Run as root on the VPS:
#   curl -fsSL https://raw.githubusercontent.com/jimtrung/scripting-language/master/deploy/setup-vps.sh | bash
set -euo pipefail

REPO_URL="https://github.com/jimtrung/scripting-language.git"
DEPLOY_DIR="/opt/resonance"

echo "=== 1. Installing system packages & Docker ==="
apt-get update -y
apt-get install -y ca-certificates curl gnupg git ufw debian-keyring debian-archive-keyring apt-transport-https

if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

echo "=== 2. Installing Caddy (automatic HTTPS for odersport.click) ==="
if ! command -v caddy >/dev/null 2>&1; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  apt-get update -y
  apt-get install -y caddy
fi

echo "=== 3. Configuring UFW firewall (22, 80, 443) ==="
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo "=== 4. Cloning repository to ${DEPLOY_DIR} ==="
if [ ! -d "${DEPLOY_DIR}/.git" ]; then
  git clone -b master "${REPO_URL}" "${DEPLOY_DIR}"
else
  cd "${DEPLOY_DIR}"
  git fetch origin master
  git reset --hard origin/master
fi

echo "=== 5. Configuring Caddy for odersport.click ==="
cp "${DEPLOY_DIR}/deploy/Caddyfile" /etc/caddy/Caddyfile
systemctl enable --now caddy
systemctl reload caddy

echo ""
echo "=================================================================="
echo "VPS bootstrap complete!"
echo "Next steps:"
echo "  1. Upload your .env.production to ${DEPLOY_DIR}/.env.production"
echo "  2. Run:"
echo "     cd ${DEPLOY_DIR} && docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build"
echo "=================================================================="
