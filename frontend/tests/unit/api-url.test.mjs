import test from 'node:test';
import assert from 'node:assert/strict';
import { apiUrl, ApiError } from '../../js/api.js';

test('API URL appends auth routes to the complete Laravel /api base', () => {
  assert.equal(apiUrl('/auth/register', { API_BASE_URL: 'https://api.example.test/api/' }), 'https://api.example.test/api/auth/register');
  assert.equal(apiUrl('auth/login', { API_BASE_URL: 'http://127.0.0.1:8010/api' }), 'http://127.0.0.1:8010/api/auth/login');
});

test('API URL refuses empty or malformed production configuration', () => {
  assert.throws(() => apiUrl('/auth/register', { API_BASE_URL: '' }), (e) => e instanceof ApiError && e.status === 0 && /not configured/.test(e.message));
  assert.throws(() => apiUrl('/auth/register', { API_BASE_URL: 'https://api.example.test/api?x=1' }), (e) => e instanceof ApiError && e.status === 0);
  assert.throws(() => apiUrl('/auth/register', { API_BASE_URL: 'https://api.example.test' }), (e) => e instanceof ApiError && e.status === 0);
});
