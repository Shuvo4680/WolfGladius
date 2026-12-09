# API integration notes

The UI calls the supported endpoints through `js/api.js`. The mock API remains a frontend-development reference, and the Laravel implementation is in `backend/`. The table below documents the frontend contract; features not implemented by the current API are marked explicitly. See [API_DOCUMENTATION.md](API_DOCUMENTATION.md) for the authoritative implemented route contract. **The frontend unit/contract tests have been exercised against the mock and stubbed HTTP; live Laravel/MySQL integration is not verified in the authoring environment.**

## Conventions the UI relies on

| Topic | Expectation |
|---|---|
| Base URL | `API_BASE_URL` in `config.js` (local default `http://127.0.0.1:8010/api`; production is generated from Vercel `WOLF_API_BASE_URL`). All endpoint paths below are relative to this complete `/api` base. |
| Format | JSON in/out, `Accept: application/json`. Blobs only for `GET /reports/:id/download`. |
| Auth (bearer) | `Authorization: Bearer <token>` on every protected call; registration/login are public. OAuth exchange is not implemented. |
| Auth (cookie) | Optional frontend client path only. **Not supported by this backend**; this delivery uses Sanctum bearer tokens exclusively. |
| Errors | `401` → session cleared, user sent to login. `403` friendly "no permission". `404`. `422` with Laravel shape `{ "message": "...", "errors": { "field": ["msg"] } }` → messages shown under the matching form field. `429` → throttle message. `5xx` → generic message (server text is not shown). Network/timeout (20 s) → "Cannot reach the server" + Retry. |
| Tenant isolation | Implemented: API queries scope records to the authenticated user's tenant. The UI never sends a tenant id. |
| Roles | `Admin`, `QA`, `Viewer` (exact strings). Implemented in API middleware/controllers as well as hidden in the UI. |
| IDs | Opaque strings. Dates are ISO-8601 strings. |

## Endpoints used

| Method & path | Used by | Request | Response (fields the UI reads) |
|---|---|---|---|
| POST `/auth/login` | login | `{email,password}` | `{token, user:{id,name,email,role,tenant:{id,name}}}` |
| POST `/auth/register` | register | `{name,organization,email,password,password_confirmation}` | same as login; creates tenant, user is `Admin` |
| POST `/auth/logout` | sign out | – | any 2xx |
| GET `/auth/me` | current signed-in session | – | `user` object with tenant |
| GET `/auth/oauth/{provider}/redirect` | OAuth (disabled) | – | Not implemented; Socialite credentials/callbacks are not configured |
| POST `/auth/oauth/exchange` | OAuth (disabled) | – | Not implemented; OAuth buttons are disabled in the real frontend config |
| GET `/dashboard` | dashboard | – | `{projects, requirements, tests, pendingTests, pendingLinks, coveragePct, uncovered, hotModules:[{project,projectId,module,score}], recent:[audit rows]}` |
| GET/POST `/projects` | list/create | list: `?q&status`; create `{name,description}` | list rows add `requirementCount,testCount,pendingTests,coveragePct` |
| GET/PUT/DELETE `/projects/:id` | overview, edit, delete (Admin) | `{name,description,status}` | project |
| GET/POST `/projects/:id/requirements` | requirements | `{title,text,type:'FR'|'NFR',module,priority}` | `[{id,code,type,module,priority,title,text,source:'srs'|'manual'}]` |
| POST `/projects/:id/requirements/upload` | SRS upload | `{text, filename}` (plain text, ≤200 000 chars) | `{created, requirements}`; 422 `errors.text` if nothing parsed |
| PUT/DELETE `/requirements/:id` | edit/delete | as create | requirement |
| GET/POST `/projects/:id/tests` | test list / manual add | `{title,module,steps,expected}` (steps newline-separated) | `[{id,code,title,origin:'ai'|'manual',status:'pending'|'approved'|'rejected',module,steps[],expected,lastResult:'pass'|'fail'|null,reviewedBy,rejectReason,createdAt}]` |
| POST `/projects/:id/tests/generate` | AI generation (disabled) | – | Current Laravel API deliberately returns `501 Not Implemented`; no fake tests are created |
| PATCH `/tests/:id/review` | approve/reject | `{status, reason}` (`reason` required when rejecting) | test |
| GET `/projects/:id/rtm` | RTM | – | `{requirements, tests, links:[{id,requirementId,testId,similarity:0..1|null,status:'suggested'|'approved'|'rejected',origin}], coverage}` |
| PATCH `/links/:id` | approve/reject/reset link | `{status}` | link |
| POST `/links` | manual link | `{requirementId,testId}` | link (`similarity:null`, `status:'approved'`); 422 on duplicate/cross-project |
| GET `/projects/:id/risk` | risk | – | `{modules:[{module,score:0..100|null,level,commits30d,churn,bugFixRatio,authors,scoredAt}], requirements:[{id,code,title,module,score,level}], analysedAt}` (`score:null` = not scored) |
| GET `/projects/:id/executions` | risk page | – | `[{order,code,title,module,riskScore,result:'pass'|'fail',durationMs,at}]` in risk order |
| GET `/projects/:id/readiness` | readiness | – | `{weights:{coverage,passRate,performance,dataSafety}, rows:[{requirementId,code,title,components:{…each number|null}, score, missing[], partial}], overall, summary:{text,generatedAt,model,reviewed}|null}` |
| PUT `/settings/legion-weights` | weights form (Admin) | `{coverage,passRate,performance,dataSafety}` summing to 100 | `{weights}`; 422 `errors.total` otherwise |
| GET/POST `/projects/:id/reports` | reports | `{name, format:'html'|'pdf'}` | list: `[{id,name,format,status,createdAt,createdBy,sha256,algorithm,signedAt}]`; create returns a ready/failed record synchronously in this backend |
| GET `/reports/:id/verify` | verify dialog | – | `{status:'valid'|'tampered'|'unsigned', sha256, algorithm, signedAt, message}` |
| GET `/reports/:id/download` | download / preview | – | file bytes |
| GET `/audit-logs` | audit log | `?q&action&from&to&page` (10 per page) | `{total,page,perPage,data:[{at,user,action,entity,details,ip}]}`; `action` filter is a prefix (`test`, `link`, `user`…) |
| GET `/search` | global + page search | `?q` (≥2 chars) | `{projects[],requirements[],tests[]}` each row carries `projectId`/`project` |
| GET `/users`, PATCH `/users/:id` | users & roles (Admin) | `{role}` | user; 422 if demoting the last Admin |

### How the UI interprets the data (so the backend can match)

- **Covered requirement** = at least one `approved` link to a test whose own `status` is `approved`. Coverage % = covered ÷ total requirements. (`js/utils/domain.js → computeCoverage`; the UI recomputes it locally after a click, so the server's `coverage` object is informational.)
- **Risk level** from `score`: `≥70` red/High, `40–69` yellow/Medium, `<40` green/Low, `null` unknown/Not scored. The UI derives it from `score`; a `level` field is optional.
- **Missing score components** must be `null`, never `0`. The UI shows "Missing" for `null`, and the overall score is averaged over available components with weights renormalised.
- **AI text** (`summary`) is shown under an "AI-generated, not a decision" label and with the `reviewed` flag.
- **Verification**: the verify dialog also lets the user pick a downloaded file; the browser hashes it with SHA-256 (Web Crypto, file never uploaded) and compares it with `sha256` from `/verify`. This assumes the backend's signed hash is the SHA-256 of the exact downloaded bytes.

## OAuth return contract (not implemented in this delivery)

`GET /auth/oauth/{provider}/redirect` should start the Socialite flow. After the provider callback the backend should redirect the browser to:

- bearer mode: `/#/auth/callback?code=<one-time, short-lived code>` → the UI POSTs it to `/auth/oauth/exchange` and stores the returned token. The JWT is deliberately not put in the URL (history/referrer leakage). The UI replaces the callback URL after sign-in.
- cookie mode: `/#/auth/callback` with the Sanctum session cookie set → the UI calls `GET /auth/me`.
- failure: `/#/auth/callback?error=access_denied` → UI shows "Sign-in failed".

This is a historical frontend proposal, not an available backend route. OAuth buttons are disabled in the current real-API configuration.

## Items still not provided by the current backend

AI test generation/similarity/summary, source-control risk analytics, external performance and data-safety evidence, OAuth provider redirects/token exchange, and cookie-mode Sanctum CSRF. The backend does provide bearer-auth role/tenant enforcement, authentication throttling, PDF export, ECDSA digital signing, audit-log writing and CORS configuration.


## Current backend status

The Laravel API implements bearer authentication, tenant-scoped CRUD, manual test execution, RTM links, HTML/PDF export and ECDSA report signing, password reset and audit history. AI test generation intentionally returns `501`; OAuth, cookie-mode CSRF, source-code risk analytics and external performance/data-safety evidence are not implemented. See [FINAL_SUBMISSION.md](FINAL_SUBMISSION.md) for the complete status and verification limits.
