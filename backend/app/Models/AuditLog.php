<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class AuditLog extends Model
{
    public $timestamps = false;
    protected $fillable = ['tenant_id', 'user_id', 'user_name', 'action', 'entity_type', 'entity_id', 'entity', 'details', 'old_values', 'new_values', 'ip', 'user_agent', 'request_id', 'created_at'];
    protected function casts(): array { return ['old_values' => 'array', 'new_values' => 'array', 'created_at' => 'datetime']; }
    public function tenant(): BelongsTo { return $this->belongsTo(Tenant::class); }
    public function user(): BelongsTo { return $this->belongsTo(User::class); }
    public function toApiArray(): array
    {
        return ['id' => (string) $this->id, 'at' => $this->created_at?->toISOString(), 'user' => $this->user_name, 'action' => $this->action, 'entity' => $this->entity, 'details' => $this->details, 'ip' => $this->ip, 'entityType' => $this->entity_type, 'entityId' => $this->entity_id, 'oldValues' => $this->old_values, 'newValues' => $this->new_values, 'userAgent' => $this->user_agent, 'requestId' => $this->request_id];
    }
}
