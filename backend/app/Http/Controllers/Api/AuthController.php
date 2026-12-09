<?php

namespace App\Http\Controllers\Api;

use App\Models\Tenant;
use App\Models\User;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\ValidationException;

class AuthController extends ApiController
{
    public function register(Request $request): JsonResponse
    {
        // Normalize before the unique rule runs. Otherwise mixed-case addresses can
        // bypass validation on case-sensitive test databases and behave differently
        // between SQLite and MySQL collations.
        $normalizedEmail = strtolower(trim((string) $request->input('email', '')));
        $request->merge(['email' => $normalizedEmail]);

        // Give the API a deterministic duplicate-email response regardless of the
        // database collation. The unique index remains the final concurrency guard.
        if ($normalizedEmail !== '' && User::query()
            ->whereRaw('LOWER(email) = ?', [$normalizedEmail])
            ->exists()) {
            throw ValidationException::withMessages([
                'email' => ['This email address is already registered.'],
            ]);
        }

        $data = $request->validate([
            'organization' => ['required', 'string', 'min:2', 'max:120'],
            'name' => ['required', 'string', 'min:2', 'max:100'],
            'email' => ['required', 'email:rfc', 'max:254', 'unique:users,email'],
            'password' => ['required', 'string', 'min:8', 'confirmed', 'regex:/[a-z]/', 'regex:/[A-Z]/', 'regex:/[0-9]/'],
        ]);

        [$tenant, $user] = DB::transaction(function () use ($data): array {
            $tenant = Tenant::create(['name' => trim($data['organization']), 'weights' => config('wolfgladius.default_weights')]);
            $user = $tenant->users()->create(['name' => trim($data['name']), 'email' => strtolower(trim($data['email'])), 'password' => Hash::make($data['password']), 'role' => 'Admin']);
            return [$tenant, $user];
        });

        app(AuditLogger::class)->record($request, $user, 'tenant.registered', $tenant->name, $tenant, null, ['tenant' => $tenant->name, 'owner_email' => $user->email], 'Workspace registered');
        return response()->json(['token' => $user->createToken('wolfgladius-frontend')->plainTextToken, 'user' => $user->load('tenant')->toApiArray()], 201);
    }

    public function login(Request $request): JsonResponse
    {
        $data = $request->validate(['email' => ['required', 'email:rfc', 'max:254'], 'password' => ['required', 'string']]);
        $email = strtolower(trim($data['email']));
        $key = 'wolfgladius-login:'.sha1($email.'|'.$request->ip());

        if (RateLimiter::tooManyAttempts($key, 5)) {
            return response()->json(['message' => 'Too many login attempts. Please try again in a few minutes.'], 429, ['Retry-After' => (string) RateLimiter::availableIn($key)]);
        }

        $user = User::query()->where('email', $email)->first();

        if (!$user) {
            RateLimiter::hit($key, 60);
            throw ValidationException::withMessages([
                'email' => ['These credentials do not match our records.'],
            ]);
        }

        if (!Hash::check($data['password'], $user->password)) {
            RateLimiter::hit($key, 60);
            throw ValidationException::withMessages([
                'password' => ['Incorrect password. Please try again.'],
            ]);
        }

        RateLimiter::clear($key);
        $user->load('tenant');
        app(AuditLogger::class)->record($request, $user, 'auth.login', $user->name, $user, null, null, 'Successful sign-in');
        return response()->json(['token' => $user->createToken('wolfgladius-frontend')->plainTextToken, 'user' => $user->toApiArray()]);
    }

    public function logout(Request $request): JsonResponse
    {
        $user = $request->user();
        app(AuditLogger::class)->record($request, $user, 'auth.logout', $user->name, $user, null, null, 'Signed out');
        $request->user()->currentAccessToken()?->delete();
        return response()->json(['ok' => true]);
    }

    public function me(Request $request): JsonResponse
    {
        return response()->json($request->user()->load('tenant')->toApiArray());
    }
}
