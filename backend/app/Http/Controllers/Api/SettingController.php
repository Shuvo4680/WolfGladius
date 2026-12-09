<?php

namespace App\Http\Controllers\Api;

use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;

class SettingController extends ApiController
{
    public function updateWeights(Request $request, AuditLogger $audit): JsonResponse
    {
        $tenant = $request->user()->tenant;
        abort_unless($request->user()->role === 'Admin', 403, 'Only Admin can change workspace settings.');
        $data = $request->validate(['coverage' => ['required', 'numeric', 'between:0,100'], 'passRate' => ['required', 'numeric', 'between:0,100'], 'performance' => ['required', 'numeric', 'between:0,100'], 'dataSafety' => ['required', 'numeric', 'between:0,100']]);
        if (round(array_sum($data)) !== 100) return response()->json(['message' => 'The given data was invalid.', 'errors' => ['total' => ['Weights must add up to 100.']]], 422);
        $before = $tenant->weights;
        $weights = array_map('floatval', $data);
        $tenant->update(['weights' => $weights]);
        $audit->record($request, $request->user(), 'weights.updated', 'Legion Score', $tenant, ['weights' => $before], ['weights' => $weights], 'Workspace score weights updated');
        return response()->json(['weights' => $weights]);
    }
}
