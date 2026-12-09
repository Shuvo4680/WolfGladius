# WolfGladius Authentication & API Integration Fix Report

## What was wrong

The browser's `register` 404 is consistent with the frontend issuing a same-origin request against the Vercel static host instead of the separately hosted Laravel API. The frontend must receive a complete API base URL ending in `/api`; Laravel's actual registration route is `POST /api/auth/register`, not a route on the Vercel static host. If registration never reaches Laravel, no account is created, so a subsequent login correctly fails with invalid credentials.

The repository uses Laravel Sanctum personal access tokens (bearer mode), a `tenants` table, and a `users.tenant_id` foreign key. Registration validates the organization, name, email, password and confirmation; creates the tenant and Admin user transactionally; hashes the password; and returns a token plus user data. Login normalizes email and uses `Hash::check`; logout deletes the current Sanctum token. These backend flows were preserved rather than bypassed.

## Changes made

- `frontend/js/api.js`: central API URL construction; requires an HTTP(S) base ending in `/api`; appends endpoint paths exactly once; shows a clear configuration error rather than silently sending requests to the Vercel origin.
- `frontend/config.js`: local browser development uses `http://127.0.0.1:8010/api`; non-local builds do not fall back to localhost.
- `deployment/scripts/build-vercel.mjs`: production requires `WOLF_API_BASE_URL`, HTTPS, and `/api`; rejects localhost/loopback, query strings and fragments; generates public-only `config.js` with bearer auth and mocks disabled.
- `vercel.json`: root deployment is canonical, building the static frontend to `dist/vercel`.
- `frontend/vercel.json`: removed to avoid a competing frontend-root deployment path.
- `backend/config/cors.php`: exact configured frontend origins only; localhost origins are included only when `APP_ENV=local`.
- `backend/.env.example`, `backend/.env.production.example`: aligned the Vercel frontend origin and Sanctum stateful-domain example with `wolfgladius-frontend.vercel.app`.
- `DEPLOYMENT_UBUNTU_VERCEL.md`: corrected Vercel Root Directory/build/output/environment-variable instructions and localhost API port references in the frontend/backend READMEs and API integration guide.
- `frontend/tests/unit/api-url.test.mjs`: tests complete `/api` URL construction and rejects missing/malformed API bases.

## Database and authentication

No database migration was added or existing migration altered. The current schema already has tenant/workspace ownership, unique user email, password storage, role, and foreign key constraints. Registration assigns the first user `Admin`; passwords are hashed; bearer tokens are issued and revoked using Sanctum. No database records are deleted and no destructive migration command was run.

The repository includes `backend/tests/Feature/AuthenticationFlowTest.php` covering registration, duplicate email, weak password, confirmation mismatch, password hashing, login, protected access and logout invalidation.

## Verification actually run

- Frontend unit suite: **39 passed, 0 failed** (`npm --prefix frontend test`).
- PHP syntax lint: **73 PHP files passed, 0 failures**.
- Vercel build script with a non-production example API base: **passed**; generated config contains the configured `/api` base and `USE_MOCK: false`.
- Vercel build with missing `WOLF_API_BASE_URL`: **failed as intended** with a clear configuration error.
- Vercel build with `https://localhost/api`: **failed as intended**.

## Not verified in this environment

Laravel feature tests and real MySQL integration were **not run**: this source package has no `backend/vendor/autoload.php`, Composer is not installed in this environment, and the PHP runtime does not expose a MySQL or SQLite PDO driver. Therefore no claim is made that the Laravel tests passed or that a live registration/login round-trip succeeded.

## Required deployment values and actions

1. Deploy Laravel and MySQL to a real backend host and configure `backend/.env` from `backend/.env.production.example`.
2. Set a real `APP_KEY`, database host/name/user/password, `APP_URL`, and exact `FRONTEND_URL` + `VERCEL_FRONTEND_URL`. Never use the example placeholders as credentials.
3. Run `composer install --no-dev --prefer-dist --optimize-autoloader` on the backend host, then run the non-destructive `php artisan migrate --force` after reviewing the migrations and taking a backup.
4. Configure Vercel with Root Directory `.`, Framework `Other`, build command `node deployment/scripts/build-vercel.mjs`, output `dist/vercel`, and Production Environment Variable `WOLF_API_BASE_URL=https://<real-api-host>/api`.
5. Redeploy Vercel, then verify browser Network calls go to the real API host and that CORS preflight, register, login, protected request and logout succeed against the production database.

The real Laravel API hostname, hosting account, MySQL credentials and domain/DNS are external deployment dependencies and are intentionally not fabricated here.

## Follow-up: authentication test and MySQL readiness hardening (2026-12-09)

Additional source-level defects and test setup have been addressed:

- Registration now trims and lowercases the email **before** the `unique:users,email` validation rule. This prevents mixed-case email addresses from behaving differently between case-sensitive SQLite tests and MySQL collations.
- The registration test now submits mixed-case email and verifies the persisted address is lowercase.
- Fixed a test assertion setup bug: PHP array union (`$base + [...]`) preserved the left-hand `email` value, so the duplicate-email test was not actually sending the duplicate address. It now uses `array_merge(...)` and tests a mixed-case duplicate.
- Added `phpunit.mysql.xml`, a dedicated MySQL test configuration, and PowerShell/Bash runners. Both runners require `pdo_mysql`, Composer dependencies, explicit connection settings, and a database name ending in `_test` before invoking the authentication suite.
- Added `backend/.env.mysql-test.example` and backend README instructions.

### Environment verification limitation

The current execution environment does not contain Composer, `vendor/autoload.php`, the PHP `pdo_mysql` or `pdo_sqlite` extension, or a MySQL server/client. Network name resolution is unavailable, so Composer dependencies cannot be downloaded here. Therefore the Laravel PHPUnit suite and live MySQL registration/login cannot be executed in this environment. The source changes, PHP syntax, XML configuration, frontend tests, and Vercel build can be checked, but the two runtime checks must be run on a machine/server with Composer dependencies and a dedicated MySQL test database. They remain explicitly **not verified** until those commands pass.
