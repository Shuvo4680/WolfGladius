<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Tenant extends Model
{
    protected $fillable = ['name', 'weights'];
    protected function casts(): array { return ['weights' => 'array']; }
    public function users(): HasMany { return $this->hasMany(User::class); }
    public function projects(): HasMany { return $this->hasMany(Project::class); }
    public function reports(): HasMany { return $this->hasMany(Report::class); }
    public function auditLogs(): HasMany { return $this->hasMany(AuditLog::class); }
}
