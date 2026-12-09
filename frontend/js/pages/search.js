// Tenant-scoped search across projects, requirements and tests (FR18).
import { html, setHtml } from '../utils/html.js';
import { get } from '../api.js';
import { field, loadingState, emptyState, errorState, statusBadge, originBadge, on } from '../components/ui.js';
import { navigate } from '../router.js';

export async function searchPage(view, ctx) {
  const q0 = (ctx.query.q || '').trim();
  setHtml(view, html`<div class="page-head"><div><h1>Search</h1><p>Find projects, requirements and test cases in your workspace.</p></div></div>
    <form class="toolbar" role="search" novalidate id="sf"><div class="field grow">${field({ id: 'q', label: 'Search term', type: 'search', value: q0, hint: 'At least 2 characters.' })}</div><button class="btn btn-primary" type="submit">Search</button></form><div id="res" aria-live="polite"></div>`);
  const form = view.querySelector('#sf'); const out = view.querySelector('#res');
  let seq = 0;
  async function run(q) {
    const mine = ++seq;
    if (q.length < 2) { setHtml(out, emptyState({ title: 'Type at least 2 characters', text: 'Then press Search.' })); return; }
    setHtml(out, loadingState('Searching…'));
    try {
      const r = await get('/search', { query: { q } });
      if (mine !== seq) return;
      const total = r.projects.length + r.requirements.length + r.tests.length;
      if (!total) { setHtml(out, emptyState({ title: `No results for “${q}”`, text: 'Check the spelling or try a shorter term.' })); return; }
      setHtml(out, html`<p class="small muted" role="status">${total} result${total === 1 ? '' : 's'}</p>
        ${r.projects.length ? html`<section class="card" aria-labelledby="g1"><h2 id="g1">Projects (${r.projects.length})</h2><ul>${r.projects.map((p) => html`<li><a href="#/projects/${p.id}">${p.name}</a> <span class="muted small">${p.description}</span></li>`)}</ul></section>` : ''}
        ${r.requirements.length ? html`<section class="card" aria-labelledby="g2"><h2 id="g2">Requirements (${r.requirements.length})</h2><ul>${r.requirements.map((x) => html`<li><a href="#/projects/${x.projectId}/requirements?q=${encodeURIComponent(x.code)}"><b>${x.code}</b> ${x.title}</a> <span class="muted small">· ${x.project} · ${x.module}</span></li>`)}</ul></section>` : ''}
        ${r.tests.length ? html`<section class="card" aria-labelledby="g3"><h2 id="g3">Test cases (${r.tests.length})</h2><ul>${r.tests.map((x) => html`<li><a href="#/projects/${x.projectId}/tests?q=${encodeURIComponent(x.code)}"><b>${x.code}</b> ${x.title}</a> ${originBadge(x.origin)} ${statusBadge(x.status)} <span class="muted small">· ${x.project}</span></li>`)}</ul></section>` : ''}`);
    } catch (e) { if (mine === seq) setHtml(out, errorState(e)); }
  }
  on(view, 'click', '[data-act=retry]', () => run(form.q.value.trim()));
  form.addEventListener('submit', (e) => { e.preventDefault(); const q = form.q.value.trim(); navigate(`/search?q=${encodeURIComponent(q)}`); if (q === q0) run(q); });
  if (q0) await run(q0); else setHtml(out, emptyState({ title: 'Search your workspace', text: 'Results only include data from your own organisation.' }));
}
