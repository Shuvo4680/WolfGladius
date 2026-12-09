// Reports, verification & download (FR14, FR19). Signing is done by the backend; the UI shows status and lets
// users verify a downloaded file locally by SHA-256 comparison.
import { html, setHtml } from '../utils/html.js';
import { get, post, api } from '../api.js';
import { getUser } from '../store.js';
import { can } from '../utils/rbac.js';
import { field, showErrors, formValues, busy, on, toast, openModal, emptyState, loadingState, errorState, icon } from '../components/ui.js';
import { projectPage } from '../components/projectShell.js';
import { collect, validateRequired } from '../utils/validators.js';
import { formatDate, sha256Hex, compareHash } from '../utils/domain.js';

const safeName = (s) => String(s).replace(/[^\w.\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 80) || 'report';

function generateDialog(pid) {
  return new Promise((resolve) => {
    const m = openModal({
      title: 'Generate report', size: 'sm',
      body: html`<form novalidate><div class="form-error" role="alert" hidden></div>
        ${field({ id: 'name', label: 'Report name', required: true, value: `Quality report ${new Date().toISOString().slice(0, 10)}` })}
        ${field({ id: 'format', label: 'Format', options: [{ value: 'html', label: 'HTML' }, { value: 'pdf', label: 'PDF' }], value: 'html', hint: 'The API generates and signs the report before this request completes.' })}
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Cancel</button><button class="btn btn-primary" type="submit">Generate</button></div></form>`,
      onMount(el, close) {
        const form = el.querySelector('form'); el.querySelector('[data-cancel]').onclick = () => close(null);
        form.addEventListener('submit', async (e) => {
          e.preventDefault(); const v = formValues(form);
          const { ok, errors } = collect({ name: validateRequired('Report name', v.name, { min: 3, max: 100 }) });
          showErrors(form, errors); if (!ok) return;
          await busy(form.querySelector('[type=submit]'), async () => {
            try { close(await post(`/projects/${pid}/reports`, { name: v.name.trim(), format: v.format })); }
            catch (err) { showErrors(form, err.status === 422 && Object.keys(err.errors).length ? err.errors : { _: err.message }); }
          });
        });
      },
    });
    m.done.then(resolve);
  });
}

function verifyDialog(report, serverResult) {
  const st = serverResult.status;
  const tone = st === 'valid' ? 'ok' : st === 'tampered' ? 'danger' : 'warn';
  const text = st === 'valid' ? 'Signature valid — the stored report has not been changed.' : st === 'tampered' ? 'VERIFICATION FAILED — the report no longer matches its signature. Do not trust this file.' : serverResult.message || 'This report is not signed yet.';
  const m = openModal({
    title: `Verify: ${report.name}`, size: 'md',
    body: html`<div class="banner ${tone}" role="alert">${icon(st === 'valid' ? 'check' : 'alert')}<div><b>${text}</b>${serverResult.message && st !== 'unsigned' ? html`<br>${serverResult.message}` : ''}</div></div>
      <dl class="kv"><dt>Algorithm</dt><dd>${serverResult.algorithm || '—'}</dd><dt>Signed at</dt><dd>${formatDate(serverResult.signedAt)}</dd><dt>Signed SHA-256</dt><dd class="mono">${serverResult.sha256 || '—'}</dd></dl>
      <hr style="border:0;border-top:1px solid var(--line);margin:1rem 0">
      <h3>Check a file you hold</h3><p class="small muted">Select the report file you downloaded. Its SHA-256 is computed in your browser (the file is not uploaded) and compared with the signed hash. Any change — even one character — fails.</p>
      <div class="field"><label for="vf">Report file</label><input id="vf" type="file"></div><div id="vres" aria-live="assertive"></div>`,
    onMount(el) {
      el.querySelector('#vf').addEventListener('change', async (e) => {
        const f = e.target.files[0]; const out = el.querySelector('#vres'); if (!f) { out.textContent = ''; return; }
        if (f.size > 25 * 1024 * 1024) { setHtml(out, html`<div class="banner warn">File is larger than 25 MB.</div>`); return; }
        try {
          const h = await sha256Hex(await f.arrayBuffer()); const r = compareHash(serverResult.sha256, h);
          setHtml(out, r === 'match' ? html`<div class="banner ok" role="status">${icon('check')}<div><b>Match.</b> This file is identical to the signed report.<br><span class="mono">${h}</span></div></div>` : html`<div class="banner danger" role="alert">${icon('alert')}<div><b>No match.</b> This file differs from the signed report.<br><span class="mono">${h}</span></div></div>`);
        } catch { setHtml(out, html`<div class="banner danger">Could not read that file.</div>`); }
      });
    },
  });
  return m;
}

export async function reportsPage(view, ctx) {
  await projectPage(view, ctx, 'reports', async (body, project) => {
    const pid = project.id; const canGen = can(getUser().role, 'report.generate');
    let timer = null; let rows = [];
    ctx.onCleanup(() => clearInterval(timer));
    setHtml(body, html`<div class="toolbar"><div class="grow"><p class="muted" style="margin:0">Signed, tamper-evident quality reports. Exports are generated on the API server.</p></div>${canGen ? html`<button class="btn btn-primary" type="button" data-act="gen">+ Generate report</button>` : ''}</div><div id="rl" aria-live="polite"></div>`);
    const box = body.querySelector('#rl');
    function draw() {
      if (!rows.length) { setHtml(box, emptyState({ title: 'No reports yet', text: canGen ? 'Generate your first report to share verifiable evidence.' : 'An Admin or QA engineer can generate reports.', action: canGen ? html`<button class="btn btn-primary" type="button" data-act="gen">+ Generate report</button>` : '' })); return; }
      setHtml(box, html`<div class="table-wrap"><table class="t"><caption class="sr-only">Reports</caption><thead><tr><th scope="col">Report</th><th scope="col">Format</th><th scope="col">Status</th><th scope="col">Created</th><th scope="col">Signature (SHA-256)</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${rows.map((r) => html`<tr><td class="title-cell"><b>${r.name}</b><div class="small muted">by ${r.createdBy}</div></td><td>${r.format.toUpperCase()}</td>
        <td>${r.status === 'ready' ? html`<span class="badge status-approved">${icon('check')}<span>Ready &amp; signed</span></span>` : r.status === 'failed' ? html`<span class="badge status-rejected">${icon('x')}<span>Failed</span></span>` : html`<span class="badge status-pending"><span class="spinner sm" aria-hidden="true"></span><span>Generating…</span></span>`}</td>
        <td class="nowrap">${formatDate(r.createdAt)}</td><td>${r.sha256 ? html`<span class="mono" title="${r.sha256}">${r.sha256.slice(0, 16)}…</span>` : '—'}</td>
        <td class="nowrap">${r.status === 'ready' ? html`<button class="btn btn-sm" type="button" data-act="verify" data-id="${r.id}">${icon('shield')} Verify</button> ${r.format === 'html' ? html`<button class="btn btn-sm" type="button" data-act="preview" data-id="${r.id}">Preview</button> ` : ''}<button class="btn btn-sm" type="button" data-act="dl" data-id="${r.id}">${icon('download')} Download</button>` : ''}</td></tr>`)}</tbody></table></div>`);
    }
    async function load(silent) {
      if (!silent) setHtml(box, loadingState('Loading reports…'));
      try {
        rows = await get(`/projects/${pid}/reports`); draw();
        const pending = rows.some((r) => r.status === 'generating');
        if (pending && !timer) timer = setInterval(() => load(true), 2000);
        if (!pending && timer) { clearInterval(timer); timer = null; }
      } catch (e) { if (!silent) setHtml(box, errorState(e)); else { clearInterval(timer); timer = null; } }
    }
    async function fetchBlob(r) { return api('GET', `/reports/${r.id}/download`, { blob: true }); }
    on(body, 'click', '[data-act=retry]', () => load());
    on(body, 'click', '[data-act=gen]', async () => { const r = await generateDialog(pid); if (r) { toast(r.status === 'ready' ? 'Report generated and signed.' : 'Report request submitted.', 'success'); load(); } });
    on(body, 'click', '[data-act=verify]', (e, b) => busy(b, async () => {
      const r = rows.find((x) => x.id === b.dataset.id);
      try { verifyDialog(r, await get(`/reports/${r.id}/verify`)); } catch (err) { toast(err.message, 'error'); }
    }));
    on(body, 'click', '[data-act=dl]', (e, b) => busy(b, async () => {
      const r = rows.find((x) => x.id === b.dataset.id);
      try {
        const blob = await fetchBlob(r); const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = `${safeName(r.name)}.${r.format}`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
      } catch (err) { toast(err.message, 'error'); }
    }));
    on(body, 'click', '[data-act=preview]', (e, b) => busy(b, async () => {
      const r = rows.find((x) => x.id === b.dataset.id);
      try {
        const text = await (await fetchBlob(r)).text();
        // Sandboxed iframe with no permissions: report HTML cannot run scripts or reach the app.
        const m = openModal({ title: `Preview: ${r.name}`, size: 'lg', body: html`<iframe title="Report preview" sandbox="" style="width:100%;height:60vh;border:1px solid var(--line);border-radius:8px"></iframe>` });
        m.el.querySelector('iframe').srcdoc = text;
      } catch (err) { toast(err.message, 'error'); }
    }));
    await load();
  });
}
