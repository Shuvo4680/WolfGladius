// Tiny zero-dependency static server for local development (ES modules need http://, not file://).
// Usage: node serve.mjs [port]   -> http://localhost:5173
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)));
const port = Number(process.argv[2] || process.env.PORT || 5173);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.md': 'text/plain; charset=utf-8',
};
// Only these top-level paths are served (keeps node_modules, tests, docs out of the web root).
const allowed = ['index.html', 'config.js', 'css', 'js', 'favicon.svg'];

http.createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/') p = '/index.html';
    if (p === '/config.js' && process.env.WG_E2E_MOCK === '1') {
  res.writeHead(200, {
    'Content-Type': 'text/javascript; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });

  return res.end(`window.WOLF_CONFIG = {
    API_BASE_URL: 'http://127.0.0.1:8010/api',
    USE_MOCK: true,
    OAUTH_PROVIDERS: ['google', 'github'],
    AUTH_MODE: 'bearer',
    FEATURES: {
      AI_TEST_GENERATION: true,
      AI_READINESS_SUMMARY: true,
      RISK_ANALYTICS: true,
    },
  };`);
}
    const safe = normalize(p).replace(/^([/\\])+/, '');
    const top = safe.split(/[\\/]/)[0];
    if (!allowed.includes(top)) { res.writeHead(404); return res.end('Not found'); }
    const file = join(root, safe);
    if (!file.startsWith(root)) { res.writeHead(403); return res.end('Forbidden'); }
    const s = await stat(file);
    if (!s.isFile()) throw new Error('not file');
    res.writeHead(200, {
      'Content-Type': types[extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404); res.end('Not found');
  }
}).listen(port, () => console.log(`WolfGladius frontend: http://localhost:${port}`));
