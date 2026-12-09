# Test results (actual run)

Command: `./run_tests.sh` (= `python3 -m unittest discover -s tests -t . -v`)
Environment: Python 3.12.3 · scikit-learn 1.9.1 · pandas 3.0.6 · numpy 2.5.4 · requests 2.34.2 · git 2.43.0
**Not installed in the build sandbox (no network): fastapi, pydantic, uvicorn, httpx, pytest, GitPython.**

**Result: 98 tests ran → 89 passed, 0 failed, 9 skipped.** Full log: `docs/test_output.txt`.

| Test file | Passed | Skipped | Covers |
|---|---:|---:|---|
| test_privacy_guard | 5 | 0 | email/phone redaction, no false phone hits on dates, outbound PII block |
| test_circuit_breaker | 6 | 0 | open / half-open / close, single trial call, ignored exceptions |
| test_test_generation | 16 | 0 | SRS parsing, JSON parsing, validation, de-dup, LLM success, retries, breaker opens, template fallback, type top-up, no raw PII in LLM payload, redacted audit log |
| test_matching | 7 | 0 | cosine matching, gaps, coverage %, orphans, validation, HTTP embedder redaction |
| test_privacy_pipeline | 25 | 0 | SQL parser, detection, masking, FK preservation, determinism, idempotence, rollback, leak scan |
| test_git_risk | 10 | 0 | **real temporary git repos**, ranking, metrics, path-traversal rejection, test ordering (CLI backend) |
| test_ssrf | 13 | 0 | localhost, private/reserved ranges, obfuscated IPs, schemes, credentials, DNS→private, redirect chains/loops |
| test_readiness | 6 | 0 | statuses, missing components shown, LLM polish + fallback |
| test_integration_pipeline | 1 | 0 | SRS → generate (LLM down) → match → mask → leak scan → readiness |
| **test_api** | 0 | **9** | HTTP endpoints, auth, error codes — **SKIPPED: FastAPI not installable here, so NOT verified** |

## What is NOT verified by these runs
* **Every FastAPI route, the `X-Service-Token` check and the HTTP error mapping** (only a static check that all 49 imported
  names exist and the files compile). Run `pip install -r requirements-dev.txt && ./run_tests.sh` – the 9 API tests
  will then execute; they were written but never run.
* **GitPython backend** (`backend="gitpython"`); the tests exercise the `git` CLI fallback. Both return the same structure
  by design, but the GitPython path has not been executed.
* **Real LLM / embeddings API calls.** Tests use injected fake transports. The OpenAI-compatible request/response
  shape is implemented from the public API format but never sent to a real server.
* **Real DNS resolution and real HTTP redirects** (tests inject a resolver and a fake session).
* **Laravel integration** (no PHP here) and **MySQL** (the service reads/writes no database; Laravel owns MySQL).
* Masking against a **live MySQL server**: masking is done on an in-memory copy (all-or-nothing), not inside a MySQL transaction.
* Performance/load behaviour, large dumps (limit: `MAX_SQL_BYTES`, default 5 MB).

## Defects found and fixed while testing (for honesty)
1. Phone-column hint `contact_no` also matched `contact_note`, wiping a free-text column → regex now needs a word boundary.
2. Word-level TF-IDF scored a genuinely matching pair at 0.13 → added character n-grams; default threshold 0.20.
3. An unsupported `INSERT … SELECT` was silently passed through unmasked → now raises `SQLParseError` (also REPLACE/UPDATE/LOAD DATA).
4. Re-masking an already-masked dump changed the pseudonyms → masked tokens are now skipped (idempotent).
5. URL validator trimmed trailing newlines silently → now only spaces are trimmed; control characters are rejected.
One test (`test_stop_word_only_text_does_not_crash`) was relaxed after change #2 because it had encoded the old
embedder's behaviour; it still checks that degenerate input does not crash and output is well-formed.
