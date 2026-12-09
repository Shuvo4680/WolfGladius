import http from 'k6/http';
import { check } from 'k6';

export const options = {
  vus: 1,
  iterations: 1,
  thresholds: {
    http_req_failed: ['rate<0.05'],
    http_req_duration: ['p(95)<30000'],
  },
};

export default function () {
  const response = http.post(
    'http://127.0.0.1:8000/api/arena/runner/execute',
    null,
    {
      headers: {
        'X-API-Key': __ENV.GATEWAY_API_KEY,
      },
      timeout: '35s',
    }
  );

  let results = [];

  if (response.status === 200) {
    try {
      results = response.json('execution.results') || [];
    } catch (_) {
      results = [];
    }
  }

  check(response, {
    'HTTP status is 200': (r) => r.status === 200,
    'exactly 3 Playwright tests returned': () => results.length === 3,
    'all Playwright tests passed': () =>
      results.length === 3 && results.every((r) => r.status === 'passed'),
  });
}
