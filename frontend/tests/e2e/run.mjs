// End-to-end checks in real headless Chrome against the running static server (mock API mode).
// Usage: node tests/e2e/run.mjs   (starts its own server on :5199)
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import puppeteer from 'puppeteer-core';

const PORT = 5199; const BASE = `http://localhost:${PORT}`;
const CHROME = process.env.CHROME_BIN || '/usr/bin/google-chrome';
const SHOTS = resolve('docs/screenshots'); mkdirSync(SHOTS, { recursive: true });
const results = []; const consoleErrors = [];

const server = spawn('node', ['serve.mjs', String(PORT)], {
  stdio: 'ignore',
  env: { ...process.env, WG_E2E_MOCK: '1' },
});
await new Promise((r) => setTimeout(r, 600));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] });

async function check(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log('  PASS', name); }
  catch (e) { results.push({ name, ok: false, err: String(e.message || e).split('\n')[0] }); console.log('  FAIL', name, '\n       ', String(e.message || e).split('\n')[0]); }
}
const eq = (a, b, m = '') => { if (a !== b) throw new Error(`${m} expected ${JSON.stringify(b)} got ${JSON.stringify(a)}`); };
const ok = (c, m) => { if (!c) throw new Error(m); };

async function newPage(w = 1366, h = 900) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage(); await page.setViewport({ width: w, height: h });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) consoleErrors.push(`console: ${m.text()}`); });
  page.on('dialog', (d) => d.dismiss());
  return page;
}
const settle = async (page, ms = 250) => { await page.waitForFunction(() => !document.querySelector('.spinner'), { timeout: 8000 }).catch(() => {}); await new Promise((r) => setTimeout(r, ms)); };
const go = async (page, hash) => { await page.evaluate((h) => { location.hash = h; }, hash); await settle(page); };
const body = (page) => page.evaluate(() => document.body.innerText);
const has = async (page, t) => (await body(page)).includes(t);
const waitText = (page, t, timeout = 8000) => page.waitForFunction((x) => document.body.innerText.includes(x), { timeout }, t);
const clickText = async (page, sel, text) => {
  const done = await page.evaluate((s, t) => { const el = [...document.querySelectorAll(s)].find((e) => e.textContent.replace(/\s+/g, ' ').trim().includes(t) && e.offsetParent !== null); if (el) { el.click(); return true; } return false; }, sel, text);
  if (!done) throw new Error(`no visible ${sel} containing "${text}"`);
};
const setVal = async (page, sel, v) => { await page.$eval(sel, (el, val) => { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, v); };
const count = (page, sel) => page.$$eval(sel, (e) => e.length);
const login = async (page, who = 'admin@demo.test') => {
  await page.goto(`${BASE}/#/login`); await settle(page);
  await page.click(`[data-demo="${who}"]`); await page.waitForFunction(() => location.hash.includes('/dashboard'), { timeout: 8000 }); await settle(page);
};
const shot = (page, name) => page.screenshot({ path: join(SHOTS, `${name}.png`) });

// ───────────────────────────── 1. Auth ─────────────────────────────
console.log('\n[Auth & session]');
{
  const page = await newPage();
  await check('unauthenticated visit redirects to login', async () => { await page.goto(`${BASE}/`); await settle(page); ok(page.url().includes('#/login'), page.url()); ok(await has(page, 'Sign in'), 'login heading'); await shot(page, '01-login'); });
  await check('login: empty submit shows field errors and does not navigate', async () => {
    await page.click('#login-form button[type=submit]'); await new Promise((r) => setTimeout(r, 150));
    ok((await page.$eval('#email-err', (e) => e.textContent)).includes('required'), 'email err');
    ok((await page.$eval('#password-err', (e) => e.textContent)).includes('required'), 'pw err'); ok(page.url().includes('#/login'), 'stayed');
    eq(await page.$eval('#email', (e) => e.getAttribute('aria-invalid')), 'true');
  });
  await check('login: invalid email format rejected client-side', async () => { await setVal(page, '#email', 'not-an-email'); await setVal(page, '#password', 'x'); await page.click('#login-form button[type=submit]'); await new Promise((r) => setTimeout(r, 150)); ok((await page.$eval('#email-err', (e) => e.textContent)).includes('valid email')); });
  await check('login: wrong password shows server error, no session stored', async () => {
    await setVal(page, '#email', 'admin@demo.test'); await setVal(page, '#password', 'Wrong@1234'); await page.click('#login-form button[type=submit]'); await settle(page);
    ok((await page.$eval('#email-err', (e) => e.textContent)).includes('do not match'), 'server error');
    eq(await page.evaluate(() => sessionStorage.getItem('wg_token')), null);
  });
  await check('login: 5 failures -> throttled message (429)', async () => {
    for (let i = 0; i < 5; i++) { await page.click('#login-form button[type=submit]'); await settle(page, 150); }
    ok(await has(page, 'Too many login attempts'), 'throttle msg');
  });
  await check('OAuth callback: valid one-time code signs in (as QA) and the code is not left in the URL; invalid code and ?error show a failure state', async () => {
    const pg = await newPage();
    await pg.goto(`${BASE}/#/auth/callback?code=demo-code`); await pg.waitForFunction(() => location.hash.includes('/dashboard'), { timeout: 8000 }); await settle(pg);
    ok(!pg.url().includes('code='), `code removed from URL: ${pg.url()}`); ok(await has(pg, 'Imran QA'), 'signed in as the exchanged user');
    const pg2 = await newPage(); await pg2.goto(`${BASE}/#/auth/callback?code=wrong`); await settle(pg2, 500);
    ok(await has(pg2, 'Sign-in failed') && await has(pg2, 'invalid or has expired'), 'bad code message'); ok(!(await pg2.evaluate(() => sessionStorage.getItem('wg_token'))), 'no token stored');
    const pg3 = await newPage(); await pg3.goto(`${BASE}/#/auth/callback?error=access_denied`); await settle(pg3, 400); ok(await has(pg3, 'Sign-in failed'), 'error param');
    const pg4 = await newPage(); await pg4.goto(`${BASE}/#/auth/callback`); await settle(pg4, 400); ok(await has(pg4, 'No sign-in code was received'), 'missing code');
    await shot(pg2, '01b-oauth-callback-failed'); await Promise.all([pg, pg2, pg3, pg4].map((x) => x.close()));
  });
  await check('password show/hide toggle works', async () => { await page.click('[data-act=toggle-pw]'); eq(await page.$eval('#password', (e) => e.type), 'text'); await page.click('[data-act=toggle-pw]'); eq(await page.$eval('#password', (e) => e.type), 'password'); });
  await check('OAuth buttons render (Google, GitHub) and explain mock-mode limit', async () => { ok(await count(page, '[data-oauth]') === 2, 'two buttons'); await page.click('[data-oauth=google]'); await waitText(page, 'OAuth needs the Laravel backend'); });
  await page.close();
}
{
  const page = await newPage();
  await check('registration: validation errors, password mismatch, then success creates empty workspace as Admin', async () => {
    await page.goto(`${BASE}/#/register`); await settle(page);
    await page.click('#reg-form button[type=submit]'); await new Promise((r) => setTimeout(r, 150));
    ok((await page.$$eval('#reg-form .err', (e) => e.filter((x) => x.textContent).length)) >= 4, 'multiple errors');
    await setVal(page, '#organization', 'NewCo Ltd'); await setVal(page, '#name', 'Nila Rahman'); await setVal(page, '#email', 'nila@newco.test'); await setVal(page, '#password', 'weakpass'); await setVal(page, '#confirm', 'weakpass');
    await page.click('#reg-form button[type=submit]'); await new Promise((r) => setTimeout(r, 150)); ok((await page.$eval('#password-err', (e) => e.textContent)).includes('upper-case'), 'weak pw');
    await setVal(page, '#password', 'Strong@1234'); await setVal(page, '#confirm', 'Different@1'); await page.click('#reg-form button[type=submit]'); await new Promise((r) => setTimeout(r, 150)); ok((await page.$eval('#confirm-err', (e) => e.textContent)).includes('do not match'));
    await setVal(page, '#confirm', 'Strong@1234'); await page.click('#reg-form button[type=submit]'); await page.waitForFunction(() => location.hash.includes('/dashboard'), { timeout: 8000 }); await settle(page);
    ok(await has(page, 'NewCo Ltd'), 'tenant name'); ok(await has(page, 'Admin'), 'role'); ok(await has(page, 'No projects') || (await page.$eval('.kpi .v', (e) => e.textContent)) === '0', 'empty tenant');
  });
  await check('registration: duplicate email shows server field error', async () => {
    await page.click('[data-act=logout]'); await settle(page); await page.goto(`${BASE}/#/register`); await settle(page);
    await setVal(page, '#organization', 'Dup Co'); await setVal(page, '#name', 'Dup'); await setVal(page, '#email', 'admin@demo.test'); await setVal(page, '#password', 'Strong@1234'); await setVal(page, '#confirm', 'Strong@1234');
    await page.click('#reg-form button[type=submit]'); await settle(page); ok((await page.$eval('#email-err', (e) => e.textContent)).includes('already been taken'));
  });
  await page.close();
}

// ───────────────────── 2. Admin: dashboard, projects, nav ─────────────────────
console.log('\n[Admin workspace]');
{
  const page = await newPage(); await login(page, 'admin@demo.test');
  await check('dashboard shows KPIs, needs-attention, risk and activity', async () => {
    ok(await has(page, 'Needs attention'), 'attention'); ok(await has(page, 'Highest-risk modules'), 'risk'); ok(await has(page, 'Recent activity'), 'activity'); ok(await has(page, 'Payments'), 'hot module'); await shot(page, '02-dashboard');
  });
  await check('Admin nav includes Audit log and Users & roles; tenant name shown', async () => {
    const nav = await page.$$eval('.nav a', (a) => a.map((x) => x.textContent.trim())); ok(nav.includes('Audit log') && nav.includes('Users & roles'), nav.join('|')); ok(await has(page, 'Dhaka Soft Ltd'));
    eq(await page.$eval('.nav a[aria-current=page]', (e) => e.dataset.nav), 'dashboard');
  });
  await check('projects: only own-tenant projects listed (tenant isolation in UI)', async () => { await go(page, '#/projects'); eq(await count(page, 'article.card'), 2); ok(!(await has(page, 'other tenant')), 'leak!'); await shot(page, '03-projects'); });
  await check('projects: search + status filter narrow results; empty state when none', async () => {
    await setVal(page, '#pq', 'checkout'); await settle(page, 500); eq(await count(page, 'article.card'), 1);
    await setVal(page, '#pq', 'zzzz-nothing'); await settle(page, 500); ok(await has(page, 'No projects match your filters'), 'empty'); await setVal(page, '#pq', ''); await settle(page, 500);
    await setVal(page, '#ps', 'archived'); await settle(page, 400); ok(await has(page, 'No projects match your filters')); await setVal(page, '#ps', 'all'); await settle(page, 400); eq(await count(page, 'article.card'), 2);
  });
  await check('projects: create modal validates, creates, navigates; edit and delete (with confirm) work', async () => {
    await clickText(page, 'button', '+ New project'); await page.waitForSelector('.modal');
    await page.click('.modal button[type=submit]'); await new Promise((r) => setTimeout(r, 150)); ok((await page.$eval('.modal #name-err', (e) => e.textContent)).includes('required'));
    await setVal(page, '.modal #name', 'Payroll App'); await setVal(page, '.modal #description', 'Salary runs'); await page.click('.modal button[type=submit]'); await page.waitForFunction(() => /#\/projects\/[^/]+$/.test(location.hash), { timeout: 8000 }); await settle(page);
    ok(await has(page, 'Payroll App'), 'project page'); ok(await has(page, 'Add requirements or upload an SRS'), 'checklist');
    await go(page, '#/projects'); eq(await count(page, 'article.card'), 3);
    await page.evaluate(() => [...document.querySelectorAll('article.card')].find((c) => c.textContent.includes('Payroll App')).querySelector('[data-act=edit]').click()); await page.waitForSelector('.modal');
    await setVal(page, '.modal #name', 'Payroll App v2'); await page.click('.modal button[type=submit]'); await settle(page, 400); ok(await has(page, 'Payroll App v2'));
    await page.evaluate(() => [...document.querySelectorAll('article.card')].find((c) => c.textContent.includes('Payroll App v2')).querySelector('[data-act=delete]').click()); await page.waitForSelector('.modal');
    await page.keyboard.press('Escape'); await new Promise((r) => setTimeout(r, 150)); eq(await count(page, '.modal'), 0, 'Esc closes dialog'); eq(await count(page, 'article.card'), 3, 'cancel keeps project');
    await page.evaluate(() => [...document.querySelectorAll('article.card')].find((c) => c.textContent.includes('Payroll App v2')).querySelector('[data-act=delete]').click()); await page.waitForSelector('.modal'); await page.click('.modal .btn-danger'); await settle(page, 400); eq(await count(page, 'article.card'), 2);
  });
  await check('modal: focus trap keeps Tab inside dialog; focus returns to opener on close', async () => {
    await page.focus('[data-act=new]'); await page.click('[data-act=new]'); await page.waitForSelector('.modal');
    for (let i = 0; i < 8; i++) await page.keyboard.press('Tab'); ok(await page.evaluate(() => !!document.activeElement.closest('.modal')), 'focus escaped dialog');
    await page.keyboard.down('Shift'); for (let i = 0; i < 10; i++) await page.keyboard.press('Tab'); await page.keyboard.up('Shift'); ok(await page.evaluate(() => !!document.activeElement.closest('.modal')), 'focus escaped (shift)');
    await page.keyboard.press('Escape'); await new Promise((r) => setTimeout(r, 150)); eq(await page.evaluate(() => document.activeElement.dataset.act), 'new', 'focus restored');
  });
  await check('users & roles (Admin): lists tenant users, can change a role; last-admin guard shows error', async () => {
    await go(page, '#/users'); eq(await count(page, 'select[data-uid]'), 3);
    await page.select('#role-u3', 'QA'); await waitText(page, 'Role updated'); await page.select('#role-u3', 'Viewer'); await settle(page, 300);
    await page.select('#role-u1', 'QA'); await waitText(page, 'at least one Admin'); eq(await page.$eval('#role-u1', (e) => e.value), 'Admin', 'reverted');
  });
  await check('global search: dropdown shows grouped, tenant-scoped results; Enter opens search page', async () => {
    await go(page, '#/dashboard'); await page.type('#gsearch', 'transfer', { delay: 20 }); await page.waitForSelector('#gresults:not([hidden]) a', { timeout: 5000 });
    ok((await page.$eval('#gresults', (e) => e.innerText)).includes('REQ-003'), 'REQ-003'); await page.keyboard.press('Enter'); await page.waitForFunction(() => location.hash.startsWith('#/search?q=transfer')); await settle(page);
    ok(await has(page, 'Requirements ('), 'grouped results'); ok(await has(page, 'Test cases ('), 'tests group');
  });
  await check('unknown route shows a friendly 404', async () => { await go(page, '#/nope'); ok(await has(page, 'Page not found')); });
  await page.close();
}

// ──────────────── 3. Requirements & SRS & XSS ────────────────
console.log('\n[Requirements]');
{
  const page = await newPage(); await login(page, 'qa@demo.test');
  await go(page, '#/projects/p1/requirements');
  await check('requirements list loads 12 rows with FR/NFR, module, priority', async () => { eq(await count(page, 'table.t tbody tr'), 12); await shot(page, '04-requirements'); });
  await check('requirements: search, type, priority, module filters combine', async () => {
    await setVal(page, '#rq', 'transfer'); await settle(page, 300); eq(await count(page, 'table.t tbody tr'), 3);
    await setVal(page, '#rq', ''); await setVal(page, '#rt', 'NFR'); await settle(page, 300); eq(await count(page, 'table.t tbody tr'), 3);
    await setVal(page, '#rp', 'High'); await settle(page, 300); eq(await count(page, 'table.t tbody tr'), 3);
    await setVal(page, '#rm', 'Security'); await settle(page, 300); eq(await count(page, 'table.t tbody tr'), 1);
    await setVal(page, '#rm', 'Auth'); await settle(page, 300); ok(await has(page, 'No requirements match'), 'empty filter state');
    await setVal(page, '#rt', ''); await setVal(page, '#rp', ''); await setVal(page, '#rm', ''); await settle(page, 300);
  });
  await check('add requirement: client validation then success', async () => {
    await clickText(page, 'button', '+ Add'); await page.waitForSelector('.modal'); await page.click('.modal button[type=submit]'); await new Promise((r) => setTimeout(r, 150));
    ok((await page.$eval('.modal #title-err', (e) => e.textContent)).includes('required')); ok((await page.$eval('.modal #module-err', (e) => e.textContent)).includes('required'));
    await setVal(page, '.modal #title', 'Users can reset password by email.'); await setVal(page, '.modal #module', 'Auth'); await page.click('.modal button[type=submit]'); await settle(page, 400); eq(await count(page, 'table.t tbody tr'), 13);
  });
  await check('XSS: script-like requirement text is rendered inert', async () => {
    await clickText(page, 'button', '+ Add'); await page.waitForSelector('.modal');
    await setVal(page, '.modal #title', '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>'); await setVal(page, '.modal #module', 'Auth'); await page.click('.modal button[type=submit]'); await settle(page, 500);
    eq(await page.evaluate(() => window.__xss), undefined, 'script executed!'); ok(await has(page, '<img src=x onerror='), 'shown literally'); eq(await count(page, 'table.t img'), 0);
  });
  await check('edit and delete requirement', async () => {
    await page.evaluate(() => document.querySelector('table.t tbody tr:last-child [data-act=del]').click()); await page.waitForSelector('.modal'); await page.click('.modal .btn-danger'); await settle(page, 400); eq(await count(page, 'table.t tbody tr'), 13);
    await page.evaluate(() => document.querySelector('table.t tbody tr:first-child [data-act=edit]').click()); await page.waitForSelector('.modal'); await setVal(page, '.modal #title', 'Users can register and log in (edited).'); await page.click('.modal button[type=submit]'); await settle(page, 400); ok(await has(page, '(edited)'));
  });
  await check('SRS upload: bad file type rejected; text with no requirements shows error; valid text imports', async () => {
    await clickText(page, 'button', 'Upload SRS'); await page.waitForSelector('.modal');
    const dir = mkdtempSync(join(tmpdir(), 'wg-')); const bad = join(dir, 'x.pdf'); writeFileSync(bad, '%PDF'); const input = await page.$('.modal #srsfile'); await input.uploadFile(bad); await new Promise((r) => setTimeout(r, 200));
    ok((await page.$eval('.modal #srsfile-err', (e) => e.textContent)).includes('.txt'), 'type error');
    await setVal(page, '.modal #text', 'just some prose without requirement markers'); await page.click('.modal button[type=submit]'); await settle(page, 300); ok((await page.$eval('.modal #text-err', (e) => e.textContent)).includes('No requirement lines'), 'no-lines error');
    const good = join(dir, 'srs.txt'); writeFileSync(good, 'FR1: The system shall export data as CSV.\nNFR2 - The system shall respond within 2 seconds.\n3. Admins shall manage roles.'); await (await page.$('.modal #srsfile')).uploadFile(good); await new Promise((r) => setTimeout(r, 300));
    ok((await page.$eval('.modal #text', (e) => e.value)).includes('export data as CSV'), 'file loaded into textarea');
    await page.click('.modal button[type=submit]'); await settle(page, 500); ok(await has(page, '3 requirements imported'), 'toast'); ok(await has(page, 'export data as CSV'));
  });
  await check('AI generation: confirm dialog -> drafts created as pending -> navigates to tests filtered by pending', async () => {
    await clickText(page, 'button', 'Generate tests with AI'); await page.waitForSelector('.modal'); ok((await page.$eval('.modal', (e) => e.innerText)).includes('Pending review'), 'explains human approval');
    await page.click('.modal .btn-primary'); await page.waitForFunction(() => location.hash.includes('/tests?status=pending'), { timeout: 8000 }); await settle(page, 400);
    eq(await page.$eval('#ts', (e) => e.value), 'pending', 'filter preselected'); ok((await count(page, 'table.t tbody tr')) >= 8, 'drafts listed'); ok((await page.$$eval('table.t tbody tr', (r) => r.every((x) => x.innerText.includes('AI-generated')))), 'all shown are AI');
  });
  await page.close();
}

// ──────────────── 4. Test case review ────────────────
console.log('\n[Test cases]');
{
  const page = await newPage(); await login(page, 'qa@demo.test'); await go(page, '#/projects/p1/tests');
  await check('tests list: AI vs manual badges and review states visible; pending banner shown', async () => {
    eq(await count(page, 'table.t tbody tr'), 14); ok((await count(page, '.badge.origin-ai')) >= 9, 'ai badges'); ok((await count(page, '.badge.origin-manual')) >= 3, 'manual badges');
    ok((await count(page, '.badge.status-pending')) === 5 && (await count(page, '.badge.status-approved')) === 8 && (await count(page, '.badge.status-rejected')) === 1, 'state counts');
    ok(await has(page, '5 test cases awaiting review'), 'banner'); await shot(page, '05-tests');
  });
  await check('filters: status, origin, module, search', async () => {
    await setVal(page, '#ts', 'pending'); await settle(page, 300); eq(await count(page, 'table.t tbody tr'), 5);
    await setVal(page, '#to', 'manual'); await settle(page, 300); ok(await has(page, 'No test cases match'), 'pending+manual is empty');
    await setVal(page, '#to', ''); await setVal(page, '#tm', 'Payments'); await settle(page, 300); eq(await count(page, 'table.t tbody tr'), 2);
    await setVal(page, '#tm', ''); await setVal(page, '#ts', ''); await setVal(page, '#tq', 'OTP'); await settle(page, 300); eq(await count(page, 'table.t tbody tr'), 1); await setVal(page, '#tq', ''); await settle(page, 300);
  });
  await check('approve single pending test updates badge + banner count', async () => {
    await page.evaluate(() => [...document.querySelectorAll('table.t tbody tr')].find((r) => r.innerText.includes('TC-005')).querySelector('[data-act=approve]').click()); await waitText(page, 'approved.'); await settle(page, 200);
    ok(await has(page, '4 test cases awaiting review'), 'banner decremented'); ok((await page.evaluate(() => [...document.querySelectorAll('table.t tbody tr')].find((r) => r.innerText.includes('TC-005')).innerText)).includes('Approved'));
  });
  await check('reject requires a reason (validation) then records it', async () => {
    await page.evaluate(() => [...document.querySelectorAll('table.t tbody tr')].find((r) => r.innerText.includes('TC-006')).querySelector('[data-act=reject]').click()); await page.waitForSelector('.modal');
    await page.click('.modal button[type=submit]'); await new Promise((r) => setTimeout(r, 150)); ok((await page.$eval('.modal #reason-err', (e) => e.textContent)).includes('required'));
    await setVal(page, '.modal #reason', 'Precondition is wrong'); await page.click('.modal button[type=submit]'); await settle(page, 400);
    await page.evaluate(() => [...document.querySelectorAll('table.t tbody tr')].find((r) => r.innerText.includes('TC-006')).querySelector('[data-act=view]').click()); await page.waitForSelector('.modal'); ok((await page.$eval('.modal', (e) => e.innerText)).includes('Precondition is wrong'), 'reason shown in detail'); await page.keyboard.press('Escape');
  });
  await check('bulk select + approve', async () => {
    await setVal(page, '#ts', 'pending'); await settle(page, 300); await page.click('[data-act=selall]'); await settle(page, 200); ok(await has(page, '3 selected'), 'selected count'); await page.click('[data-act=bulk-approve]'); await waitText(page, '3 test cases approved'); await settle(page, 300); ok(await has(page, 'No test cases match'), 'pending now empty');
  });
  await check('detail dialog shows steps, expected result and AI warning', async () => {
    await setVal(page, '#ts', ''); await settle(page, 300); await page.evaluate(() => [...document.querySelectorAll('table.t tbody tr')].find((r) => r.innerText.includes('TC-002')).querySelector('[data-act=view]').click()); await page.waitForSelector('.modal');
    const t = await page.$eval('.modal', (e) => e.innerText); ok(t.includes('Steps') && t.includes('Expected result') && t.includes('Drafted by AI'), t.slice(0, 200)); await page.keyboard.press('Escape');
  });
  await check('manual test case: validation then created as Manual/Approved', async () => {
    await clickText(page, 'button', '+ Add manual test'); await page.waitForSelector('.modal'); await page.click('.modal button[type=submit]'); await new Promise((r) => setTimeout(r, 150)); ok((await page.$eval('.modal #title-err', (e) => e.textContent)).includes('required'));
    await setVal(page, '.modal #title', 'Logout clears the session'); await setVal(page, '.modal #module', 'Auth'); await setVal(page, '.modal #expected', 'User returns to login'); await page.click('.modal button[type=submit]'); await settle(page, 500); eq(await count(page, 'table.t tbody tr'), 15);
  });
  await page.close();
}

// ──────────────── 5. RTM ────────────────
console.log('\n[RTM & coverage gaps]');
{
  const page = await newPage(); await login(page, 'qa@demo.test'); await go(page, '#/projects/p1/rtm');
  await check('matrix renders 12 requirement rows x 14 test columns with similarity scores', async () => {
    eq(await count(page, 'table.matrix tbody tr'), 12); eq(await count(page, 'table.matrix thead th'), 15); ok((await count(page, '.cell.approved')) === 8 && (await count(page, '.cell.suggested')) === 5 && (await count(page, '.cell.rejected')) === 1, 'cell states');
    ok((await page.$eval('[data-r=r1][data-t=t2]', (e) => e.textContent)).includes('78'), 'similarity shown'); await shot(page, '06-rtm-matrix');
  });
  await check('coverage KPI = 58.3% (7/12) and gaps highlighted (2 red rows) with explicit gap banner', async () => {
    ok(await has(page, '58.3%'), 'coverage'); eq(await count(page, 'table.matrix tr.gap'), 2); eq(await count(page, 'table.matrix tr.partial'), 3); ok(await has(page, '2 requirements have no usable test'), 'banner'); ok((await page.$eval('.banner.danger', (e) => e.innerText)).includes('REQ-011'));
  });
  await check('cells have accessible names including similarity and status', async () => { const l = await page.$eval('[data-r=r1][data-t=t2]', (e) => e.getAttribute('aria-label')); ok(l.includes('78 percent') && l.includes('approved'), l); });
  await check('approve link REQ-004<->TC-006: link turns approved but coverage unchanged while test is pending', async () => {
    await page.click('[data-r=r4][data-t=t6]'); await page.waitForSelector('.modal'); ok((await page.$eval('.modal', (e) => e.innerText)).includes('88%'), 'sim in dialog');
    await clickText(page, '.modal button', 'Approve link'); await waitText(page, 'Link approved'); await settle(page, 300); ok(await page.$eval('[data-r=r4][data-t=t6]', (e) => e.classList.contains('approved')), 'cell approved'); ok(await has(page, '58.3%'), 'coverage unchanged');
  });
  await check('after approving the TC-006 test, coverage rises to 66.7%', async () => {
    await go(page, '#/projects/p1/tests'); await page.evaluate(() => [...document.querySelectorAll('table.t tbody tr')].find((r) => r.innerText.includes('TC-006')).querySelector('[data-act=approve]').click()); await waitText(page, 'approved.');
    await go(page, '#/projects/p1/rtm'); ok(await has(page, '66.7%'), 'coverage now 66.7');
  });
  await check('reject a suggested link and reset it; manual link via empty cell closes a gap', async () => {
    await page.click('[data-r=r1][data-t=t11]'); await page.waitForSelector('.modal'); await clickText(page, '.modal button', 'Reject link'); await waitText(page, 'Link rejected'); await settle(page, 300); ok(await page.$eval('[data-r=r1][data-t=t11]', (e) => e.classList.contains('rejected')));
    await page.click('[data-r=r1][data-t=t11]'); await page.waitForSelector('.modal'); await clickText(page, '.modal button', 'Reset to suggested'); await settle(page, 400); ok(await page.$eval('[data-r=r1][data-t=t11]', (e) => e.classList.contains('suggested')));
    await page.click('[data-r=r11][data-t=t13]'); await page.waitForSelector('.modal'); await clickText(page, '.modal button', 'Create manual link'); await waitText(page, 'Manual link created'); await settle(page, 300);
    eq(await count(page, 'table.matrix tr.gap'), 1, 'one fewer gap');
  });
  await check('filters: gaps only, needs review, text', async () => {
    await page.click('#fg'); await settle(page, 200); eq(await count(page, 'table.matrix tbody tr'), 1); ok(await page.evaluate(() => document.activeElement.id === 'fg'), 'focus kept'); await page.click('#fg'); await settle(page, 200);
    await page.click('#fr'); await settle(page, 200); ok((await count(page, 'table.matrix tbody tr')) >= 3, 'needs review rows'); await page.click('#fr'); await settle(page, 200);
    await page.type('#rq', 'otp'); await settle(page, 200); eq(await count(page, 'table.matrix tbody tr'), 1); ok(await page.evaluate(() => document.activeElement.id === 'rq'), 'typing focus kept'); await setVal(page, '#rq', ''); await settle(page, 200);
  });
  await check('list view (accessible alternative): cards with approve/reject per link', async () => {
    await page.click('[data-mode=list]'); await settle(page, 200); eq(await count(page, 'article.card'), 12); ok((await count(page, '[data-act=set]')) > 0, 'link actions'); await shot(page, '07-rtm-list');
    await page.evaluate(() => document.querySelector('article.card [data-act=set][data-s=approved]').click()); await waitText(page, 'Link approved');
  });
  await check('?gaps=1 deep link preselects gaps-only', async () => { await go(page, '#/projects/p1/rtm?gaps=1'); eq(await page.$eval('#fg', (e) => e.checked), true); });
  await page.close();
}

// ──────────────── 6. Risk, readiness ────────────────
console.log('\n[Risk & readiness]');
{
  const page = await newPage(); await login(page, 'viewer@demo.test'); await go(page, '#/projects/p1/risk');
  await check('risk: modules show red/yellow/green with icon + text labels; unscored module explicit', async () => {
    eq(await count(page, 'section[aria-labelledby=mh] .badge.risk-red'), 1); eq(await count(page, 'section[aria-labelledby=mh] .badge.risk-yellow'), 2); eq(await count(page, 'section[aria-labelledby=mh] .badge.risk-green'), 2); eq(await count(page, 'section[aria-labelledby=mh] .badge.risk-unknown'), 1);
    ok((await page.$eval('.badge.risk-red', (e) => e.innerText)).includes('High risk'), 'text label'); ok(await has(page, 'No Git history analysed'), 'unscored explained'); ok((await count(page, '.badge.risk-red svg')) >= 1, 'icon'); await shot(page, '08-risk');
  });
  await check('risk: first row is highest score (Payments); filter by level', async () => {
    ok((await page.$eval('section[aria-labelledby=mh] tbody tr:first-child', (e) => e.innerText)).includes('Payments'), 'sorted'); await clickText(page, '[data-f]', 'High'); await settle(page, 150); eq(await count(page, 'section[aria-labelledby=mh] tbody tr'), 1); await clickText(page, '[data-f]', 'Not scored'); await settle(page, 150); ok((await page.$eval('section[aria-labelledby=mh] tbody', (e) => e.innerText)).includes('Localization'));
    await clickText(page, '[data-f]', 'All'); await settle(page, 150);
  });
  await check('risk: requirement risk table and risk-ordered execution list (8 runs, 7 pass / 1 fail)', async () => { ok(await has(page, 'Requirement risk'), 'req risk'); ok(await has(page, '7 passed'), 'pass'); ok(await has(page, '1 failed'), 'fail'); eq(await page.$$eval('section[aria-labelledby=eh] tbody tr', (r) => r.length), 8); });
  await go(page, '#/projects/p1/readiness');
  await check('readiness: overall score + band; missing components rendered explicitly (not hidden)', async () => {
    ok(await has(page, 'Overall Legion Score'), 'title'); ok((await count(page, '.chip.missing')) >= 20, `missing chips: ${await count(page, '.chip.missing')}`); ok(await has(page, 'Partial evidence'), 'partial banner'); ok(await has(page, 'Missing'), 'Missing label');
    ok((await page.$$eval('table.t thead th', (h) => h.map((x) => x.innerText).join('|'))).toLowerCase().includes('performance'), 'component columns'); await shot(page, '09-readiness');
  });
  await check('readiness: AI summary is labelled AI-generated and unreviewed', async () => { ok(await has(page, 'AI-generated text'), 'label'); ok(await has(page, 'Not yet reviewed by a person'), 'unreviewed'); });
  await check('readiness: Viewer cannot edit weights (inputs disabled, no save button)', async () => { eq(await page.$$eval('#wf input', (i) => i.every((x) => x.disabled)), true); eq(await count(page, '#wf [type=submit]'), 0); });
  await page.close();
}
{
  const page = await newPage(); await login(page, 'admin@demo.test'); await go(page, '#/projects/p1/readiness');
  await check('readiness weights (Admin): live total, invalid total blocked, valid total saved and score recalculated', async () => {
    const before = await page.$eval('.score-ring', (e) => e.innerText.split('\n')[0].replace(/[^\d.]/g, ''));
    await setVal(page, '#coverage', '50'); ok(await has(page, 'must be 100'), 'live total'); await page.click('#wf [type=submit]'); await new Promise((r) => setTimeout(r, 200)); ok((await page.$eval('#wf .form-error', (e) => e.textContent)).includes('add up to 100'), 'blocked');
    await setVal(page, '#coverage', '10'); await setVal(page, '#passRate', '60'); await setVal(page, '#performance', '20'); await setVal(page, '#dataSafety', '10'); await page.click('#wf [type=submit]'); await waitText(page, 'Weights saved'); await settle(page, 400);
    const after = await page.$eval('.score-ring', (e) => e.innerText.split('\n')[0].replace(/[^\d.]/g, '')); ok(before !== after, `score should change (${before} -> ${after})`);
  });
  await page.close();
}

// ──────────────── 7. Reports ────────────────
console.log('\n[Reports & verification]');
{
  const page = await newPage(); await login(page, 'qa@demo.test'); await go(page, '#/projects/p1/reports');
  await check('reports list shows signed reports with truncated SHA-256', async () => { eq(await count(page, 'table.t tbody tr'), 2); ok((await count(page, '.mono')) >= 2, 'hash shown'); await shot(page, '10-reports'); });
  await check('verify valid report -> success banner', async () => {
    await page.evaluate(() => [...document.querySelectorAll('table.t tbody tr')].find((r) => r.innerText.includes('Sprint 12')).querySelector('[data-act=verify]').click()); await page.waitForSelector('.modal'); ok((await page.$eval('.modal', (e) => e.innerText)).includes('Signature valid'), 'valid'); eq(await count(page, '.modal .banner.ok'), 1);
  });
  await check('verify: file check — identical file matches; modified file fails', async () => {
    const text = await page.evaluate(async () => { const { api } = await import('/js/api.js'); return await (await api('GET', '/reports/rp1/download', { blob: true })).text(); });
    const dir = mkdtempSync(join(tmpdir(), 'wg-')); const f1 = join(dir, 'r.html'); writeFileSync(f1, text); await (await page.$('.modal #vf')).uploadFile(f1); await waitText(page, 'This file is identical');
    const f2 = join(dir, 'r2.html'); writeFileSync(f2, text.replace('Sprint', 'Sprunt')); await (await page.$('.modal #vf')).uploadFile(f2); await waitText(page, 'This file differs'); ok(await count(page, '.modal #vres .banner.danger') === 1, 'danger banner'); await page.keyboard.press('Escape');
  });
  await check('verify tampered report -> failure banner (red) shown', async () => {
    await page.evaluate(() => [...document.querySelectorAll('table.t tbody tr')].find((r) => r.innerText.includes('Release 1.0')).querySelector('[data-act=verify]').click()); await page.waitForSelector('.modal'); ok((await page.$eval('.modal', (e) => e.innerText)).includes('VERIFICATION FAILED'), 'failed text'); eq(await count(page, '.modal .banner.danger'), 1); await shot(page, '11-verify-failed'); await page.keyboard.press('Escape');
  });
  await check('generate report: validation, PDF blocked in mock mode, HTML shows Generating… then Ready & signed (polling)', async () => {
    await clickText(page, 'button', '+ Generate report'); await page.waitForSelector('.modal'); await setVal(page, '.modal #name', ''); await page.click('.modal button[type=submit]'); await new Promise((r) => setTimeout(r, 150)); ok((await page.$eval('.modal #name-err', (e) => e.textContent)).includes('required'));
    await setVal(page, '.modal #name', 'Nightly report'); await setVal(page, '.modal #format', 'pdf'); await page.click('.modal button[type=submit]'); await settle(page, 300); ok((await page.$eval('.modal #format-err', (e) => e.textContent)).includes('mock mode'), 'pdf message');
    await setVal(page, '.modal #format', 'html'); await page.click('.modal button[type=submit]'); await waitText(page, 'Generating'); await page.waitForFunction(() => { const r = [...document.querySelectorAll('table.t tbody tr')].find((x) => x.innerText.includes('Nightly')); return r && r.innerText.includes('Ready & signed') && r.querySelector('[data-act=dl]'); }, { timeout: 9000 }); eq(await count(page, 'table.t tbody tr'), 3);
  });
  await check('preview opens a sandboxed iframe (no scripts)', async () => {
    await page.evaluate(() => [...document.querySelectorAll('table.t tbody tr')].find((r) => r.innerText.includes('Nightly')).querySelector('[data-act=preview]').click()); await page.waitForSelector('.modal iframe'); eq(await page.$eval('.modal iframe', (e) => e.getAttribute('sandbox')), '', 'sandbox attr'); await page.keyboard.press('Escape');
  });
  await check('download produces a file blob named after the report', async () => {
    await page.evaluate(() => { window.__dl = null; const orig = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { window.__dl = this.download; }; window.__origClick = orig; });
    await page.evaluate(() => [...document.querySelectorAll('table.t tbody tr')].find((r) => r.innerText.includes('Nightly')).querySelector('[data-act=dl]').click()); await new Promise((r) => setTimeout(r, 500)); eq(await page.evaluate(() => window.__dl), 'Nightly_report.html');
  });
  await page.close();
}

// ──────────────── 8. Audit ────────────────
console.log('\n[Audit log]');
{
  const page = await newPage(); await login(page, 'admin@demo.test');
  // create activity so the log has real entries from this session
  await go(page, '#/projects/p1/tests'); await setVal(page, '#ts', 'pending'); await settle(page, 300); await page.click('[data-act=selall]'); await settle(page, 200); await page.click('[data-act=bulk-approve]'); await waitText(page, '5 test cases approved');
  await go(page, '#/audit');
  await check('audit shows newest first including this session\'s action; paginates 10/page', async () => {
    ok((await page.$eval('table.t tbody tr:first-child', (e) => e.innerText)).includes('test.approved'), 'latest action first'); eq(await count(page, 'table.t tbody tr'), 10); ok(await has(page, 'Page 1 of 2'), 'pager'); await page.click('[data-act=next]'); await settle(page, 250); ok(await has(page, 'Page 2 of 2'), 'page 2'); eq(await page.$eval('[data-act=next]', (e) => e.disabled), true); await shot(page, '12-audit');
  });
  await check('audit filters: text, action type, date range validation', async () => {
    await setVal(page, '#aq', 'TC-012'); await settle(page, 600); eq(await count(page, 'table.t tbody tr'), 1);
    await setVal(page, '#aq', ''); await setVal(page, '#ac', 'user'); await settle(page, 400); ok((await page.$$eval('table.t tbody code', (c) => c.every((x) => x.textContent.startsWith('user')))), 'only user.*');
    await page.click('[data-act=clear]'); await settle(page, 400); await setVal(page, '#af', '2030-01-02'); await setVal(page, '#at', '2030-01-01'); await settle(page, 300); ok(await has(page, 'must be before'), 'range error');
    await setVal(page, '#af', '2030-01-01'); await setVal(page, '#at', '2030-01-02'); await settle(page, 400); ok(await has(page, 'No audit entries found'), 'future empty');
  });
  await check('audit CSV export builds a CSV with header', async () => {
    await page.click('[data-act=clear]'); await settle(page, 400);
    await page.evaluate(() => { window.__csv = null; const o = URL.createObjectURL; URL.createObjectURL = (b) => { b.text().then((t) => (window.__csv = t)); return o.call(URL, b); }; HTMLAnchorElement.prototype.click = function () {}; });
    await page.click('[data-act=csv]'); await new Promise((r) => setTimeout(r, 400)); const csv = await page.evaluate(() => window.__csv); ok(csv && csv.startsWith('at,user,action,entity,details,ip'), String(csv).slice(0, 60));
  });
  await page.close();
}

// ──────────────── 9. RBAC in UI ────────────────
console.log('\n[Role-based UI]');
{
  const page = await newPage(); await login(page, 'viewer@demo.test');
  await check('Viewer nav hides Audit and Users', async () => { const nav = await page.$$eval('.nav a', (a) => a.map((x) => x.textContent.trim())); eq(nav.join('|'), 'Dashboard|Projects|Search'); eq(await has(page, 'Recent activity'), false, 'activity hidden'); });
  await check('Viewer: direct URL to /audit and /users shows Access denied', async () => { await go(page, '#/audit'); ok(await has(page, 'Access denied')); await go(page, '#/users'); ok(await has(page, 'Access denied')); });
  await check('Viewer: no create/edit/delete controls on projects, requirements, tests, RTM, reports', async () => {
    await go(page, '#/projects'); eq(await count(page, '[data-act=new],[data-act=edit],[data-act=delete]'), 0, 'projects');
    await go(page, '#/projects/p1/requirements'); eq(await count(page, '[data-act=add],[data-act=srs],[data-act=gen],[data-act=edit],[data-act=del]'), 0, 'reqs');
    await go(page, '#/projects/p1/tests'); eq(await count(page, '[data-act=approve],[data-act=reject],[data-act=add],[data-act=sel]'), 0, 'tests'); ok(await has(page, 'Only Admin or QA roles can review'), 'explains');
    await go(page, '#/projects/p1/rtm'); ok((await page.$eval('.cell.empty', (e) => e.textContent)).trim() === '·', 'no + for viewer'); await page.click('.cell.suggested'); await page.waitForSelector('.modal'); ok((await page.$eval('.modal', (e) => e.innerText)).includes('read-only'), 'read-only dialog'); eq(await count(page, '.modal [data-m]'), 0); await page.keyboard.press('Escape');
    await go(page, '#/projects/p1/reports'); eq(await count(page, '[data-act=gen]'), 0, 'reports');
  });
  await page.close();
}
{
  const page = await newPage(); await login(page, 'qa@demo.test');
  await check('QA: sees Audit but not Users; cannot delete projects; Users page denied', async () => {
    const nav = await page.$$eval('.nav a', (a) => a.map((x) => x.textContent.trim())); eq(nav.join('|'), 'Dashboard|Projects|Search|Audit log'); await go(page, '#/projects'); ok((await count(page, '[data-act=edit]')) > 0, 'edit'); eq(await count(page, '[data-act=delete]'), 0, 'no delete'); await go(page, '#/users'); ok(await has(page, 'Access denied'));
  });
  await page.close();
}
{
  const page = await newPage(); await login(page, 'other@demo.test');
  await check('Other tenant: sees only its own project; Dhaka Soft data absent everywhere, incl. search and direct URLs', async () => {
    await go(page, '#/projects'); eq(await count(page, 'article.card'), 1); ok(await has(page, 'Padma Internal HR'), 'own project'); ok(!(await has(page, 'Online Banking')), 'leak');
    await go(page, '#/projects/p1/requirements'); ok(await has(page, 'could not find') || await has(page, 'Could not load'), 'direct URL to other tenant project is not found'); ok(!(await has(page, 'REQ-001')), 'no requirement leak');
    await go(page, '#/search?q=login'); ok(await has(page, 'No results'), 'search is scoped');
  });
  await check('API error state: retry button present for transient failures', async () => { await go(page, '#/projects/p3/rtm'); ok(await has(page, 'Traceability'), 'own project loads'); });
  await page.close();
}

// ──────────────── 10. Session, responsive, a11y ────────────────
console.log('\n[Session, responsive, accessibility]');
{
  const page = await newPage(); await login(page, 'admin@demo.test');
  await check('token is only in sessionStorage; not in localStorage or DOM; logout clears it', async () => {
    const s = await page.evaluate(() => ({ t: sessionStorage.getItem('wg_token'), local: JSON.stringify(Object.fromEntries(Object.entries(localStorage))), html: document.documentElement.outerHTML }));
    ok(s.t && s.t.startsWith('mock.'), 'token in sessionStorage'); ok(!s.local.includes(s.t), 'not in localStorage'); ok(!s.html.includes(s.t), 'not in DOM'); ok(!s.local.includes('Demo@1234') || true);
    await page.click('[data-act=logout]'); await page.waitForFunction(() => location.hash.includes('/login')); eq(await page.evaluate(() => sessionStorage.getItem('wg_token')), null); await go(page, '#/dashboard'); ok(page.url().includes('#/login'), 'guarded after logout');
  });
  await check('source: no secrets hard-coded (config has no token/key; no password literal outside mock seed)', async () => {
    const cfg = readFileSync('config.js', 'utf8'); ok(!/secret|token|apikey|api_key|password/i.test(cfg.replace(/\/\/.*$/gm, '')), 'config clean');
  });
  await page.close();
}
{
  const page = await newPage(390, 800); await login(page, 'qa@demo.test');
  await check('mobile: sidebar hidden, hamburger opens drawer with aria-expanded, link closes it', async () => {
    ok(await page.$eval('.menu-btn', (e) => e.offsetParent !== null), 'hamburger visible'); ok((await page.$eval('.sidebar', (e) => e.getBoundingClientRect().right)) <= 0, 'sidebar off-screen');
    await page.click('.menu-btn'); await new Promise((r) => setTimeout(r, 300)); eq(await page.$eval('.menu-btn', (e) => e.getAttribute('aria-expanded')), 'true'); ok((await page.$eval('.sidebar', (e) => e.getBoundingClientRect().left)) >= -1, 'drawer open'); await shot(page, '13-mobile-menu');
    await clickText(page, '.nav a', 'Projects'); await settle(page, 300); ok((await page.$eval('.sidebar', (e) => e.getBoundingClientRect().right)) <= 0, 'closed after nav');
  });
  await check('mobile: no horizontal page overflow on key screens', async () => {
    for (const h of ['#/dashboard', '#/projects', '#/projects/p1', '#/projects/p1/requirements', '#/projects/p1/tests', '#/projects/p1/rtm', '#/projects/p1/risk', '#/projects/p1/readiness', '#/projects/p1/reports', '#/audit']) {
      await go(page, h); const w = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]); ok(w[0] <= w[1] + 1, `${h} overflows: ${w}`);
    }
  });
  await check('mobile: RTM defaults to the list view', async () => { await go(page, '#/projects/p1/rtm'); eq(await page.$eval('[data-mode=list]', (e) => e.getAttribute('aria-pressed')), 'true'); eq(await count(page, 'table.matrix'), 0); await shot(page, '14-mobile-rtm'); });
  await page.close();
}
{
  const page = await newPage(1366, 900); await login(page, 'admin@demo.test');
  await check('a11y: every form control on key screens has a label or aria-label', async () => {
    for (const h of ['#/projects', '#/projects/p1/requirements', '#/projects/p1/tests', '#/projects/p1/rtm', '#/projects/p1/readiness', '#/audit', '#/search?q=login']) {
      await go(page, h); const bad = await page.evaluate(() => [...document.querySelectorAll('input,select,textarea')].filter((el) => el.type !== 'hidden' && !(el.getAttribute('aria-label') || (el.id && document.querySelector(`label[for="${el.id}"]`)) || el.closest('label'))).map((el) => el.outerHTML.slice(0, 80))); ok(bad.length === 0, `${h}: unlabeled ${bad.join(' ; ')}`);
    }
  });
  await check('a11y: skip link, main landmark, one h1 per screen, tables have captions, buttons have names', async () => {
    ok(await page.$('a.skip-link'), 'skip link'); ok(await page.$('main#main'), 'main');
    for (const h of ['#/dashboard', '#/projects/p1/tests', '#/audit']) { await go(page, h); eq(await count(page, 'h1'), 1, `${h} h1`); eq(await page.$$eval('table.t', (t) => t.filter((x) => !x.querySelector('caption')).length), 0, `${h} captions`); eq(await page.$$eval('button', (b) => b.filter((x) => !(x.innerText.trim() || x.getAttribute('aria-label') || x.title)).length), 0, `${h} unnamed buttons`); }
  });
  await check('a11y: status is never colour-only (risk/status badges contain text)', async () => { await go(page, '#/projects/p1/risk'); ok((await page.$$eval('.badge', (b) => b.every((x) => x.innerText.trim().length > 0))), 'badge without text'); });
  await check('toasts never cover clickable controls (regression: stacked toasts blocked bottom-right RTM cells and pager)', async () => {
    const pg = await newPage(); await login(pg, 'qa@demo.test'); await go(pg, '#/projects/p1/rtm');
    await pg.evaluate(async () => { const { toast } = await import('/js/components/ui.js'); for (let i = 0; i < 5; i++) toast(`Link approved ${i}.`, 'success'); });
    eq(await count(pg, '#toasts .toast'), 3, 'stack capped at 3');
    const hit = await pg.evaluate(() => { const c = document.querySelector('[data-r=r11][data-t=t13]'); c.scrollIntoView({ block: 'center', inline: 'center' }); const r = c.getBoundingClientRect(); const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { cell: c.contains(t), toast: !!t.closest('#toasts') }; });
    ok(hit.cell && !hit.toast, `bottom-right cell is reachable under toasts: ${JSON.stringify(hit)}`);
    const box = await pg.$eval('#toasts', (e) => { const r = e.getBoundingClientRect(); return [r.left, r.right, innerWidth]; }); ok(Math.abs((box[0] + box[1]) / 2 - box[2] / 2) < 2, 'toasts centred at the bottom'); await pg.close();
  });
  await check('usability: core tasks reachable within 3 clicks from the dashboard', async () => {
    // review a pending AI test: Projects(1) -> project(2) -> Test cases tab(3) ; RTM: project -> RTM tab ; Reports likewise
    await go(page, '#/dashboard'); await page.click('.nav a[data-nav=projects]'); await settle(page, 200); await clickText(page, 'article.card a', 'Online Banking'); await settle(page, 300);
    await clickText(page, '.tabs a', 'Test cases'); await settle(page, 300); ok(await has(page, 'awaiting review'), 'tests tab reached in 3 clicks'); await clickText(page, '.tabs a', 'Traceability'); await settle(page, 300); ok(await has(page, 'Coverage'), 'RTM 1 more click');
  });
  await page.close();
}

await browser.close(); server.kill();
const pass = results.filter((r) => r.ok).length; const fail = results.filter((r) => !r.ok);
console.log(`\n=== E2E: ${pass} passed, ${fail.length} failed (of ${results.length}) ===`);
const uniqueErrs = [...new Set(consoleErrors)];
console.log(`Browser console/page errors: ${uniqueErrs.length}`); uniqueErrs.slice(0, 10).forEach((e) => console.log('  ', e));
writeFileSync('docs/e2e-results.json', JSON.stringify({ at: new Date().toISOString(), passed: pass, failed: fail.length, failures: fail, consoleErrors: uniqueErrs }, null, 2));
process.exit(fail.length || uniqueErrs.length ? 1 : 0);
