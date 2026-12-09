<?php

namespace App\Http\Controllers\Api;

use App\Models\Project;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class ProjectController extends ApiController
{
    public function index(Request $request): JsonResponse
    {
        $query = Project::query()->where('tenant_id', $request->user()->tenant_id);
        if ($request->filled('q')) $query->where(fn ($q) => $q->where('name', 'like', '%'.$request->string('q').'%')->orWhere('description', 'like', '%'.$request->string('q').'%'));
        if ($request->filled('status') && $request->input('status') !== 'all') $query->where('status', $request->input('status'));

        $rows = $query->latest()->get()->map(function (Project $project): array {
            $coverage = $this->coverage($project);
            return $this->projectPayload($project) + [
                'requirementCount' => $project->requirements()->count(),
                'testCount' => $project->testCases()->count(),
                'pendingTests' => $project->testCases()->where('status', 'pending')->count(),
                'coveragePct' => $coverage['pct'],
            ];
        });

        return response()->json($rows);
    }

    public function store(Request $request, AuditLogger $audit): JsonResponse
    {
        $this->requireWriter($request->user());
        $data = $request->validate(['name' => ['required', 'string', 'min:2', 'max:150'], 'description' => ['nullable', 'string', 'max:10000']]);
        $project = Project::create(['tenant_id' => $request->user()->tenant_id, 'created_by' => $request->user()->id, 'name' => trim($data['name']), 'description' => trim($data['description'] ?? ''), 'status' => 'active']);
        $audit->record($request, $request->user(), 'project.created', $project->name, $project, null, $project->only(['name', 'description', 'status']), 'Project created');
        return response()->json($this->projectPayload($project), 201);
    }

    public function show(Request $request, string $id): JsonResponse
    {
        return response()->json($this->projectPayload($this->project($request, $id)));
    }

    public function update(Request $request, string $id, AuditLogger $audit): JsonResponse
    {
        $this->requireWriter($request->user());
        $project = $this->project($request, $id);
        $data = $request->validate(['name' => ['required', 'string', 'min:2', 'max:150'], 'description' => ['nullable', 'string', 'max:10000'], 'status' => ['sometimes', 'in:active,archived,completed']]);
        $before = $project->only(['name', 'description', 'status']);
        $project->fill(['name' => trim($data['name']), 'description' => trim($data['description'] ?? ''), 'status' => $data['status'] ?? $project->status])->save();
        $audit->record($request, $request->user(), 'project.updated', $project->name, $project, $before, $project->only(['name', 'description', 'status']), 'Project updated');
        return response()->json($this->projectPayload($project->fresh()));
    }

    public function destroy(Request $request, string $id, AuditLogger $audit): JsonResponse
    {
        abort_unless($request->user()->role === 'Admin', 403, 'Only Admin can delete a project.');
        $project = $this->project($request, $id);
        $name = $project->name;
        DB::transaction(function () use ($project, $audit, $request, $name): void {
            $project->delete();
            $audit->record($request, $request->user(), 'project.deleted', $name, $project, ['name' => $name], null, 'Project and its child records deleted');
        });
        return response()->json(['ok' => true]);
    }
}
