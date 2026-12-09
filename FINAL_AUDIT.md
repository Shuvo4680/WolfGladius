# WolfGladius – Final Source Audit

Audit basis: `Wolf (1)(1).pdf` (14 pages) and `WolfGladius_Final_Integrated_Verified.zip` (241 files). The PDF is the source of requirements. The deployment decision supplied with the audit request supersedes the PDF's Docker Compose deployment plan: Vercel frontend + Ubuntu VPS + Nginx + systemd + MySQL, with no Docker.

## Architecture found

- Frontend: static HTML/CSS/JavaScript application under `frontend/`, deployed as a Vercel static site.
- Main REST API: Laravel 13 / PHP 8.3+ under `backend/`, using Sanctum bearer tokens and MySQL.
- Gateway: FastAPI under `gateway/`, port 8000, API-key authentication and rate limiting.
- Arena: FastAPI under `arena/`, port 8001, OpenAPI specification storage/operation extraction, k6 invocation, backup endpoints, monitoring and Legion Score.
- AI service: FastAPI under `ai-service/`, port 8002, LLM test generation, circuit breaker, embeddings/matching, PII detection/masking/leak scan, Git risk, readiness summary and SSRF validation.
- Playwright runner: Node/Playwright under `runner/`, port 3001, loopback-only.
- Nginx: TLS reverse-proxy template under `deployment/nginx/`.
- systemd: service units under `deployment/systemd/`.
- CI: `.github/workflows/ci.yml`.

The current service topology is consistent with the requested ports: Gateway 8000, Arena 8001, AI 8002, Laravel 8010, Runner 3001.

## Requirement compliance matrix

| ID | PDF requirement | Actual implementation / evidence | Status | Priority | Remaining work |
|---|---|---|---|---|---|
| FR1 | Register/login, Admin/QA/Viewer roles | `backend/app/Http/Controllers/Api/AuthController.php`, Sanctum, `EnsureRole.php`; frontend tests cover role enforcement | PASS | HIGH | Live auth API test with MySQL |
| FR2 | Tenant isolation | Tenant-scoped controller queries and feature tests in `backend/tests/Feature/ApiFoundationTest.php` | PASS | CRITICAL | Verify with live MySQL and two tenants |
| FR3 | Projects, requirements, tests and datasets | Project/requirement/test CRUD exists; privacy SQL is submitted inline, not persisted as a managed dataset | PARTIAL | HIGH | Dataset upload/storage/listing and lifecycle |
| FR4 | LLM test generation, validation and human approval | `TestCaseController::generate`, `ai-service/app/services/test_generation.py`, circuit breaker and review endpoint | PASS | HIGH | Live LLM provider test; offline fallback tests exist |
| FR5 | Embedding matching, similarity and approve/reject | `ai-service/app/services/embeddings.py`, `matching.py`, `TraceabilityController.php` | PASS | HIGH | Verify live provider configuration |
| FR6 | RTM, coverage percentage and gaps | `TraceabilityController.php` and frontend RTM pages | PASS | HIGH | Live database integration test |
| FR7 | SQL dump PII detection | `privacy.py`, `pii_detector.py`, `RequirementController::scanDatasetPrivacy`; SQL is accepted in request body | PARTIAL | CRITICAL | Add managed SQL dump upload and persisted scan records |
| FR8 | Transactional masking, FK preservation, rollback | `masking.py` supports FK propagation and refuses unsafe masked output after failed leak scan; it transforms a parsed dump in memory, not a live DB transaction | PARTIAL | CRITICAL | Implement staging DB transaction/import/rollback semantics and test FK integrity |
| FR9 | Post-mask PII leak scan | `privacy.py`, `leak_scan.py`; masking endpoint runs a second scan and withholds SQL on failure | PASS | CRITICAL | Live representative dataset validation |
| FR10 | Git-history ML risk score | `git_risk.py`, `TestCaseController::risk`; Git repository allowlist is configurable | PARTIAL | HIGH | Configure `GIT_REPOS_BASE`, provide real Git repository and verify module scores |
| FR11 | Risk-ordered Playwright execution | Runner previously tested a synthetic page. Audit update adds authorized public-HTTPS target execution, ownership confirmation, internal token and descending risk-weight ordering in Arena/Runner source | PARTIAL | CRITICAL | Install Playwright/Chromium, connect frontend/Laravel workflow, run against an authorized staging target and link results to RTM |
| FR12 | OpenAPI API tests covering status/fields/auth and RTM linkage | Arena parses OpenAPI and extracts operations; generated operation scenarios exist, but executable API test generation and RTM linkage are not complete | PARTIAL | CRITICAL | Implement HTTP test generation/execution from spec, auth/no-token/field assertions and RTM persistence |
| FR13 | Extract NFR thresholds, user confirmation, k6 and metrics | Arena can invoke k6 and return summary metrics; no complete NFR extraction/confirmation workflow | PARTIAL | HIGH | Add extraction proposal, confirmation endpoint/UI, bounded per-tenant limits and link results |
| FR14 | Digitally sign Arena results/reports and verify tampering | Laravel report builder and `ReportSigner.php` use ECDSA/SHA-256 with verify endpoint; Arena result signing is not integrated | PARTIAL | CRITICAL | Sign Arena execution artifacts and connect their verification to reports |
| FR15 | Requirement Legion Score with configurable weights | `arena/legion_score/engine.py` computes four components and missing values; Laravel settings store weights, but complete pipeline is not connected | PARTIAL | HIGH | Persist per-requirement Arena inputs and use tenant-configured weights consistently |
| FR16 | Explicitly show missing score components | Legion engine and Laravel readiness response expose missing components | PASS | MEDIUM | Confirm UI displays every missing component |
| FR17 | AI readiness summary | `readiness.py`, `TestCaseController::readiness()` | PASS | MEDIUM | Verify configured LLM and persisted summary history |
| FR18 | Search/filter projects, requirements and tests | `SearchController.php`, frontend search and tests | PASS | MEDIUM | Live database search verification |
| FR19 | PDF/HTML reports | `QualityReportBuilder.php`, report views and DomPDF dependency | PASS | HIGH | Install Composer dependencies and generate real PDF |
| FR20 | Daily encrypted backup, last seven, status and restore verification | `backup_service.py` encrypts selected files, retains seven and verifies file restoration; it does NOT include MySQL database or Laravel signing keys | FAIL | CRITICAL | Add encrypted MySQL dump and required signing-key backup/restore policy, then perform isolated DB restore |
| FR21 | Gateway/security logs and alerts for repeated login failures/429 | Gateway now reports failed API-key logins (401) and rate-limit hits (429) to Arena `POST /api/arena/wolf-wall/security-events`; `alert_service.record_security_event` raises a Wolf Wall alert after `SECURITY_EVENT_THRESHOLD` events from one IP inside `SECURITY_EVENT_WINDOW_SECONDS` and resolves it when the window passes. Covered by `arena/tests/test_security_events.py` and `gateway/tests/test_gateway_security_events.py` | PARTIAL | HIGH | Laravel user-login failures (`/api/auth/login`) are not yet forwarded; live multi-service test; thresholds need owner confirmation |
| FR22 | Email and in-app notifications | `NotificationDispatcher.php`, `NotificationController.php`; external delivery depends on mail/SMS credentials | PARTIAL | MEDIUM | Configure real SMTP/SMS and verify delivery |
| FR23 | Audit important actions | `AuditLogger.php`, `AuditLogController.php`, audit migration and tests | PASS | HIGH | Verify audit persistence under MySQL |
| FR24 | Ownership declaration and block localhost/private/internal targets | AI SSRF service and Arena `safe_public_url()` exist; audit update adds ownership confirmation and target restrictions to Runner execution | PARTIAL | CRITICAL | Complete frontend consent flow, test DNS rebinding/redirects and verify the deployed network boundary |

## Non-functional requirements

| Requirement | Finding | Status |
|---|---|---|
| Normal page response under 2 seconds / 50 concurrent users | No full benchmark proving target | NOT TESTED |
| HTTPS, encryption, SQLi protection, rate limiting, SSRF and secret handling | Several controls exist; production TLS, live security testing and full SSRF chain remain unverified | PARTIAL |
| Scalability | Multiple services exist; no production capacity proof and no container deployment (Docker intentionally excluded) | NOT TESTED |
| Availability if one app service stops | systemd restart policies exist; no failover/availability test | NOT TESTED |
| Transactions, circuit breaker and fallback | AI circuit breaker and masking safety exist; database transaction requirement remains incomplete | PARTIAL |
| Usability: core tasks about 3 clicks and responsive UI | Responsive frontend assets exist; click-count/usability test not supplied | PARTIAL |
| Maintainability, README, OpenAPI, CI | Documentation and CI workflow exist; some audit/status documents were stale and are being corrected | PARTIAL |

## Work performed during this audit

1. Replaced the synthetic-page-only Playwright Runner execution with a constrained authorized-target execution route.
2. Runner requires `X-Runner-Internal-Token`; Arena forwards the token only from the local service.
3. Runner requires explicit `ownership_confirmed: true`, limits the test count to 1–20, allows only HTTPS/443 targets whose DNS resolves exclusively to public IPv4 addresses, blocks private/local addresses and restricts browser requests to the authorized hostname.
4. Arena orders submitted tests by descending `risk_weight`.
5. Added `RUNNER_INTERNAL_TOKEN` and `GIT_REPOS_BASE` to root `.env.example`.
6. Updated Runner systemd unit to load the root environment file.
7. Removed the broad wildcard CORS pattern that trusted every `*.vercel.app` origin. Production and preview origins must now be explicitly configured.
8. Added Arena tests for authorization confirmation and runner test-case validation.

These source changes have passed Python compilation and the Arena unit suite. The live Playwright browser execution remains untested in this environment.

## Verification results

| Check | Result | Detail |
|---|---|---|
| Frontend unit tests | PASS | 37 passed, 0 failed |
| AI service tests | PASS | 98 passed, 0 failed |
| Arena tests after audit changes | PASS | 22 passed, 0 failed; 4 FastAPI lifecycle deprecation warnings |
| PHP syntax | PASS | 70 PHP files linted |
| Python compilation | PASS | `ai-service`, `arena`, `gateway` compiled |
| Runner JavaScript syntax | PASS | `node --check runner/server.js` |
| Laravel boot / migrations / PHPUnit | NOT TESTED | Composer and `backend/vendor` are absent; MySQL is unavailable |
| Frontend build | NOT APPLICABLE / NOT TESTED | Static frontend has no production build script |
| Frontend E2E | BLOCKED | `puppeteer-core` is not installed |
| Playwright runner browser | NOT TESTED | Runner dependencies and Chromium are not installed |
| Gateway/Arena/AI live multi-process calls | NOT TESTED | Services and production secrets are not configured |
| MySQL connectivity and migration | NOT TESTED | No MySQL client/server available |
| k6 load execution | NOT TESTED | k6 unavailable |
| Nginx deployment config | NOT TESTED | Domain and certificate paths are placeholders; system Nginx test could not run under the current permission context |
| GitHub Actions | NOT TESTED | Workflow file inspected; remote CI not run |
| Production TLS/CORS/Vercel | NOT TESTED | No real domain, Vercel deployment or certificates provided |

## Known blockers before production

- MySQL backup is missing from Castra Vault. This is a critical data-recovery gap.
- Playwright browser execution is source-implemented but not browser-verified and is not yet connected to the Laravel test/RTM workflow.
- Arena API test execution from OpenAPI and NFR-driven k6 confirmation are incomplete.
- Arena execution result signing and complete Legion Score integration are incomplete.
- Wolf Wall does not yet receive persistent gateway failed-login/429 events.
- Laravel cannot be booted or migrated until Composer dependencies and MySQL are available.
- Vercel API hostname, CORS exact origins, VPS domain, DNS and SSL certificates require owner-supplied production values.
- SMTP/SMS credentials are required for external notification delivery.

**Deployment status: NOT PRODUCTION READY.** No live production checks have been claimed.


## No-Docker deployment and backup remediation addendum (2026-12-07)

The updated package adds:
- `deployment/nginx/wolfgladius-http-bootstrap.conf` to obtain the TLS certificate before enabling the HTTPS virtual host (avoids the previous missing-certificate `nginx -t` deadlock).
- `deployment/scripts/deploy-ubuntu.sh` to install Python/Node/PHP dependencies, run Laravel migrations, configure exact Vercel CORS origins, install systemd units, obtain TLS and enable services after the operator supplies real domain/origin and environment files.
- Castra Vault now includes `backend/storage/app/private/keys` and a `mysqldump` SQL export from `backend/.env` in the encrypted backup. It fails closed if a Laravel backend is present but MySQL backup configuration or `mysqldump` is missing.
- `PRESENTATION_DEMO_RUNBOOK.md` with a safe demo sequence and claims that must not be made without live evidence.

Verification after these changes:
- Arena tests: 24 passed.
- AI service tests: 98 passed.
- Frontend tests: 37 passed.
- PHP syntax: 70 files passed.
- Python compilation: passed.
- Runner JavaScript syntax: passed.

Still not verified in this environment: real MySQL dump/restore against the user's VPS, Nginx TLS issuance, systemd startup on Ubuntu, Vercel domain/CORS, SMTP delivery, live Playwright browser execution, k6 load test, and 50-user performance. The MySQL restore-check endpoint validates encrypted archive integrity and file extraction; an isolated SQL import rehearsal is still required before declaring full disaster-recovery compliance.
