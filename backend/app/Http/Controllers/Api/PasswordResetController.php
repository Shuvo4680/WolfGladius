<?php

namespace App\Http\Controllers\Api;

use App\Models\User;
use App\Services\AuditLogger;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class PasswordResetController extends ApiController
{
    public function sendLink(Request $request): JsonResponse
    {
        $data = $request->validate([
            'email' => ['required', 'email:rfc', 'max:254'],
        ]);

        $email = strtolower(trim($data['email']));

        // Do not reveal whether an account exists.
        $user = User::where('email', $email)->first();

        if ($user) {
            $otp = (string) random_int(100000, 999999);

            DB::table('password_reset_otps')->updateOrInsert(
                ['email' => $email],
                [
                    'otp_hash' => Hash::make($otp),
                    'expires_at' => now()->addMinutes(5),
                    'attempts' => 0,
                    'consumed_at' => null,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]
            );

            Mail::raw(
                "Your WolfGladius password reset OTP is: {$otp}\n\nThis OTP expires in 5 minutes. Do not share it with anyone.",
                function ($message) use ($email) {
                    $message->to($email)
                        ->subject('WolfGladius - Password Reset OTP');
                }
            );
        }

        return response()->json([
            'message' => 'If the account exists, a password reset OTP has been sent.',
        ]);
    }

    public function verifyOtp(Request $request): JsonResponse
    {
        $data = $request->validate([
            'email' => ['required', 'email:rfc', 'max:254'],
            'otp' => ['required', 'digits:6'],
        ]);

        $email = strtolower(trim($data['email']));

        $record = DB::table('password_reset_otps')
            ->where('email', $email)
            ->first();

        if (
            !$record ||
            $record->consumed_at !== null ||
            now()->greaterThan($record->expires_at) ||
            $record->attempts >= 5
        ) {
            throw ValidationException::withMessages([
                'otp' => ['Invalid or expired OTP. Please request a new one.'],
            ]);
        }

        if (!Hash::check($data['otp'], $record->otp_hash)) {
            DB::table('password_reset_otps')
                ->where('email', $email)
                ->increment('attempts');

            throw ValidationException::withMessages([
                'otp' => ['Incorrect OTP. Please try again.'],
            ]);
        }

        $resetToken = Str::random(64);

        DB::table('password_reset_otps')
            ->where('email', $email)
            ->update([
                'otp_hash' => Hash::make($resetToken),
                'expires_at' => now()->addMinutes(10),
                'consumed_at' => now(),
                'updated_at' => now(),
            ]);

        return response()->json([
            'message' => 'OTP verified successfully.',
            'reset_token' => $resetToken,
        ]);
    }

    public function reset(Request $request): JsonResponse
    {
        $data = $request->validate([
            'email' => ['required', 'email:rfc', 'max:254'],
            'reset_token' => ['required', 'string'],
            'password' => [
                'required',
                'string',
                'min:8',
                'confirmed',
                'regex:/[a-z]/',
                'regex:/[A-Z]/',
                'regex:/[0-9]/',
            ],
        ]);

        $email = strtolower(trim($data['email']));

        $record = DB::table('password_reset_otps')
            ->where('email', $email)
            ->first();

        if (
            !$record ||
            $record->consumed_at === null ||
            now()->greaterThan($record->expires_at) ||
            !Hash::check($data['reset_token'], $record->otp_hash)
        ) {
            throw ValidationException::withMessages([
                'reset_token' => ['Invalid or expired password reset session.'],
            ]);
        }

        $user = User::where('email', $email)->first();

        if (!$user) {
            throw ValidationException::withMessages([
                'email' => ['Unable to reset password.'],
            ]);
        }

        DB::transaction(function () use ($user, $data, $email, $request) {
            $user->forceFill([
                'password' => Hash::make($data['password']),
                'remember_token' => Str::random(60),
            ])->save();

            $user->tokens()->delete();

            DB::table('password_reset_otps')
                ->where('email', $email)
                ->delete();

            app(AuditLogger::class)->record(
                $request,
                $user,
                'auth.password_reset',
                $user->name,
                $user,
                null,
                null,
                'Password reset completed; all API tokens revoked'
            );
        });

        return response()->json([
            'message' => 'Password reset successful. Please sign in again.',
        ]);
    }
}
