<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void { Schema::create('audit_logs', function (Blueprint $table): void { $table->id(); $table->foreignId('tenant_id')->constrained()->cascadeOnDelete(); $table->foreignId('user_id')->nullable()->constrained('users')->nullOnDelete(); $table->string('user_name', 100); $table->string('action', 120); $table->string('entity_type', 80)->nullable(); $table->string('entity_id', 64)->nullable(); $table->string('entity', 200); $table->text('details')->nullable(); $table->json('old_values')->nullable(); $table->json('new_values')->nullable(); $table->string('ip', 45)->nullable(); $table->text('user_agent')->nullable(); $table->string('request_id', 100)->nullable(); $table->timestamp('created_at')->useCurrent(); $table->index(['tenant_id', 'created_at']); $table->index(['tenant_id', 'action']); $table->index(['entity_type', 'entity_id']); }); }
    public function down(): void { Schema::dropIfExists('audit_logs'); }
};
