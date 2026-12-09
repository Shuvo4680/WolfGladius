<?php

namespace App\Http\Controllers\Api;

use App\Models\RequirementTestLink;
use App\Services\AuditLogger;
use App\Services\WolfAiClient;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use Throwable;

class TraceabilityController extends ApiController
{
    public function index(Request $request, string $projectId): JsonResponse
    {
        $project = $this->project($request, $projectId);
        $requirements = $project->requirements()->orderBy('id')->get()->map(fn ($r) => $r->toApiArray());
        $tests = $project->testCases()->orderBy('id')->get()->map(fn ($t) => $t->toApiArray());
        $links = $project->links()->orderBy('id')->get()->map(fn ($l) => $l->toApiArray());
        return response()->json(['requirements' => $requirements, 'tests' => $tests, 'links' => $links, 'coverage' => $this->coverage($project)]);
    }

    public function match(Request $request, string $projectId, WolfAiClient $ai, AuditLogger $audit): JsonResponse
    {
        $this->requireWriter($request->user());
        $project = $this->project($request, $projectId);
        $data = $request->validate(['threshold' => ['sometimes', 'numeric', 'min:0.05', 'max:0.99']]);
        $threshold = (float) ($data['threshold'] ?? 0.25);

        $reqs = $project->requirements()->orderBy('id')->get();
        $tests = $project->testCases()->where('status', '!=', 'rejected')->orderBy('id')->get();

        if ($reqs->isEmpty() || $tests->isEmpty()) {
            return response()->json(['created' => 0, 'links' => []]);
        }

        try {
            $resp = $ai->match(
                $reqs->map(fn ($r) => ['id' => (string) $r->id, 'code' => $r->code, 'text' => $r->text ?: $r->title])->values()->all(),
                $tests->map(fn ($t) => ['id' => (string) $t->id, 'code' => $t->code, 'text' => $t->title . ' ' . $t->expected])->values()->all(),
                $threshold
            );
        } catch (Throwable $e) {
            report($e);
            return response()->json(['message' => 'AI semantic matching service is currently unavailable.'], 502);
        }

        $matches = is_array($resp['matches'] ?? $resp['links'] ?? null) ? ($resp['matches'] ?? $resp['links']) : [];
        $validReqIds = $reqs->pluck('id')->map(fn ($id) => (string) $id)->all();
        $validTestIds = $tests->pluck('id')->map(fn ($id) => (string) $id)->all();
        $created = [];

        foreach ($matches as $m) {
            $rid = (string) ($m['requirement_id'] ?? $m['requirementId'] ?? '');
            $tid = (string) ($m['test_case_id'] ?? $m['test_id'] ?? $m['testId'] ?? '');
            $sim = isset($m['similarity']) ? round((float) $m['similarity'], 4) : null;
            if (!in_array($rid, $validReqIds, true) || !in_array($tid, $validTestIds, true)) {
                continue;
            }
            if (RequirementTestLink::where('requirement_id', (int) $rid)->where('test_id', (int) $tid)->exists()) {
                continue;
            }
            $link = RequirementTestLink::create([
                'project_id' => $project->id,
                'requirement_id' => (int) $rid,
                'test_id' => (int) $tid,
                'similarity' => $sim,
                'status' => 'suggested',
                'origin' => 'ai',
            ]);
            $created[] = $link->toApiArray();
        }

        $audit->record($request, $request->user(), 'rtm.ai_matched', $project->name, $project, null, ['created' => count($created), 'threshold' => $threshold], 'AI semantic traceability suggestions generated');

        return response()->json(['created' => count($created), 'links' => $created], 201);
    }

    public function store(Request $request, AuditLogger $audit): JsonResponse
    {
        $this->requireWriter($request->user());
        $data = $request->validate(['requirementId' => ['required', 'integer'], 'testId' => ['required', 'integer']]);
        $requirement = $this->requirement($request, $data['requirementId']);
        $test = $this->testCase($request, $data['testId']);
        if ($requirement->project_id !== $test->project_id) {
            throw ValidationException::withMessages(['testId' => ['Requirement and test belong to different projects.']]);
        }
        if (RequirementTestLink::where('requirement_id', $requirement->id)->where('test_id', $test->id)->exists()) {
            throw ValidationException::withMessages(['testId' => ['These two items are already linked.']]);
        }
        $link = RequirementTestLink::create(['project_id' => $requirement->project_id, 'requirement_id' => $requirement->id, 'test_id' => $test->id, 'similarity' => null, 'status' => 'approved', 'origin' => 'manual']);
        $audit->record($request, $request->user(), 'link.created', $requirement->code.' ↔ '.$test->code, $link, null, $link->only(['requirement_id', 'test_id', 'status']), 'Manual traceability link created');
        return response()->json($link->toApiArray(), 201);
    }

    public function update(Request $request, string $id, AuditLogger $audit): JsonResponse
    {
        $this->requireWriter($request->user());
        $link = RequirementTestLink::query()->whereHas('project', fn ($q) => $q->where('tenant_id', $request->user()->tenant_id))->findOrFail($id);
        $data = $request->validate(['status' => ['required', 'in:approved,rejected,suggested']]);
        $before = ['status' => $link->status];
        $link->update(['status' => $data['status']]);
        $link->load(['requirement', 'testCase']);
        $entity = ($link->requirement?->code ?? 'REQ').' ↔ '.($link->testCase?->code ?? 'TC');
        $audit->record($request, $request->user(), 'link.'.$link->status, $entity, $link, $before, ['status' => $link->status], 'Traceability link status updated');
        return response()->json($link->toApiArray());
    }
}
