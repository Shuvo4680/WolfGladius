// Minimal hash router. Routes: '/projects/:id/requirements' -> handler(view, ctx).
// Each navigation gets a FRESH view element, so listeners from old pages can never leak into new ones.
const routes = [];
let current = { cleanup: null };
let notFound = null;

export function route(pattern, handler, opts = {}) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:([a-z]+)/gi, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ re, keys, handler, opts, pattern });
}
export function setNotFound(h) { notFound = h; }

export function parseHash(hash = location.hash) {
  const raw = hash.replace(/^#/, '') || '/';
  const [path, qstr = ''] = raw.split('?');
  const query = Object.fromEntries(new URLSearchParams(qstr));
  return { path: path || '/', query };
}
export function navigate(to, { replace = false } = {}) {
  const target = to.startsWith('#') ? to : `#${to}`;
  if (replace) location.replace(target); else location.hash = target;
}
export function match(path) {
  for (const r of routes) {
    const m = r.re.exec(path);
    if (m) return { route: r, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}

/** guard(routeOpts, ctx) -> returns a redirect path string, or null to continue. */
export function start({ mount, guard, onChange }) {
  async function run() {
    const { path, query } = parseHash();
    if (typeof current.cleanup === 'function') { try { current.cleanup(); } catch { /* */ } current.cleanup = null; }
    const found = match(path);
    const opts = found?.route.opts || {};
    const redirect = guard ? guard(opts, path) : null;
    if (redirect) { navigate(redirect, { replace: true }); return; }
    const view = document.createElement('div');
    view.className = 'view';
    const ctx = { params: found?.params || {}, query, path, opts, onCleanup: (fn) => { current.cleanup = fn; } };
    const token = Symbol('nav'); current.token = token;
    mount(view, opts, ctx);
    onChange?.(path, opts, ctx);
    if (ctx.denied) return;
    try {
      if (found) await found.route.handler(view, ctx); else if (notFound) await notFound(view, ctx);
    } catch (e) {
      if (current.token === token) view.innerHTML = `<div class="state state-error" role="alert"><h2>Something went wrong</h2><p>${String(e?.message || 'Unexpected error').replace(/[<>&]/g, '')}</p></div>`;
    }
  }
  window.addEventListener('hashchange', run);
  return run();
}
