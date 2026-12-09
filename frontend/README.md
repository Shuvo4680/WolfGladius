# WolfGladius — Full-stack QA Management Platform

The submission contains the existing static HTML/CSS/vanilla-JavaScript frontend **and a Laravel 13 REST API**. The current frontend configuration calls the real API by default. Docker is not used.

## Submission status

- Backend source: `backend/` (Laravel 13, Sanctum bearer authentication, MySQL migrations, tenant-scoped CRUD, RTM, execution history, signed reports, password reset and audit history).
- API reference: [docs/API_DOCUMENTATION.md](docs/API_DOCUMENTATION.md).
- Database schema: [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md).
- Final task checklist and known limitations: [docs/FINAL_SUBMISSION.md](docs/FINAL_SUBMISSION.md).
- Setup guide: [backend/README.md](backend/README.md).

**Verification caveat:** the frontend unit suite passes (37/37) and backend PHP syntax checks pass. This authoring environment did not have Composer, PDO database drivers or MySQL, so Laravel feature tests and real migration/API execution have not been run. Do not treat source-level completion as proof of a live database deployment.

## Quick start

### 1. Start the Laravel backend

Install PHP 8.3+ with the extensions listed in [backend/README.md](backend/README.md), Composer 2 and MySQL 8+ (or compatible MariaDB). Then (PowerShell users can replace `cp` with `Copy-Item`):

```bash
cd backend
cp .env.example .env
composer install
php artisan key:generate
# Create the wolfgladius MySQL database and configure DB_* in .env.
php artisan migrate
php artisan serve --host=127.0.0.1 --port=8000
```

No Docker is required. Full database and mail configuration steps are in [backend/README.md](backend/README.md).

### 2. Start the existing frontend

From the repository root, in a second terminal:

```bash
npm install
npm start
```

Open `http://localhost:5173`. `config.js` defaults to `USE_MOCK:false` and `API_BASE_URL:'http://127.0.0.1:8010/api'`. Register a workspace from the sign-in page; the first registered user becomes that tenant's Admin.

For an isolated frontend-only demonstration, temporarily set `USE_MOCK:true`. Mock accounts and demo passwords exist only in `js/mock/mockApi.js`; they are not users in the Laravel/MySQL database and must not be presented as live backend credentials.

## Frontend and API configuration

`config.js` contains public runtime settings only (never secrets):

```js
window.WOLF_CONFIG = {
  API_BASE_URL: 'http://127.0.0.1:8010/api',
  USE_MOCK: false,
  OAUTH_PROVIDERS: [],
  AUTH_MODE: 'bearer',
};
```

The UI uses Sanctum personal access tokens in bearer mode. OAuth controls stay hidden until Socialite providers and real credentials are configured. The backend currently supports bearer auth, not the frontend's optional cookie-mode flow.

## Commands

| Command | What it does |
|---|---|
| `npm start` | Static dev server on :5173 (`node serve.mjs [port]`) |
| `npm test` | 37 unit/contract tests (`node --test`) |
| `npm run test:e2e` | Browser checks using Puppeteer and Chrome; requires the declared dev dependency and a Chrome/Chromium executable |
| `npm run test:realmode` | API client tests using stubbed HTTP responses; this is not a live Laravel integration test |

## Implemented screens (route → file)

| # | Module | Route | File |
|---|---|---|---|
| 1 | Auth | `#/login`, `#/register`, `#/auth/callback` (OAuth return) | `pages/auth.js` |
| 1 | Workspace | `#/dashboard` · `#/search` · `#/users` (Admin) | `dashboard.js` · `search.js` · `users.js` |
| 2 | Projects | `#/projects` · `#/projects/:id` | `projects.js` · `overview.js` |
| 2 | Requirements + SRS upload | `#/projects/:id/requirements` | `requirements.js` |
| 2 | Test cases + review states | `#/projects/:id/tests` | `tests.js` |
| 3 | Traceability matrix & gaps | `#/projects/:id/rtm` (`?gaps=1` deep link) | `rtm.js` |
| 4 | Risk & execution | `#/projects/:id/risk` | `risk.js` |
| 4 | Readiness / Legion Score | `#/projects/:id/readiness` | `readiness.js` |
| 5 | Reports & verification | `#/projects/:id/reports` | `reports.js` |
| 5 | Audit log | `#/audit` (Admin, QA) | `audit.js` |

## Reusable components (`js/components/ui.js`)

Modal with focus trap and focus return · toast (max 3, click-through, centred) · form `field()` with label/hint/error wiring ·
`showErrors()` (maps Laravel 422 `errors` to fields, sets `aria-invalid`) · `busy()` button wrapper (prevents double submit) ·
loading / empty / error states (error state has Retry) · status, origin (AI vs Manual), result, risk, coverage and similarity badges ·
progress bar.

See [docs/USAGE_GUIDE.md](docs/USAGE_GUIDE.md) for how each screen is used, and [docs/VERIFICATION.md](docs/VERIFICATION.md)
for test steps, actual results, known limitations and remaining work.

## Security notes

- No secrets, tokens or keys are in the source. In bearer mode the token is kept in `sessionStorage` (cleared when the tab closes), never `localStorage`. Trade-off: script injection could read it; all dynamic text goes through the auto-escaping `html` tag and report previews are sandboxed iframes. Cookie-mode Sanctum CSRF is not part of this delivery; do not switch `AUTH_MODE` to `cookie` without implementing and testing that handshake.
- Role checks in the UI only hide controls. **The Laravel API must enforce roles and tenant isolation itself** (FR1, FR2).
- The demo passwords in `js/mock/mockApi.js` are seed data for the mock only.
