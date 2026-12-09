<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void { Schema::create('users', function (Blueprint $table): void { $table->id(); $table->foreignId('tenant_id')->constrained()->cascadeOnDelete(); $table->string('name', 100); $table->string('email')->unique(); $table->timestamp('email_verified_at')->nullable(); $table->string('password'); $table->enum('role', ['Admin', 'QA', 'Viewer'])->default('Viewer'); $table->rememberToken(); $table->timestamps(); $table->index(['tenant_id', 'role']); }); }
    public function down(): void { Schema::dropIfExists('users'); }
};
