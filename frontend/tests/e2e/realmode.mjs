// Exercises the NON-mock code path of js/api.js against stubbed HTTP responses (no Laravel needed).
// It checks wiring only: bearer header, 422 -> field errors, 401 -> back to login, level derived from score.
// It does NOT prove the real Laravel API matches the contract.
// Usage: node tests/e2e/realmode.mjs
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer-core';

const PORT = 5197; const BASE = `http://localhost:${PORT}`;
const server = spawn('node', ['serve.mjs', String(PORT)], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 600));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] });
const results = []; const seenAuth = {};
const check = (name, ok, extra = '') => { results.push(ok); console.log(`  ${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' ' + extra}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const user = { id: 'u9', name: 'Real Mode QA', email: 'qa@real.test', role: 'QA', tenant: { id: 't9', name: 'Stub Tenant' } };
let expireSession = false;

try {
  const page = await (await browser.createBrowserContext()).newPage(); await page.setViewport({ width: 1280, height: 800 });
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = new URL(req.url()); const json = (status, body) => req.respond({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (u.pathname === '/config.js') return req.respond({ status: 200, contentType: 'text/javascript', body: "window.WOLF_CONFIG={API_BASE_URL:'http://localhost:5197/api',USE_MOCK:false,OAUTH_PROVIDERS:[],AUTH_MODE:'bearer'};" });
    if (!u.pathname.startsWith('/api/')) return req.continue();
    seenAuth[u.pathname] = req.headers().authorization || null;
    if (u.pathname === '/api/auth/login') { const b = JSON.parse(req.postData() || '{}'); return b.password === 'right-pass-1A' ? json(200, { token: 'stub-token-123', user }) : json(422, { message: 'The given data was invalid.', errors: { email: ['These credentials do not match our records.'] } }); }
    if (expireSession && u.pathname !== '/api/auth/login') return json(401, { message: 'Unauthenticated.' });
    if (u.pathname === '/api/dashboard') return json(200, { projects: 1, requirements: 2, tests: 3, pendingTests: 1, pendingLinks: 0, coveragePct: 50, uncovered: 1, hotModules: [], recent: [] });
    if (u.pathname === '/api/projects/p1') return json(200, { id: 'p1', name: 'Stub Project', description: 'd', status: 'active' });
    if (u.pathname === '/api/projects/p1/risk') return json(200, { modules: [{ module: 'Pay', score: 82 }, { module: 'Auth', score: 55 }, { module: 'UI', score: 10 }, { module: 'Docs', score: null }], requirements: [{ id: 'r1', code: 'REQ-001', title: 'x', module: 'Pay', score: 82 }], analysedAt: null });
    if (u.pathname === '/api/projects/p1/executions') return json(200, []);
    return json(404, { message: 'stub: not found' });
  });
  page.on('dialog', (d) => d.dismiss());

  await page.goto(`${BASE}/#/login`); await sleep(500);
  check('login page renders without the mock banner/demo buttons', !(await page.evaluate(() => document.body.innerText)).includes('Demo mode') && !(await page.$('[data-demo]')));
  await page.type('#email', 'qa@real.test'); await page.type('#password', 'wrong-pass-1A'); await page.click('#login-form button[type=submit]'); await sleep(500);
  check('422 from the server is shown under the email field', (await page.$eval('#email-err', (e) => e.textContent)).includes('do not match'));
  await page.$eval('#password', (e) => { e.value = ''; }); await page.type('#password', 'right-pass-1A'); await page.click('#login-form button[type=submit]');
  await page.waitForFunction(() => location.hash.includes('/dashboard'), { timeout: 8000 }); await sleep(500);
  check('login stores the token in sessionStorage only', (await page.evaluate(() => sessionStorage.getItem('wg_token'))) === 'stub-token-123' && !(await page.evaluate(() => localStorage.length)));
  check('authenticated calls send "Authorization: Bearer <token>"', seenAuth['/api/dashboard'] === 'Bearer stub-token-123', String(seenAuth['/api/dashboard']));
  check('login call itself carries no Authorization header', seenAuth['/api/auth/login'] === null);
  check('dashboard renders server data', (await page.evaluate(() => document.body.innerText)).includes('50'));

  await page.evaluate(() => { location.hash = '#/projects/p1/risk'; }); await sleep(900);
  const counts = await page.evaluate(() => ({ red: document.querySelectorAll('section[aria-labelledby=mh] .badge.risk-red').length, yellow: document.querySelectorAll('section[aria-labelledby=mh] .badge.risk-yellow').length, green: document.querySelectorAll('section[aria-labelledby=mh] .badge.risk-green').length, unknown: document.querySelectorAll('section[aria-labelledby=mh] .badge.risk-unknown').length }));
  check('risk level is derived from score when the API omits "level" (1 red, 1 yellow, 1 green, 1 not scored)', counts.red === 1 && counts.yellow === 1 && counts.green === 1 && counts.unknown === 1, JSON.stringify(counts));

  expireSession = true; await page.evaluate(() => { location.hash = '#/dashboard'; }); await sleep(300); await page.evaluate(() => { location.hash = '#/projects/p1/risk'; }); await sleep(900);
  check('a 401 clears the session and returns to the login page', page.url().includes('#/login') && !(await page.evaluate(() => sessionStorage.getItem('wg_token'))), page.url());
} catch (e) { console.log('ERROR', e.message); results.push(false); }
finally { await browser.close(); server.kill(); }
const pass = results.filter(Boolean).length; console.log(`\n=== REAL-MODE WIRING: ${pass} passed, ${results.length - pass} failed ===`);
process.exit(pass === results.length ? 0 : 1);
