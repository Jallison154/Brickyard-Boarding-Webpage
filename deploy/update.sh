#!/usr/bin/env bash
# Update Brickyard to the latest code. Backs up the database first.
#   sudo /opt/brickyard/deploy/update.sh
set -euo pipefail

APP_DIR=/opt/brickyard
ENV_FILE=/etc/brickyard/brickyard.env
APP_USER=brickyard
BRANCH="${BRANCH:-main}"

[ "$(id -u)" -eq 0 ] || { echo "Please run as root (sudo)."; exit 1; }
cd "$APP_DIR"

echo "==> Backing up the database"
( cd server && runuser -u "$APP_USER" -- sh -c "set -a; . $ENV_FILE; set +a; exec node scripts/backup.js" )

echo "==> Pulling latest code ($BRANCH)"
OLD=$(git rev-parse HEAD)
git fetch origin "$BRANCH"
git checkout "$BRANCH"
git pull --ff-only origin "$BRANCH"

echo "==> Installing dependencies"
( cd server && npm ci --omit=dev --no-audit --no-fund )

# Keep service and nginx config in sync with the repo.
install -m 644 deploy/brickyard.service /etc/systemd/system/brickyard.service
install -m 644 deploy/nginx.conf /etc/nginx/sites-available/brickyard
systemctl daemon-reload
nginx -t && systemctl reload nginx

echo "==> Restarting"
systemctl restart brickyard
for i in $(seq 1 20); do
  curl -fsS http://127.0.0.1:3000/api/health >/dev/null 2>&1 && break
  sleep 1
done
if curl -fsS http://127.0.0.1:3000/api/health >/dev/null; then
  echo "✅ Updated $(git rev-parse --short "$OLD") → $(git rev-parse --short HEAD)"
else
  echo "❌ The app didn't come back up. Logs: journalctl -u brickyard -n 50"
  echo "   To roll back: cd $APP_DIR && git checkout $OLD && (cd server && npm ci --omit=dev) && systemctl restart brickyard"
  exit 1
fi
