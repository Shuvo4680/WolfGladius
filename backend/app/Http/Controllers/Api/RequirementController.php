<?php

namespace App\Http\Controllers\Api;

use App\Models\Project;
use App\Models\Requirement;
use App\Services\AuditLogger;
use App\Services\WolfAiClient;
use Throwable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class RequirementController extends ApiController
{
    public function index(Request $request, string $projectId): JsonResponse
    {
        $project = $this->project($request, $projectId);
        return response()->json($project->requirements()->orderBy('id')->get()->map(fn (Requirement $r) => $r->toApiArray()));
    }

    public function store(Request $request, string $projectId, AuditLogger $audit): JsonResponse
    {
        $this->requireWriter($request->user());
        $project = $this->project($request, $projectId);
        $data = $request->validate([
            'title' => ['required', 'string', 'min:5', 'max:200'], 'text' => ['nullable', 'string', 'max:4000'],
            'type' => ['sometimes', 'in:FR,NFR'], 'module' => ['nullable', 'string', 'max:80'], 'priority' => ['sometimes', 'in:High,Medium,Low'],
        ]);
        $requirement = DB::transaction(function () use ($project, $data): Requirement {
            Project::query()->whereKey($project->id)->lockForUpdate()->firstOrFail();
            return $project->requirements()->create([
                'code' => $this->nextProjectCode($project, 'requirements', 'REQ'), 'type' => $data['type'] ?? 'FR',
                'module' => trim($data['module'] ?? 'General'), 'priority' => $data['priority'] ?? 'Medium',
                'title' => trim($data['title']), 'text' => trim($data['text'] ?? $data['title']), 'source' => 'manual',
            ]);
        });
        $audit->record($request, $request->user(), 'requirement.created', $requirement->code, $requirement, null, $requirement->only(['code', 'title', 'type', 'module', 'priority', 'text']), 'Requirement created');
        return response()->json($requirement->toApiArray(), 201);
    }

    public function upload(Request $request, string $projectId, AuditLogger $audit): JsonResponse
    {
        $this->requireWriter($request->user());
        $project = $this->project($request, $projectId);
        $data = $request->validate(['text' => ['required', 'string', 'max:'.config('wolfgladius.max_srs_characters')], 'filename' => ['nullable', 'string', 'max:255']]);
        $created = DB::transaction(function () use ($project, $data): array {
            Project::query()->whereKey($project->id)->lockForUpdate()->firstOrFail();
            $rows = [];
            foreach (preg_split('/\r\n|\r|\n/', $data['text']) as $line) {
                if (!preg_match('/^(?:(N?FR)\s*\d*\s*[:.)-]\s*|\d+[.)]\s+)(.{8,})$/i', trim($line), $match)) continue;
                $body = trim($match[2]);
                $rows[] = $project->requirements()->create([
                    'code' => $this->nextProjectCode($project, 'requirements', 'REQ'), 'type' => strtoupper($match[1] ?: 'FR'),
                    'module' => 'General', 'priority' => 'Medium', 'title' => mb_substr($body, 0, 200), 'text' => $body, 'source' => 'srs',
                ]);            }
            return $rows;
        });
        if (!$created) return response()->json(['message' => 'No requirements could be detected.', 'errors' => ['text' => ['No requirement lines found. Use lines like "FR1: The system shall ..." or "1. The system shall ...".']]], 422);
        $audit->record($request, $request->user(), 'srs.uploaded', $project->name, $project, null, ['filename' => $data['filename'] ?? null, 'created' => count($created)], 'SRS text parsed and imported');
        return response()->json(['created' => count($created), 'requirements' => collect($created)->map(fn (Requirement $r) => $r->toApiArray())], 201);
    }

    public function update(Request $request, string $id, AuditLogger $audit): JsonResponse
    {
        $this->requireWriter($request->user());
        $requirement = $this->requirement($request, $id);
        $data = $request->validate(['title' => ['required', 'string', 'min:5', 'max:200'], 'text' => ['nullable', 'string', 'max:4000'], 'type' => ['sometimes', 'in:FR,NFR'], 'module' => ['nullable', 'string', 'max:80'], 'priority' => ['sometimes', 'in:High,Medium,Low']]);
        $before = $requirement->only(['title', 'text', 'type', 'module', 'priority']);
        $requirement->fill(['title' => trim($data['title']), 'text' => trim($data['text'] ?? $data['title']), 'type' => $data['type'] ?? $requirement->type, 'module' => trim($data['module'] ?? $requirement->module), 'priority' => $data['priority'] ?? $requirement->priority])->save();
        $audit->record($request, $request->user(), 'requirement.updated', $requirement->code, $requirement, $before, $requirement->only(array_keys($before)), 'Requirement updated');
        return response()->json($requirement->fresh()->toApiArray());
    }

    public function destroy(Request $request, string $id, AuditLogger $audit): JsonResponse
    {
        $this->requireWriter($request->user());
        $requirement = $this->requirement($request, $id);
        $snapshot = $requirement->only(['code', 'title', 'type', 'module', 'priority']);
        $code = $requirement->code;
        DB::transaction(function () use ($requirement, $audit, $request, $code, $snapshot): void {
            $requirement->delete();
            $audit->record($request, $request->user(), 'requirement.deleted', $code, $requirement, $snapshot, null, 'Requirement and related traceability links deleted');
        });
        return response()->json(['ok' => true]);
    }

    public function scanDatasetPrivacy(Request $request, string $projectId, WolfAiClient $ai, AuditLogger $audit): JsonResponse
    {
        $this->requireWriter($request->user());
        $project = $this->project($request, $projectId);
        $data = $request->validate([
            'sql' => ['required', 'string', 'max:200000'],
            'mask' => ['sometimes', 'boolean'],
        ]);

        try {
            $result = !empty($data['mask'])
                ? $ai->maskSql($data['sql'])
                : $ai->detectPii($data['sql']);
        } catch (Throwable $e) {
            report($e);
            return response()->json(['message' => 'Privacy scanning service is currently unavailable.'], 502);
        }

        $audit->record($request, $request->user(), 'privacy.scanned', $project->name, $project, null, [
            'masked' => !empty($data['mask']),
            'findings' => count($result['findings'] ?? $result['entities'] ?? []),
        ], 'Dataset privacy scan executed');

        return response()->json($result);
    }
}
