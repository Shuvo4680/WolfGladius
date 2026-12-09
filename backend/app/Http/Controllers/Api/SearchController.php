<?php

namespace App\Http\Controllers\Api;

use App\Models\Project;
use App\Models\Requirement;
use App\Models\TestCase;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

class SearchController extends ApiController
{
    public function __invoke(Request $request): JsonResponse
    {
        $data = $request->validate(['q' => ['required', 'string', 'min:2', 'max:120']]);
        $term = '%'.trim($data['q']).'%';
        $tenantId = $request->user()->tenant_id;
        $projects = Project::query()->where('tenant_id', $tenantId)->where(fn ($q) => $q->where('name', 'like', $term)->orWhere('description', 'like', $term))->limit(20)->get();
        $projectNames = $projects->pluck('name', 'id');
        $projectIds = Project::query()->where('tenant_id', $tenantId)->pluck('id');
        $requirements = Requirement::query()->whereIn('project_id', $projectIds)->where(fn ($q) => $q->where('code', 'like', $term)->orWhere('title', 'like', $term)->orWhere('module', 'like', $term))->limit(20)->get()->map(fn ($r) => ['id' => (string) $r->id, 'projectId' => (string) $r->project_id, 'project' => $projectNames[$r->project_id] ?? Project::find($r->project_id)?->name, 'code' => $r->code, 'title' => $r->title, 'module' => $r->module]);
        $tests = TestCase::query()->whereIn('project_id', $projectIds)->where(fn ($q) => $q->where('code', 'like', $term)->orWhere('title', 'like', $term)->orWhere('module', 'like', $term))->limit(20)->get()->map(fn ($t) => ['id' => (string) $t->id, 'projectId' => (string) $t->project_id, 'project' => Project::query()->whereKey($t->project_id)->value('name'), 'code' => $t->code, 'title' => $t->title, 'status' => $t->status, 'origin' => $t->origin]);
        return response()->json(['projects' => $projects->map(fn ($p) => ['id' => (string) $p->id, 'name' => $p->name, 'description' => $p->description]), 'requirements' => $requirements, 'tests' => $tests]);
    }
}
