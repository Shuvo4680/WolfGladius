// Pure domain helpers (no DOM) so they can be unit-tested in Node.

/** Risk level thresholds for a 0-100 score. Red/Yellow/Green per SRS usability target. */
export function riskLevel(score) {
  if (score === null || score === undefined || Number.isNaN(Number(score))) return 'unknown';
  const n = Number(score);
  if (n >= 70) return 'red';
  if (n >= 40) return 'yellow';
  return 'green';
}
export const RISK_LABEL = { red: 'High risk', yellow: 'Medium risk', green: 'Low risk', unknown: 'Not scored' };

/**
 * Requirement coverage state, derived from links + tests.
 *  covered   = >=1 APPROVED link to an APPROVED test
 *  partial   = no covered link, but >=1 link that is still awaiting review (suggested) to a non-rejected test
 *  uncovered = nothing usable (gap)
 */
export function coverageState(reqId, links, testsById) {
  const mine = links.filter((l) => l.requirementId === reqId && l.status !== 'rejected');
  const live = mine.filter((l) => testsById[l.testId] && testsById[l.testId].status !== 'rejected');
  if (live.some((l) => l.status === 'approved' && testsById[l.testId].status === 'approved')) return 'covered';
  if (live.length) return 'partial';
  return 'uncovered';
}

export function computeCoverage(requirements, tests, links) {
  const testsById = Object.fromEntries(tests.map((t) => [t.id, t]));
  const states = {};
  let covered = 0, partial = 0, uncovered = 0;
  for (const r of requirements) {
    const s = coverageState(r.id, links, testsById);
    states[r.id] = s;
    if (s === 'covered') covered++; else if (s === 'partial') partial++; else uncovered++;
  }
  const total = requirements.length;
  const pct = total ? Math.round((covered / total) * 1000) / 10 : 0;
  return { total, covered, partial, uncovered, pct, states };
}

/** Legion Score components in fixed order (FR15). */
export const SCORE_COMPONENTS = [
  { key: 'coverage', label: 'Coverage' },
  { key: 'passRate', label: 'Risk-adjusted pass rate' },
  { key: 'performance', label: 'Performance' },
  { key: 'dataSafety', label: 'Data safety' },
];

/** Which components are missing (null/undefined) for a score row. FR16: never hide them. */
export function missingComponents(components) {
  return SCORE_COMPONENTS.filter((c) => components?.[c.key] === null || components?.[c.key] === undefined).map((c) => c.key);
}

/** Display band for a 0-100 readiness score (higher is better). */
export function scoreBand(score) {
  if (score === null || score === undefined) return 'unknown';
  if (score >= 80) return 'green';
  if (score >= 60) return 'yellow';
  return 'red';
}

/** Weighted score over available components, renormalising weights. Returns {score, usedWeight, missing}. */
export function weightedScore(components, weights) {
  let sum = 0, used = 0;
  const missing = [];
  for (const c of SCORE_COMPONENTS) {
    const v = components?.[c.key];
    if (v === null || v === undefined) { missing.push(c.key); continue; }
    const w = Number(weights?.[c.key] ?? 0);
    sum += v * w; used += w;
  }
  return { score: used > 0 ? Math.round((sum / used) * 10) / 10 : null, usedWeight: used, missing };
}

/** Guard against CSV/Excel formula injection when exporting user-controlled text. */
export function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export function toCsv(rows, headers) {
  return [headers.map(csvCell).join(','), ...rows.map((r) => headers.map((h) => csvCell(r[h])).join(','))].join('\r\n');
}

export function similarityLabel(s) {
  if (s >= 0.8) return 'Strong';
  if (s >= 0.6) return 'Moderate';
  return 'Weak';
}

/** Parse "SHA-256 hex" comparison result for report verification. */
export function compareHash(expected, actual) {
  if (!expected || !actual) return 'unknown';
  return String(expected).toLowerCase() === String(actual).toLowerCase() ? 'match' : 'mismatch';
}
export async function sha256Hex(buffer) {
  const d = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}
export function timeAgo(iso, now = Date.now()) {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '—';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
export const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
