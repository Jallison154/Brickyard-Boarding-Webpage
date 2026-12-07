#!/usr/bin/env bash
# Brickyard Boarding Kennel — install on a fresh Debian/Ubuntu server or Proxmox CT.
# Run as root:
#   bash <(curl -fsSL https://raw.githubusercontent.com/Jallison154/Brickyard-Boarding-Webpage/main/deploy/install.sh)
# or from a clone:  sudo ./deploy/install.sh
#
# What it sets up:
#   /opt/brickyard            the code (git clone)
#   /var/lib/brickyard        database, uploads, backups (never touched by updates)
#   /etc/brickyard/brickyard.env   settings (email, preview password, ...)
#   systemd service "brickyard" on 127.0.0.1:3000, nginx in front on port 80
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/Jallison154/Brickyard-Boarding-Webpage.git}"
BRANCH="${BRANCH:-main}"
APP_DIR=/opt/brickyard
DATA_DIR=/var/lib/brickyard
ENV_DIR=/etc/brickyard
ENV_FILE=$ENV_DIR/brickyard.env
APP_USER=brickyard
NODE_MAJOR=22

say() { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
[ "$(id -u)" -eq 0 ] || { echo "Please run as root (sudo)."; exit 1; }

say "Installing system packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl git nginx gnupg build-essential python3

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt "$NODE_MAJOR" ]; then
  say "Installing Node.js $NODE_MAJOR LTS"
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  apt-get install -y nodejs
fi
echo "Node $(node -v)"

say "Creating service user and folders"
id -u "$APP_USER" >/dev/null 2>&1 || useradd --system --home "$DATA_DIR" --shell /usr/sbin/nologin "$APP_USER"
mkdir -p "$DATA_DIR" "$ENV_DIR"
chown -R "$APP_USER:$APP_USER" "$DATA_DIR"
chmod 750 "$DATA_DIR"

say "Getting the code"
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" fetch origin "$BRANCH"
  git -C "$APP_DIR" checkout "$BRANCH"
  git -C "$APP_DIR" pull --ff-only origin "$BRANCH"
else
  git clone --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
fi
git config --global --add safe.directory "$APP_DIR" || true

say "Installing app dependencies"
cd "$APP_DIR/server"
npm ci --omit=dev --no-audit --no-fund

if [ ! -f "$ENV_FILE" ]; then
  say "Writing $ENV_FILE"
  cp "$APP_DIR/server/.env.example" "$ENV_FILE"
  sed -i "s|^DATA_DIR=.*|DATA_DIR=$DATA_DIR|" "$ENV_FILE"
  chmod 640 "$ENV_FILE"
  chown root:"$APP_USER" "$ENV_FILE"
fi

say "Installing systemd service"
install -m 644 "$APP_DIR/deploy/brickyard.service" /etc/systemd/system/brickyard.service
systemctl daemon-reload
systemctl enable brickyard
systemctl restart brickyard

say "Configuring nginx"
install -m 644 "$APP_DIR/deploy/nginx.conf" /etc/nginx/sites-available/brickyard
ln -sf /etc/nginx/sites-available/brickyard /etc/nginx/sites-enabled/brickyard
rm -f /etc/nginx/sites-enabled/default
# Turn off the old static site, if present (it served /var/www/brickyard-kennel).
for f in /etc/nginx/sites-enabled/*; do
  [ "$f" = /etc/nginx/sites-enabled/brickyard ] && continue
  if grep -q "/var/www/brickyard-kennel" "$f" 2>/dev/null; then
    echo "Disabling old site: $f"
    rm -f "$f"
  fi
done
nginx -t
systemctl reload nginx

say "Daily database backup"
cat > /etc/cron.daily/brickyard-backup <<EOF
#!/bin/sh
cd $APP_DIR/server && runuser -u $APP_USER -- sh -c 'set -a; . $ENV_FILE; set +a; exec node scripts/backup.js' >/dev/null
EOF
chmod 755 /etc/cron.daily/brickyard-backup

say "Waiting for the app to start"
for i in $(seq 1 20); do
  curl -fsS http://127.0.0.1:3000/api/health >/dev/null 2>&1 && break
  sleep 1
done
curl -fsS http://127.0.0.1:3000/api/health >/dev/null || { echo "The app didn't start. Check: journalctl -u brickyard -n 50"; exit 1; }

IP=$(hostname -I | awk '{print $1}')
echo
echo "✅ Brickyard is running."
echo "   Website: http://$IP/"
echo "   Admin:   http://$IP/admin/"
if [ -f "$DATA_DIR/SETUP_CODE.txt" ]; then
  echo
  echo "   First-time setup code: $(cat "$DATA_DIR/SETUP_CODE.txt")"
  echo "   Open the admin page and use this code to create the owner account."
fi
echo
echo "   Settings (email, preview password): $ENV_FILE  then: systemctl restart brickyard"
echo "   Update later with:  sudo $APP_DIR/deploy/update.sh"
echo "   For HTTPS with your domain:  apt install certbot python3-certbot-nginx && certbot --nginx"
