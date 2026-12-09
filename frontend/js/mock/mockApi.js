// ─────────────────────────────────────────────────────────────────────────────
// MOCK API — a stand-in for the Laravel REST API so the UI can be built/verified
// without the backend. It is NOT part of the product and must be disabled in
// production (config.js -> USE_MOCK:false). It mimics Laravel conventions:
//   • 401 unauthenticated, 403 forbidden, 404 not found, 422 {message, errors:{field:[..]}}, 429 throttled
//   • tenant isolation (FR2) and Admin/QA/Viewer enforcement (FR1)
// AI behaviours (test generation, similarity, risk, summaries) are canned demo data:
// the real ones belong to the AI/Runner services owned by other team members.
// ─────────────────────────────────────────────────────────────────────────────
import { computeCoverage, weightedScore, riskLevel, sha256Hex } from '../utils/domain.js';

const KEY = 'wg_mock_db_v1';
const LATENCY = 120;
export class MockError extends Error {
  constructor(status, message, errors) { super(message); this.status = status; this.errors = errors; }
}
const iso = (minAgo) => new Date(Date.now() - minAgo * 60000).toISOString();
const uid = (p) => `${p}_${Math.random().toString(36).slice(2, 9)}`;
const clone = (o) => JSON.parse(JSON.stringify(o));
const enc = (s) => new TextEncoder().encode(s);

const DEFAULT_WEIGHTS = { coverage: 35, passRate: 30, performance: 20, dataSafety: 15 };

function seed() {
  const db = {
    tenants: [{ id: 't1', name: 'Dhaka Soft Ltd', weights: { ...DEFAULT_WEIGHTS } }, { id: 't2', name: 'Padma Systems', weights: { ...DEFAULT_WEIGHTS } }],
    users: [
      { id: 'u1', tenantId: 't1', name: 'Mehedi Admin', email: 'admin@demo.test', password: 'Demo@1234', role: 'Admin' },
      { id: 'u2', tenantId: 't1', name: 'Imran QA', email: 'qa@demo.test', password: 'Demo@1234', role: 'QA' },
      { id: 'u3', tenantId: 't1', name: 'Shuvo Viewer', email: 'viewer@demo.test', password: 'Demo@1234', role: 'Viewer' },
      { id: 'u4', tenantId: 't2', name: 'Other Tenant Admin', email: 'other@demo.test', password: 'Demo@1234', role: 'Admin' },
    ],
    projects: [
      { id: 'p1', tenantId: 't1', name: 'Online Banking Portal', description: 'Retail internet banking: auth, transfers, statements and notifications.', status: 'active', createdAt: iso(60 * 24 * 20) },
      { id: 'p2', tenantId: 't1', name: 'E-Commerce Checkout', description: 'Cart, payment and order confirmation flow.', status: 'active', createdAt: iso(60 * 24 * 9) },
      { id: 'p3', tenantId: 't2', name: 'Padma Internal HR (other tenant)', description: 'Must never be visible to Dhaka Soft users.', status: 'active', createdAt: iso(60 * 24 * 3) },
    ],
    requirements: [], tests: [], links: [], executions: [], reports: [], reportFiles: {}, audit: [], risk: {}, readiness: {}, failedLogins: {},
  };
  const R = (n, type, module, priority, title) => ({ id: `r${n}`, projectId: 'p1', code: `REQ-${String(n).padStart(3, '0')}`, type, module, priority, title, text: title, source: n % 3 === 0 ? 'srs' : 'manual', createdAt: iso(60 * 24 * 18) });
  db.requirements = [
    R(1, 'FR', 'Auth', 'High', 'Users can register and log in with email and password.'),
    R(2, 'FR', 'Auth', 'High', 'The account is locked after 5 consecutive failed login attempts.'),
    R(3, 'FR', 'Payments', 'High', 'Users can transfer funds between their own accounts.'),
    R(4, 'FR', 'Payments', 'High', 'External bank transfers require a valid one-time password (OTP).'),
    R(5, 'FR', 'Accounts', 'Medium', 'Users can view an account statement for the last 12 months.'),
    R(6, 'FR', 'Accounts', 'Low', 'Users can download a statement as PDF.'),
    R(7, 'FR', 'Notifications', 'Medium', 'An email notification is sent for every debit transaction.'),
    R(8, 'FR', 'Reporting', 'Medium', 'Admins can export a monthly transaction report.'),
    R(9, 'NFR', 'Performance', 'High', 'Normal pages load within 2 seconds for 50 concurrent users.'),
    R(10, 'NFR', 'Security', 'High', 'All traffic uses HTTPS and passwords are stored hashed.'),
    R(11, 'NFR', 'Performance', 'High', 'The transfer API p95 latency stays below 800 ms at 100 users.'),
    R(12, 'FR', 'Localization', 'Low', 'The UI supports Bangla and English.'),
  ];
  const T = (n, title, origin, status, module, expected, last) => ({ id: `t${n}`, projectId: 'p1', code: `TC-${String(n).padStart(3, '0')}`, title, origin, status, module, steps: ['Open the application', 'Perform the action described in the title', 'Observe the result'], expected, lastResult: last, createdAt: iso(60 * 24 * 10), reviewedBy: status === 'pending' ? null : 'Imran QA', rejectReason: status === 'rejected' ? 'Duplicate of TC-001.' : null });
  db.tests = [
    T(1, 'Valid login succeeds', 'manual', 'approved', 'Auth', 'User lands on the dashboard.', 'pass'),
    T(2, 'Login with wrong password shows an error', 'ai', 'approved', 'Auth', 'Generic error is shown; no session created.', 'pass'),
    T(3, 'Account locks after 5 failed attempts', 'ai', 'approved', 'Auth', 'Account is locked and user is informed.', 'fail'),
    T(4, 'Transfer between own accounts updates both balances', 'manual', 'approved', 'Payments', 'Balances reflect the transfer.', 'pass'),
    T(5, 'Transfer larger than balance is rejected', 'ai', 'pending', 'Payments', 'Error: insufficient funds.', null),
    T(6, 'External transfer requires a valid OTP', 'ai', 'pending', 'Payments', 'Transfer is blocked without a valid OTP.', null),
    T(7, 'Statement shows the last 12 months', 'ai', 'approved', 'Accounts', 'Only 12 months of entries are listed.', 'pass'),
    T(8, 'Statement PDF downloads successfully', 'ai', 'pending', 'Accounts', 'A valid PDF file is downloaded.', null),
    T(9, 'Debit transaction triggers an email notification', 'ai', 'approved', 'Notifications', 'One email is queued per debit.', 'pass'),
    T(10, 'Monthly report export is available to Admin only', 'manual', 'approved', 'Reporting', 'Non-admins receive 403.', 'pass'),
    T(11, 'Registration validates email format', 'ai', 'pending', 'Auth', 'Invalid email shows a validation error.', null),
    T(12, 'Login succeeds with valid credentials (duplicate)', 'ai', 'rejected', 'Auth', 'User lands on the dashboard.', null),
    T(13, 'Home page loads in under 2 seconds', 'ai', 'pending', 'Performance', 'Load time < 2 s.', null),
    T(14, 'HTTP requests redirect to HTTPS', 'manual', 'approved', 'Security', '301 to the HTTPS URL.', 'pass'),
  ];
  const L = (n, r, t, s, st) => ({ id: `l${n}`, projectId: 'p1', requirementId: `r${r}`, testId: `t${t}`, similarity: s, status: st, origin: 'embedding' });
  db.links = [
    L(1, 1, 1, 0.91, 'approved'), L(2, 1, 2, 0.78, 'approved'), L(3, 1, 11, 0.66, 'suggested'), L(4, 1, 12, 0.97, 'rejected'),
    L(5, 2, 3, 0.94, 'approved'), L(6, 3, 4, 0.93, 'approved'), L(7, 3, 5, 0.71, 'suggested'), L(8, 4, 6, 0.88, 'suggested'),
    L(9, 5, 7, 0.90, 'approved'), L(10, 6, 8, 0.86, 'suggested'), L(11, 7, 9, 0.92, 'approved'), L(12, 8, 10, 0.89, 'approved'),
    L(13, 9, 13, 0.64, 'suggested'), L(14, 10, 14, 0.83, 'approved'),
  ];
  db.risk.p1 = [
    { module: 'Payments', score: 82, commits30d: 41, churn: 1280, bugFixRatio: 0.38, authors: 5, scoredAt: iso(300) },
    { module: 'Auth', score: 63, commits30d: 22, churn: 640, bugFixRatio: 0.27, authors: 3, scoredAt: iso(300) },
    { module: 'Reporting', score: 48, commits30d: 12, churn: 410, bugFixRatio: 0.18, authors: 2, scoredAt: iso(300) },
    { module: 'Accounts', score: 35, commits30d: 9, churn: 260, bugFixRatio: 0.11, authors: 2, scoredAt: iso(300) },
    { module: 'Notifications', score: 22, commits30d: 4, churn: 90, bugFixRatio: 0.05, authors: 1, scoredAt: iso(300) },
    { module: 'Localization', score: null, commits30d: null, churn: null, bugFixRatio: null, authors: null, scoredAt: null },
  ];
  const ex = [[3, 'fail', 1840], [4, 'pass', 920], [2, 'pass', 640], [1, 'pass', 590], [10, 'pass', 770], [7, 'pass', 1210], [9, 'pass', 1020], [14, 'pass', 310]];
  db.executions = ex.map(([t, result, ms], i) => ({ id: `e${i + 1}`, projectId: 'p1', testId: `t${t}`, order: i + 1, result, durationMs: ms, at: iso(120 - i * 3), runner: 'playwright' }));
  const comp = (c, p, perf, d) => ({ coverage: c, passRate: p, performance: perf, dataSafety: d });
  db.readiness.p1 = {
    r1: comp(100, 92, null, 100), r2: comp(100, 40, null, 100), r3: comp(100, 88, 71, 100), r4: comp(40, null, null, 100),
    r5: comp(100, 95, null, 100), r6: comp(40, null, null, 100), r7: comp(100, 90, null, null), r8: comp(100, 96, null, 100),
    r9: comp(40, null, null, null), r10: comp(100, 100, null, 100), r11: comp(0, null, null, null), r12: comp(0, null, null, null),
  };
  db.readinessSummary = {
    p1: { text: 'Release readiness is moderate. Coverage reaches 58% of requirements and two requirements (REQ-011, REQ-012) have no tests at all. The Payments module carries the highest risk and the account-lock test (TC-003) is failing, which blocks REQ-002. Performance and some data-safety evidence is missing for most requirements, so the score is based on partial information. A human reviewer should confirm before any release decision.', generatedAt: iso(90), model: 'LLM summary (demo data)', reviewed: false },
  };
  const a = (min, user, action, entity, details, ip = '10.0.0.5') => ({ id: uid('a'), tenantId: 't1', at: iso(min), user, action, entity, details, ip });
  db.audit = [
    a(2000, 'Mehedi Admin', 'project.created', 'Online Banking Portal', 'Project created'),
    a(1800, 'Imran QA', 'srs.uploaded', 'Online Banking Portal', 'SRS text uploaded (12 requirements)'),
    a(1790, 'Imran QA', 'tests.generated', 'Online Banking Portal', '13 AI test drafts generated (pending approval)'),
    a(600, 'Imran QA', 'test.approved', 'TC-002', 'Approved AI-generated test'),
    a(590, 'Imran QA', 'test.rejected', 'TC-012', 'Rejected: Duplicate of TC-001.'),
    a(240, 'Mehedi Admin', 'user.role_changed', 'Shuvo Viewer', 'Role set to Viewer'),
    a(30, 'Imran QA', 'link.approved', 'REQ-001 ↔ TC-002', 'Similarity 0.78'),
  ];
  return db;
}

let db = null;
let seeding = null;
async function ensure() {
  if (db) return;
  if (seeding) return seeding;
  seeding = (async () => {
    let loaded = null;
    try { loaded = JSON.parse(localStorage.getItem(KEY)); } catch { /* ignore */ }
    if (loaded && loaded.tenants) { db = loaded; return; }
    db = seed();
    await seedReports();
    persist();
  })();
  await seeding;
}
function persist() { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* quota */ } }
export function resetMock() { try { localStorage.removeItem(KEY); } catch { /* */ } db = null; seeding = null; }

function reportHtml(project, title, tenantName, snapshot) {
  const e = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${e(title)}</title></head><body style="font-family:Arial,sans-serif;max-width:760px;margin:2rem auto">
<h1>${e(title)}</h1><p>Tenant: ${e(tenantName)} · Project: ${e(project.name)} · Generated: ${e(snapshot.at)}</p>
<h2>Coverage</h2><p>${e(snapshot.coverage.pct)}% (${e(snapshot.coverage.covered)} of ${e(snapshot.coverage.total)} requirements covered; ${e(snapshot.coverage.uncovered)} uncovered)</p>
<h2>Highest-risk modules</h2><ul>${snapshot.risks.map((r) => `<li>${e(r.module)}: ${e(r.score ?? 'not scored')}</li>`).join('')}</ul>
<h2>Overall readiness score</h2><p>${e(snapshot.overall ?? 'not available')}</p>
<p><em>Demo report generated by the mock API. Real reports are generated and digitally signed by the Laravel backend.</em></p></body></html>`;
}
async function seedReports() {
  const p = db.projects[0];
  const cov = computeCoverage(db.requirements, db.tests, db.links);
  const snap = { at: iso(500), coverage: cov, risks: db.risk.p1.slice(0, 3), overall: 62.4 };
  const good = reportHtml(p, 'Sprint 12 Quality Report', 'Dhaka Soft Ltd', snap);
  const goodHash = await sha256Hex(enc(good));
  db.reportFiles.rp1 = good;
  const bad = reportHtml(p, 'Release 1.0 Readiness Report', 'Dhaka Soft Ltd', snap);
  const badHash = await sha256Hex(enc(bad));
  db.reportFiles.rp2 = bad + '<!-- modified after signing (seeded demo of a tamper failure) -->';
  db.reports = [
    { id: 'rp1', projectId: 'p1', tenantId: 't1', name: 'Sprint 12 Quality Report', format: 'html', status: 'ready', createdAt: iso(500), createdBy: 'Imran QA', sha256: goodHash, algorithm: 'ECDSA P-256 / SHA-256', signedAt: iso(499) },
    { id: 'rp2', projectId: 'p1', tenantId: 't1', name: 'Release 1.0 Readiness Report', format: 'html', status: 'ready', createdAt: iso(4000), createdBy: 'Mehedi Admin', sha256: badHash, algorithm: 'ECDSA P-256 / SHA-256', signedAt: iso(3999) },
  ];
}

// ── helpers ─────────────────────────────────────────────────────────────────
function authUser(token) {
  if (!token || !String(token).startsWith('mock.')) throw new MockError(401, 'Unauthenticated.');
  const u = db.users.find((x) => x.id === token.split('.')[1]);
  if (!u) throw new MockError(401, 'Unauthenticated.');
  return u;
}
const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, tenant: { id: u.tenantId, name: db.tenants.find((t) => t.id === u.tenantId).name } });
const need = (u, roles) => { if (!roles.includes(u.role)) throw new MockError(403, 'This action is not allowed for your role.'); };
const project = (u, id) => { const p = db.projects.find((x) => x.id === id && x.tenantId === u.tenantId); if (!p) throw new MockError(404, 'Project not found.'); return p; };
const log = (u, action, entity, details) => { db.audit.unshift({ id: uid('a'), tenantId: u.tenantId, at: new Date().toISOString(), user: u.name, action, entity, details, ip: '127.0.0.1' }); };
const required = (obj, fields) => {
  const errors = {};
  for (const f of fields) if (!String(obj?.[f] ?? '').trim()) errors[f] = [`The ${f} field is required.`];
  if (Object.keys(errors).length) throw new MockError(422, 'The given data was invalid.', errors);
};
const reqOwn = (u, id) => { const r = db.requirements.find((x) => x.id === id); if (!r) throw new MockError(404, 'Requirement not found.'); project(u, r.projectId); return r; };
const testOwn = (u, id) => { const t = db.tests.find((x) => x.id === id); if (!t) throw new MockError(404, 'Test not found.'); project(u, t.projectId); return t; };

function parseSrs(text, projectId, startN) {
  // Demo parser only: lines like "FR1: ...", "NFR2 - ...", "1. ..." become requirements.
  const out = [];
  let n = startN;
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.trim().match(/^(?:(N?FR)\s*\d*\s*[:.)-]\s*|\d+[.)]\s+)(.{8,})$/i);
    if (!m) continue;
    n++;
    const type = (m[1] || 'FR').toUpperCase();
    out.push({ id: uid('r'), projectId, code: `REQ-${String(n).padStart(3, '0')}`, type, module: 'General', priority: 'Medium', title: m[2].trim().slice(0, 200), text: m[2].trim(), source: 'srs', createdAt: new Date().toISOString() });
  }
  return out;
}

// ── route table ─────────────────────────────────────────────────────────────
const routes = [];
const add = (method, pattern, handler) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:[a-z]+/gi, '([^/]+)') + '$'), handler });

add('POST', '/auth/login', async ({ body }) => {
  required(body, ['email', 'password']);
  const key = String(body.email).toLowerCase();
  if ((db.failedLogins[key] || 0) >= 5) throw new MockError(429, 'Too many login attempts. Please try again in a few minutes.');
  const u = db.users.find((x) => x.email.toLowerCase() === key && x.password === body.password);
  if (!u) { db.failedLogins[key] = (db.failedLogins[key] || 0) + 1; persist(); throw new MockError(422, 'These credentials do not match our records.', { email: ['These credentials do not match our records.'] }); }
  db.failedLogins[key] = 0; persist();
  return { token: `mock.${u.id}.${Math.random().toString(36).slice(2)}`, user: publicUser(u) };
});
add('POST', '/auth/register', async ({ body }) => {
  required(body, ['name', 'organization', 'email', 'password']);
  if (db.users.some((x) => x.email.toLowerCase() === String(body.email).toLowerCase())) throw new MockError(422, 'The given data was invalid.', { email: ['The email has already been taken.'] });
  const t = { id: uid('t'), name: body.organization.trim(), weights: { ...DEFAULT_WEIGHTS } };
  const u = { id: uid('u'), tenantId: t.id, name: body.name.trim(), email: body.email.trim(), password: body.password, role: 'Admin' };
  db.tenants.push(t); db.users.push(u); persist();
  return { token: `mock.${u.id}.${Math.random().toString(36).slice(2)}`, user: publicUser(u) };
});
add('POST', '/auth/oauth/exchange', async ({ body }) => {
  // Demo stand-in for Socialite's one-time code exchange. Only the literal code "demo-code" works.
  if (body?.code !== 'demo-code') throw new MockError(422, 'The given data was invalid.', { code: ['Invalid or expired code.'] });
  const u = db.users.find((x) => x.email === 'qa@demo.test');
  return { token: `mock.${u.id}.${Math.random().toString(36).slice(2)}`, user: publicUser(u) };
});
add('POST', '/auth/logout', async () => ({ ok: true }));
add('GET', '/auth/me', async ({ user }) => publicUser(user));

add('GET', '/dashboard', async ({ user }) => {
  const projects = db.projects.filter((p) => p.tenantId === user.tenantId);
  const ids = new Set(projects.map((p) => p.id));
  const reqs = db.requirements.filter((r) => ids.has(r.projectId));
  const tests = db.tests.filter((t) => ids.has(t.projectId));
  const links = db.links.filter((l) => ids.has(l.projectId));
  const cov = computeCoverage(reqs, tests, links);
  const hot = projects.flatMap((p) => (db.risk[p.id] || []).filter((m) => m.score !== null).map((m) => ({ project: p.name, projectId: p.id, ...m }))).sort((a, b) => b.score - a.score).slice(0, 4);
  return {
    projects: projects.length, requirements: reqs.length, tests: tests.length,
    pendingTests: tests.filter((t) => t.status === 'pending').length,
    pendingLinks: links.filter((l) => l.status === 'suggested').length,
    coveragePct: cov.pct, uncovered: cov.uncovered, hotModules: hot,
    recent: db.audit.filter((x) => x.tenantId === user.tenantId).slice(0, 5),
  };
});

add('GET', '/projects', async ({ user, query }) => {
  let list = db.projects.filter((p) => p.tenantId === user.tenantId);
  if (query.q) list = list.filter((p) => (p.name + p.description).toLowerCase().includes(query.q.toLowerCase()));
  if (query.status && query.status !== 'all') list = list.filter((p) => p.status === query.status);
  return list.map((p) => {
    const reqs = db.requirements.filter((r) => r.projectId === p.id);
    const tests = db.tests.filter((t) => t.projectId === p.id);
    const cov = computeCoverage(reqs, tests, db.links.filter((l) => l.projectId === p.id));
    return { ...p, requirementCount: reqs.length, testCount: tests.length, pendingTests: tests.filter((t) => t.status === 'pending').length, coveragePct: cov.pct };
  });
});
add('POST', '/projects', async ({ user, body }) => {
  need(user, ['Admin', 'QA']); required(body, ['name']);
  const p = { id: uid('p'), tenantId: user.tenantId, name: body.name.trim(), description: (body.description || '').trim(), status: 'active', createdAt: new Date().toISOString() };
  db.projects.unshift(p); log(user, 'project.created', p.name, 'Project created'); persist(); return p;
});
add('GET', '/projects/:id', async ({ user, params }) => clone(project(user, params[0])));
add('PUT', '/projects/:id', async ({ user, params, body }) => {
  need(user, ['Admin', 'QA']); const p = project(user, params[0]); required(body, ['name']);
  p.name = body.name.trim(); p.description = (body.description || '').trim(); if (body.status) p.status = body.status;
  log(user, 'project.updated', p.name, 'Project updated'); persist(); return clone(p);
});
add('DELETE', '/projects/:id', async ({ user, params }) => {
  need(user, ['Admin']); const p = project(user, params[0]);
  db.projects = db.projects.filter((x) => x.id !== p.id);
  db.requirements = db.requirements.filter((x) => x.projectId !== p.id); db.tests = db.tests.filter((x) => x.projectId !== p.id); db.links = db.links.filter((x) => x.projectId !== p.id);
  log(user, 'project.deleted', p.name, 'Project deleted'); persist(); return { ok: true };
});

add('GET', '/projects/:id/requirements', async ({ user, params }) => { project(user, params[0]); return clone(db.requirements.filter((r) => r.projectId === params[0])); });
add('POST', '/projects/:id/requirements', async ({ user, params, body }) => {
  need(user, ['Admin', 'QA']); const p = project(user, params[0]); required(body, ['title']);
  const n = db.requirements.filter((r) => r.projectId === p.id).length + 1;
  const r = { id: uid('r'), projectId: p.id, code: `REQ-${String(n).padStart(3, '0')}`, type: body.type || 'FR', module: (body.module || 'General').trim(), priority: body.priority || 'Medium', title: body.title.trim(), text: (body.text || body.title).trim(), source: 'manual', createdAt: new Date().toISOString() };
  db.requirements.push(r); log(user, 'requirement.created', r.code, r.title); persist(); return r;
});
add('POST', '/projects/:id/requirements/upload', async ({ user, params, body }) => {
  need(user, ['Admin', 'QA']); const p = project(user, params[0]); required(body, ['text']);
  if (String(body.text).length > 200000) throw new MockError(422, 'The given data was invalid.', { text: ['The SRS text is too large (max 200,000 characters).'] });
  const found = parseSrs(body.text, p.id, db.requirements.filter((r) => r.projectId === p.id).length);
  if (!found.length) throw new MockError(422, 'No requirements could be detected.', { text: ['No requirement lines found. Use lines like "FR1: The system shall ..." or "1. The system shall ...".'] });
  db.requirements.push(...found); log(user, 'srs.uploaded', p.name, `SRS text uploaded (${found.length} requirements)`); persist();
  return { created: found.length, requirements: found };
});
add('PUT', '/requirements/:id', async ({ user, params, body }) => {
  need(user, ['Admin', 'QA']); const r = reqOwn(user, params[0]); required(body, ['title']);
  Object.assign(r, { title: body.title.trim(), text: (body.text || body.title).trim(), type: body.type || r.type, module: (body.module || r.module).trim(), priority: body.priority || r.priority });
  log(user, 'requirement.updated', r.code, r.title); persist(); return clone(r);
});
add('DELETE', '/requirements/:id', async ({ user, params }) => {
  need(user, ['Admin', 'QA']); const r = reqOwn(user, params[0]);
  db.requirements = db.requirements.filter((x) => x.id !== r.id); db.links = db.links.filter((l) => l.requirementId !== r.id);
  log(user, 'requirement.deleted', r.code, r.title); persist(); return { ok: true };
});

add('GET', '/projects/:id/tests', async ({ user, params }) => { project(user, params[0]); return clone(db.tests.filter((t) => t.projectId === params[0])); });
add('POST', '/projects/:id/tests', async ({ user, params, body }) => {
  need(user, ['Admin', 'QA']); const p = project(user, params[0]); required(body, ['title', 'expected']);
  const n = db.tests.filter((t) => t.projectId === p.id).length + 1;
  const t = { id: uid('t'), projectId: p.id, code: `TC-${String(n).padStart(3, '0')}`, title: body.title.trim(), origin: 'manual', status: 'approved', module: (body.module || 'General').trim(), steps: String(body.steps || '').split('\n').map((s) => s.trim()).filter(Boolean), expected: body.expected.trim(), lastResult: null, createdAt: new Date().toISOString(), reviewedBy: user.name, rejectReason: null };
  db.tests.push(t); log(user, 'test.created', t.code, t.title); persist(); return t;
});
add('POST', '/projects/:id/tests/generate', async ({ user, params }) => {
  // Demo stub for the AI service (Aquila Eye). Real generation is a backend/AI-team responsibility.
  need(user, ['Admin', 'QA']); const p = project(user, params[0]);
  const reqs = db.requirements.filter((r) => r.projectId === p.id);
  const have = new Set(db.links.filter((l) => l.projectId === p.id).map((l) => l.requirementId));
  const todo = reqs.filter((r) => !have.has(r.id));
  if (!todo.length) throw new MockError(422, 'Every requirement already has a linked test.', { requirements: ['Nothing to generate.'] });
  let n = db.tests.filter((t) => t.projectId === p.id).length;
  const made = todo.map((r) => {
    n++;
    const t = { id: uid('t'), projectId: p.id, code: `TC-${String(n).padStart(3, '0')}`, title: `Verify: ${r.title.replace(/\.$/, '')}`.slice(0, 120), origin: 'ai', status: 'pending', module: r.module, steps: ['Prepare preconditions', `Exercise: ${r.title}`, 'Check the outcome'], expected: 'Behaviour matches the requirement.', lastResult: null, createdAt: new Date().toISOString(), reviewedBy: null, rejectReason: null };
    db.tests.push(t);
    db.links.push({ id: uid('l'), projectId: p.id, requirementId: r.id, testId: t.id, similarity: Math.round((0.62 + Math.random() * 0.33) * 100) / 100, status: 'suggested', origin: 'embedding' });
    return t;
  });
  log(user, 'tests.generated', p.name, `${made.length} AI test drafts generated (pending approval)`); persist();
  return { created: made.length, tests: made };
});
add('PATCH', '/tests/:id/review', async ({ user, params, body }) => {
  need(user, ['Admin', 'QA']); const t = testOwn(user, params[0]);
  if (!['approved', 'rejected', 'pending'].includes(body.status)) throw new MockError(422, 'The given data was invalid.', { status: ['Invalid status.'] });
  if (body.status === 'rejected' && !String(body.reason || '').trim()) throw new MockError(422, 'The given data was invalid.', { reason: ['A reason is required when rejecting a test.'] });
  t.status = body.status; t.reviewedBy = body.status === 'pending' ? null : user.name; t.rejectReason = body.status === 'rejected' ? body.reason.trim() : null;
  log(user, `test.${body.status}`, t.code, body.status === 'rejected' ? `Rejected: ${t.rejectReason}` : `Set to ${body.status}`); persist(); return clone(t);
});

add('GET', '/projects/:id/rtm', async ({ user, params }) => {
  project(user, params[0]);
  const requirements = db.requirements.filter((r) => r.projectId === params[0]);
  const tests = db.tests.filter((t) => t.projectId === params[0]);
  const links = db.links.filter((l) => l.projectId === params[0]);
  return clone({ requirements, tests, links, coverage: computeCoverage(requirements, tests, links) });
});
add('PATCH', '/links/:id', async ({ user, params, body }) => {
  need(user, ['Admin', 'QA']); const l = db.links.find((x) => x.id === params[0]); if (!l) throw new MockError(404, 'Link not found.'); project(user, l.projectId);
  if (!['approved', 'rejected', 'suggested'].includes(body.status)) throw new MockError(422, 'The given data was invalid.', { status: ['Invalid status.'] });
  l.status = body.status; const r = db.requirements.find((x) => x.id === l.requirementId); const t = db.tests.find((x) => x.id === l.testId);
  log(user, `link.${body.status}`, `${r?.code} ↔ ${t?.code}`, `Similarity ${l.similarity}`); persist(); return clone(l);
});
add('POST', '/links', async ({ user, body }) => {
  need(user, ['Admin', 'QA']); required(body, ['requirementId', 'testId']);
  const r = reqOwn(user, body.requirementId); const t = testOwn(user, body.testId);
  if (r.projectId !== t.projectId) throw new MockError(422, 'The given data was invalid.', { testId: ['Requirement and test belong to different projects.'] });
  if (db.links.some((l) => l.requirementId === r.id && l.testId === t.id)) throw new MockError(422, 'The given data was invalid.', { testId: ['These two items are already linked.'] });
  const l = { id: uid('l'), projectId: r.projectId, requirementId: r.id, testId: t.id, similarity: null, status: 'approved', origin: 'manual' };
  db.links.push(l); log(user, 'link.created', `${r.code} ↔ ${t.code}`, 'Manual link'); persist(); return l;
});

add('GET', '/projects/:id/risk', async ({ user, params }) => {
  project(user, params[0]);
  const modules = (db.risk[params[0]] || []).map((m) => ({ ...m, level: riskLevel(m.score) }));
  const reqs = db.requirements.filter((r) => r.projectId === params[0]).map((r) => {
    const m = modules.find((x) => x.module === r.module);
    return { id: r.id, code: r.code, title: r.title, module: r.module, score: m?.score ?? null, level: riskLevel(m?.score ?? null) };
  });
  return clone({ modules, requirements: reqs, analysedAt: modules.find((m) => m.scoredAt)?.scoredAt || null });
});
add('GET', '/projects/:id/executions', async ({ user, params }) => {
  project(user, params[0]);
  const list = db.executions.filter((e) => e.projectId === params[0]).map((e) => { const t = db.tests.find((x) => x.id === e.testId); const m = (db.risk[params[0]] || []).find((x) => x.module === t?.module); return { ...e, code: t?.code, title: t?.title, module: t?.module, riskScore: m?.score ?? null }; });
  return clone(list.sort((a, b) => a.order - b.order));
});

function readinessFor(user, pid) {
  const t = db.tenants.find((x) => x.id === user.tenantId);
  const reqs = db.requirements.filter((r) => r.projectId === pid);
  const data = db.readiness[pid] || {};
  const rows = reqs.map((r) => {
    const c = data[r.id] || { coverage: null, passRate: null, performance: null, dataSafety: null };
    const { score, missing } = weightedScore(c, t.weights);
    return { requirementId: r.id, code: r.code, title: r.title, components: c, score, missing, partial: missing.length > 0 };
  });
  const scored = rows.filter((r) => r.score !== null);
  const overall = scored.length ? Math.round((scored.reduce((a, b) => a + b.score, 0) / scored.length) * 10) / 10 : null;
  return { weights: t.weights, rows, overall, summary: db.readinessSummary?.[pid] || null };
}
add('GET', '/projects/:id/readiness', async ({ user, params }) => { project(user, params[0]); return clone(readinessFor(user, params[0])); });
add('PUT', '/settings/legion-weights', async ({ user, body }) => {
  need(user, ['Admin']);
  const keys = ['coverage', 'passRate', 'performance', 'dataSafety'];
  const w = {}; const errors = {};
  for (const k of keys) { const n = Number(body?.[k]); if (!Number.isFinite(n) || n < 0 || n > 100) errors[k] = ['Must be 0-100.']; w[k] = n; }
  if (!Object.keys(errors).length && Math.round(keys.reduce((a, k) => a + w[k], 0)) !== 100) errors.total = ['Weights must add up to 100.'];
  if (Object.keys(errors).length) throw new MockError(422, 'The given data was invalid.', errors);
  db.tenants.find((t) => t.id === user.tenantId).weights = w; log(user, 'weights.updated', 'Legion Score', JSON.stringify(w)); persist(); return { weights: w };
});

add('GET', '/projects/:id/reports', async ({ user, params }) => {
  project(user, params[0]);
  const now = Date.now();
  for (const r of db.reports.filter((x) => x.projectId === params[0] && x.status === 'generating' && x.readyAt <= now)) {
    const p = db.projects.find((x) => x.id === r.projectId);
    const t = db.tenants.find((x) => x.id === r.tenantId);
    const cov = computeCoverage(db.requirements.filter((x) => x.projectId === p.id), db.tests.filter((x) => x.projectId === p.id), db.links.filter((x) => x.projectId === p.id));
    const html = reportHtml(p, r.name, t.name, { at: new Date().toISOString(), coverage: cov, risks: (db.risk[p.id] || []).filter((m) => m.score !== null).slice(0, 3), overall: readinessFor(user, p.id).overall });
    db.reportFiles[r.id] = html; r.sha256 = await sha256Hex(enc(html)); r.algorithm = 'ECDSA P-256 / SHA-256'; r.signedAt = new Date().toISOString(); r.status = 'ready';
  }
  persist();
  return clone(db.reports.filter((r) => r.projectId === params[0]).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)));
});
add('POST', '/projects/:id/reports', async ({ user, params, body }) => {
  need(user, ['Admin', 'QA']); const p = project(user, params[0]); required(body, ['name']);
  if (body.format === 'pdf') throw new MockError(422, 'The given data was invalid.', { format: ['PDF export is produced by the Laravel backend and is not available in mock mode. Choose HTML.'] });
  const r = { id: uid('rp'), projectId: p.id, tenantId: user.tenantId, name: body.name.trim(), format: 'html', status: 'generating', readyAt: Date.now() + 1500, createdAt: new Date().toISOString(), createdBy: user.name, sha256: null, algorithm: null, signedAt: null };
  db.reports.push(r); log(user, 'report.requested', r.name, 'Report queued'); persist(); return clone(r);
});
add('GET', '/reports/:id/verify', async ({ user, params }) => {
  const r = db.reports.find((x) => x.id === params[0] && x.tenantId === user.tenantId); if (!r) throw new MockError(404, 'Report not found.');
  if (r.status !== 'ready') return { status: 'unsigned', message: 'The report is still being generated and signed.' };
  const current = await sha256Hex(enc(db.reportFiles[r.id] || ''));
  const ok = current === r.sha256;
  return { status: ok ? 'valid' : 'tampered', sha256: r.sha256, currentSha256: current, algorithm: r.algorithm, signedAt: r.signedAt, message: ok ? 'Stored file matches the signed hash.' : 'The stored file no longer matches the signed hash.' };
});
add('GET', '/reports/:id/download', async ({ user, params }) => {
  const r = db.reports.find((x) => x.id === params[0] && x.tenantId === user.tenantId); if (!r) throw new MockError(404, 'Report not found.');
  if (r.status !== 'ready') throw new MockError(409, 'The report is not ready yet.');
  return new Blob([db.reportFiles[r.id] || ''], { type: 'text/html' });
});

add('GET', '/audit-logs', async ({ user, query }) => {
  need(user, ['Admin', 'QA']);
  let list = db.audit.filter((a) => a.tenantId === user.tenantId);
  if (query.q) { const q = query.q.toLowerCase(); list = list.filter((a) => `${a.user} ${a.action} ${a.entity} ${a.details}`.toLowerCase().includes(q)); }
  if (query.action && query.action !== 'all') list = list.filter((a) => a.action.startsWith(query.action));
  if (query.from) list = list.filter((a) => a.at >= new Date(query.from).toISOString());
  if (query.to) list = list.filter((a) => a.at <= new Date(new Date(query.to).getTime() + 86400000).toISOString());
  const page = Math.max(1, Number(query.page) || 1); const per = 10;
  return { total: list.length, page, perPage: per, data: clone(list.slice((page - 1) * per, page * per)) };
});
add('GET', '/search', async ({ user, query }) => {
  const q = String(query.q || '').trim().toLowerCase();
  if (q.length < 2) throw new MockError(422, 'The given data was invalid.', { q: ['Type at least 2 characters.'] });
  const mine = db.projects.filter((p) => p.tenantId === user.tenantId); const ids = new Set(mine.map((p) => p.id));
  const name = (id) => mine.find((p) => p.id === id)?.name;
  return clone({
    projects: mine.filter((p) => `${p.name} ${p.description}`.toLowerCase().includes(q)).map((p) => ({ id: p.id, name: p.name, description: p.description })),
    requirements: db.requirements.filter((r) => ids.has(r.projectId) && `${r.code} ${r.title} ${r.module}`.toLowerCase().includes(q)).slice(0, 20).map((r) => ({ id: r.id, projectId: r.projectId, project: name(r.projectId), code: r.code, title: r.title, module: r.module })),
    tests: db.tests.filter((t) => ids.has(t.projectId) && `${t.code} ${t.title} ${t.module}`.toLowerCase().includes(q)).slice(0, 20).map((t) => ({ id: t.id, projectId: t.projectId, project: name(t.projectId), code: t.code, title: t.title, status: t.status, origin: t.origin })),
  });
});
add('GET', '/users', async ({ user }) => { need(user, ['Admin']); return db.users.filter((u) => u.tenantId === user.tenantId).map(({ password, ...u }) => u); });
add('PATCH', '/users/:id', async ({ user, params, body }) => {
  need(user, ['Admin']); const u = db.users.find((x) => x.id === params[0] && x.tenantId === user.tenantId); if (!u) throw new MockError(404, 'User not found.');
  if (!['Admin', 'QA', 'Viewer'].includes(body.role)) throw new MockError(422, 'The given data was invalid.', { role: ['Invalid role.'] });
  if (u.role === 'Admin' && body.role !== 'Admin' && db.users.filter((x) => x.tenantId === user.tenantId && x.role === 'Admin').length < 2) throw new MockError(422, 'The given data was invalid.', { role: ['A tenant must keep at least one Admin.'] });
  u.role = body.role; log(user, 'user.role_changed', u.name, `Role set to ${body.role}`); persist(); const { password, ...pub } = u; return pub;
});

// ── entry point ─────────────────────────────────────────────────────────────
export async function handle(method, path, { body, query = {}, token } = {}) {
  await ensure();
  await new Promise((r) => setTimeout(r, LATENCY));
  const route = routes.find((r) => r.method === method && r.re.test(path));
  if (!route) throw new MockError(404, `No mock route for ${method} ${path}`);
  const isPublic = path === '/auth/login' || path === '/auth/register' || path === '/auth/oauth/exchange';
  const user = isPublic ? null : authUser(token);
  return route.handler({ params: route.re.exec(path).slice(1), body: body ? clone(body) : body, query, user });
}
