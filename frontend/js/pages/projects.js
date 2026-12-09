// Project list + create/edit/delete (FR3, FR18).
import { html, setHtml } from '../utils/html.js';
import { get, post, put, del } from '../api.js';
import { getUser } from '../store.js';
import { can } from '../utils/rbac.js';
import { field, showErrors, formValues, busy, on, toast, openModal, confirmDialog, emptyState, errorState, loadingState, progressBar } from '../components/ui.js';
import { navigate } from '../router.js';
import { collect, validateRequired } from '../utils/validators.js';
import { debounce } from '../utils/domain.js';

export function projectForm(project) {
  return new Promise((resolve) => {
    const editing = !!project;
    const m = openModal({
      title: editing ? 'Edit project' : 'New project',
      body: html`<form novalidate><div class="form-error" role="alert" hidden></div>
        ${field({ id: 'name', label: 'Project name', required: true, value: project?.name })}
        ${field({ id: 'description', label: 'Description', type: 'textarea', rows: 3, value: project?.description, hint: 'Optional. What is being tested?' })}
        ${editing ? field({ id: 'status', label: 'Status', value: project.status, options: [{ value: 'active', label: 'Active' }, { value: 'archived', label: 'Archived' }] }) : ''}
        <div class="modal-actions"><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn btn-primary">${editing ? 'Save changes' : 'Create project'}</button></div></form>`,
      onMount(el, close) {
        const form = el.querySelector('form'); el.querySelector('[data-cancel]').onclick = () => close(null);
        form.addEventListener('submit', async (e) => {
          e.preventDefault(); const v = formValues(form);
          const { ok, errors } = collect({ name: validateRequired('Project name', v.name, { min: 2, max: 100 }), description: v.description.length > 1000 ? 'Keep the description under 1000 characters.' : '' });
          showErrors(form, errors); if (!ok) return;
          await busy(form.querySelector('[type=submit]'), async () => {
            try {
              const saved = editing ? await put(`/projects/${project.id}`, { name: v.name.trim(), description: v.description.trim(), status: v.status }) : await post('/projects', { name: v.name.trim(), description: v.description.trim() });
              close(saved);
            } catch (err) { showErrors(form, err.status === 422 && Object.keys(err.errors).length ? err.errors : { _: err.message }); }
          });
        });
      },
    });
    m.done.then(resolve);
  });
}

export async function projectsPage(view, ctx) {
  const user = getUser(); const canWrite = can(user.role, 'project.write'); const canDelete = can(user.role, 'project.delete');
  setHtml(view, html`<div class="page-head"><div><h1>Projects</h1><p>Each project holds requirements, test cases and results.</p></div>
    <div class="actions">${canWrite ? html`<button class="btn btn-primary" type="button" data-act="new">+ New project</button>` : ''}</div></div>
    <div class="toolbar" role="search"><div class="field grow"><label for="pq">Search projects</label><input id="pq" type="search" placeholder="Name or description"></div>
    <div class="field"><label for="ps">Status</label><select id="ps"><option value="all">All</option><option value="active">Active</option><option value="archived">Archived</option></select></div></div>
    <div id="list" aria-live="polite"></div>`);
  const list = view.querySelector('#list'); const q = view.querySelector('#pq'); const s = view.querySelector('#ps');
  async function load() {
    setHtml(list, loadingState('Loading projects…'));
    try {
      const rows = await get('/projects', { query: { q: q.value.trim(), status: s.value } });
      if (!rows.length) { setHtml(list, emptyState({ title: q.value || s.value !== 'all' ? 'No projects match your filters' : 'No projects yet', text: q.value || s.value !== 'all' ? 'Try clearing the search or status filter.' : canWrite ? 'Create your first project to start adding requirements.' : 'Ask an Admin or QA engineer to create one.', action: canWrite && !q.value ? html`<button class="btn btn-primary" data-act="new" type="button">+ New project</button>` : '' })); return; }
      setHtml(list, html`<div class="grid cols-3">${rows.map((p) => html`<article class="card" aria-labelledby="p-${p.id}">
        <h2 id="p-${p.id}"><a href="#/projects/${p.id}">${p.name}</a></h2><p class="muted small">${p.description || 'No description.'}</p>
        <p class="small">${p.requirementCount} requirements · ${p.testCount} tests${p.pendingTests ? html` · <b>${p.pendingTests} pending review</b>` : ''}</p>
        <div class="small">Coverage ${p.coveragePct}%</div>${progressBar(p.coveragePct, p.coveragePct >= 80 ? 'green' : p.coveragePct >= 60 ? 'yellow' : 'red', `Coverage ${p.coveragePct}%`)}
        <div class="actions" style="margin-top:.8rem"><a class="btn btn-sm" href="#/projects/${p.id}">Open</a>
          ${canWrite ? html`<button class="btn btn-sm" type="button" data-act="edit" data-id="${p.id}">Edit</button>` : ''}
          ${canDelete ? html`<button class="btn btn-sm btn-bad" type="button" data-act="delete" data-id="${p.id}" data-name="${p.name}">Delete</button>` : ''}</div></article>`)}</div>`);
      list._rows = rows;
    } catch (e) { setHtml(list, errorState(e)); }
  }
  q.addEventListener('input', debounce(load, 250)); s.addEventListener('change', load);
  on(view, 'click', '[data-act=retry]', load);
  on(view, 'click', '[data-act=new]', async () => { const p = await projectForm(null); if (p) { toast('Project created.', 'success'); navigate(`/projects/${p.id}`); } });
  on(view, 'click', '[data-act=edit]', async (e, b) => { const p = await projectForm(list._rows.find((x) => x.id === b.dataset.id)); if (p) { toast('Project updated.', 'success'); load(); } });
  on(view, 'click', '[data-act=delete]', async (e, b) => {
    if (!(await confirmDialog({ title: 'Delete project?', message: `“${b.dataset.name}” and all its requirements, tests and links will be permanently removed.`, confirmLabel: 'Delete project', danger: true }))) return;
    try { await del(`/projects/${b.dataset.id}`); toast('Project deleted.', 'success'); load(); } catch (err) { toast(err.message, 'error'); }
  });
  await load();
  if (ctx.query.new && canWrite) { const p = await projectForm(null); if (p) { toast('Project created.', 'success'); navigate(`/projects/${p.id}`); } else navigate('/projects', { replace: true }); }
}
