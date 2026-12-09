# WolfGladius Deployment Guide – Vercel + Ubuntu VPS (No Docker)

This is the deployment target selected for the current project. Do not use Docker or Docker Compose.

## 1. Architecture and ports

| Service | VPS bind | Public access |
|---|---:|---|
| Nginx | 80/443 | Internet |
| FastAPI Gateway | 127.0.0.1:8000 | Through Nginx |
| Arena | 127.0.0.1:8001 | Through Gateway |
| AI service | 127.0.0.1:8002 | Through Gateway / Laravel internal call |
| Laravel API | 127.0.0.1:8010 | Through Nginx |
| Playwright Runner | 127.0.0.1:3001 | Arena loopback only |

Only Nginx should accept public inbound traffic. Do not open ports 8000, 8001, 8002, 8010 or 3001 in the VPS firewall.

## 2. DNS and VPS preparation

Create DNS records:
- `api.<your-domain>` → Ubuntu VPS public IP.
- Your Vercel project domain → Vercel (configure in Vercel dashboard).

On Ubuntu, install PHP 8.3+, PHP extensions required by Laravel/MySQL, Composer, MySQL server/client, Python 3.11+, Node.js, Nginx, Git, and Certbot. Install k6 if Arena Load is to be used.

Example package setup (adjust PHP package names to the Ubuntu release):
```bash
sudo apt update
sudo apt install -y nginx mysql-server git python3 python3-venv python3-pip \
  php8.3-fpm php8.3-cli php8.3-mysql php8.3-mbstring php8.3-xml \
  php8.3-curl php8.3-zip php8.3-bcmath php8.3-intl unzip certbot python3-certbot-nginx
```
Install Composer from its official installation instructions. Install a supported Node.js LTS release.

## 3. Deploy source

```bash
sudo mkdir -p /var/www/wolfgladius
sudo chown -R "$USER":www-data /var/www/wolfgladius
cd /var/www/wolfgladius
git clone <YOUR_PRIVATE_OR_PUBLIC_REPOSITORY_URL> .
```

If deploying from the provided ZIP, extract its `wolfgladius-integrated/` contents into `/var/www/wolfgladius` instead. Ensure the resulting folders are directly `backend/`, `frontend/`, `gateway/`, `arena/`, `ai-service/`, `runner/`, `deployment/`.

## 4. Configure root environment for Python services

```bash
cd /var/www/wolfgladius
cp .env.example .env
sudo chmod 600 .env
```

Edit `/var/www/wolfgladius/.env`. Generate independent high-entropy values for:
- `GATEWAY_API_KEY`
- `ARENA_INTERNAL_TOKEN`
- `AI_SERVICE_TOKEN`
- `SERVICE_TOKEN` (must equal `AI_SERVICE_TOKEN`)
- `RUNNER_INTERNAL_TOKEN`
- `PII_MASK_SECRET` (at least 16 random characters)
- `BACKUP_ENCRYPTION_KEY` (generate a Fernet key)

Also configure:
- `BACKUP_MYSQL_REQUIRED=true`
- `MYSQLDUMP_PATH=/usr/bin/mysqldump` (adjust if `command -v mysqldump` returns another path)
- `ARENA_URL=http://127.0.0.1:8001`
- `AI_SERVICE_URL=http://127.0.0.1:8002`
- `RUNNER_URL=http://127.0.0.1:3001`
- `GIT_REPOS_BASE=/var/www/wolfgladius` (or a dedicated directory containing only authorized Git repositories)
- LLM settings if external LLM generation is enabled.

Do not commit `.env` or share its values. The systemd manager reads the root `.env`; the Laravel/Python services must be able to read `backend/.env` for application settings and DB credentials. Keep it owned by `root:www-data` with mode `640`. The AI service template `ai-service/.env.example` is a reference only; the systemd units load the root `.env`.

Generate a Fernet key in a temporary shell session:
```bash
cd /var/www/wolfgladius
.venv/bin/python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```
Paste the output into `BACKUP_ENCRYPTION_KEY` in `.env`. Do not put the key in Git or the frontend.

## 5. Python services

```bash
cd /var/www/wolfgladius
python3 -m venv .venv
.venv/bin/pip install --upgrade pip
.venv/bin/pip install -r gateway/requirements.txt
.venv/bin/pip install -r arena/requirements.txt
.venv/bin/pip install -r ai-service/requirements.txt
```

The same virtual environment is used by the supplied systemd unit files. Ensure `www-data` can read the source and `.env`, write required logs/storage/backups, and execute `.venv/bin/uvicorn`.

## 6. MySQL and Laravel

Create a database and a least-privilege database user:
```sql
CREATE DATABASE wolfgladius CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'wolfgladius_app'@'localhost' IDENTIFIED BY '<LONG_RANDOM_DB_PASSWORD>';
GRANT ALL PRIVILEGES ON wolfgladius.* TO 'wolfgladius_app'@'localhost';
FLUSH PRIVILEGES;
```

Configure `/var/www/wolfgladius/backend/.env` from `backend/.env.example`:
- `APP_ENV=production`
- `APP_DEBUG=false`
- `APP_URL=https://api.<your-domain>`
- `DB_CONNECTION=mysql`
- `DB_HOST=127.0.0.1`
- `DB_DATABASE=wolfgladius`
- `DB_USERNAME=wolfgladius_app`
- `DB_PASSWORD=<your database password>`
- `FRONTEND_URL=https://<your-vercel-domain>`
- `VERCEL_FRONTEND_URL=https://<your-vercel-domain>`
- `AI_SERVICE_URL=http://127.0.0.1:8002`
- `AI_SERVICE_TOKEN` must equal root `.env` `AI_SERVICE_TOKEN`
- `ARENA_INTERNAL_TOKEN` must equal root `.env` `ARENA_INTERNAL_TOKEN`
- `MAIL_*` settings for real email delivery.

Install and prepare Laravel:
```bash
cd /var/www/wolfgladius/backend
composer install --no-dev --prefer-dist --optimize-autoloader
php artisan key:generate
php artisan migrate --force
php artisan storage:link
php artisan config:cache
php artisan route:cache
php artisan view:cache
```

Do not run `migrate:fresh` on a database containing user data. Set safe ownership/permissions for `storage/` and `bootstrap/cache/`; the deployment helper applies group-readable source permissions and writable service directories.

**Backup implementation update:** Castra Vault now includes a `mysqldump` SQL export from `backend/.env` inside the Fernet-encrypted archive, plus Laravel report-signing key files under `backend/storage/app/private/keys`. It fails closed when a Laravel backend exists but MySQL backup configuration or `mysqldump` is missing. The existing restore-check verifies encrypted archive integrity and restores files into an isolated temporary directory; it does not import the SQL into a temporary MySQL server. Before production use, perform the isolated database import test described below and retain an off-server copy of the encryption key.

### MySQL backup restore rehearsal (required before trusting backups)

Create a temporary database using an administrative MySQL account (never restore over the live database), decrypt/verify the `.wgbackup` through the Arena verification endpoint, extract the `database/*.sql` member in a protected temporary directory, then import it into a disposable database. Compare schema/table counts and a few known record counts. Drop the temporary database after the rehearsal. Keep `BACKUP_ENCRYPTION_KEY` in a separate secure location; without it encrypted backups cannot be recovered.

## 7. Playwright Runner

```bash
cd /var/www/wolfgladius/runner
npm ci
```

Install Chromium for the service account and make the browser cache accessible to it. One controlled approach is:
```bash
sudo mkdir -p /opt/ms-playwright
sudo chown -R www-data:www-data /opt/ms-playwright
sudo -u www-data env PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright \
  npx playwright install chromium
```

If required OS libraries are missing, install Playwright's documented Linux dependencies as an administrator. The Runner must stay bound to `127.0.0.1:3001`. Set the same `RUNNER_INTERNAL_TOKEN` in root `.env`; the Arena service forwards it to the Runner.

The current Runner supports a constrained test format (`title`, `text`, `click`) against explicitly authorized public HTTPS hosts. It is not an arbitrary script execution environment. Browser E2E still must be run on the VPS/staging environment.

## 8. Vercel frontend

In Vercel:
1. Import the repository and keep **Root Directory** as the repository root (`.`).
2. Framework preset: Other.
3. Build command: `node deployment/scripts/build-vercel.mjs` (from the root `vercel.json`).
4. Output directory: `dist/vercel`.
5. Add the production domain in Vercel.
6. Set the Vercel Production Environment Variable `WOLF_API_BASE_URL` to the real HTTPS Laravel API base, including `/api` (example format: `https://api.<your-domain>/api`). Do not use the example hostname literally.
7. Redeploy after setting the variable. The build fails intentionally if this value is missing or invalid; it does not silently deploy a frontend that sends API calls back to Vercel.
8. Confirm the generated `dist/vercel/config.js` has the expected public API URL and `USE_MOCK: false`.

Do not set Vercel Root Directory to `frontend`: that selects a separate static deployment configuration and bypasses the root build script. The root `vercel.json` is the single supported deployment architecture.

The frontend currently uses Laravel bearer-token APIs. Do not put `GATEWAY_API_KEY`, service tokens, database credentials or LLM keys in `frontend/config.js`.

## 9. CORS

The Laravel CORS config accepts exact origins from `FRONTEND_URL` and `VERCEL_FRONTEND_URL` plus local development origins. The broad wildcard `*.vercel.app` pattern was removed during this audit.

Set `FRONTEND_URL` and `VERCEL_FRONTEND_URL` to the exact Vercel production origin `https://wolfgladius-frontend.vercel.app` in backend `.env` (or the actual custom domain if changed). If preview deployments need API access, explicitly add the intended preview origin rather than allowing every Vercel tenant.

## 10. Nginx and HTTPS

First obtain the certificate using an HTTP-only bootstrap site; otherwise `nginx -t` fails because the TLS certificate files do not exist yet.

```bash
cd /var/www/wolfgladius
sudo sed 's/API_DOMAIN_PLACEHOLDER/api.<your-domain>/g' deployment/nginx/wolfgladius-http-bootstrap.conf \
  | sudo tee /etc/nginx/conf.d/wolfgladius.conf
sudo nginx -t
sudo systemctl reload nginx
sudo certbot certonly --webroot -w /var/www/html -d api.<your-domain> --agree-tos
```

Then install the TLS reverse proxy:
```bash
sudo sed 's/api.wolfgladius.yourdomain.com/api.<your-domain>/g' deployment/nginx/wolfgladius.conf \
  | sudo tee /etc/nginx/conf.d/wolfgladius.conf
sudo nginx -t
sudo systemctl reload nginx
```

Alternatively, after configuring both `.env` files and DNS, run the helper:
```bash
sudo API_DOMAIN=api.<your-domain> VERCEL_ORIGIN=https://<your-vercel-domain> \
  /var/www/wolfgladius/deployment/scripts/deploy-ubuntu.sh
```
The helper does not create your VPS, DNS records, database/user, `.env` secrets, or Vercel project. Review its output and verify every service after it completes.

The supplied file is a template. Validate it on the target VPS after inserting the actual domain and obtaining certificates. Ensure only ports 80 and 443 are public.

## 11. systemd services

Copy the service files:
```bash
sudo cp /var/www/wolfgladius/deployment/systemd/*.service /etc/systemd/system/
sudo systemctl daemon-reload
```

Check the root environment file and paths first. The service units assume the application is at `/var/www/wolfgladius`, the shared Python venv is `.venv`, and the Node binary is `/usr/bin/node`.

Enable services:
```bash
sudo systemctl enable --now wolfgladius-ai
sudo systemctl enable --now wolfgladius-arena
sudo systemctl enable --now wolfgladius-runner
sudo systemctl enable --now wolfgladius-gateway
sudo systemctl enable --now wolfgladius-laravel
```

Inspect:
```bash
sudo systemctl --no-pager --full status wolfgladius-ai wolfgladius-arena \
  wolfgladius-runner wolfgladius-gateway wolfgladius-laravel
sudo journalctl -u wolfgladius-ai -n 100 --no-pager
sudo journalctl -u wolfgladius-arena -n 100 --no-pager
sudo journalctl -u wolfgladius-runner -n 100 --no-pager
sudo journalctl -u wolfgladius-gateway -n 100 --no-pager
sudo journalctl -u wolfgladius-laravel -n 100 --no-pager
```

## 12. Local development

### Laravel
```bash
cd backend
cp .env.example .env
composer install
php artisan key:generate
php artisan migrate
php artisan serve --host=127.0.0.1 --port=8010
```

### Python services
From project root, create `.venv`, install the three requirements files as above, then run separate terminals:
```bash
.venv/bin/uvicorn gateway.app:app --host 127.0.0.1 --port 8000
.venv/bin/uvicorn app.main:app --app-dir arena --host 127.0.0.1 --port 8001
.venv/bin/uvicorn app.main:app --app-dir ai-service --host 127.0.0.1 --port 8002
```

### Runner
```bash
cd runner
npm ci
RUNNER_PORT=3001 RUNNER_INTERNAL_TOKEN=<same-root-token> node server.js
```

### Frontend
```bash
cd frontend
npm start
```
Open `http://127.0.0.1:5173`. Set the local API URL in `frontend/config.js` to `http://127.0.0.1:8010/api`.

## 13. Deployment acceptance checklist

Do not call the system production-ready until all relevant checks pass:
- [ ] DNS resolves to the VPS and HTTPS certificate is valid.
- [ ] Nginx config validates and only 80/443 are public.
- [ ] All five systemd services are active and restart correctly.
- [ ] Laravel boots and MySQL migrations complete.
- [ ] Register/login/logout and tenant isolation work against MySQL.
- [ ] Project/requirement/test CRUD works from the Vercel frontend.
- [ ] AI test generation, review, embedding match and RTM work through Laravel.
- [ ] Privacy detect/mask/leak scan works with representative SQL data.
- [ ] Authorized Playwright execution runs on a staging target and results are stored/linked.
- [ ] OpenAPI tests execute real requests and results link to requirements.
- [ ] NFR thresholds are confirmed before k6 execution.
- [ ] Legion Score uses real requirement-level data and tenant weights.
- [ ] Arena result and report signatures verify and fail after tampering.
- [ ] Encrypted MySQL backup contains the SQL dump and signing keys; restore the dump into a separate temporary MySQL database and verify row counts/schema.
- [ ] Wolf Wall receives and alerts on repeated failed logins and HTTP 429.
- [ ] SMTP/SMS notifications are delivered.
- [ ] GitHub Actions passes on the release commit.
- [ ] 50-user / 2-second performance target is benchmarked.

Until the MySQL backup, test execution, result linkage and live deployment checks pass, production readiness remains blocked.
