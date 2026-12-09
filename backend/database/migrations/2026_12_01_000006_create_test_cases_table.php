<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void { Schema::create('test_cases', function (Blueprint $table): void { $table->id(); $table->foreignId('project_id')->constrained()->cascadeOnDelete(); $table->string('code', 32); $table->string('title', 200); $table->enum('origin', ['manual', 'ai'])->default('manual'); $table->enum('status', ['pending', 'approved', 'rejected'])->default('pending'); $table->string('module', 80)->default('General'); $table->json('steps')->nullable(); $table->text('expected'); $table->enum('last_result', ['pass', 'fail'])->nullable(); $table->foreignId('reviewed_by')->nullable()->constrained('users')->nullOnDelete(); $table->string('reviewed_by_name', 100)->nullable(); $table->text('reject_reason')->nullable(); $table->timestamps(); $table->unique(['project_id', 'code']); $table->index(['project_id', 'status']); }); }
    public function down(): void { Schema::dropIfExists('test_cases'); }
};
