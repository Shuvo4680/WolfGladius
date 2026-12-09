// Admin-only: view workspace users and change roles (FR1). API must enforce the same rule.
import { html, setHtml } from '../utils/html.js';
import { get, patch } from '../api.js';
import { getUser } from '../store.js';
import { loadingState, errorState, toast, on } from '../components/ui.js';
import { ROLES } from '../utils/rbac.js';

export async function usersPage(view) {
  setHtml(view, html`<div class="page-head"><div><h1>Users & roles</h1><p>Admin: full access · QA: create and review · Viewer: read-only.</p></div></div><div id="ul" aria-live="polite"></div>`);
  const box = view.querySelector('#ul'); const me = getUser();
  async function load() {
    setHtml(box, loadingState());
    try {
      const users = await get('/users');
      setHtml(box, html`<div class="table-wrap"><table class="t"><caption class="sr-only">Workspace users</caption><thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Role</th></tr></thead><tbody>${users.map((u) => html`<tr><td>${u.name}${u.id === me.id ? html` <span class="muted small">(you)</span>` : ''}</td><td>${u.email}</td><td><label class="sr-only" for="role-${u.id}">Role for ${u.name}</label><select id="role-${u.id}" data-uid="${u.id}" data-prev="${u.role}">${ROLES.map((r) => html`<option ${r === u.role ? 'selected' : ''}>${r}</option>`)}</select></td></tr>`)}</tbody></table></div>`);
    } catch (e) { setHtml(box, errorState(e)); }
  }
  on(view, 'click', '[data-act=retry]', load);
  on(view, 'change', 'select[data-uid]', async (e, sel) => {
    try { await patch(`/users/${sel.dataset.uid}`, { role: sel.value }); toast('Role updated.', 'success'); sel.dataset.prev = sel.value; }
    catch (err) { toast(err.field('role') || err.message, 'error'); sel.value = sel.dataset.prev; }
  });
  await load();
}
