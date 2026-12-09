// Requirement Traceability Matrix (FR5, FR6): links with similarity scores, approve/reject, coverage and gaps.
import { html, setHtml } from '../utils/html.js';
import { get, patch, post } from '../api.js';
import { getUser } from '../store.js';
import { can } from '../utils/rbac.js';
import { busy, on, toast, openModal, emptyState, statusBadge, originBadge, coverageBadge, simBadge, progressBar, icon } from '../components/ui.js';
import { projectPage, loadInto } from '../components/projectShell.js';
import { computeCoverage, similarityLabel } from '../utils/domain.js';

const MARK = { approved: '✓', suggested: '?', rejected: '✕' };

export async function rtmPage(view, ctx) {
  await projectPage(view, ctx, 'rtm', async (body, project) => {
    const pid = project.id; const canReview = can(getUser().role, 'link.review');
    let data; let mode = window.innerWidth < 900 ? 'list' : 'matrix';
    const opt = { gaps: ctx.query.gaps === '1', review: false, q: '' };

    const recompute = () => computeCoverage(data.requirements, data.tests, data.links);
    const linkOf = (rid, tid) => data.links.find((l) => l.requirementId === rid && l.testId === tid);

    function filteredReqs(cov) {
      const q = opt.q.toLowerCase();
      return data.requirements.filter((r) => (!q || `${r.code} ${r.title} ${r.module}`.toLowerCase().includes(q))
        && (!opt.gaps || cov.states[r.id] === 'uncovered')
        && (!opt.review || cov.states[r.id] === 'partial' || data.links.some((l) => l.requirementId === r.id && l.status === 'suggested')));
    }

    function draw() {
      const cov = recompute(); const tone = cov.pct >= 80 ? 'green' : cov.pct >= 60 ? 'yellow' : 'red';
      const prev = body.querySelector('.matrix-wrap'); const sc = prev ? [prev.scrollLeft, prev.scrollTop] : [0, 0];
      // Keep keyboard focus across re-renders (filter box, checkboxes, view toggle).
      const ae = document.activeElement; let keep = null;
      if (ae && body.contains(ae)) keep = ae.id ? `#${ae.id}` : ae.dataset?.mode ? `[data-mode="${ae.dataset.mode}"]` : null;
      const reqs = filteredReqs(cov); const gaps = data.requirements.filter((r) => cov.states[r.id] === 'uncovered');
      const toReview = data.links.filter((l) => l.status === 'suggested').length;
      setHtml(body, html`
        <div class="grid cols-4">
          <div class="card kpi"><span class="v">${cov.pct}%</span><span class="l">Coverage (${cov.covered} of ${cov.total} requirements)</span>${progressBar(cov.pct, tone, 'Coverage')}</div>
          <div class="card kpi"><span class="v">${cov.partial}</span><span class="l">Awaiting review</span></div>
          <div class="card kpi"><span class="v" style="color:${cov.uncovered ? 'var(--red-ink)' : 'inherit'}">${cov.uncovered}</span><span class="l">Coverage gaps</span></div>
          <div class="card kpi"><span class="v">${toReview}</span><span class="l">Suggested links to review</span></div>
        </div>
        <p class="small muted" style="margin:.6rem 0">A requirement is <b>covered</b> when at least one <b>approved link</b> points to an <b>approved test</b>. Similarity scores come from the embedding service and are suggestions only.</p>
        ${gaps.length ? html`<div class="banner danger" role="alert">${icon('alert')}<div><b>${gaps.length} requirement${gaps.length === 1 ? ' has' : 's have'} no usable test:</b> ${gaps.map((g) => html`<a href="#/projects/${pid}/requirements?q=${g.code}"><b>${g.code}</b></a> `)}${canReview ? html`<br>${window.WOLF_CONFIG?.FEATURES?.AI_TEST_GENERATION === true ? html`<a href="#/projects/${pid}/requirements">Generate tests with AI</a> or ` : ''}click an empty “+” cell in the matrix to link an existing test.` : ''}</div></div>` : html`<div class="banner ok" role="status">${icon('check')}<div>No coverage gaps — every requirement has at least one usable test.</div></div>`}
        <div class="toolbar" role="search">
          <div class="field grow"><label for="rq">Filter requirements</label><input id="rq" type="search" value="${opt.q}" placeholder="Code, text or module"></div>
          <label class="check"><input type="checkbox" id="fg" ${opt.gaps ? 'checked' : ''}> Gaps only</label>
          <label class="check"><input type="checkbox" id="fr" ${opt.review ? 'checked' : ''}> Needs review</label>
          ${canReview && window.WOLF_CONFIG?.FEATURES?.AI_TEST_GENERATION === true ? html`<button class="btn btn-sm" type="button" data-act="aimatch">${icon('spark')} Auto-match with AI</button>` : ''}
          <div class="seg" role="group" aria-label="View"><button type="button" data-mode="matrix" aria-pressed="${String(mode === 'matrix')}">Matrix</button><button type="button" data-mode="list" aria-pressed="${String(mode === 'list')}">List</button></div>
        </div>
        ${!reqs.length ? emptyState({ title: data.requirements.length ? 'No requirements match your filters' : 'No requirements yet', text: data.requirements.length ? 'Clear the filters to see everything.' : 'Add requirements first.', action: data.requirements.length ? '' : html`<a class="btn btn-primary" href="#/projects/${pid}/requirements">Go to requirements</a>` }) : mode === 'matrix' ? matrix(reqs, cov) : list(reqs, cov)}`);
      const w = body.querySelector('.matrix-wrap'); if (w) { w.scrollLeft = sc[0]; w.scrollTop = sc[1]; }
      if (keep) { const el = body.querySelector(keep); if (el) { el.focus(); if (el.id === 'rq') el.setSelectionRange(opt.q.length, opt.q.length); } }
    }

    function matrix(reqs, cov) {
      return html`<div class="legend" aria-hidden="true"><span><span class="sw" style="background:var(--green-bg)"></span>✓ Approved link</span><span><span class="sw" style="background:var(--yellow-bg)"></span>? Suggested (review)</span><span><span class="sw" style="background:var(--red-bg)"></span>✕ Rejected</span><span>Number = AI similarity</span></div>
      <div class="matrix-wrap" tabindex="0" role="region" aria-label="Traceability matrix, scrollable"><table class="matrix"><caption class="sr-only">Requirements (rows) by test cases (columns). Each cell shows the link status and similarity.</caption>
        <thead><tr><th scope="col">Requirement</th>${data.tests.map((t) => html`<th scope="col" title="${t.code} — ${t.title} (${t.status})">${t.code}<span class="tt">${t.status === 'pending' ? 'pending' : t.status === 'rejected' ? 'rejected' : t.origin === 'ai' ? 'AI' : 'manual'}</span></th>`)}</tr></thead>
        <tbody>${reqs.map((r) => { const st = cov.states[r.id]; return html`<tr class="${st === 'uncovered' ? 'gap' : st === 'partial' ? 'partial' : ''}"><th scope="row"><b>${r.code}</b> ${coverageBadge(st)}<br><span class="small">${r.title}</span></th>${data.tests.map((t) => { const l = linkOf(r.id, t.id); return l
          ? html`<td><button type="button" class="cell ${l.status}" data-act="cell" data-r="${r.id}" data-t="${t.id}" aria-label="${r.code} to ${t.code}: ${l.similarity === null ? 'manual link' : Math.round(l.similarity * 100) + ' percent similarity'}, ${l.status}. Open details">${MARK[l.status]} ${l.similarity === null ? 'M' : Math.round(l.similarity * 100)}</button></td>`
          : html`<td><button type="button" class="cell empty" data-act="cell" data-r="${r.id}" data-t="${t.id}" aria-label="${r.code} to ${t.code}: no link.${canReview ? ' Create link' : ''}">${canReview ? '+' : '·'}</button></td>`; })}</tr>`; })}</tbody></table></div>`;
    }

    function list(reqs, cov) {
      const tById = Object.fromEntries(data.tests.map((t) => [t.id, t]));
      return html`<div class="grid">${reqs.map((r) => { const st = cov.states[r.id]; const ls = data.links.filter((l) => l.requirementId === r.id).sort((a, b) => (b.similarity ?? 1) - (a.similarity ?? 1));
        return html`<article class="card" style="${st === 'uncovered' ? 'border-left:5px solid var(--red)' : st === 'partial' ? 'border-left:5px solid var(--yellow)' : 'border-left:5px solid var(--green)'}" aria-label="${r.code}">
          <div style="display:flex;justify-content:space-between;gap:.5rem;flex-wrap:wrap"><h3><b>${r.code}</b> ${r.title}</h3>${coverageBadge(st)}</div>
          ${ls.length ? html`<div class="table-wrap"><table class="t"><thead><tr><th scope="col">Test</th><th scope="col">Similarity</th><th scope="col">Link</th><th scope="col">Test review</th>${canReview ? html`<th scope="col"><span class="sr-only">Actions</span></th>` : ''}</tr></thead><tbody>${ls.map((l) => { const t = tById[l.testId]; return html`<tr><td><b>${t.code}</b> ${t.title} ${originBadge(t.origin)}</td><td>${simBadge(l.similarity)}</td><td>${statusBadge(l.status)}</td><td>${statusBadge(t.status)}</td>${canReview ? html`<td class="nowrap">${l.status !== 'approved' ? html`<button class="btn btn-sm btn-ok" type="button" data-act="set" data-id="${l.id}" data-s="approved" aria-label="Approve link ${r.code} to ${t.code}">Approve</button> ` : ''}${l.status !== 'rejected' ? html`<button class="btn btn-sm btn-bad" type="button" data-act="set" data-id="${l.id}" data-s="rejected" aria-label="Reject link ${r.code} to ${t.code}">Reject</button>` : ''}</td>` : ''}</tr>`; })}</tbody></table></div>` : html`<p class="muted">No test linked. ${canReview ? html`<a href="#/projects/${pid}/requirements">Generate tests</a> or <button class="btn btn-sm" type="button" data-act="addlink" data-r="${r.id}">Link a test</button>` : ''}</p>`}
        </article>`; })}</div>`;
    }

    async function updateLink(id, status) {
      try { const l = await patch(`/links/${id}`, { status }); const i = data.links.findIndex((x) => x.id === id); data.links[i] = l; draw(); toast(`Link ${status}.`, 'success'); return true; }
      catch (e) { toast(e.message, 'error'); return false; }
    }
    function cellDialog(rid, tid) {
      const r = data.requirements.find((x) => x.id === rid); const t = data.tests.find((x) => x.id === tid); const l = linkOf(rid, tid);
      openModal({
        title: `${r.code} ↔ ${t.code}`, size: 'md',
        body: html`<dl class="kv"><dt>Requirement</dt><dd>${r.title}</dd><dt>Test case</dt><dd>${t.title} ${originBadge(t.origin)} ${statusBadge(t.status)}</dd>
          ${l ? html`<dt>Similarity</dt><dd>${l.similarity === null ? 'Linked manually' : html`${simBadge(l.similarity)} — ${similarityLabel(l.similarity)} semantic match`}</dd><dt>Link status</dt><dd>${statusBadge(l.status)}</dd>` : html`<dt>Link</dt><dd class="muted">No link between these two items.</dd>`}</dl>
          ${l && t.status !== 'approved' ? html`<p class="small muted" style="margin-top:.8rem">${icon('info')} Even with an approved link, the requirement counts as covered only once the test itself is approved.</p>` : ''}
          ${canReview ? html`<div class="modal-actions">${l ? html`${l.status !== 'suggested' ? html`<button class="btn" type="button" data-m="suggested">Reset to suggested</button>` : ''}${l.status !== 'rejected' ? html`<button class="btn btn-bad" type="button" data-m="rejected">Reject link</button>` : ''}${l.status !== 'approved' ? html`<button class="btn btn-primary" type="button" data-m="approved">Approve link</button>` : ''}` : html`<button class="btn btn-primary" type="button" data-m="create">Create manual link</button>`}</div>` : html`<p class="small muted">Your role is read-only.</p>`}`,
        onMount(el, close) {
          el.querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => busy(b, async () => {
            if (b.dataset.m === 'create') {
              try { const nl = await post('/links', { requirementId: rid, testId: tid }); data.links.push(nl); close(); draw(); toast('Manual link created.', 'success'); } catch (e) { toast(e.field('testId') || e.message, 'error'); }
            } else if (await updateLink(l.id, b.dataset.m)) close();
          })));
        },
      });
    }
    function addLinkDialog(rid) {
      const r = data.requirements.find((x) => x.id === rid); const avail = data.tests.filter((t) => t.status !== 'rejected' && !linkOf(rid, t.id));
      if (!avail.length) { toast('No unlinked tests available for this requirement.', 'info'); return; }
      openModal({
        title: `Link a test to ${r.code}`, size: 'sm',
        body: html`<form novalidate><div class="field"><label for="lt">Test case</label><select id="lt" name="lt">${avail.map((t) => html`<option value="${t.id}">${t.code} — ${t.title}</option>`)}</select></div><div class="modal-actions"><button type="button" class="btn" data-cancel>Cancel</button><button class="btn btn-primary" type="submit">Create link</button></div></form>`,
        onMount(el, close) {
          el.querySelector('[data-cancel]').onclick = () => close();
          el.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); busy(el.querySelector('[type=submit]'), async () => { try { const nl = await post('/links', { requirementId: rid, testId: el.querySelector('select').value }); data.links.push(nl); close(); draw(); toast('Manual link created.', 'success'); } catch (er) { toast(er.field('testId') || er.message, 'error'); } }); });
        },
      });
    }

    on(body, 'click', '[data-mode]', (e, b) => { mode = b.dataset.mode; draw(); });
    on(body, 'input', '#rq', (e, i) => { opt.q = i.value; draw(); });
    on(body, 'change', '#fg', (e, c) => { opt.gaps = c.checked; draw(); });
    on(body, 'change', '#fr', (e, c) => { opt.review = c.checked; draw(); });
    on(body, 'click', '[data-act=cell]', (e, b) => cellDialog(b.dataset.r, b.dataset.t));
    on(body, 'click', '[data-act=set]', (e, b) => busy(b, () => updateLink(b.dataset.id, b.dataset.s)));
    on(body, 'click', '[data-act=addlink]', (e, b) => addLinkDialog(b.dataset.r));
    on(body, 'click', '[data-act=aimatch]', (e, b) => busy(b, async () => { try { const r = await post(`/projects/${pid}/rtm/match`, {}); toast(`${r.created} suggested link${r.created === 1 ? '' : 's'} created.`, 'success'); data = await get(`/projects/${pid}/rtm`); draw(); } catch (err) { toast(err.message, 'error'); } }));

    await loadInto(body, () => get(`/projects/${pid}/rtm`), (d) => { data = d; draw(); });
  });
}
