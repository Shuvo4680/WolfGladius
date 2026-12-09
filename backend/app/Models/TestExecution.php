<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class TestExecution extends Model
{
    protected $fillable = ['project_id', 'test_id', 'result', 'duration_ms', 'runner', 'executed_by'];
    public function project(): BelongsTo { return $this->belongsTo(Project::class); }
    public function testCase(): BelongsTo { return $this->belongsTo(TestCase::class, 'test_id'); }
    public function executor(): BelongsTo { return $this->belongsTo(User::class, 'executed_by'); }
}
