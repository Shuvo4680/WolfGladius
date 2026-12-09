import { html } from '../utils/html.js';
import { get } from '../api.js';
import { getUser } from '../store.js';
import { can } from '../utils/rbac.js';
import { icon, riskBadge, progressBar } from '../components/ui.js';
import { loadInto } from '../components/projectShell.js';
import { riskLevel, timeAgo } from '../utils/domain.js';

export async function dashboardPage(view) {
  const user = getUser();
  view.innerHTML = '<div class="page-head"><div><h1>Dashboard</h1><p id="sub"></p></div><div class="actions" id="act"></div></div><div id="dash"></div>';
  view.querySelector('#sub').textContent = `${user.tenant.name} workspace · signed in as ${user.role}`;
  if (can(user.role, 'project.write')) view.querySelector('#act').innerHTML = '<a class="btn btn-primary" href="#/projects?new=1">+ New project</a>';
  await loadInto(view.querySelector('#dash'), () => get('/dashboard'), (d, reload) => {
    const el = view.querySelector('#dash');
    const tone = d.coveragePct >= 80 ? 'green' : d.coveragePct >= 60 ? 'yellow' : 'red';
    el.innerHTML = html`
      <div class="grid cols-4">
        <a class="card kpi link" href="#/projects"><span class="v">${d.projects}</span><span class="l">Projects</span></a>
        <div class="card kpi"><span class="v">${d.requirements}</span><span class="l">Requirements</span></div>
        <div class="card kpi"><span class="v">${d.tests}</span><span class="l">Test cases</span></div>
        <div class="card kpi"><span class="v">${d.coveragePct}%</span><span class="l">Requirement coverage</span>${progressBar(d.coveragePct, tone, 'Coverage')}</div>
      </div>
      <div class="grid cols-2" style="margin-top:1rem">
        <section class="card" aria-labelledby="todo-h"><h2 id="todo-h">Needs attention</h2>
          <ul style="list-style:none;padding:0;margin:0;display:grid;gap:.6rem">
            <li>${icon('spark')} <b>${d.pendingTests}</b> test case${d.pendingTests === 1 ? '' : 's'} awaiting human approval</li>
            <li>${icon('grid')} <b>${d.pendingLinks}</b> suggested requirement↔test link${d.pendingLinks === 1 ? '' : 's'} to review</li>
            <li>${icon('alert')} <b>${d.uncovered}</b> requirement${d.uncovered === 1 ? '' : 's'} with no test (coverage gap)</li>
          </ul>
          <p class="small muted" style="margin-top:.8rem">Open a project, then use the Test cases or Traceability tab to review. 2 clicks from here.</p>
        </section>
        <section class="card" aria-labelledby="risk-h"><h2 id="risk-h">Highest-risk modules</h2>
          ${d.hotModules.length ? html`<ul style="list-style:none;padding:0;margin:0;display:grid;gap:.6rem">${d.hotModules.map((m) => html`<li style="display:flex;justify-content:space-between;gap:.5rem;align-items:center"><span><a href="#/projects/${m.projectId}/risk"><b>${m.module}</b></a> <span class="small muted">${m.project}</span></span>${riskBadge(riskLevel(m.score), m.score)}</li>`)}</ul>` : html`<p class="muted">No risk scores yet. Risk is calculated from Git history by the risk service.</p>`}
        </section>
      </div>
      ${can(user.role, 'audit.view') ? html`<section class="card" aria-labelledby="act-h" style="margin-top:1rem"><h2 id="act-h">Recent activity</h2>
        ${d.recent.length ? html`<ul style="list-style:none;padding:0;margin:0;display:grid;gap:.4rem">${d.recent.map((a) => html`<li><b>${a.user}</b> · <code>${a.action}</code> · ${a.entity} <span class="muted small">(${timeAgo(a.at)})</span></li>`)}</ul><p class="small"><a href="#/audit">Open full audit log</a></p>` : '<p class="muted">No activity yet.</p>'}</section>` : ''}`.toString();
  });
}
