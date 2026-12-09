<?php

namespace App\Services;

use App\Models\AuditLog;
use App\Models\User;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

class AuditLogger
{
    public function record(Request $request, User $user, string $action, string $entity, ?Model $model = null, ?array $oldValues = null, ?array $newValues = null, ?string $details = null): AuditLog
    {
        return AuditLog::create([
            'tenant_id' => $user->tenant_id,
            'user_id' => $user->id,
            'user_name' => $user->name,
            'action' => $action,
            'entity_type' => $model ? class_basename($model) : null,
            'entity_id' => $model?->getKey() ? (string) $model->getKey() : null,
            'entity' => mb_substr($entity, 0, 200),
            'details' => $details,
            'old_values' => $this->redact($oldValues),
            'new_values' => $this->redact($newValues),
            'ip' => $request->ip(),
            'user_agent' => mb_substr((string) $request->userAgent(), 0, 2000),
            'request_id' => mb_substr((string) ($request->header('X-Request-ID') ?: Str::uuid()), 0, 100),
            'created_at' => now(),
        ]);
    }

    private function redact(?array $values): ?array
    {
        if ($values === null) return null;
        foreach (['password', 'password_confirmation', 'token', 'signature', 'private_key'] as $key) unset($values[$key]);
        return $values;
    }
}
