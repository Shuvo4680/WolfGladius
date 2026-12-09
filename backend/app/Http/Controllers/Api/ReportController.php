<?php

namespace App\Http\Controllers\Api;

use App\Models\Report;
use App\Services\AuditLogger;
use App\Services\QualityReportBuilder;
use App\Services\ReportSigner;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use Throwable;

class ReportController extends ApiController
{
    public function index(Request $request, string $projectId): JsonResponse
    {
        $project = $this->project($request, $projectId);
        return response()->json($project->reports()->with('creator')->latest()->get()->map(fn (Report $report) => $report->toApiArray()));
    }

    public function store(Request $request, string $projectId, QualityReportBuilder $builder, ReportSigner $signer, AuditLogger $audit): JsonResponse
    {
        $this->requireWriter($request->user());
        $project = $this->project($request, $projectId);
        $data = $request->validate(['name' => ['required', 'string', 'min:3', 'max:100'], 'format' => ['required', 'in:html,pdf']]);
        $report = Report::create(['tenant_id' => $request->user()->tenant_id, 'project_id' => $project->id, 'created_by' => $request->user()->id, 'name' => trim($data['name']), 'format' => $data['format'], 'status' => 'generating']);
        try {
            $report = $builder->build($report, $project, $signer);
            $audit->record($request, $request->user(), 'report.generated', $report->name, $report, null, ['format' => $report->format, 'sha256' => $report->sha256, 'algorithm' => $report->algorithm], 'Report generated and digitally signed');
        } catch (Throwable $exception) {
            report($exception);
            $report->forceFill(['status' => 'failed', 'failure_reason' => 'Report generation failed. Check server logs.'])->save();
            $audit->record($request, $request->user(), 'report.failed', $report->name, $report, null, ['format' => $report->format], 'Report generation or signing failed');
        }
        return response()->json($report->fresh(['creator'])->toApiArray(), $report->status === 'failed' ? 500 : 201);
    }

    public function verify(Request $request, string $id, QualityReportBuilder $builder, ReportSigner $signer): JsonResponse
    {
        $report = $this->ownedReport($request, $id);
        if ($report->status !== 'ready') return response()->json(['status' => 'unsigned', 'message' => $report->status === 'failed' ? 'The report generation failed and it has not been signed.' : 'The report is still being generated and signed.']);
        try {
            $bytes = $builder->readBytes($report);
            $valid = $signer->verify($bytes, $report->sha256, $report->signature, $report->signing_key_id);
            $currentHash = hash('sha256', $bytes);
            return response()->json([
                'status' => $valid ? 'valid' : 'tampered',
                'sha256' => $report->sha256,
                'currentSha256' => $currentHash,
                'algorithm' => $report->algorithm,
                'signedAt' => $report->signed_at?->toISOString(),
                'message' => $valid ? 'Stored file matches its SHA-256 digest and ECDSA signature.' : 'Signature verification failed. Do not trust this report.',
            ]);
        } catch (Throwable) {
            return response()->json(['status' => 'tampered', 'sha256' => $report->sha256, 'algorithm' => $report->algorithm, 'signedAt' => $report->signed_at?->toISOString(), 'message' => 'The report file is missing or could not be verified.'], 200);
        }
    }

    public function download(Request $request, string $id, QualityReportBuilder $builder)
    {
        $report = $this->ownedReport($request, $id);
        abort_unless($report->status === 'ready', 409, 'The report is not ready yet.');
        $bytes = $builder->readBytes($report);
        $filename = preg_replace('/[^A-Za-z0-9._-]+/', '_', $report->name).'.'.$report->format;
        return response($bytes, 200, [
            'Content-Type' => $report->mime_type ?: 'application/octet-stream',
            'Content-Length' => (string) strlen($bytes),
            'Content-Disposition' => 'attachment; filename="'.$filename.'"',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    private function ownedReport(Request $request, string $id): Report
    {
        return Report::query()->where('tenant_id', $request->user()->tenant_id)->findOrFail($id);
    }
}
