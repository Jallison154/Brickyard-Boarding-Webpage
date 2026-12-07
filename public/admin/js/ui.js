// Shared UI helpers for the admin app.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/* ---------- safe HTML templating ---------- */

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s ?? ''));

/** Tagged template: interpolations are escaped unless wrapped in raw() or are arrays of html``. */
export function html(strings, ...values) {
  let out = strings[0];
  values.forEach((v, i) => {
    if (v instanceof Raw) out += v.s;
    else if (Array.isArray(v)) out += v.map((x) => (x instanceof Raw ? x.s : esc(x))).join('');
    else if (v === false || v === null || v === undefined) out += '';
    else out += esc(v);
    out += strings[i + 1];
  });
  return raw(out);
}

/* ---------- dates ---------- */

const pad = (n) => String(n).padStart(2, '0');
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (s, n) => { const d = parseDate(s); d.setDate(d.getDate() + n); return isoDate(d); };
export const today = () => isoDate(new Date());
export const nights = (a, b) => Math.round((parseDate(b) - parseDate(a)) / 86400000);

export function fmtDate(s, opts = {}) {
  if (!s) return '';
  const d = parseDate(s);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, { weekday: opts.weekday === false ? undefined : 'short', month: 'short', day: 'numeric', year: sameYear ? undefined : 'numeric' });
}
export function fmtTime(t) {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
export function fmtDateTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}
export function relDay(s) {
  const n = nights(today(), s);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  if (n > 1 && n < 7) return parseDate(s).toLocaleDateString(undefined, { weekday: 'long' });
  return fmtDate(s);
}
export function timeAgo(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} days ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
export const stayRange = (b) => `${fmtDate(b.startDate)}${b.startTime ? ' ' + fmtTime(b.startTime) : ''} → ${fmtDate(b.endDate)}${b.endTime ? ' ' + fmtTime(b.endTime) : ''}`;

/* ---------- pets & people ---------- */

export function petAvatar(p, size = 40) {
  if (p?.photoId) return html`<img class="avatar" style="width:${size}px;height:${size}px" src="/api/admin/files/${p.photoId}" alt="" loading="lazy">`;
  const letter = (p?.name || '?').trim().charAt(0).toUpperCase() || '?';
  return html`<span class="avatar avatar-ph sp-${p?.species || 'dog'}" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px" aria-hidden="true">${letter}</span>`;
}
export const petNames = (pets) => pets.map((p) => p.name).join(', ');
export const telLink = (phone) => (phone ? html`<a href="tel:${phone.replace(/[^\d+]/g, '')}">${phone}</a>` : '');

export const STATUS_LABEL = {
  confirmed: 'Confirmed', checked_in: 'Checked in', checked_out: 'Checked out', cancelled: 'Cancelled', no_show: 'No-show',
  new: 'New', approved: 'Approved', declined: 'Declined', read: 'Read', archived: 'Archived',
};
export const statusPill = (s) => html`<span class="pill pill-${s}">${STATUS_LABEL[s] || s}</span>`;

/* ---------- toasts ---------- */

export function toast(message, kind = 'ok', opts = {}) {
  const root = $('#toasts');
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  el.innerHTML = html`<span>${message}</span>${opts.action ? html`<button type="button">${opts.action.label}</button>` : ''}`.s;
  if (opts.action) $('button', el).addEventListener('click', () => { opts.action.run(); el.remove(); });
  root.append(el);
  setTimeout(() => el.classList.add('out'), opts.duration || 4200);
  setTimeout(() => el.remove(), (opts.duration || 4200) + 400);
}

/* ---------- modals ---------- */

let modalStack = [];

/**
 * Open a modal. `render(body)` fills it; returns { el, close }.
 * Pass size: 'sm' | 'md' | 'lg'.  onClose runs when dismissed.
 */
export function modal({ title, size = 'md', render, onClose, dismissable = true }) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = html`
    <div class="modal modal-${size}" role="dialog" aria-modal="true" aria-labelledby="mt-${modalStack.length}">
      <header class="modal-head">
        <h2 id="mt-${modalStack.length}">${title}</h2>
        <button type="button" class="icon-btn modal-x" aria-label="Close">${raw(ICONS.x)}</button>
      </header>
      <div class="modal-body"></div>
    </div>`.s;
  document.body.append(wrap);
  document.body.classList.add('has-modal');
  const prevFocus = document.activeElement;
  const body = $('.modal-body', wrap);
  let closed = false;
  const close = (result) => {
    if (closed) return;
    closed = true;
    wrap.classList.add('closing');
    setTimeout(() => wrap.remove(), 160);
    modalStack = modalStack.filter((m) => m !== api);
    if (!modalStack.length) document.body.classList.remove('has-modal');
    if (prevFocus && prevFocus.focus) prevFocus.focus();
    onClose?.(result);
  };
  const api = { el: wrap, body, close, dismissable };
  modalStack.push(api);
  $('.modal-x', wrap).addEventListener('click', () => close());
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap && api.dismissable) close(); });
  render?.(body, api);
  requestAnimationFrame(() => {
    const f = $('[autofocus], input:not([type=hidden]):not([disabled]), select, textarea, button.btn-primary', body);
    (f || $('.modal-x', wrap)).focus();
  });
  return api;
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !modalStack.length) return;
  const top = modalStack[modalStack.length - 1];
  if (top.dismissable) top.close();
});

export function confirmDialog({ title = 'Are you sure?', message = '', confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    modal({
      title, size: 'sm',
      render(body, m) {
        body.innerHTML = html`<p class="confirm-msg">${message}</p>
          <div class="modal-actions">
            <button type="button" class="btn btn-ghost" data-act="no">Cancel</button>
            <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-act="yes" autofocus>${confirmLabel}</button>
          </div>`.s;
        body.addEventListener('click', (e) => {
          const act = e.target.closest('[data-act]')?.dataset.act;
          if (!act) return;
          result = act === 'yes';
          m.close();
        });
      },
      onClose: () => resolve(result),
    });
  });
}

/* ---------- forms ---------- */

export function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; }
    else out[el.name] = el.value;
  }
  return out;
}

export function showFieldErrors(form, details = {}) {
  $$('.field.invalid', form).forEach((el) => el.classList.remove('invalid'));
  $$('.field .err', form).forEach((el) => el.remove());
  let first = null;
  for (const [name, msg] of Object.entries(details || {})) {
    const input = form.querySelector(`[name="${name}"]`) || form.querySelector(`[data-field="${name}"]`);
    const field = input?.closest('.field') || input;
    if (!field) continue;
    field.classList.add('invalid');
    const p = document.createElement('p');
    p.className = 'err';
    p.textContent = msg;
    field.append(p);
    first ||= input;
  }
  first?.focus?.();
}

export async function busy(btn, fn) {
  const label = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.classList.add('is-busy'); }
  try { return await fn(); } finally { if (btn) { btn.disabled = false; btn.classList.remove('is-busy'); btn.innerHTML = label; } }
}

export function debounce(fn, ms = 250) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

/* ---------- icons (inline SVG paths) ---------- */

const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
export const ICONS = {
  today: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
  calendar: svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  inbox: svg('<path d="M3 13l3-8h12l3 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M3 13h5l1.5 2.5h5L16 13h5"/>'),
  users: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/>'),
  mail: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>'),
  settings: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  x: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>'),
  left: svg('<path d="M15 6l-6 6 6 6"/>'),
  right: svg('<path d="M9 6l6 6-6 6"/>'),
  in: svg('<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/>'),
  out: svg('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>'),
  home: svg('<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>'),
  alert: svg('<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17.5v.5"/>'),
  phone: svg('<path d="M5 3h3l2 5-2.5 1.5a11 11 0 0 0 7 7L16 14l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z"/>'),
  edit: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3"/>'),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  pill: svg('<rect x="6" y="8" width="12" height="13" rx="2"/><path d="M7.5 3.5h9v4.5h-9zM9.5 14.5h5M12 12v5"/>'),
  food: svg('<path d="M3 12h18a9 8 0 0 1-18 0z"/><path d="M2 12h20M9 8c0-1.5 1-2 1-3.5M14 8c0-1.5 1-2 1-3.5"/>'),
  note: svg('<path d="M5 3h10l4 4v14H5z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>'),
  upload: svg('<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>'),
  menu: svg('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  logout: svg('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>'),
  sun: svg('<circle cx="12" cy="12" r="4.5"/><path d="M12 1.5v2.5M12 20v2.5M4.6 4.6l1.8 1.8M17.6 17.6l1.8 1.8M1.5 12H4M20 12h2.5M4.6 19.4l1.8-1.8M17.6 6.4l1.8-1.8"/>'),
  moon: svg('<path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z"/>'),
  globe: svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'),
  undo: svg('<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'),
  file: svg('<path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6"/>'),
  bolt: svg('<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>'),
  star: svg('<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>'),
};
export const icon = (name) => raw(ICONS[name] || '');
