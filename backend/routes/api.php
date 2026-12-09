<?php

use App\Http\Controllers\Api\AuditLogController;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\DashboardController;
use App\Http\Controllers\Api\NotificationController;
use App\Http\Controllers\Api\PasswordResetController;
use App\Http\Controllers\Api\ProjectController;
use App\Http\Controllers\Api\ReportController;
use App\Http\Controllers\Api\RequirementController;
use App\Http\Controllers\Api\SearchController;
use App\Http\Controllers\Api\SettingController;
use App\Http\Controllers\Api\TestCaseController;
use App\Http\Controllers\Api\TraceabilityController;
use App\Http\Controllers\Api\UserController;
use Illuminate\Support\Facades\Route;

Route::post('/auth/register', [AuthController::class, 'register'])->middleware('throttle:5,1');
Route::post('/auth/login', [AuthController::class, 'login'])->middleware('throttle:10,1');
Route::post('/auth/forgot-password', [PasswordResetController::class, 'sendLink'])->middleware('throttle:5,1');
Route::post('/auth/verify-reset-otp', [PasswordResetController::class, 'verifyOtp'])->middleware('throttle:5,1');
Route::post('/auth/reset-password', [PasswordResetController::class, 'reset'])->middleware('throttle:5,1');
Route::post('/internal/wolf-wall-alert', [NotificationController::class, 'ingestWolfWallAlert']);

Route::middleware('auth:sanctum')->group(function (): void {
    Route::post('/auth/logout', [AuthController::class, 'logout']);
    Route::get('/auth/me', [AuthController::class, 'me']);
    Route::get('/dashboard', DashboardController::class);
    Route::get('/search', SearchController::class);

    Route::get('/notifications', [NotificationController::class, 'index']);
    Route::patch('/notifications/{notification}/read', [NotificationController::class, 'markRead']);
    Route::post('/notifications/read-all', [NotificationController::class, 'markAllRead']);
    Route::put('/notifications/preferences', [NotificationController::class, 'updatePreferences']);
    Route::post('/notifications/test', [NotificationController::class, 'sendTest']);

    Route::get('/projects', [ProjectController::class, 'index']);
    Route::post('/projects', [ProjectController::class, 'store'])->middleware('role:Admin,QA');
    Route::get('/projects/{project}', [ProjectController::class, 'show']);
    Route::put('/projects/{project}', [ProjectController::class, 'update'])->middleware('role:Admin,QA');
    Route::delete('/projects/{project}', [ProjectController::class, 'destroy'])->middleware('role:Admin');

    Route::get('/projects/{project}/requirements', [RequirementController::class, 'index']);
    Route::post('/projects/{project}/requirements', [RequirementController::class, 'store'])->middleware('role:Admin,QA');
    Route::post('/projects/{project}/requirements/upload', [RequirementController::class, 'upload'])->middleware('role:Admin,QA');
    Route::post('/projects/{project}/datasets/privacy-scan', [RequirementController::class, 'scanDatasetPrivacy'])->middleware('role:Admin,QA');
    Route::put('/requirements/{requirement}', [RequirementController::class, 'update'])->middleware('role:Admin,QA');
    Route::delete('/requirements/{requirement}', [RequirementController::class, 'destroy'])->middleware('role:Admin,QA');

    Route::get('/projects/{project}/tests', [TestCaseController::class, 'index']);
    Route::post('/projects/{project}/tests', [TestCaseController::class, 'store'])->middleware('role:Admin,QA');
    Route::post('/projects/{project}/tests/generate', [TestCaseController::class, 'generate'])->middleware('role:Admin,QA');
    Route::put('/tests/{test}', [TestCaseController::class, 'update'])->middleware('role:Admin,QA');
    Route::patch('/tests/{test}', [TestCaseController::class, 'update'])->middleware('role:Admin,QA');
    Route::delete('/tests/{test}', [TestCaseController::class, 'destroy'])->middleware('role:Admin,QA');
    Route::patch('/tests/{test}/review', [TestCaseController::class, 'review'])->middleware('role:Admin,QA');
    Route::post('/tests/{test}/executions', [TestCaseController::class, 'execute'])->middleware('role:Admin,QA');

    Route::get('/projects/{project}/rtm', [TraceabilityController::class, 'index']);
    Route::post('/projects/{project}/rtm/match', [TraceabilityController::class, 'match'])->middleware('role:Admin,QA');
    Route::post('/links', [TraceabilityController::class, 'store'])->middleware('role:Admin,QA');
    Route::patch('/links/{link}', [TraceabilityController::class, 'update'])->middleware('role:Admin,QA');

    Route::get('/projects/{project}/risk', [TestCaseController::class, 'risk']);
    Route::get('/projects/{project}/executions', [TestCaseController::class, 'executions']);
    Route::get('/projects/{project}/readiness', [TestCaseController::class, 'readiness']);
    Route::put('/settings/legion-weights', [SettingController::class, 'updateWeights'])->middleware('role:Admin');

    Route::get('/projects/{project}/reports', [ReportController::class, 'index']);
    Route::post('/projects/{project}/reports', [ReportController::class, 'store'])->middleware('role:Admin,QA');
    Route::get('/reports/{report}/verify', [ReportController::class, 'verify']);
    Route::get('/reports/{report}/download', [ReportController::class, 'download']);

    Route::get('/audit-logs', [AuditLogController::class, 'index'])->middleware('role:Admin,QA');
    Route::get('/users', [UserController::class, 'index'])->middleware('role:Admin');
    Route::patch('/users/{user}', [UserController::class, 'updateRole'])->middleware('role:Admin');
});
