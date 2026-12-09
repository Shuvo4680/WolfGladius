<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void { Schema::create('reports', function (Blueprint $table): void { $table->id(); $table->foreignId('tenant_id')->constrained()->cascadeOnDelete(); $table->foreignId('project_id')->constrained()->cascadeOnDelete(); $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete(); $table->string('name', 100); $table->enum('format', ['html', 'pdf']); $table->enum('status', ['generating', 'ready', 'failed'])->default('generating'); $table->string('file_path')->nullable(); $table->string('mime_type', 100)->nullable(); $table->char('sha256', 64)->nullable(); $table->longText('signature')->nullable(); $table->string('algorithm', 80)->nullable(); $table->char('signing_key_id', 64)->nullable(); $table->timestamp('signed_at')->nullable(); $table->text('failure_reason')->nullable(); $table->timestamps(); $table->index(['tenant_id', 'project_id', 'created_at']); }); }
    public function down(): void { Schema::dropIfExists('reports'); }
};
