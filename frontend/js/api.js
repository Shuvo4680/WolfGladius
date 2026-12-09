// API client for the Laravel REST API. One place for auth headers, error mapping and the mock switch.
import { handle as mockHandle, MockError } from './mock/mockApi.js';
import { getToken, clearSession } from './store.js';

const cfg = () => window.WOLF_CONFIG || { API_BASE_URL: '', USE_MOCK: false };
export const isMock = () => !!cfg().USE_MOCK;

// API_BASE_URL is the complete API prefix, e.g. https://api.example.com/api.
// Endpoint paths are appended exactly once, avoiding missing/duplicated /api prefixes.
export function apiUrl(path, config = cfg()) {
  const rawBase = String(config.API_BASE_URL || '').trim();
  if (!rawBase) {
    throw new ApiError(0, 'The API server is not configured. Set WOLF_API_BASE_URL in Vercel, or start Laravel at http://127.0.0.1:8010.');
  }
  const base = rawBase.replace(/\/+$/, '');
  const endpoint = `/${String(path || '').replace(/^\/+/, '')}`;
  let parsed;
  try { parsed = new URL(base); } catch {
    throw new ApiError(0, 'The API server URL is invalid. Check WOLF_API_BASE_URL.');
  }
  const apiPath = parsed.pathname.replace(/\/+$/, '');
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.search || parsed.hash || !/\/api$/i.test(apiPath)) {
    throw new ApiError(0, 'The API server URL is invalid. Use an HTTP(S) URL ending in /api.');
  }
  return `${base}${endpoint}`;
}


/** Normalised error: status (0 = network), message, errors = {field: [messages]} (Laravel 422 shape). */
export class ApiError extends Error {
  constructor(status, message, errors = {}) { super(message); this.name = 'ApiError'; this.status = status; this.errors = errors || {}; }
  /** First message for a field or ''. */
  field(name) { const e = this.errors[name]; return Array.isArray(e) ? e[0] : e || ''; }
}

function qs(query) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== '') p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

function friendly(status, fallback) {
  if (status === 0) return 'Cannot reach the server. Check your connection and try again.';
  if (status === 401) return 'Your session has expired. Please sign in again.';
  if (status === 403) return 'You do not have permission to do that.';
  if (status === 404) return 'We could not find what you were looking for.';
  if (status === 429) return fallback || 'Too many requests. Please wait a moment and try again.';
  if (status >= 500) return 'The server had a problem. Please try again shortly.';
  return fallback || 'Something went wrong.';
}

let onUnauthorized = () => {};
export function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

export async function api(method, path, { body, query, blob = false, auth = true, timeoutMs = 20000 } = {}) {
  try {
    if (isMock()) return await mockHandle(method, path, { body, query, token: getToken() });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const mode = cfg().AUTH_MODE || 'bearer';
    const token = getToken();
    if (auth && mode === 'bearer' && token) headers.Authorization = `Bearer ${token}`;
    let res;
    try {
      res = await fetch(`${apiUrl(path)}${qs(query)}`, {
        method, headers, body: body !== undefined ? JSON.stringify(body) : undefined,
        credentials: mode === 'cookie' ? 'include' : 'same-origin', signal: ctrl.signal,
      });
    } finally { clearTimeout(timer); }
    if (res.ok) {
      if (blob) return await res.blob();
      if (res.status === 204) return null;
      return await res.json();
    }
    let data = {};
    try { data = await res.json(); } catch { /* non-JSON error body */ }
    throw new ApiError(res.status, data.message && res.status !== 500 ? data.message : friendly(res.status), data.errors);
  } catch (e) {
    let err = e;
    if (e instanceof MockError) err = new ApiError(e.status, e.status === 401 ? friendly(401) : e.message, e.errors);
    else if (!(e instanceof ApiError)) err = new ApiError(0, friendly(0));
    if (err.status === 401 && auth && path !== '/auth/login') { clearSession(); onUnauthorized(); }
    throw err;
  }
}

export const get = (p, o) => api('GET', p, o);
export const post = (p, body, o) => api('POST', p, { ...o, body });
export const put = (p, body, o) => api('PUT', p, { ...o, body });
export const patch = (p, body, o) => api('PATCH', p, { ...o, body });
export const del = (p, o) => api('DELETE', p, o);
