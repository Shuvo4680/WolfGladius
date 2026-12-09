# WolfGladius deployment variables

## Vercel project (frontend only)

Set the following in **Vercel → Project → Settings → Environment Variables** for Production (and Preview only if the API explicitly allows that exact preview origin):

| Name | Required | Example / purpose |
|---|---:|---|
| `WOLF_API_BASE_URL` | Yes | `https://api.example.com/api` — public Laravel API base URL, HTTPS only |

This value is embedded into the static frontend at build time. It is public by design. Never add database passwords, Laravel `APP_KEY`, API gateway keys, AI tokens, signing keys, or LLM keys to Vercel frontend variables.

## Laravel backend host

Copy `backend/.env.example` to `.env` on the backend host and configure at minimum:

- `APP_ENV=production`, `APP_DEBUG=false`, `APP_URL=https://api.example.com`
- Generate a unique `APP_KEY` with `php artisan key:generate`
- `DB_CONNECTION=mysql`, `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD` from a managed MySQL provider
- `FRONTEND_URL=https://<your-project>.vercel.app`
- `VERCEL_FRONTEND_URL=https://<your-custom-domain>` (or the exact production origin)
- `AI_SERVICE_URL`, `AI_SERVICE_TOKEN`, `ARENA_URL`, `ARENA_INTERNAL_TOKEN`
- Real mail credentials if password reset/notifications must send email

Do not use `localhost`, `127.0.0.1`, or private Docker service names for cross-provider production URLs. Use private service networking when all services share a host/network; otherwise use HTTPS service URLs and strong internal authentication.

## Python Gateway / Arena / AI service host

Use the root `.env.example` as the variable inventory. Configure independent high-entropy values for `GATEWAY_API_KEY`, `ARENA_INTERNAL_TOKEN`, `AI_SERVICE_TOKEN`/`SERVICE_TOKEN` (same value for these two), and `RUNNER_INTERNAL_TOKEN`. Set production URLs:

- `LARAVEL_BACKEND_URL=https://api.example.com`
- `ARENA_URL=https://<arena-service-host>`
- `AI_SERVICE_URL=https://<ai-service-host>`
- `RUNNER_URL=https://<runner-service-host>` (or private internal URL)
- `LLM_API_KEY` only on the AI service host; never in Vercel/browser config
- `PII_MASK_SECRET` and `BACKUP_ENCRYPTION_KEY` only in secret storage on the services that need them

The Arena service currently stores some operational state in process memory and uses local filesystem paths for load-test/backup artifacts. Use a persistent service/container/VM with persistent disk for those functions; do not assume ephemeral serverless storage is durable.

## Database

Provision managed MySQL separately. The database is not hosted by Vercel. Restrict network access to the backend host, use TLS if the provider supports it, and use a least-privilege database user. Run Laravel migrations from the backend deployment environment with `php artisan migrate --force`.

## Important platform boundary

This repository is a multi-process application: static frontend, Laravel/PHP API, FastAPI Gateway, Arena, AI service, and a Playwright/k6 Runner. Vercel can deploy the static frontend from this monorepo, but a single Vercel project does **not** deploy and keep all these long-running services plus MySQL running. Deploy the backend services and database to suitable hosting, then point `WOLF_API_BASE_URL` to Laravel. The Playwright browser runner and backup/restore functions need a persistent host/storage and should not be moved into short-lived serverless functions without redesign.

## Vercel feature note (December 2026)

Vercel documents Python as an official Function runtime and PHP as a community runtime. Its multi-service deployment feature is documented as Private Beta. These capabilities do not automatically make this existing system serverless-compatible: the current Arena/backup flows and Playwright/k6 Runner rely on process-local state, filesystem artifacts, and browser/runtime dependencies. The included configuration therefore uses the predictable static-frontend deployment path; moving backend components into Vercel Functions requires a separate stateless redesign and explicit access to the Services beta where applicable.
