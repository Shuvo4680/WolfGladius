# WolfGladius — Unified Integrated Platform

Single integrated repository combining the **Laravel 13 REST API + Frontend** with the **FastAPI Gateway, Arena, AI Microservice, and Playwright Runner**.

## Repository Layout
- `frontend/` — Static web UI (Node server on `127.0.0.1:5173`, configured for Laravel on `127.0.0.1:8010`)
- `backend/` — Laravel 13 API (MySQL, Sanctum auth, projects, requirements, test cases, RTM, ECDSA-signed reports, audit logs, password reset; `127.0.0.1:8010`)
- `gateway/` — FastAPI API Gateway (`127.0.0.1:8000`) proxying Arena & AI services
- `arena/` — FastAPI Arena service (`127.0.0.1:8001`): OpenAPI testing, Legion Score analytics, Backup, Monitoring, Wolf Wall
- `ai-service/` — FastAPI AI/Privacy/Risk/Security microservice (`127.0.0.1:8002`)
- `runner/` — Node.js Playwright test runner (`127.0.0.1:3001`)
- `deployment/nginx/wolfgladius.conf` — Reverse-proxy template routing `/api/*` across Gateway and Laravel plus `/` to Frontend
- `load-tests/` — k6 load test scripts and sample output
- `.github/workflows/ci.yml` — CI pipeline for Python, Frontend, Laravel, and Playwright

## Quick Start (Local Development)
1. **Configure root services:**
   ```powershell
   Copy-Item .env.example .env
   ```
   Edit `.env` with unique secrets (`AI_SERVICE_TOKEN` and `SERVICE_TOKEN` must match).

2. **Configure Laravel backend (`backend/`):**
   ```powershell
   cd backend
   Copy-Item .env.example .env
   composer install
   php artisan key:generate
   php artisan migrate
   cd ..
   ```
   Ensure MySQL is running and `AI_SERVICE_TOKEN` / `ARENA_INTERNAL_TOKEN` in `backend/.env` match root `.env`.

3. **Launch all services (Windows):**
   ```powershell
   .\run-wolfgladius.bat
   ```
   - Frontend: `http://127.0.0.1:5173`
   - Laravel API: `http://127.0.0.1:8010/api`
   - Gateway + Swagger: `http://127.0.0.1:8000/docs`

See `INTEGRATION_STATUS.md`, `backend/README.md`, `frontend/docs/FINAL_SUBMISSION.md`, and `ai-service/docs/LARAVEL_INTEGRATION.md` for detailed documentation.


## Final audit and deployment

- `FINAL_AUDIT.md` — PDF-to-source requirement compliance matrix and remaining gaps.
- `VERIFICATION_REPORT.md` — actual test execution results and blocked checks.
- `DEPLOYMENT_UBUNTU_VERCEL.md` — Vercel + Ubuntu VPS deployment (no Docker).


## Presentation and no-Docker deployment
- `DEPLOYMENT_UBUNTU_VERCEL.md` — Ubuntu VPS + Nginx + systemd and Vercel frontend deployment.
- `deployment/scripts/deploy-ubuntu.sh` — post-configuration deployment helper; requires real DNS, MySQL, `.env` files and domains.
- `PRESENTATION_DEMO_RUNBOOK.md` — suggested demo flow and limits on claims.
- Castra Vault encrypted backups now include a MySQL `mysqldump` (from `backend/.env`) and Laravel report-signing key files. Keep the Fernet encryption key separately and perform an isolated SQL restore rehearsal before production reliance.

## Production deployment (Vercel frontend + separately hosted services)

The repository now includes a root `vercel.json` and a static build script. Import the repository into Vercel with **Root Directory `.`**, Framework **Other**, and set `WOLF_API_BASE_URL=https://api.<your-domain>/api`. The build publishes the frontend from `dist/vercel` and forces `USE_MOCK:false`. See [deployment/vercel/DEPLOYMENT_CHECKLIST.md](deployment/vercel/DEPLOYMENT_CHECKLIST.md) and [deployment/vercel/ENVIRONMENT_VARIABLES.md](deployment/vercel/ENVIRONMENT_VARIABLES.md).

**Platform limitation:** Vercel deploys the static frontend here; it does not deploy the complete multi-process stack (Laravel, Gateway, Arena, AI service, Playwright/k6 Runner) and managed MySQL as one running application. Those services and the database must be deployed to suitable persistent hosting. The browser receives only the public Laravel API URL; all credentials stay on backend/service hosts.
