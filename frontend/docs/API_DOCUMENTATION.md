# WolfGladius REST API

**Base URL:** `http://127.0.0.1:8000/api` in local development. All protected requests require `Accept: application/json` and `Authorization: Bearer <sanctum-token>`.

Validation errors use Laravel's standard `422` response: `{ "message": "The given data was invalid.", "errors": { "field": ["..." ] } }`. Other expected statuses are `401` unauthenticated, `403` forbidden, `404` not found, `409` report not ready, `429` throttled and `501` unsupported AI generation.

## Authentication

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| POST | `/auth/register` | Public, throttled | Create `{organization,name,email,password,password_confirmation}`; creates tenant and Admin, returns `{token,user}` |
| POST | `/auth/login` | Public, throttled | Sign in with `{email,password}`, returns `{token,user}` |
| POST | `/auth/logout` | Authenticated | Revoke current Sanctum token |
| GET | `/auth/me` | Authenticated | Return current user and tenant |
| POST | `/auth/forgot-password` | Public, throttled | `{email}`; sends reset URL without disclosing whether the account exists |
| POST | `/auth/reset-password` | Public, throttled | `{token,email,password,password_confirmation}`; resets password and revokes all API tokens |

User response shape: `{id,name,email,role,tenant:{id,name}}`. Roles are `Admin`, `QA`, and `Viewer`.

## Projects and requirements

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/projects?q=&status=` | Authenticated | Tenant-scoped project list with requirement/test/coverage counts |
| POST | `/projects` | Admin, QA | Create `{name,description}` |
| GET | `/projects/{project}` | Authenticated | Project detail |
| PUT | `/projects/{project}` | Admin, QA | Update `{name,description,status}` |
| DELETE | `/projects/{project}` | Admin | Delete project and its child data |
| GET | `/projects/{project}/requirements` | Authenticated | List requirements |
| POST | `/projects/{project}/requirements` | Admin, QA | Create `{title,text,type,module,priority}` |
| POST | `/projects/{project}/requirements/upload` | Admin, QA | Import plain text `{text,filename}` (max 200,000 characters); supported line forms include `FR1: ...`, `NFR2 - ...`, `1. ...` |
| PUT | `/requirements/{requirement}` | Admin, QA | Update requirement fields |
| DELETE | `/requirements/{requirement}` | Admin, QA | Delete requirement and its RTM links |

Requirement response fields: `id,projectId,code,type,module,priority,title,text,source,createdAt`. Types are `FR`/`NFR`; priorities are `High`/`Medium`/`Low`.

## Test cases and execution

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/projects/{project}/tests` | Authenticated | List test cases |
| POST | `/projects/{project}/tests` | Admin, QA | Create a manual approved test `{title,module,steps,expected}`; `steps` accepts newline-separated text or an array |
| PUT/PATCH | `/tests/{test}` | Admin, QA | Update test case details |
| DELETE | `/tests/{test}` | Admin, QA | Delete test and related links/executions |
| PATCH | `/tests/{test}/review` | Admin, QA | `{status:'approved'|'rejected'|'pending',reason?}`; rejection requires a reason |
| POST | `/tests/{test}/executions` | Admin, QA | Record `{result:'pass'|'fail',durationMs?,runner?}`; only approved tests can be executed |
| GET | `/projects/{project}/executions` | Authenticated | Return recorded executions |

Test response fields: `id,projectId,code,title,origin,status,module,steps,expected,lastResult,reviewedBy,rejectReason,createdAt`. Execution updates `lastResult` and creates an immutable execution record.

`POST /projects/{project}/tests/generate` returns `501 Not Implemented` until an actual AI provider is integrated. This is intentional; no fabricated AI output is persisted.

## RTM and score/report views

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/projects/{project}/rtm` | Authenticated | Requirements, tests, links and `{total,covered,partial,uncovered,pct,states}` coverage |
| POST | `/links` | Admin, QA | Create `{requirementId,testId}` manual approved link; cross-project/duplicate links rejected |
| PATCH | `/links/{link}` | Admin, QA | Change status to `approved`, `rejected`, or `suggested` |
| GET | `/projects/{project}/readiness` | Authenticated | Coverage/pass-rate components; performance and data-safety remain `null` until supported services are connected |
| GET | `/projects/{project}/risk` | Authenticated | Module/requirement risk rows with explicit `null` scores; no source-control risk analyser is implemented |
| PUT | `/settings/legion-weights` | Admin | Set `{coverage,passRate,performance,dataSafety}`; values must total 100 |

## Reports and digital signatures

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/projects/{project}/reports` | Authenticated | List reports and signing metadata |
| POST | `/projects/{project}/reports` | Admin, QA | Generate `{name,format:'html'|'pdf'}` report; successful response is `ready` |
| GET | `/reports/{report}/download` | Authenticated | Download exact signed file bytes |
| GET | `/reports/{report}/verify` | Authenticated | Verify SHA-256 and ECDSA signature; returns `valid`, `tampered`, or `unsigned` |

The signature algorithm is ECDSA P-256 with SHA-256. The private key remains on the API server. Each report stores a SHA-256 key fingerprint, base64 signature, digest, algorithm and signing timestamp. The matching public key is kept in a protected server-side registry outside the database; verification loads it by fingerprint. Keep old public-key files when rotating the private key. A missing or altered report file fails verification. Report PDFs require the DomPDF Composer package.

## Workspace and audit

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/users` | Admin | List tenant users (never passwords/tokens) |
| PATCH | `/users/{user}` | Admin | Change role; last Admin cannot be demoted |
| GET | `/audit-logs?q=&action=&from=&to=&page=` | Admin, QA | Tenant-scoped, filterable, 10 rows per page; includes old/new values, actor, IP, user agent and request ID |
| GET | `/search?q=` | Authenticated | Search tenant projects, requirements and test cases; query must be at least 2 characters |
| GET | `/dashboard` | Authenticated | Tenant-scoped aggregate counts, coverage and recent audit events |

## Tenant isolation model

Every project is owned by a tenant. Requirements, tests, links, executions and reports are reached through a tenant-scoped project or a `whereHas(project.tenant_id)` query. The tenant ID is taken from the Sanctum-authenticated user and is not accepted from client payloads. Cross-tenant IDs return `404`; role violations return `403`.
