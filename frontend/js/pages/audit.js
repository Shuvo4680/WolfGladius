// Audit / activity log (FR23). Admin & QA only. Filters, pagination, CSV export of the current filter result.
import { html, setHtml } from '../utils/html.js';
import { get } from '../api.js';
import { field, loadingState, emptyState, errorState, on, toast, icon } from '../components/ui.js';
import { debounce, formatDate, toCsv } from '../utils/domain.js';

const CATS = ['project', 'requirement', 'test', 'link', 'srs', 'report', 'user', 'weights'];

export async function auditPage(view) {
  setHtml(view, html`<div class="page-head"><div><h1>Audit log</h1><p>Who did what, and when. Entries cannot be edited here.</p></div><div class="actions"><button class="btn" type="button" data-act="csv">${icon('download')} Export this page (CSV)</button></div></div>
    <div class="toolbar" role="search">
      <div class="field grow"><label for="aq">Search</label><input id="aq" type="search" placeholder="User, action, item or details"></div>
      <div class="field"><label for="ac">Action type</label><select id="ac"><option value="all">All</option>${CATS.map((c) => html`<option value="${c}">${c}</option>`)}</select></div>
      <div class="field"><label for="af">From</label><input id="af" type="date"></div><div class="field"><label for="at">To</label><input id="at" type="date"></div>
      <button class="btn" type="button" data-act="clear">Clear</button></div>
    <div id="al" aria-live="polite"></div>`);
  const box = view.querySelector('#al'); const q = view.querySelector('#aq'); const c = view.querySelector('#ac'); const f = view.querySelector('#af'); const t = view.querySelector('#at');
  let page = 1; let current = [];
  let seq = 0; // request sequence: a slow older response must never overwrite a newer view
  async function load() {
    const mine = ++seq;
    if (f.value && t.value && f.value > t.value) { setHtml(box, html`<div class="banner warn" role="alert">“From” date must be before “To” date.</div>`); return; }
    setHtml(box, loadingState('Loading audit log…'));
    try {
      const r = await get('/audit-logs', { query: { q: q.value.trim(), action: c.value, from: f.value, to: t.value, page } });
      if (mine !== seq) return;
      current = r.data; const pages = Math.max(1, Math.ceil(r.total / r.perPage));
      if (!r.total) { setHtml(box, emptyState({ title: 'No audit entries found', text: 'Try widening the filters.' })); return; }
      setHtml(box, html`<p class="small muted" role="status">${r.total} entr${r.total === 1 ? 'y' : 'ies'}</p><div class="table-wrap"><table class="t"><caption class="sr-only">Audit log</caption><thead><tr><th scope="col">When</th><th scope="col">User</th><th scope="col">Action</th><th scope="col">Item</th><th scope="col">Details</th><th scope="col">IP</th></tr></thead><tbody>${r.data.map((a) => html`<tr><td class="nowrap">${formatDate(a.at)}</td><td>${a.user}</td><td><code>${a.action}</code></td><td>${a.entity}</td><td class="title-cell">${a.details}</td><td class="mono">${a.ip}</td></tr>`)}</tbody></table></div>
        <div class="pager"><button class="btn btn-sm" type="button" data-act="prev" ${page <= 1 ? 'disabled' : ''}>Previous</button><span>Page ${page} of ${pages}</span><button class="btn btn-sm" type="button" data-act="next" ${page >= pages ? 'disabled' : ''}>Next</button></div>`);
    } catch (e) { if (mine === seq) setHtml(box, errorState(e)); }
  }
  const reset = () => { page = 1; load(); };
  q.addEventListener('input', debounce(reset, 300)); [c, f, t].forEach((el) => el.addEventListener('change', reset));
  on(view, 'click', '[data-act=retry]', load);
  on(view, 'click', '[data-act=prev]', () => { page--; load(); });
  on(view, 'click', '[data-act=next]', () => { page++; load(); });
  on(view, 'click', '[data-act=clear]', () => { q.value = ''; c.value = 'all'; f.value = ''; t.value = ''; reset(); });
  on(view, 'click', '[data-act=csv]', () => {
    if (!current.length) { toast('Nothing to export on this page.', 'info'); return; }
    const csv = toCsv(current, ['at', 'user', 'action', 'entity', 'details', 'ip']);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'audit-log.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 3000);
  });
  await load();
}
