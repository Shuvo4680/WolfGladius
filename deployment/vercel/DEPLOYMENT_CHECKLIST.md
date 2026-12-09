# Vercel + production backend deployment checklist

## 1. GitHub
- Push the complete repository (including `vercel.json` and `deployment/scripts/build-vercel.mjs`) to GitHub.
- Keep `.env`, `backend/.env`, private keys, database dumps, and service tokens out of Git.
- The supplied FR-021 patch is already substantially represented in this ZIP; it does not apply cleanly as a second patch because the archive already contains some of its changed files and has drifted source context. Review `FINAL_AUDIT.md` and the FR-021 tests rather than force-applying it.

## 2. Vercel frontend
- Import the GitHub repository into Vercel.
- Set **Root Directory** to `.` (repository root), not `frontend`.
- Framework Preset: **Other**.
- Build Command: `node deployment/scripts/build-vercel.mjs` (or use the checked-in `vercel.json`).
- Output Directory: `dist/vercel`.
- Add `WOLF_API_BASE_URL=https://api.<your-domain>/api` to Production Environment Variables.
- Redeploy after changing the variable. `USE_MOCK` is fixed to `false` in the generated production config.

## 3. Backend and database
- Deploy Laravel, Gateway, Arena, AI service, and Runner to a persistent host/platform that supports their runtimes and required processes. Use managed MySQL.
- Configure all service secrets using the host's secret manager/environment settings. Do not commit real `.env` files.
- Configure Laravel CORS with the exact Vercel production origin; add only explicitly approved preview origins.
- Run Composer install, Laravel key generation, migrations, and production cache commands on the backend host.
- Verify `/health` endpoints for Gateway, Arena and AI; verify Laravel `/api` routes and database-backed login/CRUD.

## 4. End-to-end verification
- Open the Vercel URL and confirm the browser calls the HTTPS Laravel API, not localhost.
- Register/login; verify projects, requirements, test cases, RTM, risk/readiness, reports and audit log.
- Verify AI generation with a real provider key only if configured.
- Verify Runner/Playwright/k6 only on an authorized staging target.
- Verify backups by restoring into a disposable database, not over production.
- Check browser console and backend logs; confirm no secret is present in downloaded frontend assets.

## 5. About deploying every service on Vercel
Vercel supports Python Functions, PHP through a community runtime, and documents a multi-service feature as Private Beta. Those are not a drop-in deployment target for this repository's current long-running/process-local services. Do not mark the complete backend deployed just because the Git repository is connected to Vercel. The reliable configuration delivered here deploys the frontend on Vercel and keeps stateful services/database on persistent hosting until those components are redesigned and tested for serverless execution.
