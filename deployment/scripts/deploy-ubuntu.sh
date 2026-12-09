#!/usr/bin/env bash
set -Eeuo pipefail

APP_DIR="${APP_DIR:-/var/www/wolfgladius}"
API_DOMAIN="${API_DOMAIN:-}"
VERCEL_ORIGIN="${VERCEL_ORIGIN:-}"

if [[ $EUID -ne 0 ]]; then
  echo "Run with sudo: sudo API_DOMAIN=api.example.com VERCEL_ORIGIN=https://your-app.vercel.app $0"
  exit 1
fi
if [[ -z "$API_DOMAIN" || -z "$VERCEL_ORIGIN" ]]; then
  echo "Set API_DOMAIN and VERCEL_ORIGIN before running."
  exit 1
fi
if [[ ! -f "$APP_DIR/.env" || ! -f "$APP_DIR/backend/.env" ]]; then
  echo "Both $APP_DIR/.env and $APP_DIR/backend/.env must be configured first."
  exit 1
fi

echo "[1/8] Checking required commands"
for cmd in python3 php composer node npm nginx mysql mysqldump; do
  command -v "$cmd" >/dev/null || { echo "Missing command: $cmd"; exit 1; }
done

echo "[2/8] Installing Python dependencies"
cd "$APP_DIR"
if [[ ! -d .venv ]]; then python3 -m venv .venv; fi
.venv/bin/pip install --upgrade pip
.venv/bin/pip install -r gateway/requirements.txt -r arena/requirements.txt -r ai-service/requirements.txt

echo "[3/8] Installing Node and PHP dependencies"
cd "$APP_DIR/runner"
npm ci
cd "$APP_DIR/backend"
composer install --no-dev --prefer-dist --optimize-autoloader

echo "[4/8] Preparing Laravel"
if ! grep -q '^APP_KEY=base64:' .env; then
  php artisan key:generate --force
fi
php artisan migrate --force
php artisan storage:link || true
php artisan config:cache
php artisan route:cache
php artisan view:cache

echo "[5/8] Verifying frontend API domain and applying exact Vercel origin"
if grep -q 'api.wolfgladius.yourdomain.com' "$APP_DIR/frontend/config.js"; then
  echo "Edit frontend/config.js to use https://${API_DOMAIN}/api BEFORE deploying the frontend to Vercel, then rerun."
  exit 1
fi
grep -q "^FRONTEND_URL=" "$APP_DIR/backend/.env" && \
  sed -i "s#^FRONTEND_URL=.*#FRONTEND_URL=${VERCEL_ORIGIN}#" "$APP_DIR/backend/.env" || \
  echo "FRONTEND_URL=${VERCEL_ORIGIN}" >> "$APP_DIR/backend/.env"
grep -q "^VERCEL_FRONTEND_URL=" "$APP_DIR/backend/.env" && \
  sed -i "s#^VERCEL_FRONTEND_URL=.*#VERCEL_FRONTEND_URL=${VERCEL_ORIGIN}#" "$APP_DIR/backend/.env" || \
  echo "VERCEL_FRONTEND_URL=${VERCEL_ORIGIN}" >> "$APP_DIR/backend/.env"

echo "[6/8] Installing systemd units"
cp "$APP_DIR"/deployment/systemd/*.service /etc/systemd/system/
systemctl daemon-reload
for service in wolfgladius-ai wolfgladius-arena wolfgladius-runner wolfgladius-gateway wolfgladius-laravel; do
  systemctl enable "$service"
done

echo "[7/8] Installing HTTP bootstrap site for certificate issuance"
sed "s/API_DOMAIN_PLACEHOLDER/${API_DOMAIN}/g" \
  "$APP_DIR/deployment/nginx/wolfgladius-http-bootstrap.conf" \
  > /etc/nginx/conf.d/wolfgladius.conf
nginx -t
systemctl reload nginx
if ! certbot certificates 2>/dev/null | grep -Fq "Certificate Name: ${API_DOMAIN}"; then
  certbot certonly --webroot -w /var/www/html -d "$API_DOMAIN" --non-interactive --agree-tos \
    --register-unsafely-without-email
fi

echo "[8/8] Applying service permissions and enabling application"
chown -R root:www-data "$APP_DIR"
chmod -R g+rX "$APP_DIR"
mkdir -p "$APP_DIR/backups" "$APP_DIR/arena/data" "$APP_DIR/arena/storage" \
  "$APP_DIR/arena/uploads" "$APP_DIR/arena/reports" "$APP_DIR/ai-service/logs" \
  "$APP_DIR/runner/artifacts" "$APP_DIR/runner/test-results"
chown -R www-data:www-data "$APP_DIR/backend/storage" "$APP_DIR/backend/bootstrap/cache" \
  "$APP_DIR/arena/data" "$APP_DIR/arena/storage" "$APP_DIR/arena/uploads" \
  "$APP_DIR/arena/reports" "$APP_DIR/ai-service/logs" "$APP_DIR/runner/artifacts" \
  "$APP_DIR/runner/test-results" "$APP_DIR/backups"
chown root:www-data "$APP_DIR/backend/.env"
chmod 640 "$APP_DIR/backend/.env"
sed "s/api.wolfgladius.yourdomain.com/${API_DOMAIN}/g" \
  "$APP_DIR/deployment/nginx/wolfgladius.conf" \
  > /etc/nginx/conf.d/wolfgladius.conf
nginx -t
systemctl reload nginx
systemctl enable --now wolfgladius-ai wolfgladius-arena wolfgladius-runner wolfgladius-gateway wolfgladius-laravel

chmod 600 "$APP_DIR/.env"
echo "Deployment commands completed. Verify services, HTTPS, MySQL, Vercel CORS and demo workflows before presenting."
