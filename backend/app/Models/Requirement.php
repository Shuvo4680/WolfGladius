<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Requirement extends Model
{
    protected $fillable = ['project_id', 'code', 'type', 'module', 'priority', 'title', 'text', 'source'];
    public function project(): BelongsTo { return $this->belongsTo(Project::class); }
    public function links(): HasMany { return $this->hasMany(RequirementTestLink::class); }
    public function toApiArray(): array
    {
        return ['id' => (string) $this->id, 'projectId' => (string) $this->project_id, 'code' => $this->code, 'type' => $this->type, 'module' => $this->module, 'priority' => $this->priority, 'title' => $this->title, 'text' => $this->text, 'source' => $this->source, 'createdAt' => $this->created_at?->toISOString()];
    }
}
