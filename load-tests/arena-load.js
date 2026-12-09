import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  vus: 2,
  duration: '15s',
  thresholds: {
    http_req_failed: ['rate<0.05'],
    http_req_duration: ['p(95)<1000'],
  },
};

export default function () {
  const response = http.get('http://127.0.0.1:8000/health');

  check(response, {
    'status is 200': (r) => r.status === 200,
  });

  sleep(1);
}
