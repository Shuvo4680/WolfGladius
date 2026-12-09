# Verification record

## Current full-stack delivery verification — 2026-12-07

- Existing frontend unit/contract suite: **37 passed, 0 failed** after connecting the real-API configuration and adding test edit/delete/run and password-reset entry points.
- PHP syntax checks: pass for all backend PHP source, routes, configuration, migrations, views and feature tests.
- Laravel PHPUnit tests: **not run**; Composer/vendor dependencies and PDO SQLite were unavailable in the authoring runtime.
- MySQL migrations and live API integration: **not run**; no PDO MySQL driver or MySQL server/client was available.
- Browser e2e and stubbed real-mode API-client suite: **not run in this environment**; `puppeteer-core` was not installed and Chrome availability was not verified here.

The older 2026-11-26 record below describes frontend-only checks against mock/stubbed responses. It does not prove the Laravel API has been run. The current backend checklist is in [FINAL_SUBMISSION.md](FINAL_SUBMISSION.md).

---

Everything below was run in the delivery environment on 2026-11-26. "Pass" means the stated automated check passed.
**All results are against the built-in mock API (or stubbed HTTP responses). No real Laravel backend was available, so nothing here proves the real API works with the UI.**

## How to reproduce

```bash
npm install
npm test                 # unit + mock-API contract tests
npm run test:e2e         # browser tests (needs Chrome; CHROME_BIN to override /usr/bin/google-chrome)
npm run test:realmode    # non-mock code path of api.js against stubbed HTTP responses
```

## Actual results (final run)

| Suite | Result |
|---|---|
| `npm test` (node:test) | **37 passed, 0 failed** |
| `npm run test:e2e` (headless Chrome, mock API) | **75 passed, 0 failed**; 0 browser console/page errors |
| `npm run test:realmode` (stubbed HTTP) | **8 passed, 0 failed** |

Machine-readable e2e output: `docs/e2e-results.json`. Screenshots: `docs/screenshots/` (15 files).

### What the browser suite covers (per module)

1. **Auth, roles, tenant** – redirect to login when signed out; empty/invalid form errors; wrong password; throttle after 5 failures (429); show/hide password; registration validation, success and duplicate email; OAuth buttons and callback page (valid code, bad code, `?error`, missing code); Admin/QA/Viewer navigation differences and "Access denied" on direct URLs; other tenant sees none of the first tenant's data (lists, search and direct URLs); users & roles incl. last-Admin guard; global and page search; project search/status filters.
2. **Projects, requirements, tests** – create/edit/delete with confirm; requirement filters (search, type, priority, module); SRS upload (bad type, no requirements, valid text); script-like text rendered inert; AI generation creates pending drafts; test list shows AI/Manual and Pending/Approved/Rejected with banner; filters; single approve; reject requires a reason; bulk approve; detail dialog; manual test creation.
3. **RTM** – 12×14 matrix with similarity scores and accessible cell names; coverage 58.3 % (7/12) with 2 red gap rows and gap banner; approving a link to a pending test leaves coverage unchanged, approving the test raises it to 66.7 %; reject/reset/manual link closes a gap; gaps/needs-review/text filters keep focus; list view; `?gaps=1`.
4. **Risk, readiness** – red/yellow/green badges with icon + text; unscored module shown explicitly; sort and level filter; requirement risk; execution list; readiness missing-component chips (≥20), partial-evidence banner, AI-generated label; weights disabled for Viewer; Admin weights validation, save and score recalculation.
5. **Reports, audit** – signed reports list; verify valid; verify with file (identical vs modified); tampered report shows red failure; generate with validation and polling; sandboxed preview; download file name; audit newest-first, 10/page, paging, filters, date-range validation, CSV export.
6. **Cross-cutting** – token only in `sessionStorage` and cleared on logout; no secrets in source; mobile drawer; no horizontal overflow on 10 screens at 390 px; every control labelled; landmarks/one h1/captions; status never colour-only; core task within 3 clicks; toasts never cover controls.

The unit suite covers domain logic (coverage, risk thresholds, weighted score with missing components, CSV neutralisation, SHA-256 compare), RBAC, validators, the router, and the mock API's tenant isolation, role enforcement and validation rules.

## Problems found during this verification pass and what was done

The inherited project's last recorded e2e run (before this pass) was **54 passed / 19 failed**. Investigation split them into product defects and test defects:

**Product defects – fixed, each with a regression check**
1. *Audit/search stale responses*: a slow earlier request could overwrite a newer view (e.g. the "From must be before To" warning replaced by "No audit entries"). Added request sequencing to the audit page, search page and global search dropdown.
2. *Mobile horizontal overflow on the RTM list view* (page 756 px wide on a 390 px screen): default `.grid` column could not shrink below table width. Fixed in CSS; now passes the 10-screen overflow check.
3. *Toasts blocked controls*: stacked toasts in the bottom-right covered RTM cells and pager buttons for ~4.5 s (verified with `elementFromPoint`). Toasts are now click-through (only the × is clickable), centred at the bottom and capped at 3. New regression test fails on the old CSS and passes on the new.
4. *OAuth return was not handled*: after provider sign-in the user would land on the login page still signed out. Added `#/auth/callback` (one-time-code exchange or cookie-mode `/auth/me`), failure state, and a mock exchange endpoint for testing. **The matching backend routes do not exist yet** (see API_INTEGRATION.md).
5. *Risk page crashed if the API omitted `level`* – the level is now derived from the score. Found while checking the API notes; covered by the real-mode test (fails without the fix).

**Test defects – expectations corrected** (checked against the seed data, not against the failing output): wrong counts for pending/approved tests and approved links; selectors that matched the whole page; a CSS-uppercased header compared case-sensitively; a wait that was satisfied by pre-existing rows; an audit-pagination test that never created more than 10 entries.

## Known limitations and things NOT verified

- **No real backend integration.** Endpoint shapes are those of the mock. CORS, Sanctum CSRF cookie handshake (`/sanctum/csrf-cookie`; cookie mode is only partly wired), real JWT behaviour, real 422 payloads and real OAuth have not been run.
- **Demo-only behaviours**: AI test generation, similarity scores, risk scores, readiness summary and report signing are canned data in the mock. The UI only displays what the backend/AI services will provide. PDF reports are refused in mock mode.
- **Browsers**: only headless Chrome was used; Firefox/Safari and real phones/tablets were not tried. Mobile checks use a 390 px emulated viewport.
- **Accessibility**: only automated structural checks (labels, landmarks, headings, focus trap, no colour-only status). No screen-reader session, no manual keyboard-only walkthrough, and no automated colour-contrast measurement were done, so WCAG conformance is **not** claimed.
- **Performance**: the "pages load within 2 s for 50 concurrent users" target was not measured (it depends on the deployed stack). The frontend is small and has no build step, but no timing was recorded.
- **RTM scale**: the matrix renders every requirement × test cell. It was only tried with 12×14; very large projects will need pagination/virtualisation (the list view is the fallback).
- **Single-SRS formats**: only plain text `.txt`/`.md` upload; PDF/Word is listed as future work in the PDF.
- Screens for other members' modules (PII masking, Arena API/Load results, backups, Wolf Wall alerts, notifications UI) are intentionally not included.

## Remaining work

1. Run the UI against the real Laravel API; reconcile any contract differences; implement Socialite `redirect` + `exchange` routes (or change the frontend contract).
2. Add Sanctum CSRF cookie handling if cookie mode is chosen.
3. Optional polish: in-app notification bell (FR22 UI), keyboard shortcuts in the RTM, pagination for large lists, Bangla/English strings (future work in the PDF).
4. Manual accessibility pass (keyboard + screen reader + contrast) and a cross-browser check before the final demo.
5. Serve a production `config.js` with `USE_MOCK:false`; consider excluding `js/mock/` from the production bundle.
