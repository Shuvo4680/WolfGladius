# Laravel ⇄ AI service integration (Mehedi's Laravel app calls Imran's FastAPI service)

> **Status:** written from the API contract in this repo. It has **not** been run against a real Laravel app
> (no PHP/Laravel in the build environment). Treat the PHP snippets as a starting point and test them.

## 1. Architecture
Laravel stays the only public backend. The FastAPI service is **internal** (Docker network / `127.0.0.1:8001`).
Laravel authenticates to it with a shared secret header `X-Service-Token`. FastAPI never talks to the browser.

```
Browser -> Nginx(443) -> Laravel -> (HTTP + X-Service-Token) -> FastAPI AI service -> LLM / embeddings API
```
Laravel owns MySQL: it stores requirements, test cases (status `pending_approval`→`approved/rejected`), RTM links,
risk scores, masked datasets and approval actions. The Python service is stateless (except an audit JSONL file).

Optional gateway routes from the PDF (Nginx): `/api/privacy` and `/api/risk` can be proxied straight to the Python
service **only if Laravel/Nginx authenticates the user first**; the simplest safe option is Laravel → FastAPI only.

## 2. Laravel configuration
`.env`
```
AI_SERVICE_URL=http://ai-service:8001
AI_SERVICE_TOKEN=<same value as SERVICE_TOKEN in the FastAPI .env>
```
`config/services.php`
```php
'ai' => ['url' => env('AI_SERVICE_URL'), 'token' => env('AI_SERVICE_TOKEN')],
```

## 3. PHP client (`app/Services/WolfAiClient.php`)
```php
<?php
namespace App\Services;

use Illuminate\Support\Facades\Http;
use Illuminate\Http\Client\PendingRequest;

class WolfAiClient
{
    private function http(int $timeout = 60): PendingRequest
    {
        return Http::baseUrl(config('services.ai.url'))
            ->withHeaders(['X-Service-Token' => config('services.ai.token')])
            ->acceptJson()->timeout($timeout)->retry(1, 200, throw: false);
    }

    public function generateTests(array $requirements = null, string $srsText = null, bool $useLlm = true): array
    {
        return $this->http(120)->post('/api/ai/generate-tests', array_filter([
            'requirements' => $requirements, 'srs_text' => $srsText, 'use_llm' => $useLlm,
        ], fn ($v) => $v !== null))->throw()->json();
    }

    public function match(array $requirements, array $testCases, float $threshold = 0.2): array
    {
        return $this->http()->post('/api/ai/match-requirements', compact('requirements') + [
            'test_cases' => $testCases, 'threshold' => $threshold])->throw()->json();
    }

    public function maskSql(string $sql): array      // run from a queue job (heavy)
    {
        return $this->http(120)->post('/api/privacy/mask', ['sql' => $sql])->throw()->json();
    }

    public function detectPii(string $sql): array   { return $this->http()->post('/api/privacy/detect', ['sql' => $sql])->throw()->json(); }
    public function leakScan(string $sql, array $known = []): array
    { return $this->http()->post('/api/privacy/leak-scan', ['sql' => $sql, 'known_values' => $known])->throw()->json(); }

    public function analyzeRisk(string $repoPath, ?array $tests = null, ?int $sinceDays = null): array
    { return $this->http()->post('/api/risk/analyze', array_filter(['repo_path' => $repoPath, 'tests' => $tests, 'since_days' => $sinceDays]))->throw()->json(); }

    public function readiness(array $payload): array { return $this->http()->post('/api/ai/readiness-summary', $payload)->throw()->json(); }

    public function validateUrl(string $url): array  { return $this->http(10)->post('/api/security/validate-url', ['url' => $url])->throw()->json(); }
}
```

## 4. Endpoint contract
All endpoints require header `X-Service-Token`. Errors: `{"error": "<Type>", "detail": "<message>"}`.

| Laravel use case | Method + path | Body (JSON) | Key response fields |
|---|---|---|---|
| FR4 generate tests | POST `/api/ai/generate-tests` | `requirements:[{id,text}]` **or** `srs_text`, `use_llm`, `ensure_type_coverage` | `test_cases[]` (`requirement_id,temp_id,title,type,steps[],expected_result,priority,source,status="pending_approval"`), `per_requirement[]`, `circuit_breaker`, `warnings` |
| FR5/FR6 match + RTM | POST `/api/ai/match-requirements` | `requirements:[{id,text}]`, `test_cases:[{id,title,steps,expected_result}]`, `threshold`, `top_k` | `links[]` (`similarity`, `status="suggested"`), `rtm[]`, `coverage_gaps[]`, `coverage_percent`, `orphan_test_case_ids` |
| FR7 detect PII | POST `/api/privacy/detect` | `sql`, `min_confidence` | `findings[]` (`table,column,pii_type,confidence,method`) |
| FR8+FR9 mask + scan | POST `/api/privacy/mask` | `sql`, `mask_embedded`, `include_masked_sql` | `masked_sql` (only if leak scan passed), `masked_cells`, `fk_checks`, `leak_scan`, `committed` |
| FR9 re-scan | POST `/api/privacy/leak-scan` | `sql`, `known_values[]` | `passed`, `total_leaks`, `by_type`, `leaks[]` (previews only) |
| FR10 risk | POST `/api/risk/analyze` | `repo_path` (under `GIT_REPOS_BASE`), `since_days`, `module_depth`, `tests:[{id,module}]` | `modules[]` (`risk_score,risk_level,color,metrics`), `ordered_tests[]` |
| FR17 summary | POST `/api/ai/readiness-summary` | `coverage_percent`, `uncovered_requirement_ids`, `pending_approval_count`, `risk_modules`, `pii`, `api_pass_rate_percent`, `load_test_passed`, `legion_score`, `use_llm` | `status`, `summary`, `risks[]`, `suggestions[]`, `missing_components[]`, `human_review_required` |
| FR24 target URL | POST `/api/security/validate-url` | `url` | `allowed`, `reason` / `resolved_ips` |
| FR24 redirects | POST `/api/security/trace-redirects` | `url`, `ownership_confirmed:true` | `allowed`, `final_url`, `chain[]` |
| ops | GET `/api/ai/circuit-breaker`, GET `/health` | – | breaker state |

HTTP codes: 401 bad token · 503 token not configured / circuit open · 422 invalid input or unparsable SQL ·
400 forbidden repo path / SSRF · 500 masking rolled back · 502 LLM error.

## 5. Workflow rules Laravel must follow
1. **Never auto-approve.** Store every generated case as `pending_approval`; only a human (Admin/QA) approval action
   flips it. Store the `source` (`llm`/`template`) and who approved it (PDF §1.4 traceability).
2. **Target URLs (FR24):** call `validateUrl()` when the user saves a target URL, show the `reason` on rejection, and
   re-validate right before every test run. The Runner (Shuvo's module) must additionally enforce egress rules, because
   a DNS-rebinding window remains between validation and connection.
3. **Masking:** send the dump text, store the returned `masked_sql` only when `committed === true`. Keep the original
   dump encrypted or delete it. Never store `leak_scan.leaks[].preview` as proof of content – it is a masked preview.
4. **Heavy calls** (`generate-tests` with LLM, `mask`) belong in a Redis queue job; use timeouts ≥ 60 s.
5. **Risk analysis** needs the repo checked out on the AI service host under `GIT_REPOS_BASE`
   (shared Docker volume, mounted read-only is enough).
6. Legion Score / Arena results are **not** computed here. Pass their values into `readiness-summary`; absent
   values are listed under `missing_components` (FR16).

## 6. Example controller action
```php
public function generate(Project $project, WolfAiClient $ai)
{
    $reqs = $project->requirements()->get(['code as id', 'text'])->toArray();
    $out  = $ai->generateTests($reqs);
    DB::transaction(function () use ($out, $project) {
        foreach ($out['test_cases'] as $tc) {
            $project->testCases()->create([
                'requirement_code' => $tc['requirement_id'], 'title' => $tc['title'], 'type' => $tc['type'],
                'steps' => json_encode($tc['steps']), 'expected_result' => $tc['expected_result'],
                'priority' => $tc['priority'], 'source' => $tc['source'], 'status' => 'pending_approval',
            ]);
        }
    });
    return response()->json(['created' => count($out['test_cases']), 'breaker' => $out['circuit_breaker']['state']]);
}
```

## 7. Docker Compose snippet
```yaml
ai-service:
  build: ./wolfgladius-ai          # add a Dockerfile: FROM python:3.12-slim; pip install -r requirements.txt; CMD uvicorn
  env_file: ./wolfgladius-ai/.env
  volumes: ["./repos:/repos:ro"]   # GIT_REPOS_BASE=/repos
  expose: ["8001"]                 # internal only; do NOT publish the port
```
(No Dockerfile is included: Docker/Compose belongs to Shuvo's deployment tasks.)
