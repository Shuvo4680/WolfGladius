// Session state. The token lives in sessionStorage (cleared when the tab closes) — never in code or localStorage.
// Trade-off: any XSS could read it. All dynamic content is escaped via html.js; for stronger protection set
// AUTH_MODE:'cookie' (Laravel Sanctum SPA cookie, httpOnly) in config.js.
const TOKEN_KEY = 'wg_token';
const USER_KEY = 'wg_user';
const listeners = new Set();
let user = null;

export function getToken() { try { return sessionStorage.getItem(TOKEN_KEY); } catch { return null; } }
export function getUser() {
  if (user) return user;
  try { const raw = sessionStorage.getItem(USER_KEY); if (raw) user = JSON.parse(raw); } catch { user = null; }
  return user;
}
export function setSession(token, u) {
  user = u;
  try { if (token) sessionStorage.setItem(TOKEN_KEY, token); sessionStorage.setItem(USER_KEY, JSON.stringify(u)); } catch { /* storage blocked */ }
  listeners.forEach((fn) => fn(user));
}
export function clearSession() {
  user = null;
  try { sessionStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(USER_KEY); } catch { /* */ }
  listeners.forEach((fn) => fn(null));
}
export function isAuthed() { return !!getUser() && (!!getToken() || (window.WOLF_CONFIG?.AUTH_MODE === 'cookie')); }
export function onSession(fn) { listeners.add(fn); return () => listeners.delete(fn); }
