// Contract tests for the mock API (the stand-in for Laravel). They prove the UI's assumptions about
// tenant isolation, role enforcement and error shapes; they do NOT prove the real backend.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { handle, resetMock, MockError } from '../../js/mock/mockApi.js';

async function login(email, password = 'Demo@1234') {
  const r = await handle('POST', '/auth/login', { body: { email, password } });
  return r.token;
}
const rejects = async (p, status, extra) => {
  try { await p; } catch (e) { assert.ok(e instanceof MockError, `expected MockError got ${e}`); assert.equal(e.status, status); extra?.(e); return; }
  assert.fail(`expected status ${status} but call succeeded`);
};
beforeEach(() => resetMock());

test('login success returns token + user with tenant', async () => {
  const r = await handle('POST', '/auth/login', { body: { email: 'admin@demo.test', password: 'Demo@1234' } });
  assert.ok(r.token.startsWith('mock.'));
  assert.equal(r.user.role, 'Admin'); assert.equal(r.user.tenant.name, 'Dhaka Soft Ltd');
  assert.equal(r.user.password, undefined, 'password must never be returned');
});
test('login failure is 422 with field errors; required fields validated', async () => {
  await rejects(handle('POST', '/auth/login', { body: { email: 'admin@demo.test', password: 'wrong' } }), 422, (e) => assert.ok(e.errors.email));
  await rejects(handle('POST', '/auth/login', { body: { email: '', password: '' } }), 422, (e) => assert.ok(e.errors.email && e.errors.password));
});
test('login is throttled after 5 failures (429), like Laravel rate limiting', async () => {
  for (let i = 0; i < 5; i++) await rejects(handle('POST', '/auth/login', { body: { email: 'qa@demo.test', password: 'bad' } }), 422);
  await rejects(handle('POST', '/auth/login', { body: { email: 'qa@demo.test', password: 'Demo@1234' } }), 429);
});
test('protected routes need a valid token (401)', async () => {
  await rejects(handle('GET', '/projects', {}), 401);
  await rejects(handle('GET', '/projects', { token: 'garbage' }), 401);
});
test('register creates a new tenant and Admin; duplicate email -> 422', async () => {
  const r = await handle('POST', '/auth/register', { body: { name: 'N', organization: 'NewCo', email: 'n@new.test', password: 'Passw0rdX' } });
  assert.equal(r.user.role, 'Admin'); assert.equal(r.user.tenant.name, 'NewCo');
  const list = await handle('GET', '/projects', { token: r.token });
  assert.equal(list.length, 0, 'a new tenant starts empty');
  await rejects(handle('POST', '/auth/register', { body: { name: 'N', organization: 'X', email: 'N@new.test', password: 'Passw0rdX' } }), 422, (e) => assert.ok(e.errors.email));
});

test('TENANT ISOLATION: users never see or touch another tenant\'s data', async () => {
  const t1 = await login('admin@demo.test'); const t2 = await login('other@demo.test');
  const mine = await handle('GET', '/projects', { token: t1 });
  assert.ok(mine.every((p) => !p.name.includes('other tenant')));
  assert.ok(!mine.some((p) => p.id === 'p3'));
  const theirs = await handle('GET', '/projects', { token: t2 });
  assert.deepEqual(theirs.map((p) => p.id), ['p3']);
  await rejects(handle('GET', '/projects/p3', { token: t1 }), 404);
  await rejects(handle('GET', '/projects/p1/requirements', { token: t2 }), 404);
  await rejects(handle('GET', '/projects/p1/rtm', { token: t2 }), 404);
  await rejects(handle('PUT', '/projects/p1', { token: t2, body: { name: 'hacked' } }), 404);
  await rejects(handle('DELETE', '/projects/p1', { token: t2 }), 404);
  await rejects(handle('PATCH', '/tests/t1/review', { token: t2, body: { status: 'approved' } }), 404);
  await rejects(handle('PATCH', '/links/l1', { token: t2, body: { status: 'approved' } }), 404);
  const s = await handle('GET', '/search', { token: t2, query: { q: 'login' } });
  assert.equal(s.requirements.length + s.tests.length, 0, 'search must be tenant-scoped');
  const a = await handle('GET', '/audit-logs', { token: t2, query: {} });
  assert.equal(a.total, 0, 'audit log must be tenant-scoped');
});

test('ROLE ENFORCEMENT: Viewer is read-only (403 on writes)', async () => {
  const v = await login('viewer@demo.test');
  assert.ok((await handle('GET', '/projects', { token: v })).length >= 2);
  await rejects(handle('POST', '/projects', { token: v, body: { name: 'x1' } }), 403);
  await rejects(handle('POST', '/projects/p1/requirements', { token: v, body: { title: 'abcdef' } }), 403);
  await rejects(handle('PATCH', '/tests/t5/review', { token: v, body: { status: 'approved' } }), 403);
  await rejects(handle('PATCH', '/links/l3', { token: v, body: { status: 'approved' } }), 403);
  await rejects(handle('POST', '/projects/p1/reports', { token: v, body: { name: 'r', format: 'html' } }), 403);
  await rejects(handle('GET', '/audit-logs', { token: v, query: {} }), 403);
  await rejects(handle('GET', '/users', { token: v }), 403);
});
test('ROLE ENFORCEMENT: QA cannot delete projects, manage users or edit weights; Admin can', async () => {
  const qa = await login('qa@demo.test'); const ad = await login('admin@demo.test');
  await rejects(handle('DELETE', '/projects/p2', { token: qa }), 403);
  await rejects(handle('GET', '/users', { token: qa }), 403);
  await rejects(handle('PUT', '/settings/legion-weights', { token: qa, body: { coverage: 25, passRate: 25, performance: 25, dataSafety: 25 } }), 403);
  const r = await handle('PUT', '/settings/legion-weights', { token: ad, body: { coverage: 25, passRate: 25, performance: 25, dataSafety: 25 } });
  assert.equal(r.weights.coverage, 25);
  assert.deepEqual(await handle('DELETE', '/projects/p2', { token: ad }), { ok: true });
});
test('weights must total 100 (422)', async () => {
  const ad = await login('admin@demo.test');
  await rejects(handle('PUT', '/settings/legion-weights', { token: ad, body: { coverage: 50, passRate: 30, performance: 20, dataSafety: 15 } }), 422, (e) => assert.ok(e.errors.total));
});

test('test review: reject requires a reason; approve/reject update state and audit log', async () => {
  const qa = await login('qa@demo.test');
  await rejects(handle('PATCH', '/tests/t5/review', { token: qa, body: { status: 'rejected' } }), 422, (e) => assert.ok(e.errors.reason));
  const ok = await handle('PATCH', '/tests/t5/review', { token: qa, body: { status: 'approved' } });
  assert.equal(ok.status, 'approved'); assert.equal(ok.reviewedBy, 'Imran QA');
  const rej = await handle('PATCH', '/tests/t6/review', { token: qa, body: { status: 'rejected', reason: 'Wrong precondition' } });
  assert.equal(rej.rejectReason, 'Wrong precondition');
  const log = await handle('GET', '/audit-logs', { token: qa, query: { q: 'TC-006' } });
  assert.ok(log.data.some((a) => a.action === 'test.rejected'));
  await rejects(handle('PATCH', '/tests/t5/review', { token: qa, body: { status: 'bogus' } }), 422);
});
test('AI vs manual origin is exposed on every test; AI drafts start as pending', async () => {
  const qa = await login('qa@demo.test');
  const tests = await handle('GET', '/projects/p1/tests', { token: qa });
  assert.ok(tests.every((t) => t.origin === 'ai' || t.origin === 'manual'));
  assert.ok(tests.some((t) => t.origin === 'ai') && tests.some((t) => t.origin === 'manual'));
  const gen = await handle('POST', '/projects/p1/tests/generate', { token: qa });
  assert.ok(gen.created > 0 && gen.tests.every((t) => t.origin === 'ai' && t.status === 'pending'));
  await rejects(handle('POST', '/projects/p1/tests/generate', { token: qa }), 422); // nothing left to generate
  const m = await handle('POST', '/projects/p1/tests', { token: qa, body: { title: 'Manual one', expected: 'Works' } });
  assert.equal(m.origin, 'manual');
});

test('RTM: link approve/reject changes coverage; manual link; duplicate link rejected', async () => {
  const qa = await login('qa@demo.test');
  const before = await handle('GET', '/projects/p1/rtm', { token: qa });
  assert.equal(before.coverage.pct, 58.3);
  assert.equal(before.coverage.uncovered, 2);
  await handle('PATCH', '/links/l8', { token: qa, body: { status: 'approved' } }); // REQ-004<->TC-006 (test still pending)
  const mid = await handle('GET', '/projects/p1/rtm', { token: qa });
  assert.equal(mid.coverage.pct, 58.3, 'approved link to a still-pending test must not count as covered');
  await handle('PATCH', '/tests/t6/review', { token: qa, body: { status: 'approved' } });
  const after = await handle('GET', '/projects/p1/rtm', { token: qa });
  assert.ok(after.coverage.pct > 58.3);
  const nl = await handle('POST', '/links', { token: qa, body: { requirementId: 'r11', testId: 't13' } });
  assert.equal(nl.origin, 'manual'); assert.equal(nl.similarity, null);
  await rejects(handle('POST', '/links', { token: qa, body: { requirementId: 'r11', testId: 't13' } }), 422);
});

test('SRS upload parses requirement lines; empty/garbage -> 422; too large -> 422', async () => {
  const qa = await login('qa@demo.test');
  const r = await handle('POST', '/projects/p2/requirements/upload', { token: qa, body: { text: 'FR1: The cart shall keep items for 30 days.\nNFR2 - Checkout shall finish within 3 seconds.\nrandom noise\n3. Users shall pay by card.' } });
  assert.equal(r.created, 3);
  assert.deepEqual(r.requirements.map((x) => x.type), ['FR', 'NFR', 'FR']);
  await rejects(handle('POST', '/projects/p2/requirements/upload', { token: qa, body: { text: 'nothing useful here' } }), 422, (e) => assert.ok(e.errors.text));
  await rejects(handle('POST', '/projects/p2/requirements/upload', { token: qa, body: { text: 'x'.repeat(200001) } }), 422);
});

test('risk: modules carry level; unscored module is explicit (null score, level unknown)', async () => {
  const v = await login('viewer@demo.test');
  const r = await handle('GET', '/projects/p1/risk', { token: v });
  const pay = r.modules.find((m) => m.module === 'Payments'); assert.equal(pay.level, 'red');
  assert.equal(r.modules.find((m) => m.module === 'Auth').level, 'yellow');
  assert.equal(r.modules.find((m) => m.module === 'Notifications').level, 'green');
  const loc = r.modules.find((m) => m.module === 'Localization'); assert.equal(loc.score, null); assert.equal(loc.level, 'unknown');
  const ex = await handle('GET', '/projects/p1/executions', { token: v });
  assert.ok(ex.length > 0 && ex.every((e, i) => e.order === i + 1));
});

test('readiness: missing components stay null (not hidden, not zero)', async () => {
  const v = await login('viewer@demo.test');
  const r = await handle('GET', '/projects/p1/readiness', { token: v });
  const r1 = r.rows.find((x) => x.code === 'REQ-001');
  assert.equal(r1.components.performance, null); assert.ok(r1.missing.includes('performance')); assert.equal(r1.partial, true);
  assert.equal(r.rows.length, 12);
  assert.ok(r.summary.text.length > 20 && r.summary.reviewed === false);
});

test('reports: generate -> ready -> verify valid; seeded tampered report fails verification', async () => {
  const qa = await login('qa@demo.test');
  await rejects(handle('POST', '/projects/p1/reports', { token: qa, body: { name: 'PDF one', format: 'pdf' } }), 422, (e) => assert.ok(e.errors.format));
  await rejects(handle('POST', '/projects/p1/reports', { token: qa, body: { name: '', format: 'html' } }), 422);
  const created = await handle('POST', '/projects/p1/reports', { token: qa, body: { name: 'Fresh report', format: 'html' } });
  assert.equal(created.status, 'generating');
  await new Promise((r) => setTimeout(r, 1700));
  const list = await handle('GET', '/projects/p1/reports', { token: qa });
  const fresh = list.find((r) => r.id === created.id);
  assert.equal(fresh.status, 'ready'); assert.match(fresh.sha256, /^[0-9a-f]{64}$/);
  assert.equal((await handle('GET', `/reports/${fresh.id}/verify`, { token: qa })).status, 'valid');
  assert.equal((await handle('GET', '/reports/rp1/verify', { token: qa })).status, 'valid');
  assert.equal((await handle('GET', '/reports/rp2/verify', { token: qa })).status, 'tampered');
  const t2 = await login('other@demo.test');
  await rejects(handle('GET', '/reports/rp1/verify', { token: t2 }), 404);
});

test('users: cannot demote the last Admin; role change audited', async () => {
  const ad = await login('admin@demo.test');
  await rejects(handle('PATCH', '/users/u1', { token: ad, body: { role: 'QA' } }), 422, (e) => assert.ok(e.errors.role));
  const u = await handle('PATCH', '/users/u3', { token: ad, body: { role: 'QA' } });
  assert.equal(u.role, 'QA'); assert.equal(u.password, undefined);
  await rejects(handle('PATCH', '/users/u3', { token: ad, body: { role: 'Root' } }), 422);
});

test('search needs >= 2 chars and returns grouped results', async () => {
  const v = await login('viewer@demo.test');
  await rejects(handle('GET', '/search', { token: v, query: { q: 'a' } }), 422);
  const r = await handle('GET', '/search', { token: v, query: { q: 'login' } });
  assert.ok(r.requirements.length > 0 && r.tests.length > 0);
});

test('audit: filter by text/action and paginate', async () => {
  const qa = await login('qa@demo.test');
  const all = await handle('GET', '/audit-logs', { token: qa, query: {} });
  assert.equal(all.perPage, 10); assert.ok(all.total >= 7);
  const f = await handle('GET', '/audit-logs', { token: qa, query: { action: 'test' } });
  assert.ok(f.data.length > 0 && f.data.every((a) => a.action.startsWith('test')));
  const p2 = await handle('GET', '/audit-logs', { token: qa, query: { page: 2 } });
  assert.equal(p2.page, 2);
});
