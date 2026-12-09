const express = require('express');
const { chromium } = require('@playwright/test');
const crypto = require('node:crypto');
const dns = require('node:dns').promises;
const net = require('node:net');

const app = express();
const PORT = Number(process.env.RUNNER_PORT || 3001);
const INTERNAL_TOKEN = process.env.RUNNER_INTERNAL_TOKEN || '';

app.use(express.json({ limit: '256kb' }));

function isPublicIPv4(address) {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && (b === 0 || (b === 168) || (b === 0 && c === 2))) return false;
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

async function validatePublicHttpsTarget(rawUrl) {
  let target;
  try { target = new URL(rawUrl); } catch { throw new Error('A valid target URL is required'); }
  if (target.protocol !== 'https:' || !target.hostname || target.username || target.password) {
    throw new Error('Only public HTTPS target URLs without embedded credentials are allowed');
  }
  if (target.port && target.port !== '443') throw new Error('Only HTTPS port 443 is allowed');
  const hostname = target.hostname.toLowerCase().replace(/\.$/, '');
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
    throw new Error('Local and internal hostnames are blocked');
  }
  if (net.isIP(hostname)) {
    if (net.isIP(hostname) !== 4 || !isPublicIPv4(hostname)) throw new Error('Private or non-public target IP blocked');
  } else {
    let records;
    try { records = await dns.lookup(hostname, { all: true, verbatim: true }); }
    catch { throw new Error('Target DNS resolution failed'); }
    if (!records.length || records.some(record => net.isIP(record.address) !== 4 || !isPublicIPv4(record.address))) {
      throw new Error('Target resolves to a private or unsupported IP address');
    }
  }
  target.hash = '';
  return target;
}

function authorizeRunner(req, res, next) {
  const supplied = req.get('X-Runner-Internal-Token') || '';
  const suppliedBytes = Buffer.from(supplied);
  const expectedBytes = Buffer.from(INTERNAL_TOKEN);
  if (!INTERNAL_TOKEN || !supplied || suppliedBytes.length !== expectedBytes.length ||
      !crypto.timingSafeEqual(suppliedBytes, expectedBytes)) {
    return res.status(403).json({ error: 'Runner internal authentication failed' });
  }
  next();
}

app.get('/runner/status', (req, res) => {
  res.json({ service: 'wolfgladius-playwright-runner', status: 'online', engine: 'Playwright', browser: 'Chromium' });
});

app.post('/runner/execute', authorizeRunner, async (req, res) => {
  const { suite_name, target_url, ownership_confirmed, test_cases } = req.body || {};
  if (ownership_confirmed !== true) {
    return res.status(400).json({ error: 'Confirm ownership or authorization before testing this target' });
  }
  if (!Array.isArray(test_cases) || test_cases.length < 1 || test_cases.length > 20) {
    return res.status(400).json({ error: 'Provide between 1 and 20 test cases' });
  }

  let target;
  try { target = await validatePublicHttpsTarget(target_url); }
  catch (error) { return res.status(400).json({ error: error.message }); }

  const supportedTypes = ['title', 'text', 'click'];
  for (const tc of test_cases) {
    if (!tc || typeof tc !== 'object' || !supportedTypes.includes(tc.type) ||
        typeof tc.expected !== 'string' || tc.expected.length > 2000 ||
        (tc.type !== 'title' && (typeof tc.selector !== 'string' || tc.selector.length > 500)) ||
        (tc.type === 'click' && (typeof tc.verify_selector !== 'string' || tc.verify_selector.length > 500))) {
      return res.status(400).json({ error: 'Invalid test case format', test_case: tc });
    }
  }

  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const results = [];

    for (const tc of test_cases) {
      const result = { id: String(tc.id || 'UNKNOWN').slice(0, 100), name: String(tc.name || 'Unnamed test').slice(0, 200), status: 'passed', error: null };
      let page;
      try {
        page = await browser.newPage();
        // Restrict browser navigation and subresources to the explicitly authorized HTTPS host.
        await page.route('**/*', async route => {
          try {
            const requestUrl = new URL(route.request().url());
            if (requestUrl.protocol !== 'https:' ||
                requestUrl.hostname.toLowerCase() !== target.hostname.toLowerCase() ||
                (requestUrl.port && requestUrl.port !== '443')) {
              return route.abort('blockedbyclient');
            }
            const records = await dns.lookup(requestUrl.hostname, { all: true, verbatim: true });
            if (!records.length || records.some(record => net.isIP(record.address) !== 4 || !isPublicIPv4(record.address))) {
              return route.abort('blockedbyclient');
            }
            return route.continue();
          } catch {
            return route.abort('blockedbyclient');
          }
        });

        await page.goto(target.toString(), { waitUntil: 'domcontentloaded', timeout: 15000 });
        if (tc.type === 'title') {
          const actual = await page.title();
          if (actual !== tc.expected) throw new Error(`Expected title "${tc.expected}", received "${actual}"`);
        } else if (tc.type === 'text') {
          const locator = page.locator(tc.selector);
          await locator.waitFor({ state: 'visible', timeout: 5000 });
          const actual = (await locator.textContent())?.trim();
          if (actual !== tc.expected) throw new Error(`Expected "${tc.expected}", received "${actual}"`);
        } else if (tc.type === 'click') {
          await page.locator(tc.selector).click({ timeout: 5000 });
          const locator = page.locator(tc.verify_selector);
          await locator.waitFor({ state: 'visible', timeout: 5000 });
          const actual = (await locator.textContent())?.trim();
          if (actual !== tc.expected) throw new Error(`Expected "${tc.expected}", received "${actual}"`);
        }
      } catch (error) {
        result.status = 'failed';
        result.error = String(error.message || 'Test execution failed').slice(0, 1000);
      } finally {
        if (page) await page.close().catch(() => {});
      }
      results.push(result);
    }

    const passed = results.filter(item => item.status === 'passed').length;
    res.json({ suite_name: suite_name || 'WolfGladius Authorized Test Suite', target_url: target.origin, total: results.length, passed, failed: results.length - passed, results });
  } catch (error) {
    res.status(500).json({ error: 'Playwright execution failed', detail: String(error.message || '').slice(0, 1000) });
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`WolfGladius Runner listening on 127.0.0.1:${PORT}`);
});
