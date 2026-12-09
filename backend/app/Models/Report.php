<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class Report extends Model
{
    protected $fillable = ['tenant_id', 'project_id', 'created_by', 'name', 'format', 'status', 'file_path', 'mime_type', 'sha256', 'signature', 'algorithm', 'signing_key_id', 'signed_at', 'failure_reason'];
    protected function casts(): array { return ['signed_at' => 'datetime']; }
    public function tenant(): BelongsTo { return $this->belongsTo(Tenant::class); }
    public function project(): BelongsTo { return $this->belongsTo(Project::class); }
    public function creator(): BelongsTo { return $this->belongsTo(User::class, 'created_by'); }
    public function toApiArray(): array
    {
        return ['id' => (string) $this->id, 'name' => $this->name, 'format' => $this->format, 'status' => $this->status, 'createdAt' => $this->created_at?->toISOString(), 'createdBy' => $this->creator?->name ?? 'Unknown', 'sha256' => $this->sha256, 'algorithm' => $this->algorithm, 'signingKeyId' => $this->signing_key_id, 'signedAt' => $this->signed_at?->toISOString()];
    }
}
