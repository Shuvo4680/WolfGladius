// Project overview: KPIs and a guided "what next" checklist following the SRS workflow.
import { html } from '../utils/html.js';
import { get } from '../api.js';
import { projectPage, loadInto } from '../components/projectShell.js';
import { progressBar, icon } from '../components/ui.js';

export async function overviewPage(view, ctx) {
  await projectPage(view, ctx, 'overview', async (body, project) => {
    const pid = project.id;
    await loadInto(body, () => get(`/projects/${pid}/rtm`), (d) => {
      const pending = d.tests.filter((t) => t.status === 'pending').length;
      const aiCount = d.tests.filter((t) => t.origin === 'ai').length;
      const sugg = d.links.filter((l) => l.status === 'suggested').length;
      const c = d.coverage; const tone = c.pct >= 80 ? 'green' : c.pct >= 60 ? 'yellow' : 'red';
      const steps = [
        { done: d.requirements.length > 0, label: 'Add requirements or upload an SRS', href: `#/projects/${pid}/requirements`, note: `${d.requirements.length} requirements` },
        { done: d.tests.length > 0 && pending === 0, label: 'Review AI-generated test cases', href: `#/projects/${pid}/tests`, note: pending ? `${pending} pending` : `${aiCount} AI drafts reviewed` },
        { done: d.links.length > 0 && sugg === 0, label: 'Approve or reject suggested links', href: `#/projects/${pid}/rtm`, note: sugg ? `${sugg} suggested` : 'All reviewed' },
        { done: c.uncovered === 0 && d.requirements.length > 0, label: 'Close coverage gaps', href: `#/projects/${pid}/rtm?gaps=1`, note: `${c.uncovered} uncovered` },
        { done: false, label: 'Inspect risk and execution order', href: `#/projects/${pid}/risk`, note: '' },
        { done: false, label: 'Check readiness and generate a report', href: `#/projects/${pid}/readiness`, note: '' },
      ];
      body.innerHTML = html`
        <div class="grid cols-4">
          <div class="card kpi"><span class="v">${d.requirements.length}</span><span class="l">Requirements</span></div>
          <div class="card kpi"><span class="v">${d.tests.length}</span><span class="l">Test cases (${aiCount} AI-generated)</span></div>
          <div class="card kpi"><span class="v">${pending}</span><span class="l">Awaiting approval</span></div>
          <div class="card kpi"><span class="v">${c.pct}%</span><span class="l">Coverage</span>${progressBar(c.pct, tone, 'Coverage')}</div>
        </div>
        <section class="card" style="margin-top:1rem" aria-labelledby="wf"><h2 id="wf">Workflow checklist</h2>
          <ol style="list-style:none;padding:0;margin:0;display:grid;gap:.5rem">${steps.map((s) => html`<li><a href="${s.href}" style="text-decoration:none;display:flex;gap:.6rem;align-items:center;min-height:44px">${icon(s.done ? 'check' : 'chevron')} <span><b>${s.label}</b> ${s.note ? html`<span class="muted small">— ${s.note}</span>` : ''}${s.done ? html` <span class="sr-only">(done)</span>` : ''}</span></a></li>`)}</ol></section>`.toString();
    });
  });
}
