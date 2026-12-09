# WolfGladius – Current Integration Status

This file supersedes earlier integration notes that incorrectly described the frontend as mock-only or AI generation as HTTP 501. The current source has `frontend/config.js` set to `USE_MOCK: false` and Laravel `TestCaseController::generate()` calls `WolfAiClient::generateTests()`.

## Deployment target (latest decision)

- Frontend: Vercel static site (`frontend/`)
- Ubuntu VPS: Laravel, FastAPI Gateway, Arena, AI service and Playwright Runner
- Nginx: public HTTPS reverse proxy
- systemd: service management
- MySQL: primary application database
- No Docker / Docker Compose

## Local service ports

| Service | Bind address |
|---|---|
| FastAPI Gateway | 127.0.0.1:8000 |
| Arena | 127.0.0.1:8001 |
| AI service | 127.0.0.1:8002 |
| Laravel API | 127.0.0.1:8010 |
| Playwright Runner | 127.0.0.1:3001 |

## Audit source updates

- Runner now accepts authorized public HTTPS targets, requires explicit ownership confirmation, uses an internal service token and blocks cross-host browser requests.
- Arena sorts submitted test cases by descending `risk_weight`.
- Root `.env.example` now includes `RUNNER_INTERNAL_TOKEN` and `GIT_REPOS_BASE`.
- Runner systemd unit loads the root `.env`.
- CORS no longer accepts every `*.vercel.app` domain by wildcard.

## Still incomplete

- MySQL backup and database restore are not included in Castra Vault.
- Playwright needs npm dependencies and Chromium installed, and needs end-to-end integration with Laravel tests and RTM.
- Arena OpenAPI execution, NFR threshold extraction/confirmation and result linkage remain incomplete.
- Arena result digital signatures and fully connected Legion Score remain incomplete.
- Wolf Wall needs gateway failed-login/429 event ingestion and persistence.
- Production deployment values (domain, SSL, Vercel URL, database credentials, SMTP/SMS, LLM key) are not supplied.

See `FINAL_AUDIT.md` and `DEPLOYMENT_UBUNTU_VERCEL.md`. Do not claim production readiness until all blocked checks pass.
