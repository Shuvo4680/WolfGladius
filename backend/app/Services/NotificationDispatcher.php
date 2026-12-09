<?php

namespace App\Services;

use App\Models\User;
use App\Models\UserNotification;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Throwable;

class NotificationDispatcher
{
    public function notifyUser(
        User $user,
        string $category,
        string $severity,
        string $title,
        string $message,
        ?string $actionUrl = null,
        ?string $eventKey = null,
        bool $forceAllChannels = false
    ): ?UserNotification {
        $prefs = $user->resolvedNotificationPreferences();
        if (!$forceAllChannels && $eventKey !== null && !($prefs['events'][$eventKey] ?? true)) {
            return null;
        }

        $channels = [];

        if ($forceAllChannels || ($prefs['channels']['screen'] ?? true)) {
            $channels[] = 'screen';
        }

        if (($forceAllChannels || ($prefs['channels']['email'] ?? false)) && !empty($user->email)) {
            try {
                Mail::raw($title . "\n\n" . $message . ($actionUrl ? "\n\nOpen: " . rtrim((string) config('app.url'), '/') . $actionUrl : ''), function ($mail) use ($user, $title): void {
                    $mail->to($user->email)->subject('[WolfGladius] ' . $title);
                });
                $channels[] = 'email';
            } catch (Throwable $e) {
                Log::warning('Email notification failed', ['user_id' => $user->id, 'error' => $e->getMessage()]);
            }
        }

        $smsUrl = (string) config('wolfgladius.sms.url', '');
        if (($forceAllChannels || ($prefs['channels']['sms'] ?? false)) && !empty($user->phone_number) && $smsUrl !== '') {
            try {
                $req = Http::timeout(10)->acceptJson();
                $token = (string) config('wolfgladius.sms.token', '');
                if ($token !== '') {
                    $req = $req->withToken($token);
                }
                $resp = $req->post($smsUrl, [
                    'to' => $user->phone_number,
                    'sender_id' => (string) config('wolfgladius.sms.sender_id', 'WolfGladius'),
                    'message' => '[WolfGladius] ' . $title . ': ' . mb_substr($message, 0, 140),
                ]);
                if ($resp->successful()) {
                    $channels[] = 'sms';
                }
            } catch (Throwable $e) {
                Log::warning('SMS notification failed', ['user_id' => $user->id, 'error' => $e->getMessage()]);
            }
        }

        if ($channels === []) {
            $channels[] = 'screen';
        }

        return UserNotification::create([
            'tenant_id' => $user->tenant_id,
            'user_id' => $user->id,
            'category' => $category,
            'severity' => $severity,
            'title' => mb_substr($title, 0, 200),
            'message' => $message,
            'action_url' => $actionUrl,
            'channels_sent' => $channels,
        ]);
    }

    public function notifyTenantRoles(
        int $tenantId,
        array $roles,
        string $category,
        string $severity,
        string $title,
        string $message,
        ?string $actionUrl = null,
        ?string $eventKey = null
    ): int {
        $users = User::query()->where('tenant_id', $tenantId)->whereIn('role', $roles)->get();
        $count = 0;
        foreach ($users as $user) {
            if ($this->notifyUser($user, $category, $severity, $title, $message, $actionUrl, $eventKey) !== null) {
                $count++;
            }
        }
        return $count;
    }
}
