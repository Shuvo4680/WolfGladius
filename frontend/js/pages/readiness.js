// Readiness & Legion Score (FR15-FR17). Missing components are ALWAYS shown, never hidden (FR16).
import { html, setHtml } from '../utils/html.js';
import { get, put } from '../api.js';
import { getUser } from '../store.js';
import { can } from '../utils/rbac.js';
import { busy, on, toast, emptyState, progressBar, icon, field, showErrors } from '../components/ui.js';
import { projectPage, loadInto } from '../components/projectShell.js';
import { SCORE_COMPONENTS, scoreBand, formatDate } from '../utils/domain.js';
import { validateWeights } from '../utils/validators.js';

const BAND = { green: ['Ready', 'check'], yellow: ['Needs attention', 'minus'], red: ['Not ready', 'alert'], unknown: ['Not scored', 'info'] };
const bandBadge = (b) => html`<span class="badge risk-${b}">${icon(BAND[b][1])}<span>${BAND[b][0]}</span></span>`;

function compCell(v) {
  return v === null || v === undefined
    ? html`<span class="chip missing" title="No data for this component yet">Missing</span>`
    : html`<span class="chip ok">${Math.round(v)}</span>`;
}

export async function readinessPage(view, ctx) {
  await projectPage(view, ctx, 'readiness', async (body, project) => {
    const pid = project.id; const canEdit = can(getUser().role, 'weights.edit');
    function draw(d, reload) {
      const band = scoreBand(d.overall); const partialRows = d.rows.filter((r) => r.partial).length;
      const avail = SCORE_COMPONENTS.map((c) => ({ ...c, have: d.rows.filter((r) => r.components[c.key] !== null && r.components[c.key] !== undefined).length }));
      setHtml(body, html`
        <div class="grid cols-2">
          <section class="card" aria-labelledby="oh"><h2 id="oh">Overall Legion Score</h2>
            ${d.overall === null ? html`<p class="score-ring">—</p><p class="muted">Not enough data to calculate a score.</p>` : html`<p class="score-ring" style="color:var(--${band === 'green' ? 'green-ink' : band === 'yellow' ? 'yellow-ink' : 'red-ink'})">${d.overall}<span class="small muted"> / 100</span></p>${progressBar(d.overall, band === 'unknown' ? 'gray' : band, 'Overall score')}<p style="margin-top:.5rem">${bandBadge(band)}</p>`}
            ${partialRows ? html`<div class="banner warn" role="note" style="margin-top:.8rem">${icon('alert')}<div><b>Partial evidence.</b> ${partialRows} of ${d.rows.length} requirements are missing at least one component. Missing parts are shown below, not treated as zero.</div></div>` : ''}
          </section>
          <section class="card" aria-labelledby="ch"><h2 id="ch">Evidence available</h2>
            <ul style="list-style:none;padding:0;margin:0;display:grid;gap:.6rem">${avail.map((c) => html`<li><div style="display:flex;justify-content:space-between"><span>${c.label}</span><span class="small ${c.have === d.rows.length ? '' : 'muted'}"><b>${c.have}</b> of ${d.rows.length} requirements</span></div>${progressBar(d.rows.length ? (c.have / d.rows.length) * 100 : 0, c.have === d.rows.length ? 'green' : c.have === 0 ? 'red' : 'yellow', `${c.label} data available`)}${c.have < d.rows.length ? html`<span class="small" style="color:var(--red-ink)">${d.rows.length - c.have} missing</span>` : ''}</li>`)}</ul>
          </section>
        </div>
        <section class="card" style="margin-top:1rem" aria-labelledby="sh"><h2 id="sh">Release summary</h2>
          ${d.summary ? html`<div class="banner info" role="note">AI-generated text. It supports, but never replaces, a human release decision.</div><p>${d.summary.text}</p><p class="small muted">Generated ${formatDate(d.summary.generatedAt)} · ${d.summary.model} · ${d.summary.reviewed ? 'Reviewed by a person' : 'Not yet reviewed by a person'}</p>` : emptyState({ title: 'AI summary not configured', text: 'This backend calculates coverage and recorded pass-rate evidence only. No AI summary service is connected.' })}
        </section>
        <section style="margin-top:1rem" aria-labelledby="th"><h2 id="th">Score per requirement</h2>
          ${d.rows.length ? html`<div class="table-wrap"><table class="t"><caption class="sr-only">Legion Score per requirement with its four components</caption><thead><tr><th scope="col">Requirement</th><th scope="col">Score</th>${SCORE_COMPONENTS.map((c) => html`<th scope="col">${c.label} <span class="muted">(${d.weights[c.key]}%)</span></th>`)}</tr></thead><tbody>${d.rows.map((r) => html`<tr><td class="title-cell"><b>${r.code}</b> ${r.title}</td><td class="nowrap">${r.score === null ? html`<span class="chip missing">Not scored</span>` : html`<b>${r.score}</b> ${bandBadge(scoreBand(r.score))}`}${r.partial && r.score !== null ? html`<div class="small" style="color:var(--red-ink)">Partial: ${r.missing.length} missing</div>` : ''}</td>${SCORE_COMPONENTS.map((c) => html`<td>${compCell(r.components[c.key])}</td>`)}</tr>`)}</tbody></table></div>
          <p class="small muted">Scores average only the components that have data (weights renormalised). “Missing” means no evidence exists yet — it does not mean 0.</p>` : emptyState({ title: 'No requirements', text: 'Add requirements to see readiness.' })}
        </section>
        <section class="card" style="margin-top:1rem" aria-labelledby="wh"><h2 id="wh">Score weights</h2>
          <p class="small muted">Weights apply to every project in this workspace. ${canEdit ? '' : 'Only an Admin can change them.'}</p>
          <form novalidate id="wf"><div class="form-error" role="alert" hidden></div>
            <div class="grid cols-4">${SCORE_COMPONENTS.map((c) => field({ id: c.key, label: `${c.label} (%)`, type: 'number', value: d.weights[c.key], min: 0, max: 100 }))}</div>
            <p id="wt" class="small" role="status"></p>
            ${canEdit ? html`<button class="btn btn-primary" type="submit">Save weights</button>` : ''}</form></section>`);
      const form = body.querySelector('#wf'); const tot = body.querySelector('#wt');
      if (!canEdit) form.querySelectorAll('input').forEach((i) => { i.disabled = true; });
      const read = () => Object.fromEntries(SCORE_COMPONENTS.map((c) => [c.key, form[c.key].value === '' ? NaN : Number(form[c.key].value)]));
      const upd = () => { const w = read(); const sum = Object.values(w).reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0); tot.textContent = `Total: ${sum}% ${sum === 100 ? '✓' : '(must be 100)'}`; };
      form.addEventListener('input', upd); upd();
      form.addEventListener('submit', async (e) => {
        e.preventDefault(); const w = read(); const msg = validateWeights(w);
        if (msg) { showErrors(form, { _: msg }); return; } showErrors(form, {});
        await busy(form.querySelector('[type=submit]'), async () => {
          try { await put('/settings/legion-weights', w); toast('Weights saved. Scores recalculated.', 'success'); reload(); }
          catch (err) { showErrors(form, Object.keys(err.errors).length ? err.errors : { _: err.message }); }
        });
      });
    }
    await loadInto(body, () => get(`/projects/${pid}/readiness`), draw);
  });
}
