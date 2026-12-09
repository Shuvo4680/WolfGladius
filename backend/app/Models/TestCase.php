<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class TestCase extends Model
{
    protected $table = 'test_cases';
    protected $fillable = ['project_id', 'code', 'title', 'origin', 'status', 'module', 'steps', 'expected', 'last_result', 'reviewed_by', 'reviewed_by_name', 'reject_reason'];
    protected function casts(): array { return ['steps' => 'array']; }
    public function project(): BelongsTo { return $this->belongsTo(Project::class); }
    public function links(): HasMany { return $this->hasMany(RequirementTestLink::class, 'test_id'); }
    public function executions(): HasMany { return $this->hasMany(TestExecution::class, 'test_id'); }
    public function toApiArray(): array
    {
        return ['id' => (string) $this->id, 'projectId' => (string) $this->project_id, 'code' => $this->code, 'title' => $this->title, 'origin' => $this->origin, 'status' => $this->status, 'module' => $this->module, 'steps' => $this->steps ?? [], 'expected' => $this->expected, 'lastResult' => $this->last_result, 'reviewedBy' => $this->reviewed_by_name, 'rejectReason' => $this->reject_reason, 'createdAt' => $this->created_at?->toISOString()];
    }
}
