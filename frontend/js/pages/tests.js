// Test case management with human review states (FR3, FR4) and AI vs manual indicators.
import { html, setHtml } from '../utils/html.js';
import { get, post, put, patch, del } from '../api.js';
import { getUser } from '../store.js';
import { can } from '../utils/rbac.js';
import { field, showErrors, formValues, busy, on, toast, openModal, confirmDialog, emptyState, loadingState, errorState, statusBadge, originBadge, resultBadge, icon } from '../components/ui.js';
import { projectPage } from '../components/projectShell.js';
import { collect, validateRequired } from '../utils/validators.js';
import { debounce, formatDate } from '../utils/domain.js';

function rejectDialog(count) {
  return new Promise((resolve) => {
    const m = openModal({
      title: count > 1 ? `Reject ${count} test cases` : 'Reject test case', size: 'sm',
      body: html`<form novalidate><div class="form-error" role="alert" hidden></div>
        ${field({ id: 'reason', label: 'Reason', type: 'textarea', rows: 3, required: true, hint: 'Recorded in the audit log and helps improve future AI drafts.' })}
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn btn-danger">Reject</button></div></form>`,
      onMount(el, close) {
        const form = el.querySelector('form'); el.querySelector('[data-cancel]').onclick = () => close(null);
        form.addEventListener('submit', (e) => {
          e.preventDefault(); const { ok, errors } = collect({ reason: validateRequired('Reason', formValues(form).reason, { min: 3, max: 500 }) });
          showErrors(form, errors); if (ok) close(formValues(form).reason.trim());
        });
      },
    });
    m.done.then(resolve);
  });
}

function newTestDialog(pid, existing = null) {
  return new Promise((resolve) => {
    const editing = !!existing;
    const m = openModal({
      title: editing ? `Edit ${existing.code}` : 'Add manual test case',
      body: html`<form novalidate><div class="form-error" role="alert" hidden></div>
        ${field({ id: 'title', label: 'Title', required: true, value: existing?.title || '' })}${field({ id: 'module', label: 'Module', required: true, value: existing?.module || 'General', hint: 'e.g. Payments' })}
        ${field({ id: 'steps', label: 'Steps', type: 'textarea', rows: 4, value: (existing?.steps || []).join('\n'), hint: 'One step per line.' })}${field({ id: 'expected', label: 'Expected result', type: 'textarea', rows: 2, required: true, value: existing?.expected || '' })}
        <p class="small muted">${editing ? 'Changes are saved to this test case.' : 'Manual tests you write are saved as approved. Do not include real personal data.'}</p>
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn btn-primary">${editing ? 'Save changes' : 'Add test case'}</button></div></form>`,
      onMount(el, close) {
        const form = el.querySelector('form'); el.querySelector('[data-cancel]').onclick = () => close(null);
        form.addEventListener('submit', async (e) => {
          e.preventDefault(); const v = formValues(form);
          const { ok, errors } = collect({ title: validateRequired('Title', v.title, { min: 5, max: 200 }), module: validateRequired('Module', v.module, { max: 60 }), expected: validateRequired('Expected result', v.expected, { min: 3, max: 1000 }) });
          showErrors(form, errors); if (!ok) return;
          await busy(form.querySelector('[type=submit]'), async () => {
            try { const payload = { title: v.title.trim(), module: v.module.trim(), steps: v.steps, expected: v.expected.trim() }; close(editing ? await put(`/tests/${existing.id}`, payload) : await post(`/projects/${pid}/tests`, payload)); }
            catch (err) { showErrors(form, err.status === 422 && Object.keys(err.errors).length ? err.errors : { _: err.message }); }
          });
        });
      },
    });
    m.done.then(resolve);
  });
}


function executionDialog(test) {
  return new Promise((resolve) => {
    const m = openModal({
      title: `Record execution · ${test.code}`,
      body: html`<form novalidate><div class="form-error" role="alert" hidden></div>
        ${field({ id: 'result', label: 'Execution result', options: [{ value: 'pass', label: 'Pass' }, { value: 'fail', label: 'Fail' }], value: 'pass' })}
        ${field({ id: 'duration', label: 'Duration (milliseconds)', type: 'number', hint: 'Optional. Enter the measured execution duration.' })}
        ${field({ id: 'runner', label: 'Runner', value: 'manual', hint: 'e.g. manual, Selenium, Playwright' })}
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn btn-primary">Save execution</button></div></form>`,
      onMount(el, close) {
        const form = el.querySelector('form');
        el.querySelector('[data-cancel]').onclick = () => close(null);
        form.addEventListener('submit', async (e) => {
          e.preventDefault(); const v = formValues(form);
          const duration = v.duration.trim() === '' ? null : Number(v.duration);
          const errors = {};
          if (duration !== null && (!Number.isInteger(duration) || duration < 0 || duration > 86400000)) errors.duration = 'Enter a whole number between 0 and 86400000.';
          if (v.runner.trim().length > 80) errors.runner = 'Keep the runner name under 80 characters.';
          showErrors(form, errors); if (Object.keys(errors).length) return;
          await busy(form.querySelector('[type=submit]'), async () => {
            try { close(await post(`/tests/${test.id}/executions`, { result: v.result, durationMs: duration, runner: v.runner.trim() || 'manual' })); }
            catch (err) { showErrors(form, err.status === 422 && Object.keys(err.errors).length ? err.errors : { _: err.message }); }
          });
        });
      },
    });
    m.done.then(resolve);
  });
}

export async function testsPage(view, ctx) {
  await projectPage(view, ctx, 'tests', async (body, project) => {
    const pid = project.id; const canReview = can(getUser().role, 'test.review'); const canW = can(getUser().role, 'test.write');
    setHtml(body, html`
      <div id="banner"></div>
      <div class="toolbar" role="search">
        <div class="field grow"><label for="tq">Search test cases</label><input id="tq" type="search" placeholder="Code, title or module" value="${ctx.query.q || ''}"></div>
        <div class="field"><label for="ts">Review status</label><select id="ts"><option value="">All</option><option value="pending">Pending review</option><option value="approved">Approved</option><option value="rejected">Rejected</option></select></div>
        <div class="field"><label for="to">Origin</label><select id="to"><option value="">All</option><option value="ai">AI-generated</option><option value="manual">Manual</option></select></div>
        <div class="field"><label for="tm">Module</label><select id="tm"><option value="">All</option></select></div>
        ${canW ? html`<div class="actions"><button class="btn" type="button" data-act="add">+ Add manual test</button></div>` : ''}
      </div>
      ${canReview ? html`<div class="actions" id="bulk" style="margin-bottom:.6rem" hidden><span id="selcount" class="small" role="status"></span><button class="btn btn-sm btn-ok" type="button" data-act="bulk-approve">${icon('check')} Approve selected</button><button class="btn btn-sm btn-bad" type="button" data-act="bulk-reject">${icon('x')} Reject selected</button></div>` : ''}
      <div id="tlist" aria-live="polite"></div>`);
    const list = body.querySelector('#tlist');
    const f = { q: body.querySelector('#tq'), s: body.querySelector('#ts'), o: body.querySelector('#to'), m: body.querySelector('#tm') };
    if (['pending', 'approved', 'rejected'].includes(ctx.query.status)) f.s.value = ctx.query.status;
    let all = []; const selected = new Set();

    function bulkBar() {
      const bar = body.querySelector('#bulk'); if (!bar) return;
      bar.hidden = selected.size === 0; body.querySelector('#selcount').textContent = `${selected.size} selected`;
    }
    function visible() {
      const q = f.q.value.trim().toLowerCase();
      return all.filter((t) => (!q || `${t.code} ${t.title} ${t.module}`.toLowerCase().includes(q)) && (!f.s.value || t.status === f.s.value) && (!f.o.value || t.origin === f.o.value) && (!f.m.value || t.module === f.m.value));
    }
    function draw() {
      const pend = all.filter((t) => t.status === 'pending').length;
      setHtml(body.querySelector('#banner'), pend ? html`<div class="banner info" role="note">${icon('spark')}<div><b>${pend} test case${pend === 1 ? '' : 's'} awaiting review.</b> AI drafts can be wrong or incomplete — a person must approve them before they are used.${canReview ? '' : ' Only Admin or QA roles can review.'}</div></div>` : '');
      const rows = visible();
      if (!all.length) { setHtml(list, emptyState({ title: 'No test cases yet', text: 'Add a manual test case to start building your test suite. AI generation is not enabled for this backend.' , action: html`<a class="btn btn-primary" href="#/projects/${pid}/requirements">Go to requirements</a>` })); return; }
      if (!rows.length) { setHtml(list, emptyState({ title: 'No test cases match your filters', text: 'Clear the search or filters.' })); return; }
      const allChecked = rows.every((r) => selected.has(r.id));
      setHtml(list, html`<p class="small muted" role="status">Showing ${rows.length} of ${all.length}</p><div class="table-wrap"><table class="t"><caption class="sr-only">Test cases</caption><thead><tr>${canReview ? html`<th scope="col"><input type="checkbox" data-act="selall" aria-label="Select all visible test cases" ${allChecked ? 'checked' : ''}></th>` : ''}<th scope="col">Code</th><th scope="col">Test case</th><th scope="col">Origin</th><th scope="col">Module</th><th scope="col">Review</th><th scope="col">Last run</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${rows.map((t) => html`<tr>${canReview ? html`<td><input type="checkbox" data-act="sel" data-id="${t.id}" aria-label="Select ${t.code}" ${selected.has(t.id) ? 'checked' : ''}></td>` : ''}<td class="nowrap"><b>${t.code}</b></td><td class="title-cell">${t.title}</td><td>${originBadge(t.origin)}</td><td>${t.module}</td><td>${statusBadge(t.status)}</td><td>${resultBadge(t.lastResult)}</td><td class="nowrap"><button class="btn btn-sm" type="button" data-act="view" data-id="${t.id}">View</button>${canW ? html` <button class="btn btn-sm" type="button" data-act="edit" data-id="${t.id}">Edit</button> <button class="btn btn-sm btn-bad" type="button" data-act="delete" data-id="${t.id}">Delete</button>` : ''}${canW && t.status === 'approved' ? html` <button class="btn btn-sm btn-ok" type="button" data-act="run" data-id="${t.id}">Run</button>` : ''}${canReview && t.status !== 'approved' ? html` <button class="btn btn-sm btn-ok" type="button" data-act="approve" data-id="${t.id}" aria-label="Approve ${t.code}">Approve</button>` : ''}${canReview && t.status !== 'rejected' ? html` <button class="btn btn-sm btn-bad" type="button" data-act="reject" data-id="${t.id}" aria-label="Reject ${t.code}">Reject</button>` : ''}</td></tr>`)}</tbody></table></div>`);
      bulkBar();
    }
    async function load() {
      setHtml(list, loadingState('Loading test cases…'));
      try {
        all = await get(`/projects/${pid}/tests`); selected.clear();
        const mods = [...new Set(all.map((t) => t.module))].sort(); const cur = f.m.value;
        setHtml(f.m, html`<option value="">All</option>${mods.map((m) => html`<option>${m}</option>`)}`); f.m.value = mods.includes(cur) ? cur : '';
        draw();
      } catch (e) { setHtml(list, errorState(e)); }
    }
    async function setStatus(ids, status, reason) {
      let ok = 0; const failed = [];
      for (const id of ids) { try { const r = await patch(`/tests/${id}/review`, { status, reason }); const i = all.findIndex((t) => t.id === id); if (i >= 0) all[i] = r; ok++; } catch (e) { failed.push(`${all.find((t) => t.id === id)?.code}: ${e.message}`); } }
      selected.clear(); draw();
      if (ok) toast(`${ok} test case${ok === 1 ? '' : 's'} ${status}.`, 'success');
      if (failed.length) toast(`Could not update ${failed.length}: ${failed[0]}`, 'error');
    }
    Object.values(f).forEach((el) => el.addEventListener(el.tagName === 'INPUT' ? 'input' : 'change', debounce(draw, 150)));
    on(body, 'click', '[data-act=retry]', load);
    on(body, 'change', '[data-act=sel]', (e, c) => { c.checked ? selected.add(c.dataset.id) : selected.delete(c.dataset.id); bulkBar(); });
    on(body, 'change', '[data-act=selall]', (e, c) => { visible().forEach((t) => (c.checked ? selected.add(t.id) : selected.delete(t.id))); draw(); });
    on(body, 'click', '[data-act=approve]', (e, b) => busy(b, () => setStatus([b.dataset.id], 'approved')));
    on(body, 'click', '[data-act=reject]', async (e, b) => { const r = await rejectDialog(1); if (r) await setStatus([b.dataset.id], 'rejected', r); });
    on(body, 'click', '[data-act=bulk-approve]', (e, b) => busy(b, () => setStatus([...selected], 'approved')));
    on(body, 'click', '[data-act=bulk-reject]', async () => { const r = await rejectDialog(selected.size); if (r) await setStatus([...selected], 'rejected', r); });
    on(body, 'click', '[data-act=add]', async () => { const t = await newTestDialog(pid); if (t) { toast(`${t.code} added.`, 'success'); load(); } });
    on(body, 'click', '[data-act=edit]', async (e, b) => { const t = await newTestDialog(pid, all.find((x) => x.id === b.dataset.id)); if (t) { toast(`${t.code} updated.`, 'success'); load(); } });
    on(body, 'click', '[data-act=delete]', async (e, b) => { const t = all.find((x) => x.id === b.dataset.id); if (!(await confirmDialog({ title: 'Delete test case?', message: `${t.code} and its traceability links and execution records will be removed.`, confirmLabel: 'Delete test case', danger: true }))) return; try { await del(`/tests/${t.id}`); toast(`${t.code} deleted.`, 'success'); load(); } catch (err) { toast(err.message, 'error'); } });
    on(body, 'click', '[data-act=run]', async (e, b) => { const t = all.find((x) => x.id === b.dataset.id); const result = await executionDialog(t); if (result) { toast(`${t.code} execution recorded.`, 'success'); load(); } });
    on(body, 'click', '[data-act=view]', (e, b) => {
      const t = all.find((x) => x.id === b.dataset.id);
      const m = openModal({
        title: `${t.code} — ${t.title}`, size: 'md',
        body: html`<div class="chips" style="margin-bottom:.8rem">${originBadge(t.origin)} ${statusBadge(t.status)} ${resultBadge(t.lastResult)}</div>
          <dl class="kv"><dt>Module</dt><dd>${t.module}</dd><dt>Created</dt><dd>${formatDate(t.createdAt)}</dd><dt>Reviewed by</dt><dd>${t.reviewedBy || 'Not reviewed yet'}</dd>${t.rejectReason ? html`<dt>Reject reason</dt><dd>${t.rejectReason}</dd>` : ''}</dl>
          <h3 style="margin-top:1rem">Steps</h3>${t.steps.length ? html`<ol class="steps">${t.steps.map((s) => html`<li>${s}</li>`)}</ol>` : html`<p class="muted">No steps recorded.</p>`}
          <h3>Expected result</h3><p>${t.expected}</p>
          ${t.origin === 'ai' ? html`<p class="small muted">${icon('spark')} Drafted by AI. Check that steps and expected result are correct before approving.</p>` : ''}
          ${canReview ? html`<div class="modal-actions">${t.status !== 'rejected' ? html`<button class="btn btn-bad" type="button" data-m="reject">Reject</button>` : ''}${t.status !== 'approved' ? html`<button class="btn btn-primary" type="button" data-m="approve">Approve</button>` : ''}</div>` : ''}`,
        onMount(el, close) {
          el.querySelector('[data-m=approve]')?.addEventListener('click', async () => { close(); await setStatus([t.id], 'approved'); });
          el.querySelector('[data-m=reject]')?.addEventListener('click', async () => { const r = await rejectDialog(1); if (r) { close(); await setStatus([t.id], 'rejected', r); } });
        },
      });
    });
    await load();
  });
}
