<?php

namespace App\Http\Controllers\Api;

use App\Models\User;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

class UserController extends ApiController
{
    public function index(Request $request): JsonResponse
    {
        abort_unless($request->user()->role === 'Admin', 403);
        $users = User::query()->where('tenant_id', $request->user()->tenant_id)->orderBy('name')->get();
        return response()->json($users->map(fn ($user) => ['id' => (string) $user->id, 'name' => $user->name, 'email' => $user->email, 'role' => $user->role]));
    }

    public function updateRole(Request $request, string $id, AuditLogger $audit): JsonResponse
    {
        abort_unless($request->user()->role === 'Admin', 403);
        $data = $request->validate(['role' => ['required', 'in:Admin,QA,Viewer']]);
        $target = User::query()->where('tenant_id', $request->user()->tenant_id)->findOrFail($id);
        if ($target->role === 'Admin' && $data['role'] !== 'Admin') {
            $adminCount = User::query()->where('tenant_id', $request->user()->tenant_id)->where('role', 'Admin')->count();
            if ($adminCount < 2) throw ValidationException::withMessages(['role' => ['A tenant must keep at least one Admin.']]);
        }
        $before = ['role' => $target->role];
        $target->update(['role' => $data['role']]);
        $audit->record($request, $request->user(), 'user.role_changed', $target->name, $target, $before, ['role' => $target->role], 'Workspace role updated');
        return response()->json(['id' => (string) $target->id, 'name' => $target->name, 'email' => $target->email, 'role' => $target->role]);
    }
}
