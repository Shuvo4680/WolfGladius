<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class UserNotification extends Model
{
    protected $fillable = [
        'tenant_id',
        'user_id',
        'category',
        'severity',
        'title',
        'message',
        'action_url',
        'channels_sent',
        'read_at',
    ];

    protected function casts(): array
    {
        return [
            'channels_sent' => 'array',
            'read_at' => 'datetime',
        ];
    }

    public function user(): BelongsTo
    {
        return $this->belongsTo(User::class);
    }

    public function toApiArray(): array
    {
        return [
            'id' => (string) $this->id,
            'category' => $this->category,
            'severity' => $this->severity,
            'title' => $this->title,
            'message' => $this->message,
            'actionUrl' => $this->action_url,
            'channelsSent' => $this->channels_sent ?? ['screen'],
            'readAt' => $this->read_at?->toISOString(),
            'createdAt' => $this->created_at?->toISOString(),
        ];
    }
}
