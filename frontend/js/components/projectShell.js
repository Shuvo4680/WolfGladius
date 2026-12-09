// Shared header + tabs for every project-scoped screen. Returns the tab body element.
import { html, setHtml } from '../utils/html.js';
import { get } from '../api.js';
import { loadingState, errorState, on } from './ui.js';

export const TABS = [
  { id: 'overview', label: 'Overview', path: '' },
  { id: 'requirements', label: 'Requirements', path: '/requirements' },
  { id: 'tests', label: 'Test cases', path: '/tests' },
  { id: 'rtm', label: 'Traceability (RTM)', path: '/rtm' },
  { id: 'risk', label: 'Risk & execution', path: '/risk' },
  { id: 'readiness', label: 'Readiness', path: '/readiness' },
  { id: 'reports', label: 'Reports', path: '/reports' },
];

/**
 * Renders the project frame and calls `render(body, project, reload)`.
 * `reload()` re-runs the whole tab (used by retry buttons & after mutations).
 */
export async function projectPage(view, ctx, tabId, render) {
  const pid = ctx.params.id;
  async function load() {
    setHtml(view, loadingState('Loading project…'));
    let project;
    try { project = await get(`/projects/${encodeURIComponent(pid)}`); }
    catch (e) { setHtml(view, html`<nav class="crumbs" aria-label="Breadcrumb"><a href="#/projects">Projects</a></nav>${errorState(e, e.status !== 404 && e.status !== 403)}`); return; }
    const tab = TABS.find((t) => t.id === tabId);
    setHtml(view, html`
      <nav class="crumbs" aria-label="Breadcrumb"><a href="#/projects">Projects</a> / <span>${project.name}</span></nav>
      <div class="page-head"><div><h1>${project.name}</h1><p>${project.description || 'No description.'}</p></div></div>
      <nav class="tabs" aria-label="Project sections">${TABS.map((t) => html`<a href="#/projects/${pid}${t.path}" ${t.id === tabId ? html`aria-current="page"` : ''}>${t.label}</a>`)}</nav>
      <section id="tab-body" aria-label="${tab.label}"></section>`);
    const body = view.querySelector('#tab-body');
    await render(body, project, load);
  }
  // Retry for project-level errors only (tab-level errors are handled by loadInto on #tab-body).
  on(view, 'click', '[data-act=retry]', (e, t) => { if (!t.closest('#tab-body')) load(); });
  await load();
}

/** Standard "load data into container with loading/error/retry" helper. */
export async function loadInto(el, fetcher, draw) {
  async function go() {
    setHtml(el, loadingState());
    try { const data = await fetcher(); await draw(data, go); }
    catch (e) { setHtml(el, errorState(e)); }
  }
  if (!el.dataset.retryBound) { el.dataset.retryBound = '1'; on(el, 'click', '[data-act=retry]', () => go()); }
  await go();
}
