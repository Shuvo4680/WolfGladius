<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void { Schema::create('requirements', function (Blueprint $table): void { $table->id(); $table->foreignId('project_id')->constrained()->cascadeOnDelete(); $table->string('code', 32); $table->enum('type', ['FR', 'NFR'])->default('FR'); $table->string('module', 80)->default('General'); $table->enum('priority', ['High', 'Medium', 'Low'])->default('Medium'); $table->string('title', 200); $table->text('text'); $table->enum('source', ['manual', 'srs'])->default('manual'); $table->timestamps(); $table->unique(['project_id', 'code']); $table->index(['project_id', 'module', 'priority']); }); }
    public function down(): void { Schema::dropIfExists('requirements'); }
};
