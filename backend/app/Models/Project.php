<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Project extends Model
{
    protected $fillable = ['tenant_id', 'created_by', 'name', 'description', 'status'];
    public function tenant(): BelongsTo { return $this->belongsTo(Tenant::class); }
    public function creator(): BelongsTo { return $this->belongsTo(User::class, 'created_by'); }
    public function requirements(): HasMany { return $this->hasMany(Requirement::class); }
    public function testCases(): HasMany { return $this->hasMany(TestCase::class); }
    public function links(): HasMany { return $this->hasMany(RequirementTestLink::class); }
    public function executions(): HasMany { return $this->hasMany(TestExecution::class); }
    public function reports(): HasMany { return $this->hasMany(Report::class); }
}
