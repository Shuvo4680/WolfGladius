<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Laravel\Sanctum\HasApiTokens;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class User extends Authenticatable
{
    use HasApiTokens, HasFactory, Notifiable;

    protected $fillable = ['tenant_id', 'name', 'email', 'phone_number', 'password', 'role', 'notification_preferences'];
    protected $hidden = ['password', 'remember_token'];
    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'password' => 'hashed',
            'notification_preferences' => 'array',
        ];
    }
    public function tenant(): BelongsTo { return $this->belongsTo(Tenant::class); }
    public function projectsCreated(): HasMany { return $this->hasMany(Project::class, 'created_by'); }
    public function auditLogs(): HasMany { return $this->hasMany(AuditLog::class); }
    public function notifications(): HasMany { return $this->hasMany(UserNotification::class); }

    public function resolvedNotificationPreferences(): array
    {
        $defaults = [
            'channels' => ['screen' => true, 'email' => true, 'sms' => false],
            'events' => [
                'ai_complete' => true,
                'test_failed' => true,
                'report_signed' => true,
                'wolf_wall_critical' => true,
            ],
        ];
        $saved = is_array($this->notification_preferences) ? $this->notification_preferences : [];
        return [
            'channels' => array_merge($defaults['channels'], is_array($saved['channels'] ?? null) ? $saved['channels'] : []),
            'events' => array_merge($defaults['events'], is_array($saved['events'] ?? null) ? $saved['events'] : []),
        ];
    }

    public function toApiArray(): array
    {
        return [
            'id' => (string) $this->id,
            'name' => $this->name,
            'email' => $this->email,
            'phoneNumber' => $this->phone_number,
            'role' => $this->role,
            'notificationPreferences' => $this->resolvedNotificationPreferences(),
            'tenant' => ['id' => (string) $this->tenant_id, 'name' => $this->tenant?->name],
        ];
    }
}
