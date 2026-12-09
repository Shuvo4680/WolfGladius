import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const source = path.join(root, 'frontend');
const output = path.join(root, 'dist', 'vercel');
const apiBase = (process.env.WOLF_API_BASE_URL || '').trim().replace(/\/+$/, '');

if (!apiBase) {
  throw new Error('Missing WOLF_API_BASE_URL. Set it in Vercel Project → Settings → Environment Variables (example: https://api.example.com/api).');
}
if (!/^https:\/\//i.test(apiBase)) {
  throw new Error('WOLF_API_BASE_URL must be an HTTPS URL ending in /api.');
}
const apiHost = new URL(apiBase).hostname.toLowerCase();
if (['localhost', '127.0.0.1', '::1'].includes(apiHost)) {
  throw new Error('WOLF_API_BASE_URL cannot point to localhost or loopback in production.');
}
if (!/\/api$/i.test(apiBase)) {
  throw new Error('WOLF_API_BASE_URL must include the Laravel /api prefix (example: https://api.example.com/api).');
}
if (/["'`<>\\]/.test(apiBase) || /[?#]/.test(apiBase)) {
  throw new Error('WOLF_API_BASE_URL must not contain quotes, markup, backslashes, query strings or fragments.');
}

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(source, output, {
  recursive: true,
  filter: (src) => {
    const relative = path.relative(source, src).split(path.sep);
    return !relative.some((part) => ['node_modules', 'tests', 'docs'].includes(part));
  },
});

const runtimeConfig = `// Generated during Vercel build. Public browser configuration only; never put secrets here.\nwindow.WOLF_CONFIG = {\n  API_BASE_URL: ${JSON.stringify(apiBase.replace(/\/$/, ''))},\n  USE_MOCK: false,\n  OAUTH_PROVIDERS: [],\n  AUTH_MODE: 'bearer',\n  FEATURES: { AI_TEST_GENERATION: true, AI_READINESS_SUMMARY: true, RISK_ANALYTICS: true }\n};\n`;
await writeFile(path.join(output, 'config.js'), runtimeConfig, 'utf8');
console.log(`Vercel static frontend built. API base: ${apiBase}`);
