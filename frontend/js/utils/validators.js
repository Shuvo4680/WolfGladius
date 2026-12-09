// Client-side validation helpers. Server remains the source of truth; these give instant feedback.
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateEmail(v) {
  const s = String(v ?? '').trim();
  if (!s) return 'Email is required.';
  if (s.length > 254 || !EMAIL_RE.test(s)) return 'Enter a valid email address.';
  return '';
}
export function validatePassword(v) {
  const s = String(v ?? '');
  if (!s) return 'Password is required.';
  if (s.length < 8) return 'Use at least 8 characters.';
  if (!/[a-z]/.test(s) || !/[A-Z]/.test(s) || !/\d/.test(s)) return 'Include upper-case, lower-case and a number.';
  return '';
}
export function validateRequired(label, v, { min = 1, max = 255 } = {}) {
  const s = String(v ?? '').trim();
  if (!s) return `${label} is required.`;
  if (s.length < min) return `${label} must be at least ${min} characters.`;
  if (s.length > max) return `${label} must be at most ${max} characters.`;
  return '';
}
export function validateMatch(a, b, msg = 'Values do not match.') { return a === b ? '' : msg; }

/** weights: object of numbers. Must be >=0 each and total exactly 100. */
export function validateWeights(weights) {
  const vals = Object.values(weights);
  if (vals.some((n) => !Number.isFinite(n) || n < 0 || n > 100)) return 'Each weight must be a number from 0 to 100.';
  const total = vals.reduce((a, b) => a + b, 0);
  return Math.round(total) === 100 ? '' : `Weights must add up to 100 (currently ${Math.round(total)}).`;
}

/** Run a map of {field: errorString}; returns {ok, errors} with empty messages removed. */
export function collect(checks) {
  const errors = {};
  for (const [k, msg] of Object.entries(checks)) if (msg) errors[k] = msg;
  return { ok: Object.keys(errors).length === 0, errors };
}
