<?php

namespace App\Http\Controllers\Api;

use App\Models\Project;
use App\Models\TestCase;
use App\Models\TestExecution;
use App\Services\AuditLogger;
use App\Services\NotificationDispatcher;
use App\Services\WolfAiClient;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Throwable;

class TestCaseController extends ApiController
{
    public function index(Request $request, string $projectId): JsonResponse
    {
        $project = $this->project($request, $projectId);
        return response()->json($project->testCases()->orderBy('id')->get()->map(fn (TestCase $test) => $test->toApiArray()));
    }

    public function store(Request $request, string $projectId, AuditLogger $audit): JsonResponse
    {
        $this->requireWriter($request->user());
        $project = $this->project($request, $projectId);
        $data = $request->validate(['title' => ['required', 'string', 'min:5', 'max:200'], 'module' => ['nullable', 'string', 'max:80'], 'steps' => ['nullable'], 'expected' => ['required', 'string', 'min:3', 'max:10000']]);
        $test = DB::transaction(function () use ($project, $data, $request): TestCase {
            Project::query()->whereKey($project->id)->lockForUpdate()->firstOrFail();
            return $project->testCases()->create([
                'code' => $this->nextProjectCode($project, 'testCases', 'TC'), 'title' => trim($data['title']), 'origin' => 'manual',
                'status' => 'approved', 'module' => trim($data['module'] ?? 'General'), 'steps' => $this->steps($data['steps'] ?? []),
                'expected' => trim($data['expected']), 'last_result' => null, 'reviewed_by' => $request->user()->id,
                'reviewed_by_name' => $request->user()->name, 'reject_reason' => null,
            ]);
        });
        $audit->record($request, $request->user(), 'test.created', $test->code, $test, null, $test->only(['code', 'title', 'module', 'steps', 'expected']), 'Manual test case created');
        return response()->json($test->toApiArray(), 201);
    }

    public function generate(Request $request, string $projectId, WolfAiClient $ai, AuditLogger $audit, NotificationDispatcher $notifier): JsonResponse
    {
        $this->requireWriter($request->user());
        $project = $this->project($request, $projectId);
        $data = $request->validate([
            'srsText' => ['nullable', 'string', 'max:'.config('wolfgladius.max_srs_characters')],
            'useLlm' => ['sometimes', 'boolean'],
        ]);

        $reqs = $project->requirements()->orderBy('id')->get()->map(fn ($r) => [
            'id' => $r->code,
            'text' => $r->text ?: $r->title,
            'module' => $r->module,
        ])->values()->all();

        $srsText = trim((string) ($data['srsText'] ?? ''));
        if ($reqs === [] && $srsText === '') {
            return response()->json([
                'message' => 'Add project requirements or provide SRS text before generating test cases.',
                'errors' => ['srsText' => ['No requirements found in project and no SRS text provided.']],
            ], 422);
        }

        try {
            $aiResult = $ai->generateTests(
                $reqs !== [] ? $reqs : null,
                $srsText !== '' ? $srsText : null,
                (bool) ($data['useLlm'] ?? true)
            );
        } catch (Throwable $e) {
            report($e);
            return response()->json([
                'message' => 'AI test generation service is currently unavailable. Verify ai-service on port 8002.',
            ], 502);
        }

        $generated = is_array($aiResult['test_cases'] ?? null) ? $aiResult['test_cases'] : [];
        $created = DB::transaction(function () use ($project, $generated): array {
            Project::query()->whereKey($project->id)->lockForUpdate()->firstOrFail();
            $saved = [];
            foreach ($generated as $tc) {
                $title = trim((string) ($tc['title'] ?? $tc['name'] ?? ''));
                $expected = trim((string) ($tc['expected_result'] ?? $tc['expected'] ?? 'System behaves according to specification.'));
                if ($title === '') continue;
                $saved[] = $project->testCases()->create([
                    'code' => $this->nextProjectCode($project, 'testCases', 'TC'),
                    'title' => mb_substr($title, 0, 200),
                    'origin' => 'ai',
                    'status' => 'pending',
                    'module' => trim((string) ($tc['module'] ?? 'General')) ?: 'General',
                    'steps' => $this->steps($tc['steps'] ?? []),
                    'expected' => $expected,
                    'last_result' => null,
                ]);
            }
            return $saved;
        });

        $audit->record($request, $request->user(), 'test.ai_generated', $project->name, $project, null, [
            'created' => count($created),
            'provider' => $aiResult['provider'] ?? 'ai-service',
        ], 'AI draft test cases generated (pending human review)');

        if (count($created) > 0) {
            $notifier->notifyTenantRoles(
                $project->tenant_id,
                ['Admin', 'QA'],
                'ai',
                'info',
                count($created) . ' AI test drafts ready for review',
                "Aquila Eye generated " . count($created) . " draft test cases in {$project->name}. Review and approve them before execution.",
                "/projects/{$project->id}/tests?status=pending",
                'ai_complete'
            );
        }

        return response()->json([
            'created' => count($created),
            'provider' => $aiResult['provider'] ?? 'ai-service',
            'tests' => collect($created)->map(fn (TestCase $t) => $t->toApiArray())->values(),
        ], 201);
    }

    public function update(Request $request, string $id, AuditLogger $audit): JsonResponse
    {
        $this->requireWriter($request->user());
        $test = $this->testCase($request, $id);
        $data = $request->validate(['title' => ['sometimes', 'required', 'string', 'min:5', 'max:200'], 'module' => ['sometimes', 'nullable', 'string', 'max:80'], 'steps' => ['sometimes', 'nullable'], 'expected' => ['sometimes', 'required', 'string', 'min:3', 'max:10000']]);
        $before = $test->only(['title', 'module', 'steps', 'expected', 'status', 'reviewed_by', 'reviewed_by_name', 'reject_reason']);
        $updates = [];
        foreach (['title', 'expected'] as $field) if (array_key_exists($field, $data)) $updates[$field] = trim($data[$field]);
        if (array_key_exists('module', $data)) $updates['module'] = trim($data['module'] ?? 'General');
        if (array_key_exists('steps', $data)) $updates['steps'] = $this->steps($data['steps'] ?? []);
        if ($updates !== []) {
            $updates += ['status' => 'pending', 'reviewed_by' => null, 'reviewed_by_name' => null, 'reject_reason' => null];
        }
        $test->fill($updates)->save();
        $audit->record($request, $request->user(), 'test.updated', $test->code, $test, $before, $test->only(array_keys($before)), 'Test case updated; review reset when content changed');
        return response()->json($test->fresh()->toApiArray());
    }

    public function destroy(Request $request, string $id, AuditLogger $audit): JsonResponse
    {
        $this->requireWriter($request->user());
        $test = $this->testCase($request, $id);
        $snapshot = $test->only(['code', 'title', 'module', 'status']);
        $code = $test->code;
        DB::transaction(function () use ($test, $audit, $request, $code, $snapshot): void {
            $test->delete();
            $audit->record($request, $request->user(), 'test.deleted', $code, $test, $snapshot, null, 'Test case and related links/executions deleted');
        });
        return response()->json(['ok' => true]);
    }

    public function review(Request $request, string $id, AuditLogger $audit): JsonResponse
    {
        $this->requireWriter($request->user());
        $test = $this->testCase($request, $id);
        $data = $request->validate(['status' => ['required', 'in:approved,rejected,pending'], 'reason' => ['required_if:status,rejected', 'nullable', 'string', 'max:2000']]);
        $before = ['status' => $test->status, 'reject_reason' => $test->reject_reason];
        $test->forceFill([
            'status' => $data['status'], 'reviewed_by' => $data['status'] === 'pending' ? null : $request->user()->id,
            'reviewed_by_name' => $data['status'] === 'pending' ? null : $request->user()->name,
            'reject_reason' => $data['status'] === 'rejected' ? trim($data['reason']) : null,
        ])->save();
        $audit->record($request, $request->user(), 'test.'.$data['status'], $test->code, $test, $before, ['status' => $test->status, 'reject_reason' => $test->reject_reason], $data['status'] === 'rejected' ? 'Rejected: '.$test->reject_reason : 'Review status set to '.$data['status']);
        return response()->json($test->fresh()->toApiArray());
    }

    public function execute(Request $request, string $id, AuditLogger $audit, NotificationDispatcher $notifier): JsonResponse
    {
        $this->requireWriter($request->user());
        $test = $this->testCase($request, $id);
        abort_unless($test->status === 'approved', 422, 'Only approved test cases can be executed.');
        $data = $request->validate(['result' => ['required', 'in:pass,fail'], 'durationMs' => ['nullable', 'integer', 'min:0', 'max:86400000'], 'runner' => ['nullable', 'string', 'max:80']]);
        $execution = DB::transaction(function () use ($test, $request, $data): TestExecution {
            $execution = TestExecution::create(['project_id' => $test->project_id, 'test_id' => $test->id, 'result' => $data['result'], 'duration_ms' => $data['durationMs'] ?? null, 'runner' => $data['runner'] ?? 'manual', 'executed_by' => $request->user()->id]);
            $test->forceFill(['last_result' => $data['result']])->save();
            return $execution;
        });
        $audit->record($request, $request->user(), 'test.executed', $test->code, $execution, null, ['result' => $execution->result, 'durationMs' => $execution->duration_ms, 'runner' => $execution->runner], 'Test execution recorded');
        if ($execution->result === 'fail') {
            $notifier->notifyTenantRoles(
                $test->project->tenant_id,
                ['Admin', 'QA'],
                'execution',
                'warning',
                "Test {$test->code} failed",
                "{$test->code} ({$test->title}) failed during {$execution->runner} execution.",
                "/projects/{$test->project_id}/executions",
                'test_failed'
            );
        }
        return response()->json(['id' => (string) $execution->id, 'testId' => (string) $test->id, 'result' => $execution->result, 'durationMs' => $execution->duration_ms, 'runner' => $execution->runner, 'at' => $execution->created_at?->toISOString()], 201);
    }

    public function executions(Request $request, string $projectId): JsonResponse
    {
        $project = $this->project($request, $projectId);
        $rows = $project->executions()->with('testCase')->latest()->get()->values()->map(function (TestExecution $execution, int $index): array {
            $test = $execution->testCase;
            return ['id' => (string) $execution->id, 'order' => $index + 1, 'testId' => (string) $execution->test_id, 'code' => $test?->code, 'title' => $test?->title, 'module' => $test?->module, 'riskScore' => null, 'result' => $execution->result, 'durationMs' => $execution->duration_ms, 'at' => $execution->created_at?->toISOString()];
        });
        return response()->json($rows);
    }

    public function risk(Request $request, string $projectId, WolfAiClient $ai): JsonResponse
    {
        $project = $this->project($request, $projectId);
        $repoPath = trim((string) ($request->query('repo_path') ?: config('wolfgladius.git_repo_path', '')));
        $aiRisk = null;

        if ($repoPath !== '' && is_dir($repoPath)) {
            try {
                $aiRisk = $ai->analyzeRisk($repoPath);
            } catch (Throwable) {
                $aiRisk = null;
            }
        }

        $scoreByModule = [];
        if (is_array($aiRisk['modules'] ?? null)) {
            foreach ($aiRisk['modules'] as $m) {
                $name = strtolower(trim((string) ($m['module'] ?? '')));
                if ($name !== '' && isset($m['risk_score'])) {
                    $scoreByModule[$name] = (float) $m['risk_score'];
                }
            }
        }

        $levelFor = static fn (?float $s): string => $s === null ? 'unknown' : ($s >= 70 ? 'red' : ($s >= 40 ? 'yellow' : 'green'));

        $modules = $project->requirements()->select('module')->distinct()->pluck('module')->map(function ($module) use ($scoreByModule, $levelFor, $aiRisk) {
            $key = strtolower(trim((string) $module));
            $score = $scoreByModule[$key] ?? null;
            return [
                'module' => $module,
                'score' => $score,
                'level' => $levelFor($score),
                'commits30d' => null,
                'churn' => null,
                'bugFixRatio' => null,
                'authors' => null,
                'scoredAt' => $score !== null ? ($aiRisk['analyzed_at'] ?? now()->toISOString()) : null,
            ];
        })->values();

        $requirements = $project->requirements()->get()->map(function ($r) use ($scoreByModule, $levelFor) {
            $score = $scoreByModule[strtolower(trim((string) $r->module))] ?? null;
            return ['id' => (string) $r->id, 'code' => $r->code, 'title' => $r->title, 'module' => $r->module, 'score' => $score, 'level' => $levelFor($score)];
        });

        return response()->json([
            'modules' => $modules,
            'requirements' => $requirements,
            'analysedAt' => $aiRisk ? now()->toISOString() : null,
        ]);
    }

    public function readiness(Request $request, string $projectId, WolfAiClient $ai): JsonResponse
    {
        $project = $this->project($request, $projectId);
        $weights = $request->user()->tenant->weights ?: config('wolfgladius.default_weights');
        $requirements = $project->requirements()->get();
        $tests = $project->testCases()->get()->keyBy('id');
        $links = $project->links()->get();
        $executions = $project->executions()->get()->groupBy('test_id');
        $rows = $requirements->map(function ($requirement) use ($tests, $links, $executions, $weights): array {
            $related = $links->where('requirement_id', $requirement->id)->where('status', '!=', 'rejected')->filter(fn ($link) => $tests->get($link->test_id)?->status !== 'rejected');
            $approved = $related->filter(fn ($link) => $link->status === 'approved' && $tests->get($link->test_id)?->status === 'approved');
            $coverage = $approved->isNotEmpty() ? 100 : ($related->isNotEmpty() ? 50 : 0);
            $runs = $approved->flatMap(fn ($link) => $executions->get($link->test_id, collect()));
            $passRate = $runs->isNotEmpty() ? round(($runs->where('result', 'pass')->count() / $runs->count()) * 100, 1) : null;
            $components = ['coverage' => $coverage, 'passRate' => $passRate, 'performance' => null, 'dataSafety' => null];
            $present = array_filter($components, fn ($v) => $v !== null);
            $usedWeight = 0; $weighted = 0;
            foreach ($present as $key => $value) { $weight = (float) ($weights[$key] ?? 0); $usedWeight += $weight; $weighted += $weight * $value; }
            $score = $usedWeight > 0 ? round($weighted / $usedWeight, 1) : null;
            return ['requirementId' => (string) $requirement->id, 'code' => $requirement->code, 'title' => $requirement->title, 'components' => $components, 'score' => $score, 'missing' => array_keys(array_filter($components, fn ($v) => $v === null)), 'partial' => in_array(null, $components, true)];
        });
        $scored = $rows->whereNotNull('score');
        $overall = $scored->isNotEmpty() ? round($scored->avg('score'), 1) : null;

        $summary = null;
        if ($requirements->isNotEmpty()) {
            try {
                $aiSummary = $ai->readiness([
                    'project_name' => $project->name,
                    'overall_score' => $overall ?? 0,
                    'total_requirements' => $requirements->count(),
                    'uncovered_requirements' => $rows->filter(fn ($r) => ($r['components']['coverage'] ?? 0) === 0)->count(),
                    'use_llm' => true,
                ]);
                if (!empty($aiSummary['summary'])) {
                    $summary = [
                        'text' => (string) $aiSummary['summary'],
                        'generatedAt' => now()->toISOString(),
                        'model' => (string) ($aiSummary['provider'] ?? 'aquila-eye'),
                        'reviewed' => false,
                    ];
                }
            } catch (Throwable) {
                $summary = null;
            }
        }

        return response()->json(['weights' => $weights, 'rows' => $rows, 'overall' => $overall, 'summary' => $summary]);
    }

    private function steps(mixed $steps): array
    {
        if (is_array($steps)) return array_values(array_filter(array_map(fn ($s) => trim((string) $s), $steps), fn ($s) => $s !== ''));
        return array_values(array_filter(array_map('trim', preg_split('/\r\n|\r|\n/', (string) $steps)), fn ($s) => $s !== ''));
    }
}
