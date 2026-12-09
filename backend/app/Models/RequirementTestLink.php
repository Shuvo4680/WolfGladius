<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class RequirementTestLink extends Model
{
    protected $fillable = ['project_id', 'requirement_id', 'test_id', 'similarity', 'status', 'origin'];
    protected function casts(): array { return ['similarity' => 'float']; }
    public function project(): BelongsTo { return $this->belongsTo(Project::class); }
    public function requirement(): BelongsTo { return $this->belongsTo(Requirement::class); }
    public function testCase(): BelongsTo { return $this->belongsTo(TestCase::class, 'test_id'); }
    public function toApiArray(): array
    {
        return ['id' => (string) $this->id, 'projectId' => (string) $this->project_id, 'requirementId' => (string) $this->requirement_id, 'testId' => (string) $this->test_id, 'similarity' => $this->similarity, 'status' => $this->status, 'origin' => $this->origin];
    }
}
