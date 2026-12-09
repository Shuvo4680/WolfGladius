# WolfGladius – AI service (Imran's modules)

Python/FastAPI service implementing **only Imran's tasks** from the WolfGladius design document (page 13):
LLM test generation + circuit breaker, embedding matching, PII detection/masking/leak scan, Git risk scoring,
AI readiness summary, SSRF protection. Mehedi's (Laravel, RTM UI, reports, signatures…) and Shuvo's
(Playwright, Arena, Legion Score, Docker/CI, backup, Wolf Wall…) modules are **not** implemented.
There was no existing project to reuse, so this is a self-contained package that Laravel calls over HTTP.

## Status at a glance
| # | Module | Implemented | Verified by executed tests |
|---|---|---|---|
| 1 | LLM test generation (positive/negative/boundary, validated, de-duplicated, pending approval) | ✅ | ✅ with fake LLM transport; ❌ never called a real LLM |
| 2 | Circuit breaker + template fallback | ✅ | ✅ |
| 3 | Embedding matching, cosine similarity, gaps, coverage % | ✅ | ✅ local TF-IDF; ❌ HTTP embeddings API untested against a real server |
| 4 | PII detection + masking (names, emails, phones; FK preserved) | ✅ | ✅ |
| 5 | Post-masking leak scan | ✅ | ✅ |
| 6 | Git-history risk scoring | ✅ heuristic (see below) | ✅ git CLI backend; ❌ GitPython backend not executed |
| 7 | AI readiness summary | ✅ rule-based + optional LLM polish | ✅ |
| 8 | SSRF protection | ✅ | ✅ (injected DNS/session) |
| – | FastAPI routes / auth / error mapping | ✅ written | ❌ **not run** – FastAPI could not be installed in the build sandbox |

Details of the run: `docs/TEST_RESULTS.md` (89 passed, 0 failed, 9 skipped = the API tests).

## Quick start
```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env          # then edit: SERVICE_TOKEN, PII_MASK_SECRET, GIT_REPOS_BASE, (optional) LLM_API_KEY
./run_tests.sh                # with fastapi/httpx installed the 9 API tests run too
uvicorn app.main:app --host 127.0.0.1 --port 8001
# interactive docs: http://127.0.0.1:8001/docs
python3 scripts/demo_offline.py   # works without FastAPI/network; output saved in docs/demo_output.txt
```
Quick call:
```bash
curl -s -X POST localhost:8001/api/security/validate-url -H "X-Service-Token: $SERVICE_TOKEN" \
     -H 'Content-Type: application/json' -d '{"url":"http://169.254.169.254/"}'
```
Run tests from the project root (tests read `sample_data/`). `pytest` should also work (not verified here).

## Layout
```
app/main.py, deps.py, schemas.py, config.py, errors.py   FastAPI wiring (thin)
app/routers/{ai,privacy,risk,security}.py                REST endpoints
app/services/                                            all logic, importable without FastAPI
  test_generation.py circuit_breaker.py llm_client.py    modules 1-2
  embeddings.py matching.py                              module 3
  sql_dump.py pii_detector.py masking.py leak_scan.py    modules 4-5
  git_risk.py  readiness.py  ssrf.py                     modules 6-8
  privacy_guard.py audit.py                              raw-PII guard for external calls, AI audit log
tests/  sample_data/  docs/LARAVEL_INTEGRATION.md  docs/TEST_RESULTS.md  .env.example
```

## Endpoints (all need `X-Service-Token`; full contract in `docs/LARAVEL_INTEGRATION.md`)
`POST /api/ai/generate-tests` · `POST /api/ai/match-requirements` · `POST /api/ai/readiness-summary` ·
`GET /api/ai/circuit-breaker` · `POST /api/privacy/{detect,mask,leak-scan}` · `POST /api/risk/analyze` ·
`POST /api/security/{validate-url,trace-redirects}` · `GET /health` (open)

## How each module behaves (and its honest limits)
1. **Test generation** – one LLM call per requirement (≤100 per request). Output must be JSON; items without
   title/steps/expected result/valid type are dropped, duplicates removed, missing positive/negative/boundary types are topped up
   from templates (flagged `source: "template"`). Everything is `pending_approval`; nothing is auto-approved.
   SRS parsing is simple (lines like `FR1: …`, numbered lines, or lines containing "shall/must/should"); multi-line requirements and tables are not handled.
2. **Circuit breaker** – opens after `CB_FAILURE_THRESHOLD` consecutive failures (bad HTTP, invalid/empty JSON), then every requirement
   uses templates until `CB_RECOVERY_SECONDS` pass and one trial call succeeds. State is **per process** (not shared across several uvicorn workers/containers).
3. **Matching** – default `EMBEDDING_PROVIDER=local` uses TF-IDF (word + character n-grams) + cosine similarity: fast, offline, no data leaves, but
   **lexical, not truly semantic** ("sign in" vs "login" will not match). For real semantic embeddings set `EMBEDDING_PROVIDER=http`.
   Links are only *suggestions* (`status: suggested`); the 0.20 threshold was chosen on a tiny sample – tune it on your data.
4. **PII masking** – parses MySQL-style dumps (`CREATE TABLE`, `INSERT … VALUES`). Detects email/phone by column name and/or values, names **by column name only**
   (`full_name`, `first_name`…; a bare `name` only in person-like tables). Masking is deterministic (HMAC-SHA256 with `PII_MASK_SECRET`): equal inputs → equal
   pseudonyms, so joins and FK columns that reference a masked column stay consistent (FK integrity is re-checked after masking; any failure discards the result).
   Emails/phones embedded in free text are masked too; **names inside free text are not**. Pseudonyms can be longer than a tiny VARCHAR.
   "Transaction" semantics = all-or-nothing on an in-memory copy; it is **not** executed inside a live MySQL transaction.
   Unsupported statements (`INSERT … SELECT`, `ON DUPLICATE KEY`, `REPLACE`, `UPDATE`) raise an error rather than being skipped. SQL comments are dropped from the output.
5. **Leak scan** – regex for emails/phones in every cell, un-masked values in name/email/phone columns, and (inside `/mask`) any original value. Reports contain only
   masked previews. Cannot find a person's name hidden in an arbitrary free-text column unless you pass it in `known_values`.
6. **Risk scoring** – **heuristic, not a trained ML model**: log-scaled commits, churn, bug-fix commits (commit-message keywords), distinct authors, recent
   commits per top-level directory, scaled with scikit-learn `MaxAbsScaler`, weighted into 0-100 (≥66 red/high, ≥33 yellow/medium). Scores are **relative within one repo**;
   no labelled defect data exists to train/validate anything. Author e-mails are hashed. `repo_path` must be inside `GIT_REPOS_BASE`.
7. **Readiness summary** – deterministic rules produce status/risks/suggestions (`human_review_required` is always true, it never decides a release).
   With `use_llm=true` an LLM may only reword the facts; on failure the rule text is returned. Arena/load/Legion values are inputs supplied by Laravel, not computed here.
8. **SSRF** – http/https only, allowed ports (`SSRF_ALLOWED_PORTS`), no credentials, blocks localhost/internal names, **all** resolved IPs must be public (loopback, private, link-local/metadata,
   CGNAT, reserved, multicast, IPv4-mapped/6to4/NAT64, and decimal/hex/octal IP forms), redirects are followed manually and each hop is re-validated (max 3).
   **Known gap:** DNS rebinding between validation and the actual request – enforce egress rules on the test Runner too.

**Raw PII never goes to an external service:** every string sent to the LLM or embeddings API is redacted (emails, phones) and re-checked; if PII is still detected the call is blocked
(`PIIBlockedError`) and templates are used. Names inside requirement text cannot be recognised by pattern, so don't put customer names in SRS text. Prompts/outputs are logged redacted to `AI_AUDIT_LOG`.

## Remaining work / known limitations
* Install deps and **run the 9 API tests**; fix anything they reveal (the HTTP layer is unexecuted).
* Try a real LLM key and `EMBEDDING_PROVIDER=http` on a few requirements; check JSON compliance and cost.
* Execute the GitPython backend once; consider training a real model after you have labelled bug data.
* Circuit-breaker state is per process; no persistence of results (Laravel stores them); audit log is a local file, not MySQL.
* Add a Dockerfile/Compose entry (Shuvo's area), Nginx rule, and rate limiting on this service.
* No multipart upload (SQL is sent as JSON text, 5 MB default cap); no PDF/Word SRS parsing; English text only.
