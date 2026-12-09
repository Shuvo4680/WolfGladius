<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Project;
use App\Models\Requirement;
use App\Models\TestCase;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Http\Request;

abstract class ApiController extends Controller
{
    protected function project(Request $request, int|string $id): Project
    {
        return Project::query()->where('tenant_id', $request->user()->tenant_id)->findOrFail($id);
    }

    protected function requirement(Request $request, int|string $id): Requirement
    {
        return Requirement::query()->whereHas('project', fn ($q) => $q->where('tenant_id', $request->user()->tenant_id))->findOrFail($id);
    }

    protected function testCase(Request $request, int|string $id): TestCase
    {
        return TestCase::query()->whereHas('project', fn ($q) => $q->where('tenant_id', $request->user()->tenant_id))->findOrFail($id);
    }

      protected function nextProjectCode(Project $project, string $relation, string $prefix): string
{
    $type = $prefix === 'REQ' ? 'requirement' : 'test_case';

    $sequence = DB::table('project_code_sequences')
        ->where('project_id', $project->id)
        ->where('type', $type)
        ->lockForUpdate()
        ->first();

    if (!$sequence) {
        DB::table('project_code_sequences')->insert([
            'project_id' => $project->id,
            'type' => $type,
            'last_number' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $sequence = DB::table('project_code_sequences')
            ->where('project_id', $project->id)
            ->where('type', $type)
            ->lockForUpdate()
            ->first();
    }

    $next = (int) $sequence->last_number + 1;

    DB::table('project_code_sequences')
        ->where('id', $sequence->id)
        ->update([
            'last_number' => $next,
            'updated_at' => now(),
        ]);

    return $prefix . '-' . str_pad((string) $next, 3, '0', STR_PAD_LEFT);
}

    protected function projectPayload(Project $project): array
    {
        return [
            'id' => (string) $project->id,
            'tenantId' => (string) $project->tenant_id,
            'name' => $project->name,
            'description' => $project->description,
            'status' => $project->status,
            'createdAt' => $project->created_at?->toISOString(),
        ];
    }

    protected function coverage(Project $project): array
    {
        $requirements = $project->requirements()->get();
        $tests = $project->testCases()->get()->keyBy('id');
        $links = $project->links()->get();
        $states = [];
        $covered = $partial = $uncovered = 0;

        foreach ($requirements as $requirement) {
            $related = $links->where('requirement_id', $requirement->id)->where('status', '!=', 'rejected')->filter(function ($link) use ($tests) {
                $test = $tests->get($link->test_id);
                return $test && $test->status !== 'rejected';
            });
            $isCovered = $related->contains(fn ($link) => $link->status === 'approved' && $tests->get($link->test_id)?->status === 'approved');
            $state = $isCovered ? 'covered' : ($related->isNotEmpty() ? 'partial' : 'uncovered');
            $states[$requirement->id] = $state;
            if ($state === 'covered') $covered++; elseif ($state === 'partial') $partial++; else $uncovered++;
        }

        $total = $requirements->count();
        return ['total' => $total, 'covered' => $covered, 'partial' => $partial, 'uncovered' => $uncovered, 'pct' => $total ? round(($covered / $total) * 100, 1) : 0, 'states' => $states];
    }

    protected function requireWriter(User $user): void
    {
        abort_unless(in_array($user->role, ['Admin', 'QA'], true), 403, 'This action is not allowed for your role.');
    }
}
