<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('project_code_sequences', function (Blueprint $table): void {
            $table->id();
            $table->foreignId('project_id')->constrained()->cascadeOnDelete();
            $table->string('type', 16);
            $table->unsignedBigInteger('last_number')->default(0);
            $table->timestamps();
            $table->unique(['project_id', 'type']);
        });

        foreach ([
            'requirements' => ['requirement', 'REQ'],
            'test_cases' => ['test_case', 'TC'],
        ] as $table => [$type, $prefix]) {
            $maxima = [];

            foreach (DB::table($table)->select('project_id', 'code')->get() as $row) {
                if (preg_match('/^' . $prefix . '-(\d+)$/', $row->code, $match)) {
                    $projectId = $row->project_id;
                    $maxima[$projectId] = max($maxima[$projectId] ?? 0, (int) $match[1]);
                }
            }

            foreach ($maxima as $projectId => $lastNumber) {
                DB::table('project_code_sequences')->insert([
                    'project_id' => $projectId,
                    'type' => $type,
                    'last_number' => $lastNumber,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('project_code_sequences');
    }
};