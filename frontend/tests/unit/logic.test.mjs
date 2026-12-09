import test from 'node:test';
import assert from 'node:assert/strict';
import { html, esc, raw, toHtml } from '../../js/utils/html.js';
import * as V from '../../js/utils/validators.js';
import { can, navFor, ROLES } from '../../js/utils/rbac.js';
import * as D from '../../js/utils/domain.js';
import { match, route, parseHash } from '../../js/router.js';

test('html`` escapes interpolated values (XSS defence)', () => {
  const evil = '<img src=x onerror=alert(1)>"\'&';
  const out = String(html`<p>${evil}</p>`);
  assert.ok(!out.includes('<img'));
  assert.ok(out.includes('&lt;img'));
  assert.ok(out.includes('&quot;') && out.includes('&#39;') && out.includes('&amp;'));
});
test('html`` keeps nested html and joins arrays; raw bypasses escaping only when explicit', () => {
  assert.equal(String(html`<ul>${['a', 'b<'].map((x) => html`<li>${x}</li>`)}</ul>`), '<ul><li>a</li><li>b&lt;</li></ul>');
  assert.equal(toHtml(raw('<b>x</b>')), '<b>x</b>');
  assert.equal(String(html`${null}${undefined}${false}`), '');
  assert.equal(esc(0), '0');
});

test('email validation', () => {
  assert.ok(V.validateEmail(''));
  assert.ok(V.validateEmail('nope'));
  assert.ok(V.validateEmail('a@b'));
  assert.equal(V.validateEmail('qa@demo.test'), '');
});
test('password validation', () => {
  assert.ok(V.validatePassword(''));
  assert.ok(V.validatePassword('short1A'));
  assert.ok(V.validatePassword('alllowercase1'));
  assert.ok(V.validatePassword('NoDigitsHere'));
  assert.equal(V.validatePassword('Demo@1234'), '');
});
test('required/match/weights', () => {
  assert.ok(V.validateRequired('Name', '   '));
  assert.ok(V.validateRequired('Name', 'a', { min: 2 }));
  assert.equal(V.validateRequired('Name', 'ab', { min: 2 }), '');
  assert.ok(V.validateMatch('a', 'b'));
  assert.equal(V.validateWeights({ a: 35, b: 30, c: 20, d: 15 }), '');
  assert.ok(V.validateWeights({ a: 50, b: 30, c: 20, d: 15 }));
  assert.ok(V.validateWeights({ a: -5, b: 55, c: 30, d: 20 }));
  assert.ok(V.validateWeights({ a: NaN, b: 50, c: 30, d: 20 }));
  const c = V.collect({ a: '', b: 'bad' });
  assert.deepEqual(c, { ok: false, errors: { b: 'bad' } });
});

test('RBAC: Viewer is read-only, QA cannot manage users, only Admin deletes projects', () => {
  assert.deepEqual(ROLES, ['Admin', 'QA', 'Viewer']);
  for (const p of ['project.write', 'requirement.write', 'test.review', 'link.review', 'report.generate']) {
    assert.ok(can('Admin', p) && can('QA', p) && !can('Viewer', p), p);
  }
  assert.ok(can('Admin', 'project.delete') && !can('QA', 'project.delete'));
  assert.ok(can('Admin', 'users.manage') && !can('QA', 'users.manage') && !can('Viewer', 'users.manage'));
  assert.ok(can('Admin', 'weights.edit') && !can('QA', 'weights.edit'));
  assert.ok(!can('Viewer', 'audit.view'));
  assert.ok(!can('Admin', 'nonexistent.perm'));
});
test('role-aware navigation', () => {
  const ids = (r) => navFor(r).map((n) => n.id);
  assert.deepEqual(ids('Admin'), ['dashboard', 'projects', 'search', 'audit', 'users']);
  assert.deepEqual(ids('QA'), ['dashboard', 'projects', 'search', 'audit']);
  assert.deepEqual(ids('Viewer'), ['dashboard', 'projects', 'search']);
});

test('risk level thresholds (red/yellow/green)', () => {
  assert.equal(D.riskLevel(100), 'red'); assert.equal(D.riskLevel(70), 'red');
  assert.equal(D.riskLevel(69.9), 'yellow'); assert.equal(D.riskLevel(40), 'yellow');
  assert.equal(D.riskLevel(39), 'green'); assert.equal(D.riskLevel(0), 'green');
  assert.equal(D.riskLevel(null), 'unknown'); assert.equal(D.riskLevel(undefined), 'unknown'); assert.equal(D.riskLevel(NaN), 'unknown');
});

const tests = [{ id: 'a', status: 'approved' }, { id: 'b', status: 'pending' }, { id: 'c', status: 'rejected' }];
const reqs = [{ id: 'r1' }, { id: 'r2' }, { id: 'r3' }, { id: 'r4' }, { id: 'r5' }];
const links = [
  { requirementId: 'r1', testId: 'a', status: 'approved' },   // covered
  { requirementId: 'r2', testId: 'b', status: 'approved' },   // approved link but test pending -> partial
  { requirementId: 'r3', testId: 'a', status: 'suggested' },  // suggested -> partial
  { requirementId: 'r4', testId: 'c', status: 'approved' },   // rejected test -> uncovered
  // r5: nothing -> uncovered
];
test('coverage: covered / partial / uncovered and percentage', () => {
  const c = D.computeCoverage(reqs, tests, links);
  assert.deepEqual(c.states, { r1: 'covered', r2: 'partial', r3: 'partial', r4: 'uncovered', r5: 'uncovered' });
  assert.equal(c.covered, 1); assert.equal(c.partial, 2); assert.equal(c.uncovered, 2); assert.equal(c.pct, 20);
});
test('coverage: rejected link does not count; empty project is 0%', () => {
  const c = D.computeCoverage([{ id: 'r1' }], tests, [{ requirementId: 'r1', testId: 'a', status: 'rejected' }]);
  assert.equal(c.states.r1, 'uncovered');
  assert.equal(D.computeCoverage([], [], []).pct, 0);
});
test('coverage updates when a link is approved (the RTM interaction)', () => {
  const l = [{ requirementId: 'r1', testId: 'a', status: 'suggested' }];
  assert.equal(D.computeCoverage([{ id: 'r1' }], tests, l).pct, 0);
  l[0].status = 'approved';
  assert.equal(D.computeCoverage([{ id: 'r1' }], tests, l).pct, 100);
});

test('missing score components are reported explicitly', () => {
  assert.deepEqual(D.missingComponents({ coverage: 100, passRate: null, performance: undefined, dataSafety: 0 }), ['passRate', 'performance']);
  assert.deepEqual(D.missingComponents({}), ['coverage', 'passRate', 'performance', 'dataSafety']);
  assert.deepEqual(D.missingComponents({ coverage: 1, passRate: 1, performance: 1, dataSafety: 1 }), []);
});
test('weighted score renormalises over available components (missing != 0)', () => {
  const w = { coverage: 35, passRate: 30, performance: 20, dataSafety: 15 };
  const full = D.weightedScore({ coverage: 100, passRate: 100, performance: 100, dataSafety: 100 }, w);
  assert.equal(full.score, 100); assert.deepEqual(full.missing, []);
  const part = D.weightedScore({ coverage: 100, passRate: null, performance: null, dataSafety: 100 }, w);
  assert.equal(part.score, 100); assert.deepEqual(part.missing, ['passRate', 'performance']);
  const zero = D.weightedScore({ coverage: 0, passRate: null, performance: null, dataSafety: null }, w);
  assert.equal(zero.score, 0);
  assert.equal(D.weightedScore({}, w).score, null);
});
test('score bands', () => {
  assert.equal(D.scoreBand(80), 'green'); assert.equal(D.scoreBand(79.9), 'yellow'); assert.equal(D.scoreBand(60), 'yellow'); assert.equal(D.scoreBand(59), 'red'); assert.equal(D.scoreBand(null), 'unknown');
});

test('CSV export neutralises formula injection and quotes properly', () => {
  assert.equal(D.csvCell('=1+1'), "'=1+1");
  assert.equal(D.csvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(D.csvCell('+cmd'), "'+cmd");
  assert.equal(D.csvCell('-1'), "'-1");
  assert.equal(D.csvCell('a,b'), '"a,b"');
  assert.equal(D.csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(D.csvCell(null), '');
  assert.equal(D.toCsv([{ a: 'x', b: '=2' }], ['a', 'b']), "a,b\r\nx,'=2");
});

test('SHA-256 + hash comparison (report verification)', async () => {
  const h = await D.sha256Hex(new TextEncoder().encode('abc'));
  assert.equal(h, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(D.compareHash(h, h.toUpperCase()), 'match');
  const h2 = await D.sha256Hex(new TextEncoder().encode('abd'));
  assert.equal(D.compareHash(h, h2), 'mismatch');
  assert.equal(D.compareHash('', h), 'unknown');
});

test('similarity labels and timeAgo/format helpers', () => {
  assert.equal(D.similarityLabel(0.9), 'Strong'); assert.equal(D.similarityLabel(0.65), 'Moderate'); assert.equal(D.similarityLabel(0.3), 'Weak');
  const now = Date.parse('2026-11-24T12:00:00Z');
  assert.equal(D.timeAgo('2026-11-24T11:59:40Z', now), 'just now');
  assert.equal(D.timeAgo('2026-11-24T11:30:00Z', now), '30 min ago');
  assert.equal(D.timeAgo('2026-11-22T12:00:00Z', now), '2 d ago');
  assert.equal(D.formatDate('garbage'), '—'); assert.equal(D.formatDate(null), '—');
});

test('router matching and hash parsing', () => {
  route('/projects/:id/rtm', () => {}, { t: 1 });
  route('/projects', () => {}, {});
  const m = match('/projects/p%201/rtm');
  assert.equal(m.params.id, 'p 1');
  assert.ok(match('/projects'));
  assert.equal(match('/nope'), null);
  assert.deepEqual(parseHash('#/search?q=abc%20d&x=1'), { path: '/search', query: { q: 'abc d', x: '1' } });
  assert.deepEqual(parseHash(''), { path: '/', query: {} });
});
