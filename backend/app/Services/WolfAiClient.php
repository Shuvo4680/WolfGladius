<?php

namespace App\Services;

use Illuminate\Http\Client\PendingRequest;
use Illuminate\Support\Facades\Http;

class WolfAiClient
{
    private function http(int $timeout = 60): PendingRequest
    {
        return Http::baseUrl((string) config('services.ai.url'))
            ->withHeaders(['X-Service-Token' => (string) config('services.ai.token')])
            ->acceptJson()
            ->timeout($timeout)
            ->retry(1, 200, throw: false);
    }

    public function generateTests(?array $requirements = null, ?string $srsText = null, bool $useLlm = true): array
    {
        $payload = array_filter([
            'requirements' => $requirements,
            'srs_text' => $srsText,
            'use_llm' => $useLlm,
        ], static fn ($value) => $value !== null);

        return $this->http(120)->post('/api/ai/generate-tests', $payload)->throw()->json();
    }

    public function match(array $requirements, array $testCases, float $threshold = 0.2): array
    {
        return $this->http()->post('/api/ai/match-requirements', [
            'requirements' => $requirements,
            'test_cases' => $testCases,
            'threshold' => $threshold,
        ])->throw()->json();
    }

    public function detectPii(string $sql): array
    {
        return $this->http()->post('/api/privacy/detect', ['sql' => $sql])->throw()->json();
    }

    public function maskSql(string $sql): array
    {
        return $this->http(120)->post('/api/privacy/mask', ['sql' => $sql])->throw()->json();
    }

    public function leakScan(string $sql, array $knownValues = []): array
    {
        return $this->http()->post('/api/privacy/leak-scan', [
            'sql' => $sql,
            'known_values' => $knownValues,
        ])->throw()->json();
    }

    public function analyzeRisk(string $repoPath, ?array $tests = null, ?int $sinceDays = null): array
    {
        $payload = array_filter([
            'repo_path' => $repoPath,
            'tests' => $tests,
            'since_days' => $sinceDays,
        ], static fn ($value) => $value !== null);

        return $this->http()->post('/api/risk/analyze', $payload)->throw()->json();
    }

    public function readiness(array $payload): array
    {
        return $this->http()->post('/api/ai/readiness-summary', $payload)->throw()->json();
    }

    public function validateUrl(string $url): array
    {
        return $this->http(10)->post('/api/security/validate-url', ['url' => $url])->throw()->json();
    }
}
