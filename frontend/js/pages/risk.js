// Risk & execution views (FR10, FR11 display). Read-only: scoring and runs are produced by the risk and runner services.
import { html, setHtml } from '../utils/html.js';
import { get } from '../api.js';
import { riskBadge, resultBadge, emptyState, progressBar, on, icon } from '../components/ui.js';
import { projectPage, loadInto } from '../components/projectShell.js';
import { riskLevel, formatDate } from '../utils/domain.js';

const TONE = { red: 'red', yellow: 'yellow', green: 'green', unknown: 'gray' };

export async function riskPage(view, ctx) {
  await projectPage(view, ctx, 'risk', async (body, project) => {
    const pid = project.id; let filter = 'all'; let risk; let runs;
    function draw() {
      const mods = risk.modules.filter((m) => filter === 'all' || (filter === 'unknown' ? m.level === 'unknown' : m.level === filter)).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
      const counts = { red: 0, yellow: 0, green: 0, unknown: 0 }; risk.modules.forEach((m) => counts[m.level]++);
      const pass = runs.filter((r) => r.result === 'pass').length; const fail = runs.filter((r) => r.result === 'fail').length;
      setHtml(body, html`
        <section aria-labelledby="mh"><h2 id="mh">Module risk</h2>
          <p class="small muted">Scores (0–100) estimate how likely a module is to contain defects, based on Git history. <b>High ≥ 70</b>, <b>Medium 40–69</b>, <b>Low &lt; 40</b>. ${risk.analysedAt ? html`Last analysed ${formatDate(risk.analysedAt)}.` : 'Not analysed yet.'}</p>
          <div class="seg" role="group" aria-label="Filter by risk level" style="margin-bottom:.8rem">${[['all', `All (${risk.modules.length})`], ['red', `High (${counts.red})`], ['yellow', `Medium (${counts.yellow})`], ['green', `Low (${counts.green})`], ['unknown', `Not scored (${counts.unknown})`]].map(([k, l]) => html`<button type="button" data-f="${k}" aria-pressed="${String(filter === k)}">${l}</button>`)}</div>
          ${!risk.modules.length ? emptyState({ title: 'No risk scores yet', text: 'The risk service scores each module from Git commit history. Connect a repository to get started.' })
            : !mods.length ? emptyState({ title: 'No modules in this level', text: 'Choose another filter.' })
            : html`<div class="table-wrap"><table class="t"><caption class="sr-only">Module risk scores</caption><thead><tr><th scope="col">Module</th><th scope="col">Risk</th><th scope="col">Score</th><th scope="col">Commits (30d)</th><th scope="col">Code churn</th><th scope="col">Bug-fix ratio</th><th scope="col">Authors</th></tr></thead><tbody>${mods.map((m) => html`<tr><td><b>${m.module}</b></td><td>${riskBadge(m.level, m.score)}</td><td style="min-width:140px">${m.score === null ? html`<span class="muted">Not scored</span><div class="small muted">No Git history analysed</div>` : html`<b>${m.score}</b>${progressBar(m.score, TONE[m.level], `${m.module} risk score ${m.score}`)}`}</td>${[m.commits30d, m.churn, m.bugFixRatio === null ? null : `${Math.round(m.bugFixRatio * 100)}%`, m.authors].map((v) => html`<td>${v === null ? html`<span class="muted" title="Missing">—</span>` : v}</td>`)}</tr>`)}</tbody></table></div>`}
        </section>
        <section aria-labelledby="rh" style="margin-top:1.5rem"><h2 id="rh">Requirement risk</h2><p class="small muted">A requirement inherits the risk of the module it belongs to.</p>
          ${risk.requirements.length ? html`<div class="table-wrap"><table class="t"><caption class="sr-only">Requirement risk</caption><thead><tr><th scope="col">Requirement</th><th scope="col">Module</th><th scope="col">Risk</th></tr></thead><tbody>${[...risk.requirements].sort((a, b) => (b.score ?? -1) - (a.score ?? -1)).map((r) => html`<tr><td class="title-cell"><b>${r.code}</b> ${r.title}</td><td>${r.module}</td><td>${riskBadge(r.level, r.score)}</td></tr>`)}</tbody></table></div>` : emptyState({ title: 'No requirements', text: 'Add requirements to see their risk.' })}
        </section>
        <section aria-labelledby="eh" style="margin-top:1.5rem"><h2 id="eh">Execution — risk order</h2>
          <p class="small muted">Tests run highest risk first. Runs are executed by the isolated Runner service; this view is read-only.</p>
          ${runs.length ? html`<p role="status"><b>${pass}</b> passed · <b>${fail}</b> failed · ${runs.length} run</p><div class="table-wrap"><table class="t"><caption class="sr-only">Executions in risk order</caption><thead><tr><th scope="col">#</th><th scope="col">Test</th><th scope="col">Module risk</th><th scope="col">Result</th><th scope="col">Duration</th><th scope="col">Ran at</th></tr></thead><tbody>${runs.map((r) => html`<tr><td>${r.order}</td><td class="title-cell"><b>${r.code}</b> ${r.title}<div class="small muted">${r.module}</div></td><td>${riskBadge(riskLevel(r.riskScore), r.riskScore)}</td><td>${resultBadge(r.result)}</td><td>${r.durationMs} ms</td><td class="nowrap">${formatDate(r.at)}</td></tr>`)}</tbody></table></div>` : emptyState({ title: 'No executions yet', text: 'Test runs appear here after the Runner service executes approved tests.' })}
        </section>`);
    }
    on(body, 'click', '[data-f]', (e, b) => { filter = b.dataset.f; draw(); body.querySelector(`[data-f="${filter}"]`)?.focus(); });
    await loadInto(body, async () => { const [r, e] = await Promise.all([get(`/projects/${pid}/risk`), get(`/projects/${pid}/executions`)]); return { r, e }; }, ({ r, e }) => {
      // Derive the level from the score when the API does not send one (null score -> 'unknown').
      r.modules.forEach((m) => { m.level = m.level || riskLevel(m.score ?? null); });
      r.requirements.forEach((x) => { x.level = x.level || riskLevel(x.score ?? null); });
      risk = r; runs = e; draw();
    });
  });
}
