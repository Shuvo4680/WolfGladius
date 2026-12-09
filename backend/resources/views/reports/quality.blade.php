<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><title>{{ $report->name }}</title>
<style>
body{font-family:DejaVu Sans,Arial,sans-serif;color:#172033;font-size:11px;line-height:1.5;margin:28px}h1{font-size:24px;margin:0 0 5px}h2{font-size:15px;margin-top:24px;border-bottom:1px solid #d8dee9;padding-bottom:6px}.muted{color:#687386}.meta{margin:16px 0;padding:12px;background:#f4f6fa;border-radius:6px}.stats{width:100%;border-collapse:collapse;margin-top:12px}.stats td{border:1px solid #d8dee9;padding:8px}.stats th{background:#f4f6fa;text-align:left;padding:8px;border:1px solid #d8dee9}table{width:100%;border-collapse:collapse}th,td{padding:7px;border:1px solid #d8dee9;text-align:left;vertical-align:top}th{background:#f4f6fa}.footer{margin-top:30px;border-top:1px solid #d8dee9;padding-top:8px;color:#687386;font-size:9px}
</style>
</head>
<body>
<h1>WolfGladius Quality Report</h1>
<div class="muted">{{ $report->name }}</div>
<div class="meta"><strong>Workspace:</strong> {{ $tenant->name }}<br><strong>Project:</strong> {{ $project->name }}<br><strong>Generated:</strong> {{ $generatedAt }}<br><strong>Prepared by:</strong> {{ $report->creator?->name ?? 'Unknown' }}</div>
<h2>Executive metrics</h2>
<table class="stats"><tr><th>Requirements</th><th>Test cases</th><th>Covered</th><th>Partial</th><th>Uncovered</th><th>Coverage</th></tr><tr><td>{{ $coverage['total'] }}</td><td>{{ $tests->count() }}</td><td>{{ $coverage['covered'] }}</td><td>{{ $coverage['partial'] }}</td><td>{{ $coverage['uncovered'] }}</td><td>{{ $coverage['pct'] }}%</td></tr></table>
<h2>Requirements Traceability</h2>
<table><thead><tr><th>Code</th><th>Requirement</th><th>Type</th><th>Module</th><th>Priority</th><th>Coverage state</th></tr></thead><tbody>
@forelse($requirements as $requirement)<tr><td>{{ $requirement->code }}</td><td>{{ $requirement->title }}</td><td>{{ $requirement->type }}</td><td>{{ $requirement->module }}</td><td>{{ $requirement->priority }}</td><td>{{ ucfirst($coverage['states'][$requirement->id] ?? 'uncovered') }}</td></tr>@empty<tr><td colspan="6">No requirements recorded.</td></tr>@endforelse
</tbody></table>
<h2>Test Case Summary</h2>
<table><thead><tr><th>Code</th><th>Test case</th><th>Origin</th><th>Review status</th><th>Last execution</th></tr></thead><tbody>
@forelse($tests as $test)<tr><td>{{ $test->code }}</td><td>{{ $test->title }}</td><td>{{ ucfirst($test->origin) }}</td><td>{{ ucfirst($test->status) }}</td><td>{{ $test->last_result ? strtoupper($test->last_result) : 'Not executed' }}</td></tr>@empty<tr><td colspan="5">No test cases recorded.</td></tr>@endforelse
</tbody></table>
<h2>Recent Executions</h2>
<table><thead><tr><th>Test</th><th>Result</th><th>Duration (ms)</th><th>Runner</th><th>Executed</th></tr></thead><tbody>
@forelse($executions as $execution)<tr><td>{{ $execution->testCase?->code ?? 'Deleted test' }}</td><td>{{ strtoupper($execution->result) }}</td><td>{{ $execution->duration_ms ?? '—' }}</td><td>{{ $execution->runner }}</td><td>{{ $execution->created_at?->toIso8601String() }}</td></tr>@empty<tr><td colspan="5">No executions recorded.</td></tr>@endforelse
</tbody></table>
<div class="footer">This report is digitally signed by WolfGladius. Verify the signature using the report verification endpoint before relying on this document.</div>
</body></html>
