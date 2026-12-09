// Safe HTML templating: every interpolated value is escaped unless explicitly marked raw/Safe.
// This is the project-wide defence against XSS from user/AI-generated content (requirement text, test steps, ...).
class Safe {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => MAP[c]);
export const raw = (s) => new Safe(String(s));
function render(v) {
  if (v instanceof Safe) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  // NOTE: booleans render as '' so `${cond && html`...`}` works. For ARIA state attributes use String(bool).
  if (v === null || v === undefined || v === false || v === true) return '';
  return esc(v);
}
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => { out += s; if (i < vals.length) out += render(vals[i]); });
  return new Safe(out);
}
export const toHtml = render;
/** Replace an element's content with a Safe/html value. */
export function setHtml(el, value) { el.innerHTML = render(value); return el; }
