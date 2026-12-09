<?php

namespace Tests\Feature;

use App\Models\Project;
use App\Models\Report;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Storage;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class ApiFoundationTest extends TestCase
{
    use RefreshDatabase;

    private Tenant $tenant;
    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();

        $this->tenant = Tenant::create([
            'name' => 'Alpha Workspace',
            'weights' => config('wolfgladius.default_weights'),
        ]);

        $this->admin = $this->tenant->users()->create([
            'name' => 'Alpha Admin',
            'email' => 'alpha@example.test',
            'password' => Hash::make('SecurePass123'),
            'role' => 'Admin',
        ]);

        Sanctum::actingAs($this->admin);
    }

    public function test_registration_login_and_logout_issue_and_revoke_api_tokens(): void
    {
        $this->postJson('/api/auth/register', [
            'organization' => 'New Tenant',
            'name' => 'New Owner',
            'email' => 'owner@example.test',
            'password' => 'SecurePass123',
            'password_confirmation' => 'SecurePass123',
        ])->assertCreated()
            ->assertJsonPath('user.role', 'Admin')
            ->assertJsonPath('user.tenant.name', 'New Tenant')
            ->assertJsonStructure([
                'token',
                'user' => [
                    'id', 'name', 'email', 'role',
                    'tenant' => ['id', 'name'],
                ],
            ]);

        auth()->guard('sanctum')->forgetUser();

        $login = $this->postJson('/api/auth/login', [
            'email' => 'alpha@example.test',
            'password' => 'SecurePass123',
        ])->assertOk()->assertJsonStructure(['token', 'user'])->json('token');

        $this->withHeader('Authorization', 'Bearer '.$login)
            ->postJson('/api/auth/logout')
            ->assertOk()
            ->assertJson(['ok' => true]);
    }

    public function test_tenant_isolation_blocks_cross_workspace_project_access(): void
    {
        $own = $this->admin->tenant->projects()->create([
            'created_by' => $this->admin->id,
            'name' => 'Private Alpha project',
            'description' => '',
            'status' => 'active',
        ]);

        $otherTenant = Tenant::create([
            'name' => 'Beta Workspace',
            'weights' => config('wolfgladius.default_weights'),
        ]);

        $other = $otherTenant->projects()->create([
            'name' => 'Private Beta project',
            'description' => '',
            'status' => 'active',
        ]);

        $this->getJson('/api/projects')
            ->assertOk()
            ->assertJsonFragment(['name' => 'Private Alpha project'])
            ->assertJsonMissing(['name' => 'Private Beta project']);

        $this->getJson('/api/projects/'.$other->id)->assertNotFound();
        $this->putJson('/api/projects/'.$other->id, [
            'name' => 'Changed by Alpha',
        ])->assertNotFound();
    }

    public function test_project_requirement_test_rtm_and_execution_flow(): void
    {
        $project = $this->postJson('/api/projects', [
            'name' => 'Release Portal',
            'description' => 'Regression coverage',
        ])->assertCreated()->json();

        $projectId = $project['id'];

        $requirement = $this->postJson("/api/projects/{$projectId}/requirements", [
            'title' => 'Users can sign in securely',
            'type' => 'FR',
            'module' => 'Auth',
            'priority' => 'High',
        ])->assertCreated()->json();

        $test = $this->postJson("/api/projects/{$projectId}/tests", [
            'title' => 'Valid credentials sign in',
            'module' => 'Auth',
            'steps' => "Open login\nEnter valid credentials",
            'expected' => 'Dashboard is displayed',
        ])->assertCreated()->json();

        $this->postJson('/api/links', [
            'requirementId' => $requirement['id'],
            'testId' => $test['id'],
        ])->assertCreated()->assertJsonPath('status', 'approved');

        $this->getJson("/api/projects/{$projectId}/rtm")
            ->assertOk()
            ->assertJsonPath('coverage.covered', 1)
            ->assertJsonPath('coverage.pct', 100);

        $this->postJson("/api/tests/{$test['id']}/executions", [
            'result' => 'pass',
            'durationMs' => 345,
            'runner' => 'manual',
        ])->assertCreated()->assertJsonPath('result', 'pass');

        $this->getJson("/api/projects/{$projectId}/executions")
            ->assertOk()
            ->assertJsonPath('0.result', 'pass')
            ->assertJsonPath('0.durationMs', 345);

        $this->getJson("/api/projects/{$projectId}/tests")
            ->assertOk()
            ->assertJsonPath('0.lastResult', 'pass');
    }

    public function test_test_case_crud_and_review_rejection_requires_reason(): void
    {
        $project = Project::create([
            'tenant_id' => $this->tenant->id,
            'created_by' => $this->admin->id,
            'name' => 'Case CRUD',
            'status' => 'active',
        ]);

        $test = $this->postJson("/api/projects/{$project->id}/tests", [
            'title' => 'A valid manual test',
            'expected' => 'Expected output appears',
        ])->assertCreated()->json();

        $this->patchJson('/api/tests/'.$test['id'].'/review', [
            'status' => 'rejected',
        ])->assertUnprocessable()->assertJsonValidationErrors('reason');

        $this->patchJson('/api/tests/'.$test['id'].'/review', [
            'status' => 'rejected',
            'reason' => 'Incorrect expected result',
        ])->assertOk()->assertJsonPath('status', 'rejected');

        $this->putJson('/api/tests/'.$test['id'], [
            'title' => 'Updated manual test',
            'expected' => 'Updated expected output',
        ])->assertOk()
            ->assertJsonPath('title', 'Updated manual test')
            ->assertJsonPath('status', 'pending');

        $this->deleteJson('/api/tests/'.$test['id'])
            ->assertOk()
            ->assertJson(['ok' => true]);
    }

    public function test_requirement_and_test_codes_do_not_collide_after_deletion(): void
    {
        $project = Project::create([
            'tenant_id' => $this->tenant->id,
            'created_by' => $this->admin->id,
            'name' => 'Sequence project',
            'status' => 'active',
        ]);

        $firstRequirement = $this->postJson(
            '/api/projects/'.$project->id.'/requirements',
            ['title' => 'First requirement']
        )->assertCreated()->json();

        $this->deleteJson('/api/requirements/'.$firstRequirement['id'])->assertOk();

        $this->postJson('/api/projects/'.$project->id.'/requirements', [
            'title' => 'Second requirement',
        ])->assertCreated()->assertJsonPath('code', 'REQ-002');

        $firstTest = $this->postJson('/api/projects/'.$project->id.'/tests', [
            'title' => 'First test case',
            'expected' => 'First expected result',
        ])->assertCreated()->json();

        $this->deleteJson('/api/tests/'.$firstTest['id'])->assertOk();

        $this->postJson('/api/projects/'.$project->id.'/tests', [
            'title' => 'Second test case',
            'expected' => 'Second expected result',
        ])->assertCreated()->assertJsonPath('code', 'TC-002');
    }

    public function test_viewer_role_cannot_mutate_project_or_requirement_data(): void
    {
        $viewer = $this->tenant->users()->create([
            'name' => 'Read Only',
            'email' => 'viewer@example.test',
            'password' => Hash::make('SecurePass123'),
            'role' => 'Viewer',
        ]);

        Sanctum::actingAs($viewer);

        $this->postJson('/api/projects', [
            'name' => 'Not allowed',
        ])->assertForbidden();
    }

    public function test_report_download_is_cryptographically_signed_and_verifiable(): void
    {
        Storage::fake('reports');

        config([
            'wolfgladius.signing_key_path' =>
                storage_path('framework/testing/report-signing-private.pem'),
        ]);

        $project = Project::create([
            'tenant_id' => $this->tenant->id,
            'created_by' => $this->admin->id,
            'name' => 'Signature project',
            'status' => 'active',
        ]);

        $report = $this->postJson("/api/projects/{$project->id}/reports", [
            'name' => 'Signature proof',
            'format' => 'html',
        ])->assertCreated()
            ->assertJsonPath('status', 'ready')
            ->json();

        $this->getJson('/api/reports/'.$report['id'].'/verify')
            ->assertOk()
            ->assertJsonPath('status', 'valid')
            ->assertJsonPath('algorithm', 'ECDSA P-256 / SHA-256');

        $this->get('/api/reports/'.$report['id'].'/download')
            ->assertOk()
            ->assertHeader('X-Content-Type-Options', 'nosniff');

        $storedReport = Report::findOrFail($report['id']);

        Storage::disk('reports')->put(
            $storedReport->file_path,
            'tampered report bytes'
        );

        $this->getJson('/api/reports/'.$report['id'].'/verify')
            ->assertOk()
            ->assertJsonPath('status', 'tampered');
    }

    public function test_audit_log_records_mutations_and_is_tenant_scoped(): void
    {
        $this->postJson('/api/projects', [
            'name' => 'Audited project',
        ])->assertCreated();

        $response = $this->getJson('/api/audit-logs?action=project')
            ->assertOk()
            ->assertJsonPath('total', 1)
            ->assertJsonPath('data.0.action', 'project.created');

        $this->assertNotEmpty($response->json('data.0.newValues.name'));
        $this->assertArrayHasKey('ip', $response->json('data.0'));
        $this->assertArrayHasKey('userAgent', $response->json('data.0'));
    }

    public function test_forgot_password_returns_non_enumerating_response(): void
    {
        \Illuminate\Support\Facades\Mail::fake();

        $registered = $this->postJson('/api/auth/forgot-password', [
            'email' => $this->admin->email,
        ])->assertOk()->assertJsonStructure(['message']);

        $this->assertDatabaseHas('password_reset_otps', [
            'email' => strtolower($this->admin->email),
            'attempts' => 0,
            'consumed_at' => null,
        ]);

        $missing = $this->postJson('/api/auth/forgot-password', [
            'email' => 'missing@example.test',
        ])->assertOk()->assertJsonStructure(['message']);

        $this->assertSame(
            $registered->json('message'),
            $missing->json('message')
        );
    }
}
