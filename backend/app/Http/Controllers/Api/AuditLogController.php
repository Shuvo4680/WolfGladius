<?php

namespace App\Http\Controllers\Api;

use App\Models\AuditLog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class AuditLogController extends ApiController
{
    public function index(Request $request): JsonResponse
    {
        abort_unless(in_array($request->user()->role, ['Admin', 'QA'], true), 403, 'Only Admin and QA can view the audit history.');
        $filters = $request->validate([
            'q' => ['nullable', 'string', 'max:120'],
            'action' => ['nullable', 'string', 'max:120'],
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date', 'after_or_equal:from'],
            'page' => ['nullable', 'integer', 'min:1'],
        ]);
        $query = AuditLog::query()->where('tenant_id', $request->user()->tenant_id)->orderByDesc('created_at')->orderByDesc('id');
        if (!empty($filters['q'])) {
            $term = '%'.$filters['q'].'%';
            $query->where(fn ($q) => $q->where('user_name', 'like', $term)->orWhere('action', 'like', $term)->orWhere('entity', 'like', $term)->orWhere('details', 'like', $term));
        }
        if (!empty($filters['action']) && $filters['action'] !== 'all') $query->where('action', 'like', $filters['action'].'%');
        if (!empty($filters['from'])) $query->where('created_at', '>=', $request->date('from')->startOfDay());
        if (!empty($filters['to'])) $query->where('created_at', '<=', $request->date('to')->endOfDay());
        $page = max(1, (int) ($filters['page'] ?? 1));
        $paginator = $query->paginate(10, ['*'], 'page', $page);
        return response()->json(['total' => $paginator->total(), 'page' => $paginator->currentPage(), 'perPage' => $paginator->perPage(), 'data' => collect($paginator->items())->map(fn (AuditLog $log) => $log->toApiArray())]);
    }
}
