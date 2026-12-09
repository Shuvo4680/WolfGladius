// App shell: sidebar (role-aware), top bar with tenant-scoped global search, user menu, mobile drawer.
import { html, setHtml } from '../utils/html.js';
import { navFor } from '../utils/rbac.js';
import { icon, on, toast } from './ui.js';
import { get, post, isMock } from '../api.js';
import { clearSession, getUser } from '../store.js';
import { navigate } from '../router.js';
import { debounce } from '../utils/domain.js';
import { resetMock } from '../mock/mockApi.js';
import { mountNotificationCenter } from './notifications.js';

let shell = null;

export function dropShell() { shell = null; }

export function mountPublic(root, view) {
  shell = null; root.replaceChildren(view);
}

export function mountInShell(root, view) {
  const user = getUser();
  if (!shell || shell.dataset.uid !== user.id + user.role) { shell = build(root, user); }
  const main = shell.querySelector('#main');
  main.replaceChildren(view);
  main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
  shell.querySelector('.sidebar').classList.remove('open'); shell.querySelector('.scrim')?.remove();
}

export function markActive(path) {
  if (!shell) return;
  const seg = '/' + (path.split('/')[1] || 'dashboard');
  const key = seg === '/projects' || seg === '/dashboard' || seg === '/search' || seg === '/audit' || seg === '/users' ? seg.slice(1) : 'dashboard';
  shell.querySelectorAll('.nav a').forEach((a) => (a.dataset.nav === key ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
}

function build(root, user) {
  const items = navFor(user.role);
  const el = document.createElement('div'); el.className = 'app'; el.dataset.uid = user.id + user.role;
  setHtml(el, html`
    <aside class="sidebar" id="sidebar" aria-label="Primary">
      <a class="brand" href="#/dashboard"><span class="brand-mark" aria-hidden="true">W</span> WolfGladius</a>
      <div class="tenant-chip"><span>Workspace</span><b>${user.tenant.name}</b></div>
      <nav aria-label="Main navigation"><ul class="nav">${items.map((n) => html`<li><a href="${n.href}" data-nav="${n.id}">${icon(n.icon)} ${n.label}</a></li>`)}</ul></nav>
      <div class="side-foot">Quality Intelligence Platform<br>Data is isolated per workspace.</div>
    </aside>
    <div class="main">
      ${isMock() ? html`<div class="mock-banner" role="note">Demo mode: data is simulated in your browser (no backend connected). <button type="button" data-act="reset-mock">Reset demo data</button></div>` : ''}
      <header class="topbar">
        <button class="icon-btn menu-btn" type="button" data-act="menu" aria-label="Open navigation" aria-controls="sidebar" aria-expanded="false">${icon('menu')}</button>
        <div class="gsearch" role="search">
          ${icon('search')}
          <input id="gsearch" type="search" placeholder="Search projects, requirements, tests…" aria-label="Search projects, requirements and tests" autocomplete="off" aria-controls="gresults" aria-expanded="false">
          <div class="gresults" id="gresults" hidden></div>
        </div>
        <div id="notif-slot"></div>
        <div class="userbox"><span class="uname small">${user.name}</span><span class="role-pill" title="Your role in this workspace">${user.role}</span>
          <button class="btn btn-sm" type="button" data-act="logout">${icon('logout')} Sign out</button></div>
      </header>
      <main id="main" class="content" tabindex="-1"></main>
    </div>`);
  root.replaceChildren(el);
  mountNotificationCenter(el.querySelector('#notif-slot'));

  const side = el.querySelector('.sidebar'); const menuBtn = el.querySelector('[data-act=menu]');
  const closeMenu = () => { side.classList.remove('open'); el.querySelector('.scrim')?.remove(); menuBtn.setAttribute('aria-expanded', 'false'); };
  on(el, 'click', '[data-act=menu]', () => {
    const open = side.classList.toggle('open'); menuBtn.setAttribute('aria-expanded', String(open));
    if (open) { const s = document.createElement('div'); s.className = 'scrim'; s.onclick = closeMenu; el.appendChild(s); } else closeMenu();
  });
  on(el, 'click', '[data-act=logout]', async () => {
    try { await post('/auth/logout', {}); } catch { /* token may already be invalid */ }
    clearSession(); shell = null; navigate('/login');
  });
  on(el, 'click', '[data-act=reset-mock]', () => { resetMock(); clearSession(); shell = null; toast('Demo data reset. Please sign in again.', 'success'); navigate('/login'); });

  // Global search (tenant-scoped by the API).
  const input = el.querySelector('#gsearch'); const box = el.querySelector('#gresults');
  const hide = () => { box.hidden = true; input.setAttribute('aria-expanded', 'false'); };
  let seq = 0; // ignore stale responses when the user keeps typing
  const run = debounce(async () => {
    const q = input.value.trim(); const mine = ++seq;
    if (q.length < 2) { hide(); return; }
    try {
      const r = await get('/search', { query: { q } });
      if (mine !== seq) return;
      const rows = [
        ...r.projects.slice(0, 4).map((x) => ({ g: 'Projects', href: `#/projects/${x.id}`, t: x.name, s: '' })),
        ...r.requirements.slice(0, 5).map((x) => ({ g: 'Requirements', href: `#/projects/${x.projectId}/requirements?q=${encodeURIComponent(x.code)}`, t: `${x.code} — ${x.title}`, s: x.project })),
        ...r.tests.slice(0, 5).map((x) => ({ g: 'Test cases', href: `#/projects/${x.projectId}/tests?q=${encodeURIComponent(x.code)}`, t: `${x.code} — ${x.title}`, s: x.project })),
      ];
      let last = '';
      setHtml(box, rows.length ? html`${rows.map((x) => { const head = x.g !== last ? html`<div class="grp">${x.g}</div>` : ''; last = x.g; return html`${head}<a href="${x.href}"><span>${x.t}</span>${x.s ? html`<br><span class="small muted">${x.s}</span>` : ''}</a>`; })}<a href="#/search?q=${encodeURIComponent(q)}"><b>See all results for “${q}”</b></a>` : html`<div class="grp">No matches for “${q}”</div>`);
      box.hidden = false; input.setAttribute('aria-expanded', 'true');
    } catch (e) { if (mine !== seq) return; setHtml(box, html`<div class="grp">Search unavailable: ${e.message}</div>`); box.hidden = false; }
  }, 250);
  input.addEventListener('input', run);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && input.value.trim().length >= 2) { hide(); navigate(`/search?q=${encodeURIComponent(input.value.trim())}`); }
    if (e.key === 'Escape') hide();
    if (e.key === 'ArrowDown') { box.querySelector('a')?.focus(); e.preventDefault(); }
  });
  box.addEventListener('click', () => { hide(); input.value = ''; });
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { hide(); input.focus(); } });
  document.addEventListener('click', (e) => { if (!el.querySelector('.gsearch')?.contains(e.target)) hide(); });
  return el;
}
