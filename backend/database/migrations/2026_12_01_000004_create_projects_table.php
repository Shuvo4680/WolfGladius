<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void { Schema::create('projects', function (Blueprint $table): void { $table->id(); $table->foreignId('tenant_id')->constrained()->cascadeOnDelete(); $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete(); $table->string('name', 150); $table->text('description')->nullable(); $table->enum('status', ['active', 'archived', 'completed'])->default('active'); $table->timestamps(); $table->index(['tenant_id', 'status']); }); }
    public function down(): void { Schema::dropIfExists('projects'); }
};
