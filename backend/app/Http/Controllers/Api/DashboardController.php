<?php

namespace App\Http\Controllers\Api;

use App\Models\AuditLog;
use App\Models\Project;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class DashboardController extends ApiController
{
    public function __invoke(Request $request): JsonResponse
    {
        $projects = Project::query()->where('tenant_id', $request->user()->tenant_id)->get();
        $projectIds = $projects->pluck('id');
        $requirements = $projects->isEmpty() ? collect() : \App\Models\Requirement::whereIn('project_id', $projectIds)->get();
        $tests = $projects->isEmpty() ? collect() : \App\Models\TestCase::whereIn('project_id', $projectIds)->get();
        $links = $projects->isEmpty() ? collect() : \App\Models\RequirementTestLink::whereIn('project_id', $projectIds)->get();
        $coverage = $this->coverageAcross($requirements, $tests, $links);
        $recent = AuditLog::query()->where('tenant_id', $request->user()->tenant_id)->latest('created_at')->limit(5)->get()->map(fn ($row) => $row->toApiArray());

        return response()->json([
            'projects' => $projects->count(),
            'requirements' => $requirements->count(),
            'tests' => $tests->count(),
            'pendingTests' => $tests->where('status', 'pending')->count(),
            'pendingLinks' => $links->where('status', 'suggested')->count(),
            'coveragePct' => $coverage['pct'],
            'uncovered' => $coverage['uncovered'],
            // No source-code risk analyser is part of this API foundation, so no synthetic scores are shown.
            'hotModules' => [],
            'recent' => $recent,
        ]);
    }

    private function coverageAcross($requirements, $tests, $links): array
    {
        $testsById = $tests->keyBy('id'); $covered = $partial = $uncovered = 0;
        foreach ($requirements as $r) {
            $related = $links->where('requirement_id', $r->id)->where('status', '!=', 'rejected')->filter(fn ($l) => $testsById->get($l->test_id)?->status !== 'rejected');
            if ($related->contains(fn ($l) => $l->status === 'approved' && $testsById->get($l->test_id)?->status === 'approved')) $covered++;
            elseif ($related->isNotEmpty()) $partial++;
            else $uncovered++;
        }
        $total = $requirements->count();
        return ['covered' => $covered, 'partial' => $partial, 'uncovered' => $uncovered, 'pct' => $total ? round($covered / $total * 100, 1) : 0];
    }
}
