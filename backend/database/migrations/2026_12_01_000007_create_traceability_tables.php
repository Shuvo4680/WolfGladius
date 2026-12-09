<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void {
        Schema::create('requirement_test_links', function (Blueprint $table): void { $table->id(); $table->foreignId('project_id')->constrained()->cascadeOnDelete(); $table->foreignId('requirement_id')->constrained()->cascadeOnDelete(); $table->foreignId('test_id')->constrained('test_cases')->cascadeOnDelete(); $table->decimal('similarity', 5, 4)->nullable(); $table->enum('status', ['suggested', 'approved', 'rejected'])->default('approved'); $table->enum('origin', ['manual', 'embedding'])->default('manual'); $table->timestamps(); $table->unique(['requirement_id', 'test_id']); $table->index(['project_id', 'status']); });
        Schema::create('test_executions', function (Blueprint $table): void { $table->id(); $table->foreignId('project_id')->constrained()->cascadeOnDelete(); $table->foreignId('test_id')->constrained('test_cases')->cascadeOnDelete(); $table->enum('result', ['pass', 'fail']); $table->unsignedInteger('duration_ms')->nullable(); $table->string('runner', 80)->default('manual'); $table->foreignId('executed_by')->nullable()->constrained('users')->nullOnDelete(); $table->timestamps(); $table->index(['project_id', 'created_at']); });
    }
    public function down(): void { Schema::dropIfExists('test_executions'); Schema::dropIfExists('requirement_test_links'); }
};
