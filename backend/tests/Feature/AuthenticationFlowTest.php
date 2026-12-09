<?php

namespace Tests\Feature;

use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class AuthenticationFlowTest extends TestCase
{
    use RefreshDatabase;

    public function test_registration_creates_workspace_admin_and_hashed_password(): void
    {
        $response = $this->postJson('/api/auth/register', [
            'organization' => 'Wolf Workspace',
            'name' => 'Workspace Owner',
            'email' => 'Owner@Example.Test',
            'password' => 'StrongPass123',
            'password_confirmation' => 'StrongPass123',
        ]);

        $response->assertCreated()
            ->assertJsonPath('user.role', 'Admin')
            ->assertJsonPath('user.tenant.name', 'Wolf Workspace')
            ->assertJsonStructure(['token', 'user' => ['id', 'name', 'email', 'role', 'tenant' => ['id', 'name']]]);

        $user = User::where('email', 'owner@example.test')->firstOrFail();
        $this->assertSame('owner@example.test', $user->email);
        $this->assertTrue(Hash::check('StrongPass123', $user->password));
        $this->assertDatabaseHas('tenants', ['id' => $user->tenant_id, 'name' => 'Wolf Workspace']);
    }

    public function test_registration_rejects_duplicate_email_weak_password_and_confirmation_mismatch(): void
    {
        $tenant = Tenant::create(['name' => 'Existing', 'weights' => config('wolfgladius.default_weights')]);
        $tenant->users()->create([
            'name' => 'Existing User', 'email' => 'taken@example.test',
            'password' => Hash::make('StrongPass123'), 'role' => 'Admin',
        ]);

        $this->assertDatabaseHas('users', ['email' => 'taken@example.test']);

        $base = ['organization' => 'New Workspace', 'name' => 'New User', 'email' => 'new@example.test'];
        $this->postJson('/api/auth/register', array_merge($base, [
            'email' => 'TAKEN@EXAMPLE.TEST', 'password' => 'StrongPass123', 'password_confirmation' => 'StrongPass123',
        ]))->assertUnprocessable()->assertJsonValidationErrors('email');

        $this->postJson('/api/auth/register', array_merge($base, [
            'password' => 'weak', 'password_confirmation' => 'weak',
        ]))->assertUnprocessable()->assertJsonValidationErrors('password');

        $this->postJson('/api/auth/register', array_merge($base, [
            'password' => 'StrongPass123', 'password_confirmation' => 'DifferentPass123',
        ]))->assertUnprocessable()->assertJsonValidationErrors('password');
    }

    public function test_login_token_protected_route_and_logout_invalidation(): void
    {
        $tenant = Tenant::create(['name' => 'Login Workspace', 'weights' => config('wolfgladius.default_weights')]);
        $tenant->users()->create([
            'name' => 'Login Owner', 'email' => 'login@example.test',
            'password' => Hash::make('StrongPass123'), 'role' => 'Admin',
        ]);

        $this->getJson('/api/dashboard')->assertUnauthorized();
        $this->postJson('/api/auth/login', [
            'email' => 'login@example.test', 'password' => 'WrongPass123',
        ])->assertUnprocessable();

        $token = $this->postJson('/api/auth/login', [
            'email' => 'LOGIN@example.test', 'password' => 'StrongPass123',
        ])->assertOk()->assertJsonStructure(['token', 'user'])->json('token');

        $this->withToken($token)->getJson('/api/dashboard')->assertOk();
        $this->withToken($token)->postJson('/api/auth/logout')->assertOk()->assertJson(['ok' => true]);

        // Confirm server-side revocation, then clear Laravel's in-process guard cache
        // so the next request resolves the bearer token from the database again.
        $this->assertDatabaseCount('personal_access_tokens', 0);
        Auth::forgetGuards();
        $this->withToken($token)->getJson('/api/dashboard')->assertUnauthorized();
    }
}
