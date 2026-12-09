
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const source = path.join(root, 'frontend');
const output = path.join(root, 'dist', 'vercel');
const apiBase = (process.env.WOLF_API_BASE_URL || '').trim().replace(/\/+$/, '');

if (apiBase) {
  if (!/^https:\/\//i.test(apiBase)) {
    throw new Error('WOLF_API_BASE_URL must be an HTTPS URL ending in /api.');
  }

  const apiHost = new URL(apiBase).hostname.toLowerCase();
  if (['localhost', '127.0.0.1', '::1'].includes(apiHost)) {
    throw new Error('WOLF_API_BASE_URL cannot point to localhost or loopback in production.');
  }
  if (!/\/api$/i.test(apiBase)) {
    throw new Error('WOLF_API_BASE_URL must include the Laravel /api prefix.');
  }
  if (/["'`<>\\]/.test(apiBase) || /[?#]/.test(apiBase)) {
    throw new Error('WOLF_API_BASE_URL contains invalid characters.');
  }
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

const runtimeConfig = `// Generated during Vercel build.
window.WOLF_CONFIG = {
  API_BASE_URL: ${JSON.stringify(apiBase)},
  USE_MOCK: false,
  OAUTH_PROVIDERS: [],
  AUTH_MODE: 'bearer',
  FEATURES: {
    AI_TEST_GENERATION: true,
    AI_READINESS_SUMMARY: true,
    RISK_ANALYTICS: true
  }
};
`;

await writeFile(path.join(output, 'config.js'), runtimeConfig, 'utf8');

console.log(
  apiBase
    ? `Vercel frontend built. API base: ${apiBase}`
    : 'Vercel frontend built without backend API. Login will work after backend deployment.'
);
