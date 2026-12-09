<?php

namespace App\Http\Controllers\Api;

use App\Models\User;
use App\Models\UserNotification;
use App\Services\NotificationDispatcher;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class NotificationController extends ApiController
{
    public function index(Request $request): JsonResponse
    {
        $user = $request->user();
        $items = UserNotification::query()
            ->where('user_id', $user->id)
            ->latest()
            ->limit(30)
            ->get();

        $unreadCount = UserNotification::query()
            ->where('user_id', $user->id)
            ->whereNull('read_at')
            ->count();

        return response()->json([
            'unreadCount' => $unreadCount,
            'items' => $items->map(fn (UserNotification $n) => $n->toApiArray())->values(),
            'preferences' => $user->resolvedNotificationPreferences(),
            'phoneNumber' => $user->phone_number,
        ]);
    }

    public function markRead(Request $request, string $id): JsonResponse
    {
        $notification = UserNotification::query()
            ->where('user_id', $request->user()->id)
            ->findOrFail($id);

        if ($notification->read_at === null) {
            $notification->forceFill(['read_at' => now()])->save();
        }

        return response()->json($notification->fresh()->toApiArray());
    }

    public function markAllRead(Request $request): JsonResponse
    {
        UserNotification::query()
            ->where('user_id', $request->user()->id)
            ->whereNull('read_at')
            ->update(['read_at' => now()]);

        return response()->json(['ok' => true]);
    }

    public function updatePreferences(Request $request): JsonResponse
    {
        $user = $request->user();
        $data = $request->validate([
            'phoneNumber' => ['nullable', 'string', 'max:32', 'regex:/^(\+[1-9]\d{6,14})?$/'],
            'channels' => ['required', 'array'],
            'channels.screen' => ['required', 'boolean'],
            'channels.email' => ['required', 'boolean'],
            'channels.sms' => ['required', 'boolean'],
            'events' => ['required', 'array'],
            'events.ai_complete' => ['required', 'boolean'],
            'events.test_failed' => ['required', 'boolean'],
            'events.report_signed' => ['required', 'boolean'],
            'events.wolf_wall_critical' => ['required', 'boolean'],
        ]);

        $phone = trim((string) ($data['phoneNumber'] ?? ''));
        $user->forceFill([
            'phone_number' => $phone !== '' ? $phone : null,
            'notification_preferences' => [
                'channels' => [
                    'screen' => (bool) $data['channels']['screen'],
                    'email' => (bool) $data['channels']['email'],
                    'sms' => (bool) $data['channels']['sms'],
                ],
                'events' => [
                    'ai_complete' => (bool) $data['events']['ai_complete'],
                    'test_failed' => (bool) $data['events']['test_failed'],
                    'report_signed' => (bool) $data['events']['report_signed'],
                    'wolf_wall_critical' => (bool) $data['events']['wolf_wall_critical'],
                ],
            ],
        ])->save();

        return response()->json($user->fresh()->toApiArray());
    }

    public function sendTest(Request $request, NotificationDispatcher $dispatcher): JsonResponse
    {
        $user = $request->user();
        $item = $dispatcher->notifyUser(
            $user,
            'system',
            'info',
            'WolfGladius Multi-Channel Test Alert',
            'Your screen, email, and SMS notification preferences are active.',
            '/dashboard',
            null,
            false
        );

        return response()->json([
            'ok' => true,
            'notification' => $item?->toApiArray(),
        ], 201);
    }

    public function ingestWolfWallAlert(Request $request, NotificationDispatcher $dispatcher): JsonResponse
    {
        $expected = (string) config('services.arena.token', '');
        $provided = (string) $request->header('X-Arena-Internal-Token', '');
        if ($expected === '' || $provided === '' || !hash_equals($expected, $provided)) {
            return response()->json(['message' => 'Unauthorized internal alert webhook.'], 403);
        }

        $data = $request->validate([
            'title' => ['required', 'string', 'max:200'],
            'severity' => ['required', 'in:critical,warning,info'],
            'message' => ['required', 'string', 'max:2000'],
        ]);

        $admins = User::query()->where('role', 'Admin')->get();
        $sent = 0;
        foreach ($admins as $admin) {
            if ($dispatcher->notifyUser(
                $admin,
                'wolf_wall',
                $data['severity'],
                $data['title'],
                $data['message'],
                '/dashboard',
                'wolf_wall_critical'
            ) !== null) {
                $sent++;
            }
        }

        return response()->json(['ok' => true, 'notifiedAdmins' => $sent], 201);
    }
}
