<?php

namespace App\Services;

use App\Models\Project;
use App\Models\Report;
use Barryvdh\DomPDF\Facade\Pdf;
use Illuminate\Support\Facades\Storage;
use RuntimeException;

class QualityReportBuilder
{
    public function build(Report $report, Project $project, ReportSigner $signer): Report
    {
        $project->load(['requirements', 'testCases', 'links', 'tenant']);
        $requirements = $project->requirements;
        $tests = $project->testCases;
        $links = $project->links;
        $coverage = $this->coverage($requirements, $tests, $links);
        $executions = $project->executions()->with('testCase')->latest()->limit(100)->get();
        $summary = [
            'project' => $project,
            'tenant' => $project->tenant,
            'report' => $report,
            'coverage' => $coverage,
            'requirements' => $requirements,
            'tests' => $tests,
            'executions' => $executions,
            'generatedAt' => now()->toIso8601String(),
        ];

        $html = view('reports.quality', $summary)->render();
        $bytes = $report->format === 'pdf' ? Pdf::loadHTML($html)->setPaper('a4')->output() : $html;
        $signed = $signer->sign($bytes);
        $extension = $report->format === 'pdf' ? 'pdf' : 'html';
        $path = sprintf('tenant-%s/project-%s/report-%s.%s', $report->tenant_id, $project->id, $report->id, $extension);
        $disk = Storage::disk(config('wolfgladius.report_disk'));
        if (!$disk->put($path, $bytes)) throw new RuntimeException('The generated report could not be saved.');

        $report->forceFill([
            'status' => 'ready',
            'file_path' => $path,
            'mime_type' => $report->format === 'pdf' ? 'application/pdf' : 'text/html; charset=UTF-8',
            'sha256' => $signed['sha256'],
            'signature' => $signed['signature'],
            'algorithm' => $signed['algorithm'],
            'signing_key_id' => $signed['signing_key_id'],
            'signed_at' => now(),
            'failure_reason' => null,
        ])->save();

        return $report->fresh(['creator']);
    }

    public function readBytes(Report $report): string
    {
        if (!$report->file_path) throw new RuntimeException('Report file is missing.');
        $bytes = Storage::disk(config('wolfgladius.report_disk'))->get($report->file_path);
        if (!is_string($bytes)) throw new RuntimeException('Report file could not be read.');
        return $bytes;
    }

    private function coverage($requirements, $tests, $links): array
    {
        $testById = $tests->keyBy('id');
        $states = [];
        $covered = $partial = $uncovered = 0;
        foreach ($requirements as $requirement) {
            $related = $links->where('requirement_id', $requirement->id)->where('status', '!=', 'rejected')->filter(function ($link) use ($testById) {
                $test = $testById->get($link->test_id);
                return $test && $test->status !== 'rejected';
            });
            $isCovered = $related->contains(function ($link) use ($testById) { return $link->status === 'approved' && $testById->get($link->test_id)?->status === 'approved'; });
            $state = $isCovered ? 'covered' : ($related->isNotEmpty() ? 'partial' : 'uncovered');
            $states[$requirement->id] = $state;
            if ($state === 'covered') $covered++; elseif ($state === 'partial') $partial++; else $uncovered++;
        }
        $total = $requirements->count();
        return ['total' => $total, 'covered' => $covered, 'partial' => $partial, 'uncovered' => $uncovered, 'pct' => $total ? round(($covered / $total) * 100, 1) : 0, 'states' => $states];
    }
}
