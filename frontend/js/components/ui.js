// Shared UI building blocks: icons, badges, states, forms, modal, toast.
import { html, raw, setHtml, esc } from '../utils/html.js';
import { RISK_LABEL, similarityLabel } from '../utils/domain.js';

// ── icons (inline SVG, decorative unless given a label) ───────────────────────
const ICONS = {
  home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  folder: 'M3 6a2 2 0 012-2h4l2 2h8a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2z',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-5-5',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  users: 'M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM22 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8',
  check: 'M5 13l4 4L19 7',
  x: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 17l.8 2.2L22 20l-2.2.8L19 23l-.8-2.2L16 20l2.2-.8z',
  hand: 'M8 13V5a1.5 1.5 0 013 0v6m0-5a1.5 1.5 0 013 0v5m0-4a1.5 1.5 0 013 0v7a7 7 0 01-7 7h-1a6 6 0 01-5-3l-3-5a1.5 1.5 0 012.4-1.7L8 15',
  alert: 'M12 9v4M12 17h.01M10.3 3.9L2.4 18a2 2 0 001.7 3h15.8a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  logout: 'M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9',
  download: 'M12 3v12m0 0l-4-4m4 4l4-4M4 21h16',
  refresh: 'M20 11a8 8 0 10-2.3 5.7M20 4v7h-7',
  file: 'M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9zM14 3v6h6',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  chevron: 'M9 6l6 6-6 6',
  info: 'M12 8h.01M11 12h1v5h1M12 2a10 10 0 100 20 10 10 0 000-20z',
  minus: 'M5 12h14',
};
export function icon(name, label = '') {
  const d = ICONS[name] || ICONS.info;
  return raw(`<svg class="icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true" focusable="false"'}><path d="${d}"/></svg>`);
}

// ── badges: always icon + text, never colour alone (accessibility) ───────────
const RISK_ICON = { red: 'alert', yellow: 'minus', green: 'check', unknown: 'info' };
export function riskBadge(level, score) {
  const lv = level || 'unknown';
  return html`<span class="badge risk-${lv}" title="${RISK_LABEL[lv]}${score !== null && score !== undefined ? ` (score ${score})` : ''}">${icon(RISK_ICON[lv])}<span>${RISK_LABEL[lv]}</span></span>`;
}
export function statusBadge(status) {
  const map = { pending: ['Pending review', 'info'], approved: ['Approved', 'check'], rejected: ['Rejected', 'x'], suggested: ['Suggested', 'info'] };
  const [label, ic] = map[status] || [status, 'info'];
  return html`<span class="badge status-${status}">${icon(ic)}<span>${label}</span></span>`;
}
export function originBadge(origin) {
  return origin === 'ai'
    ? html`<span class="badge origin-ai" title="Drafted by AI — needs human review">${icon('spark')}<span>AI-generated</span></span>`
    : html`<span class="badge origin-manual" title="Written by a person">${icon('hand')}<span>Manual</span></span>`;
}
export function coverageBadge(state) {
  const map = { covered: ['Covered', 'check', 'green'], partial: ['Awaiting review', 'minus', 'yellow'], uncovered: ['Gap — no test', 'alert', 'red'] };
  const [label, ic, c] = map[state] || ['—', 'info', 'unknown'];
  return html`<span class="badge cov-${c}">${icon(ic)}<span>${label}</span></span>`;
}
export function resultBadge(r) {
  const map = { pass: ['Pass', 'check', 'green'], fail: ['Fail', 'x', 'red'], skipped: ['Skipped', 'minus', 'yellow'] };
  if (!map[r]) return html`<span class="badge cov-unknown">${icon('minus')}<span>Not run</span></span>`;
  const [l, ic, c] = map[r];
  return html`<span class="badge cov-${c}">${icon(ic)}<span>${l}</span></span>`;
}
export function simBadge(sim) {
  if (sim === null || sim === undefined) return html`<span class="sim sim-manual" title="Linked manually">Manual</span>`;
  const pct = Math.round(sim * 100);
  const lv = sim >= 0.8 ? 'high' : sim >= 0.6 ? 'mid' : 'low';
  return html`<span class="sim sim-${lv}" title="${similarityLabel(sim)} semantic match">${pct}%</span>`;
}

// ── states ───────────────────────────────────────────────────────────────────
export const loadingState = (msg = 'Loading…') => html`<div class="state" role="status" aria-live="polite"><span class="spinner" aria-hidden="true"></span><p>${msg}</p></div>`;
export const emptyState = ({ title, text = '', action = null }) => html`<div class="state state-empty"><h3>${title}</h3>${text ? html`<p>${text}</p>` : ''}${action || ''}</div>`;
export function errorState(err, retry = true) {
  return html`<div class="state state-error" role="alert"><h3>${err?.status === 403 ? 'Access denied' : 'Could not load this view'}</h3><p>${err?.message || 'Unexpected error.'}</p>${retry ? html`<button class="btn" data-act="retry" type="button">${icon('refresh')} Try again</button>` : ''}</div>`;
}
export const progressBar = (pct, tone = 'blue', label = '') => html`<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}" aria-label="${label}"><span class="progress-fill tone-${tone}" style="width:${Math.max(0, Math.min(100, pct))}%"></span></div>`;

// ── forms ────────────────────────────────────────────────────────────────────
/** opts: {id,label,type,value,required,hint,options:[{value,label}],rows,autocomplete,min,max,placeholder} */
export function field(o) {
  const id = o.id; const common = `id="${esc(id)}" name="${esc(id)}" aria-describedby="${esc(id)}-hint ${esc(id)}-err" ${o.required ? 'required aria-required="true"' : ''} ${o.autocomplete ? `autocomplete="${esc(o.autocomplete)}"` : ''} ${o.placeholder ? `placeholder="${esc(o.placeholder)}"` : ''}`;
  let control;
  if (o.options) control = raw(`<select ${common}>${o.options.map((x) => `<option value="${esc(x.value)}" ${String(x.value) === String(o.value ?? '') ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>`);
  else if (o.type === 'textarea') control = raw(`<textarea ${common} rows="${o.rows || 4}">${esc(o.value)}</textarea>`);
  else control = raw(`<input ${common} type="${esc(o.type || 'text')}" value="${esc(o.value)}" ${o.min !== undefined ? `min="${o.min}"` : ''} ${o.max !== undefined ? `max="${o.max}"` : ''}>`);
  return html`<div class="field"><label for="${id}">${o.label}${o.required ? raw('<span class="req" aria-hidden="true"> *</span>') : ''}</label>${control}<p class="hint" id="${id}-hint">${o.hint || ''}</p><p class="err" id="${id}-err" role="alert"></p></div>`;
}
/** Show {field: message} on a form; focuses the first invalid control. */
export function showErrors(form, errors = {}) {
  form.querySelectorAll('.field').forEach((f) => { f.classList.remove('invalid'); const e = f.querySelector('.err'); if (e) e.textContent = ''; f.querySelector('input,select,textarea')?.removeAttribute('aria-invalid'); });
  let first = null; const general = [];
  for (const [k, v] of Object.entries(errors)) {
    const msg = Array.isArray(v) ? v[0] : v;
    const ctl = form.querySelector(`[name="${CSS.escape(k)}"]`);
    if (ctl) {
      const f = ctl.closest('.field'); f.classList.add('invalid'); f.querySelector('.err').textContent = msg; ctl.setAttribute('aria-invalid', 'true'); first = first || ctl;
    } else general.push(msg);
  }
  const box = form.querySelector('.form-error');
  if (box) { box.textContent = general.join(' '); box.hidden = general.length === 0; }
  first?.focus();
}
export const formValues = (form) => Object.fromEntries(new FormData(form).entries());
/** Disable a button + mark busy while an async action runs. */
export async function busy(btn, fn) {
  if (!btn) return fn();
  const label = btn.innerHTML; btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.innerHTML = `<span class="spinner sm" aria-hidden="true"></span> Working…`;
  try { return await fn(); } finally { btn.disabled = false; btn.removeAttribute('aria-busy'); btn.innerHTML = label; }
}

// ── event delegation ─────────────────────────────────────────────────────────
export function on(root, type, selector, handler) {
  root.addEventListener(type, (e) => { const t = e.target.closest(selector); if (t && root.contains(t)) handler(e, t); });
}

// ── toast ────────────────────────────────────────────────────────────────────
export function toast(message, type = 'info') {
  let box = document.getElementById('toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('aria-live', 'polite'); box.setAttribute('aria-atomic', 'false'); document.body.appendChild(box); }
  const el = document.createElement('div'); el.className = `toast toast-${type}`; el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = `<span>${esc(message)}</span><button type="button" aria-label="Dismiss notification">×</button>`;
  el.querySelector('button').onclick = () => el.remove();
  while (box.children.length >= 3) box.firstElementChild.remove(); // keep the stack short
  box.appendChild(el); setTimeout(() => el.remove(), type === 'error' ? 8000 : 4500);
}

// ── modal with focus trap ────────────────────────────────────────────────────
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
export function openModal({ title, body, size = 'md', onMount, dismissible = true }) {
  const opener = document.activeElement;
  const id = `m${Math.random().toString(36).slice(2, 7)}`;
  const wrap = document.createElement('div'); wrap.className = 'modal-backdrop';
  setHtml(wrap, html`<div class="modal modal-${size}" role="dialog" aria-modal="true" aria-labelledby="${id}-t"><header><h2 id="${id}-t">${title}</h2>${dismissible ? html`<button type="button" class="icon-btn" data-close aria-label="Close dialog">${icon('x')}</button>` : ''}</header><div class="modal-body">${body}</div></div>`);
  document.body.appendChild(wrap); document.body.classList.add('modal-open');
  const dlg = wrap.querySelector('.modal');
  function close(result) { document.removeEventListener('keydown', key, true); wrap.remove(); if (!document.querySelector('.modal-backdrop')) document.body.classList.remove('modal-open'); opener?.focus?.(); resolve?.(result); }
  function key(e) {
    if (e.key === 'Escape' && dismissible) { e.stopPropagation(); close(undefined); }
    if (e.key === 'Tab') { const f = [...dlg.querySelectorAll(FOCUSABLE)].filter((x) => x.offsetParent !== null); if (!f.length) return; const a = f[0]; const z = f[f.length - 1]; if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); } }
  }
  document.addEventListener('keydown', key, true);
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap && dismissible) close(undefined); });
  wrap.querySelector('[data-close]')?.addEventListener('click', () => close(undefined));
  let resolve; const done = new Promise((r) => { resolve = r; });
  onMount?.(dlg, close);
  (dlg.querySelector('[autofocus]') || dlg.querySelector(FOCUSABLE))?.focus();
  return { close, el: dlg, done };
}
export async function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
  const m = openModal({ title, size: 'sm', body: html`<p>${message}</p><div class="modal-actions"><button class="btn" type="button" data-no>Cancel</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" type="button" data-yes autofocus>${confirmLabel}</button></div>`, onMount: (el, close) => { el.querySelector('[data-no]').onclick = () => close(false); el.querySelector('[data-yes]').onclick = () => close(true); } });
  return (await m.done) === true;
}
