// Multi-channel user notification bell & channel preferences (Screen, Email, Phone/SMS).
import { html, setHtml } from '../utils/html.js';
import { get, patch, post, put } from '../api.js';
import { openModal, toast } from './ui.js';

export function mountNotificationCenter(container) {
  let state = { unreadCount: 0, items: [], preferences: null, phoneNumber: '' };

  setHtml(container, html`
    <div style="position:relative;display:inline-flex;align-items:center;gap:.35rem">
      <button class="btn btn-sm" type="button" data-act="notif-toggle" aria-label="Notifications" aria-expanded="false">
        Alerts <span class="badge" id="notif-badge">0</span>
      </button>
      <div id="notif-panel" class="card" hidden style="position:absolute;right:0;top:2.4rem;width:min(360px,90vw);z-index:60;box-shadow:0 12px 30px rgba(0,0,0,.18);padding:.8rem">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem;margin-bottom:.5rem">
          <b>Notifications</b>
          <div style="display:flex;gap:.35rem">
            <button class="btn btn-sm" type="button" data-act="notif-readall">Mark all read</button>
            <button class="btn btn-sm" type="button" data-act="notif-prefs">Channels</button>
          </div>
        </div>
        <div id="notif-list" style="max-height:280px;overflow:auto"></div>
      </div>
    </div>
  `);

  const btn = container.querySelector('[data-act=notif-toggle]');
  const panel = container.querySelector('#notif-panel');
  const badge = container.querySelector('#notif-badge');
  const list = container.querySelector('#notif-list');

  function render() {
    badge.textContent = String(state.unreadCount || 0);
    if (!state.items.length) {
      setHtml(list, html`<p class="small muted" style="margin:.4rem 0">No notifications yet.</p>`);
      return;
    }
    setHtml(list, html`${state.items.map((n) => html`
      <div style="padding:.5rem;border-bottom:1px solid var(--border);opacity:${n.readAt ? '.72' : '1'}">
        <div style="display:flex;justify-content:space-between;gap:.4rem">
          <strong class="small">${n.title}</strong>
          ${!n.readAt ? html`<button class="btn btn-sm" type="button" data-read-id="${n.id}">Read</button>` : ''}
        </div>
        <p class="small muted" style="margin:.2rem 0">${n.message}</p>
        <span class="small muted">Channels: ${(n.channelsSent || ['screen']).join(', ')}</span>
      </div>
    `)}`);
  }

  async function refresh() {
    try {
      const res = await get('/notifications');
      state = res;
      render();
    } catch {
      // Non-blocking if backend is offline or mock mode
    }
  }

  function openPreferencesModal() {
    const prefs = state.preferences || {
      channels: { screen: true, email: true, sms: false },
      events: { ai_complete: true, test_failed: true, report_signed: true, wolf_wall_critical: true },
    };
    openModal({
      title: 'Notification Channels & Alerts',
      size: 'md',
      body: html`<form id="notif-pref-form">
        <p class="small muted">Choose how WolfGladius notifies you on desktop/mobile screen, email, and SMS.</p>
        <div class="field"><label for="np-phone">Mobile Phone (E.164 format, e.g. +8801700000000)</label><input id="np-phone" name="phoneNumber" type="tel" value="${state.phoneNumber || ''}" placeholder="+8801700000000"></div>
        <fieldset style="border:1px solid var(--border);padding:.6rem;border-radius:8px;margin:.6rem 0">
          <legend class="small"><b>Delivery Channels</b></legend>
          <label class="check"><input type="checkbox" name="ch_screen" ${prefs.channels.screen ? 'checked' : ''}> Desktop & Mobile Web Screen Alerts</label><br>
          <label class="check"><input type="checkbox" name="ch_email" ${prefs.channels.email ? 'checked' : ''}> Email Alerts</label><br>
          <label class="check"><input type="checkbox" name="ch_sms" ${prefs.channels.sms ? 'checked' : ''}> Phone / SMS Alerts</label>
        </fieldset>
        <fieldset style="border:1px solid var(--border);padding:.6rem;border-radius:8px;margin:.6rem 0">
          <legend class="small"><b>Alert Triggers</b></legend>
          <label class="check"><input type="checkbox" name="ev_ai" ${prefs.events.ai_complete ? 'checked' : ''}> AI test generation complete</label><br>
          <label class="check"><input type="checkbox" name="ev_fail" ${prefs.events.test_failed ? 'checked' : ''}> Test execution failures</label><br>
          <label class="check"><input type="checkbox" name="ev_rep" ${prefs.events.report_signed ? 'checked' : ''}> Signed report ready</label><br>
          <label class="check"><input type="checkbox" name="ev_ww" ${prefs.events.wolf_wall_critical ? 'checked' : ''}> Wolf Wall system alerts</label>
        </fieldset>
        <div class="modal-actions">
          <button class="btn" type="button" data-act="np-test">Send Test Alert</button>
          <button class="btn" type="button" data-cancel>Cancel</button>
          <button class="btn btn-primary" type="submit">Save Preferences</button>
        </div>
      </form>`,
      onMount(el, close) {
        const form = el.querySelector('#notif-pref-form');
        el.querySelector('[data-cancel]').onclick = () => close();
        el.querySelector('[data-act=np-test]').onclick = async () => {
          try { await post('/notifications/test', {}); toast('Test alert dispatched.', 'success'); refresh(); }
          catch (err) { toast(err.message, 'error'); }
        };
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          try {
            await put('/notifications/preferences', {
              phoneNumber: form.phoneNumber.value.trim() || null,
              channels: { screen: form.ch_screen.checked, email: form.ch_email.checked, sms: form.ch_sms.checked },
              events: { ai_complete: form.ev_ai.checked, test_failed: form.ev_fail.checked, report_signed: form.ev_rep.checked, wolf_wall_critical: form.ev_ww.checked },
            });
            toast('Notification preferences saved.', 'success');
            close();
            refresh();
          } catch (err) { toast(err.message, 'error'); }
        });
      },
    });
  }

  btn.addEventListener('click', () => {
    const open = panel.hidden;
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (open) refresh();
  });
  container.addEventListener('click', async (e) => {
    const readBtn = e.target.closest('[data-read-id]');
    if (readBtn) {
      try { await patch(`/notifications/${readBtn.dataset.readId}/read`, {}); refresh(); } catch {}
    }
    if (e.target.closest('[data-act=notif-readall]')) {
      try { await post('/notifications/read-all', {}); refresh(); } catch {}
    }
    if (e.target.closest('[data-act=notif-prefs]')) {
      panel.hidden = true;
      openPreferencesModal();
    }
  });
  document.addEventListener('click', (e) => { if (!container.contains(e.target)) panel.hidden = true; });

  refresh();
}
