// Requirements & SRS upload (FR3, FR4 trigger, FR18 search/filter).
import { html, setHtml } from '../utils/html.js';
import { get, post, put, del } from '../api.js';
import { getUser } from '../store.js';
import { can } from '../utils/rbac.js';
import { field, showErrors, formValues, busy, on, toast, openModal, confirmDialog, emptyState, loadingState, errorState, icon } from '../components/ui.js';
import { projectPage } from '../components/projectShell.js';
import { collect, validateRequired } from '../utils/validators.js';
import { navigate } from '../router.js';
import { debounce } from '../utils/domain.js';

const TYPES = [{ value: 'FR', label: 'Functional (FR)' }, { value: 'NFR', label: 'Non-functional (NFR)' }];
const PRIOS = ['High', 'Medium', 'Low'].map((p) => ({ value: p, label: p }));
const MAX_SRS_BYTES = 1024 * 1024;

function reqForm(pid, req) {
  return new Promise((resolve) => {
    const editing = !!req;
    const m = openModal({
      title: editing ? `Edit ${req.code}` : 'Add requirement',
      body: html`<form novalidate><div class="form-error" role="alert" hidden></div>
        ${field({ id: 'title', label: 'Requirement (short title)', required: true, value: req?.title, hint: 'e.g. "Users can reset their password by email."' })}
        ${field({ id: 'text', label: 'Details', type: 'textarea', rows: 3, value: req?.text, hint: 'Optional extra detail used by test generation.' })}
        <div class="row">${field({ id: 'type', label: 'Type', options: TYPES, value: req?.type || 'FR' })}${field({ id: 'priority', label: 'Priority', options: PRIOS, value: req?.priority || 'Medium' })}</div>
        ${field({ id: 'module', label: 'Module', value: req?.module || '', hint: 'Used to match requirements to risk scores (e.g. Payments).' })}
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn btn-primary">${editing ? 'Save changes' : 'Add requirement'}</button></div></form>`,
      onMount(el, close) {
        const form = el.querySelector('form'); el.querySelector('[data-cancel]').onclick = () => close(null);
        form.addEventListener('submit', async (e) => {
          e.preventDefault(); const v = formValues(form);
          const { ok, errors } = collect({ title: validateRequired('Requirement', v.title, { min: 5, max: 200 }), module: validateRequired('Module', v.module, { max: 60 }), text: v.text.length > 4000 ? 'Keep details under 4000 characters.' : '' });
          showErrors(form, errors); if (!ok) return;
          await busy(form.querySelector('[type=submit]'), async () => {
            try {
              const payload = { title: v.title.trim(), text: v.text.trim(), type: v.type, priority: v.priority, module: v.module.trim() };
              close(editing ? await put(`/requirements/${req.id}`, payload) : await post(`/projects/${pid}/requirements`, payload));
            } catch (err) { showErrors(form, err.status === 422 && Object.keys(err.errors).length ? err.errors : { _: err.message }); }
          });
        });
      },
    });
    m.done.then(resolve);
  });
}

function srsDialog(pid) {
  return new Promise((resolve) => {
    const m = openModal({
      title: 'Upload SRS text', size: 'lg',
      body: html`<form novalidate><div class="form-error" role="alert" hidden></div>
        <p class="muted small">Paste your SRS requirements or load a plain-text file (.txt / .md, up to 1 MB). PDF/Word import is planned as future work. Do not include real customer data.</p>
        <div class="field"><label for="srsfile">Load from file</label><input id="srsfile" name="srsfile" type="file" accept=".txt,.md,text/plain,text/markdown"><p class="hint" id="srsfile-hint">The file is read in your browser and sent as text.</p><p class="err" id="srsfile-err" role="alert"></p></div>
        ${field({ id: 'text', label: 'SRS text', type: 'textarea', rows: 10, required: true, hint: 'One requirement per line, e.g. “FR1: The system shall …” or “1. The system shall …”.' })}
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn btn-primary">Import requirements</button></div></form>`,
      onMount(el, close) {
        const form = el.querySelector('form'); el.querySelector('[data-cancel]').onclick = () => close(null);
        form.srsfile.addEventListener('change', () => {
          const f = form.srsfile.files[0]; const err = form.querySelector('#srsfile-err'); err.textContent = '';
          if (!f) return;
          if (!/\.(txt|md)$/i.test(f.name)) { err.textContent = 'Only .txt or .md files are supported right now.'; form.srsfile.value = ''; return; }
          if (f.size > MAX_SRS_BYTES) { err.textContent = 'File is larger than 1 MB.'; form.srsfile.value = ''; return; }
          const rd = new FileReader(); rd.onload = () => { form.text.value = String(rd.result); }; rd.onerror = () => { err.textContent = 'Could not read that file.'; }; rd.readAsText(f);
        });
        form.addEventListener('submit', async (e) => {
          e.preventDefault(); const v = formValues(form);
          const { ok, errors } = collect({ text: validateRequired('SRS text', v.text, { min: 10, max: 200000 }) });
          showErrors(form, errors); if (!ok) return;
          await busy(form.querySelector('[type=submit]'), async () => {
            try { close(await post(`/projects/${pid}/requirements/upload`, { text: v.text, filename: form.srsfile.files[0]?.name || null })); }
            catch (err) { showErrors(form, err.status === 422 && Object.keys(err.errors).length ? err.errors : { _: err.message }); }
          });
        });
      },
    });
    m.done.then(resolve);
  });
}

export async function requirementsPage(view, ctx) {
  await projectPage(view, ctx, 'requirements', async (body, project, reload) => {
    const pid = project.id; const role = getUser().role; const canW = can(role, 'requirement.write'); const aiGenerationEnabled = window.WOLF_CONFIG?.FEATURES?.AI_TEST_GENERATION === true;
    setHtml(body, html`
      <div class="toolbar" role="search">
        <div class="field grow"><label for="rq">Search requirements</label><input id="rq" type="search" placeholder="Code, text or module" value="${ctx.query.q || ''}"></div>
        <div class="field"><label for="rt">Type</label><select id="rt"><option value="">All</option><option>FR</option><option>NFR</option></select></div>
        <div class="field"><label for="rp">Priority</label><select id="rp"><option value="">All</option><option>High</option><option>Medium</option><option>Low</option></select></div>
        <div class="field"><label for="rm">Module</label><select id="rm"><option value="">All</option></select></div>
        ${canW ? html`<div class="actions"><button class="btn" type="button" data-act="srs">Upload SRS</button><button class="btn" type="button" data-act="add">+ Add</button>${aiGenerationEnabled ? html`<button class="btn btn-primary" type="button" data-act="gen">${icon('spark')} Generate tests with AI</button>` : html`<span class="small muted">AI test generation is not configured.</span>`}</div>` : ''}
      </div>
      <div id="rlist" aria-live="polite"></div>`);
    const list = body.querySelector('#rlist'); let all = [];
    const f = { q: body.querySelector('#rq'), t: body.querySelector('#rt'), p: body.querySelector('#rp'), m: body.querySelector('#rm') };
    function draw() {
      const q = f.q.value.trim().toLowerCase();
      const rows = all.filter((r) => (!q || `${r.code} ${r.title} ${r.text} ${r.module}`.toLowerCase().includes(q)) && (!f.t.value || r.type === f.t.value) && (!f.p.value || r.priority === f.p.value) && (!f.m.value || r.module === f.m.value));
      if (!all.length) { setHtml(list, emptyState({ title: 'No requirements yet', text: canW ? 'Add requirements manually or upload SRS text to import many at once.' : 'An Admin or QA engineer needs to add requirements.', action: canW ? html`<button class="btn btn-primary" type="button" data-act="srs">Upload SRS</button>` : '' })); return; }
      if (!rows.length) { setHtml(list, emptyState({ title: 'No requirements match your filters', text: 'Clear the search or filters to see all requirements.' })); return; }
      setHtml(list, html`<p class="small muted" role="status">Showing ${rows.length} of ${all.length}</p><div class="table-wrap"><table class="t"><caption class="sr-only">Requirements</caption><thead><tr><th scope="col">Code</th><th scope="col">Requirement</th><th scope="col">Type</th><th scope="col">Module</th><th scope="col">Priority</th><th scope="col">Source</th>${canW ? html`<th scope="col"><span class="sr-only">Actions</span></th>` : ''}</tr></thead><tbody>${rows.map((r) => html`<tr><td class="nowrap"><b>${r.code}</b></td><td class="title-cell">${r.title}</td><td>${r.type}</td><td>${r.module}</td><td>${r.priority}</td><td>${r.source === 'srs' ? html`<span class="badge origin-manual">SRS import</span>` : html`<span class="badge origin-manual">Manual</span>`}</td>${canW ? html`<td class="nowrap"><button class="btn btn-sm" type="button" data-act="edit" data-id="${r.id}">Edit</button> <button class="btn btn-sm btn-bad" type="button" data-act="del" data-id="${r.id}">Delete</button></td>` : ''}</tr>`)}</tbody></table></div>`);
    }
    async function load() {
      setHtml(list, loadingState('Loading requirements…'));
      try {
        all = await get(`/projects/${pid}/requirements`);
        const mods = [...new Set(all.map((r) => r.module))].sort(); const cur = f.m.value;
        setHtml(f.m, html`<option value="">All</option>${mods.map((m) => html`<option>${m}</option>`)}`); f.m.value = mods.includes(cur) ? cur : '';
        draw();
      } catch (e) { setHtml(list, errorState(e)); }
    }
    Object.values(f).forEach((el) => el.addEventListener(el.tagName === 'INPUT' ? 'input' : 'change', debounce(draw, 150)));
    on(body, 'click', '[data-act=retry]', load);
    on(body, 'click', '[data-act=add]', async () => { const r = await reqForm(pid, null); if (r) { toast(`${r.code} added.`, 'success'); load(); } });
    on(body, 'click', '[data-act=edit]', async (e, b) => { const r = await reqForm(pid, all.find((x) => x.id === b.dataset.id)); if (r) { toast(`${r.code} updated.`, 'success'); load(); } });
    on(body, 'click', '[data-act=del]', async (e, b) => {
      const r = all.find((x) => x.id === b.dataset.id);
      if (!(await confirmDialog({ title: 'Delete requirement?', message: `${r.code} and its test links will be removed. Test cases themselves are kept.`, confirmLabel: 'Delete', danger: true }))) return;
      try { await del(`/requirements/${r.id}`); toast(`${r.code} deleted.`, 'success'); load(); } catch (err) { toast(err.message, 'error'); }
    });
    on(body, 'click', '[data-act=srs]', async () => { const r = await srsDialog(pid); if (r) { toast(`${r.created} requirement${r.created === 1 ? '' : 's'} imported.`, 'success'); load(); } });
    on(body, 'click', '[data-act=gen]', async (e, btn) => {
      if (!(await confirmDialog({ title: 'Generate test cases with AI?', message: 'The AI will draft tests for requirements that have none. Drafts stay “Pending review” until a person approves them. Requirement text is checked for personal data by the privacy service before it leaves the platform.', confirmLabel: 'Generate drafts' }))) return;
      await busy(btn, async () => {
        try { const r = await post(`/projects/${pid}/tests/generate`, {}); toast(`${r.created} test draft${r.created === 1 ? '' : 's'} created — review them now.`, 'success'); navigate(`/projects/${pid}/tests?status=pending`); }
        catch (err) { toast(err.status === 422 ? (err.field('requirements') || err.message) : err.message, 'error'); }
      });
    });
    await load();
  });
}
