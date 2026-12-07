// Settings: business info, capacity, holidays, staff, lists, backup and import.
import { api } from '../api.js';
import { store } from '../store.js';
import { $, $$, html, icon, toast, confirmDialog, formData, busy, fmtDate, fmtDateTime, timeAgo, modal } from '../ui.js';

let root;
let tab = 'business';

const LEGACY_KEYS = ['clients', 'appointments', 'careLogs', 'contactSubmissions'];

function legacyData() {
  const out = {};
  let found = false;
  for (const k of LEGACY_KEYS) {
    try {
      const v = JSON.parse(localStorage.getItem(k) || 'null');
      if (Array.isArray(v) && v.length) { out[k] = v; found = true; }
    } catch { /* ignore */ }
  }
  return found ? out : null;
}

export async function mount(el, { query }) {
  root = el;
  if (query.tab) tab = query.tab;
  await refresh();
}

export async function refresh() {
  const owner = store.user.role === 'owner';
  const tabs = [['business', 'Business'], ['holidays', 'Closed days'], ['lists', 'Lists'], ['account', 'My account']];
  if (owner) tabs.push(['staff', 'Staff'], ['data', 'Data & backup']);
  root.innerHTML = html`
    <div class="page-head"><div><h1>Settings</h1></div></div>
    <div class="tabs" role="tablist">${tabs.map(([k, l]) => html`<button type="button" role="tab" aria-selected="${tab === k}" data-tab="${k}">${l}</button>`)}</div>
    <div id="tabBody"></div>`.s;
  const body = $('#tabBody', root);
  const renderers = { business, holidays, lists, account, staff, data };
  await (renderers[tab] || business)(body, owner);
}

/* ---------- business ---------- */

async function business(body, owner) {
  const s = await store.settings(true);
  body.innerHTML = html`<form class="panel form settings-form" id="bizForm">
    ${!owner ? html`<p class="alert alert-info">Only the owner account can change these.</p>` : ''}
    <fieldset ${owner ? '' : 'disabled'}>
      <h3>Shown on the website</h3>
      <div class="row-2">
        <label class="field">Phone number <input name="phone" value="${s.phone}" placeholder="(406) 555-0123"><small class="muted">Used for every "Call" button on the site.</small></label>
        <label class="field">Public email <input name="email" type="email" value="${s.email}"></label>
      </div>
      <div class="row-2">
        <label class="field">Location / address <input name="address" value="${s.address}"></label>
        <label class="field">Facebook page link <input name="facebook_url" value="${s.facebook_url}" placeholder="https://facebook.com/…"></label>
      </div>
      <label class="field">Announcement banner <input name="announcement" value="${s.announcement}" maxlength="500" placeholder="e.g. Booked full Dec 20–Jan 2. Call for the waitlist."><small class="muted">Shows at the top of the website. Leave blank to hide.</small></label>
      <label class="check"><input type="checkbox" name="booking_enabled" ${s.booking_enabled === '1' ? 'checked' : ''}> Accept stay requests from the website</label>

      <h3>Capacity</h3>
      <div class="row-2">
        <label class="field">Dog runs <input name="capacity_dog" type="number" min="0" max="999" value="${s.capacity_dog}"></label>
        <label class="field">Cat spots <input name="capacity_cat" type="number" min="0" max="999" value="${s.capacity_cat}"></label>
      </div>
      <p class="small muted">Used to warn about overbooking and to show "Full" days on the website. The website never shows actual numbers.</p>

      <h3>Notifications</h3>
      <label class="field">Email new requests and messages to <input name="notify_email" type="email" value="${s.notify_email}" placeholder="you@example.com"></label>
      <p class="small ${s.mail_configured === '1' ? 'muted' : 'warn-text'}">${s.mail_configured === '1' ? 'Email sending is set up on the server.' : 'Email sending isn\'t set up on the server yet (SMTP settings in server/.env), so notifications won\'t go out until it is.'}</p>
      ${owner ? html`<div class="form-actions"><button class="btn btn-primary" type="submit">Save settings</button></div>` : ''}
    </fieldset>
  </form>`.s;
  $('#bizForm', body).addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = formData(e.target);
    d.booking_enabled = d.booking_enabled ? '1' : '0';
    await busy($('button[type=submit]', e.target), async () => {
      try { await api.put('/settings', d); store.settings(true); toast('Settings saved'); } catch (err) { toast(err.message, 'error'); }
    });
  });
}

/* ---------- closed days ---------- */

function easter(y) { // Anonymous Gregorian algorithm
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
function nthWeekday(y, month, weekday, n) { // n = -1 for last
  if (n > 0) {
    const d = new Date(y, month - 1, 1);
    const off = (weekday - d.getDay() + 7) % 7;
    d.setDate(1 + off + (n - 1) * 7);
    return d;
  }
  const d = new Date(y, month, 0);
  d.setDate(d.getDate() - ((d.getDay() - weekday + 7) % 7));
  return d;
}
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The kennel's standard holiday rules from the website, for one year. */
function standardHolidays(y) {
  const thanks = nthWeekday(y, 11, 4, 4);
  const friday = new Date(thanks); friday.setDate(friday.getDate() + 1);
  return [
    { date: `${y}-01-01`, label: "New Year's Day", kind: 'sunday_hours' },
    { date: easter(y), label: 'Easter Sunday', kind: 'closed' },
    { date: iso(nthWeekday(y, 5, 1, -1)), label: 'Memorial Day', kind: 'sunday_hours' },
    { date: `${y}-07-04`, label: 'July 4th', kind: 'closed' },
    { date: iso(nthWeekday(y, 9, 1, 1)), label: 'Labor Day', kind: 'sunday_hours' },
    { date: iso(thanks), label: 'Thanksgiving', kind: 'closed' },
    { date: iso(friday), label: 'Day after Thanksgiving', kind: 'closed' },
    { date: `${y}-12-24`, label: 'Christmas Eve', kind: 'closed' },
    { date: `${y}-12-25`, label: 'Christmas Day', kind: 'closed' },
  ];
}

async function holidays(body) {
  const rows = await api.get('/closures');
  const y = new Date().getFullYear();
  body.innerHTML = html`<div class="two-col">
    <section class="panel">
      <h3>Closed &amp; limited days</h3>
      <p class="small muted">These show on the website's availability calendar and warn staff when booking.</p>
      ${rows.length ? html`<ul class="closure-list">${rows.map((r) => html`<li>
        <span><strong>${fmtDate(r.date)}</strong> ${r.label ? html`<span class="muted">· ${r.label}</span>` : ''}</span>
        <span class="pill ${r.kind === 'closed' ? 'pill-cancelled' : 'pill-confirmed'}">${r.kind === 'closed' ? 'Closed' : 'Sunday hours'}</span>
        <button type="button" class="icon-btn" data-delclosure="${r.date}" aria-label="Remove ${r.date}">${icon('x')}</button></li>`)}</ul>`
        : html`<p class="empty-small">No closed days set.</p>`}
    </section>
    <section class="panel">
      <h3>Add closed days</h3>
      <form class="form" id="closureForm">
        <div class="row-2">
          <label class="field">From <input type="date" name="date" required></label>
          <label class="field">To (optional) <input type="date" name="endDate"></label>
        </div>
        <label class="field">Label <input name="label" placeholder="e.g. Family vacation"></label>
        <label class="field">Type <select name="kind"><option value="closed">Closed (no drop-off or pick-up)</option><option value="sunday_hours">Sunday hours (5–6 PM only)</option></select></label>
        <button class="btn btn-primary" type="submit">Add</button>
      </form>
      <hr>
      <h3>Standard holidays</h3>
      <p class="small muted">Adds the holidays listed on your website (Easter, July 4th, Thanksgiving, Christmas, plus Sunday-hours days).</p>
      <div class="btn-row">
        <button class="btn btn-ghost btn-sm" type="button" data-holidays="${y}">Add ${y}</button>
        <button class="btn btn-ghost btn-sm" type="button" data-holidays="${y + 1}">Add ${y + 1}</button>
      </div>
    </section>
  </div>`.s;
  $('#closureForm', body).addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api.post('/closures', formData(e.target)); toast('Added'); refresh(); } catch (err) { toast(err.message, 'error'); }
  });
}

/* ---------- lists ---------- */

async function lists(body) {
  const cat = await store.catalog(true);
  const block = (kind, title) => html`<section class="panel">
    <h3>${title} <span class="count">${cat[kind].length}</span></h3>
    <form class="inline-form" data-kind="${kind}"><input name="name" placeholder="Add ${title.toLowerCase().replace(/s$/, '')}…" required><button class="btn btn-ghost btn-sm" type="submit">${icon('plus')} Add</button></form>
    <div class="chips">${cat[kind].map((n) => html`<span class="chip">${n}<button type="button" data-delcat="${kind}" data-name="${n}" aria-label="Remove ${n}">×</button></span>`)}</div>
  </section>`;
  body.innerHTML = html`<p class="muted">Suggestions offered when typing breeds, foods and medications. New ones are remembered automatically.</p>
    <div class="three-col">${block('breed', 'Breeds')}${block('food', 'Foods')}${block('medication', 'Medications')}</div>`.s;
  $$('.inline-form', body).forEach((f) => f.addEventListener('submit', async (e) => {
    e.preventDefault();
    await api.post('/catalog', { kind: f.dataset.kind, name: f.elements.name.value });
    refresh();
  }));
}

/* ---------- my account ---------- */

async function account(body) {
  body.innerHTML = html`<form class="panel form narrow-form" id="pwForm">
    <h3>Change password</h3>
    <p class="small muted">Signed in as <strong>${store.user.username}</strong>. Changing your password signs you out on other devices.</p>
    <label class="field">Current password <input type="password" name="currentPassword" autocomplete="current-password" required></label>
    <label class="field">New password <input type="password" name="newPassword" autocomplete="new-password" minlength="8" required><small class="muted">At least 8 characters.</small></label>
    <div class="form-actions"><button class="btn btn-primary" type="submit">Change password</button></div>
  </form>`.s;
  $('#pwForm', body).addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api.auth.password(formData(e.target)); e.target.reset(); toast('Password changed'); } catch (err) { toast(err.message, 'error'); }
  });
}

/* ---------- staff (owner) ---------- */

async function staff(body) {
  const [users, activity] = await Promise.all([api.get('/users'), api.get('/activity')]);
  body.innerHTML = html`<div class="two-col">
    <section class="panel">
      <h3>Accounts</h3>
      <ul class="user-list">${users.map((u) => html`<li>
        <span><strong>${u.name}</strong> <span class="muted">@${u.username}</span></span>
        <span class="pill ${u.role === 'owner' ? 'pill-confirmed' : ''}">${u.role === 'owner' ? 'Owner' : 'Staff'}</span>
        ${u.id !== store.user.id ? html`<button type="button" class="icon-btn" data-deluser="${u.id}" data-name="${u.name}" aria-label="Remove ${u.name}">${icon('trash')}</button>` : html`<span class="muted small">You</span>`}
      </li>`)}</ul>
      <h3>Add an account</h3>
      <form class="form" id="userForm">
        <div class="row-2">
          <label class="field">Name <input name="name" required></label>
          <label class="field">Username <input name="username" required autocomplete="off"></label>
        </div>
        <div class="row-2">
          <label class="field">Temporary password <input name="password" type="text" minlength="8" required autocomplete="off"></label>
          <label class="field">Role <select name="role"><option value="staff">Staff (no settings, staff or backups)</option><option value="owner">Owner (full access)</option></select></label>
        </div>
        <button class="btn btn-primary" type="submit">Add account</button>
      </form>
    </section>
    <section class="panel">
      <h3>Recent activity</h3>
      <ul class="activity">${activity.map((a) => html`<li><span><strong>${a.user}</strong> ${a.action}${a.detail && !a.detail.startsWith('{') ? html` <span class="muted">${a.detail}</span>` : ''}</span><time class="muted small" title="${fmtDateTime(a.at)}">${timeAgo(a.at)}</time></li>`)}</ul>
    </section>
  </div>`.s;
  $('#userForm', body).addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api.post('/users', formData(e.target)); toast('Account added. Share the temporary password with them.'); refresh(); } catch (err) { toast(err.message, 'error'); }
  });
}

/* ---------- data & backup (owner) ---------- */

async function data(body) {
  const legacy = legacyData();
  const counts = legacy ? LEGACY_KEYS.map((k) => `${legacy[k]?.length || 0} ${k === 'contactSubmissions' ? 'messages' : k === 'careLogs' ? 'care logs' : k}`).join(', ') : '';
  body.innerHTML = html`<div class="two-col">
    <section class="panel">
      <h3>Backup</h3>
      <p class="muted">Download everything (clients, pets, stays, care logs, requests, messages and settings) as one file. Uploaded photos stay on the server in <code>server/data/uploads</code>.</p>
      <a class="btn btn-primary" href="/api/admin/export" download>${icon('upload')} Download backup</a>
      <p class="small muted">The server also keeps the full database at <code>server/data/brickyard.db</code>. The update script backs it up before every update.</p>
    </section>
    <section class="panel">
      <h3>Import from the old admin</h3>
      ${legacy ? html`<p class="alert alert-info">Found old data saved in this browser: ${counts}.</p>
        <button class="btn btn-primary" type="button" id="importLocal">Import it now</button>`
        : html`<p class="muted">The old admin saved everything inside one web browser. Open this page in the browser you used before (same web address) and an import button will appear here.</p>`}
      <details class="small"><summary>Use a different browser or address?</summary>
        <p>In the old browser, open the old admin page, press <kbd>F12</kbd>, open <b>Console</b>, paste this and press Enter. It downloads a file you can import here:</p>
        <pre class="code">${'const d={};["clients","appointments","careLogs","contactSubmissions"].forEach(k=>{try{d[k]=JSON.parse(localStorage.getItem(k)||"[]")}catch(e){}});const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([JSON.stringify(d)],{type:"application/json"}));a.download="brickyard-old-data.json";a.click();'}</pre>
        <label class="btn btn-ghost btn-sm">${icon('upload')} Choose exported file<input type="file" accept=".json,application/json" id="importFile" hidden></label>
      </details>
    </section>
  </div>`.s;

  const runImport = async (payload, btn) => {
    const ok = await confirmDialog({ title: 'Import old data?', message: 'This adds the old clients, pets, stays, care logs and messages. Run it once only: importing twice creates duplicates.', confirmLabel: 'Import' });
    if (!ok) return;
    await busy(btn, async () => {
      try {
        let r;
        try {
          r = await api.post('/import/legacy', payload);
        } catch (err) {
          if (!err.details?.alreadyImported) throw err;
          const again = await confirmDialog({ title: 'Already imported', message: `Old data was imported ${fmtDateTime(err.details.at)}. Importing again adds a second copy of every client, pet and stay.`, confirmLabel: 'Import anyway', danger: true });
          if (!again) return;
          r = await api.post('/import/legacy', { ...payload, again: true });
        }
        const s = r.stats;
        store.invalidateClients();
        modal({
          title: 'Import complete', size: 'sm',
          render(b, m) {
            b.innerHTML = html`<ul class="plain">
              <li><strong>${s.clients}</strong> clients</li><li><strong>${s.pets}</strong> pets (${s.files} photos/files)</li>
              <li><strong>${s.bookings}</strong> stays</li><li><strong>${s.careLogs}</strong> care logs</li><li><strong>${s.messages}</strong> messages</li>
              ${s.skipped ? html`<li class="muted">${s.skipped} incomplete records skipped</li>` : ''}</ul>
              <p class="small muted">The old data is still in this browser. You can leave it; it isn't used anymore.</p>
              <div class="modal-actions"><span class="spacer"></span><button class="btn btn-primary" type="button" data-done>Done</button></div>`.s;
            $('[data-done]', b).addEventListener('click', () => m.close());
          },
        });
      } catch (err) { toast(err.message, 'error'); }
    });
  };
  $('#importLocal', body)?.addEventListener('click', (e) => runImport(legacy, e.currentTarget));
  $('#importFile', body).addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try { await runImport(JSON.parse(await f.text()), null); } catch { toast('That file isn\'t a valid export.', 'error'); }
  });
}

/* ---------- events ---------- */

document.addEventListener('click', async (e) => {
  if (!root || !root.isConnected || !root.contains(e.target)) return;
  const t = e.target.closest('button');
  if (!t) return;
  if (t.dataset.tab) { tab = t.dataset.tab; history.replaceState(null, '', `#/settings?tab=${tab}`); return refresh(); }
  if (t.dataset.delclosure) { await api.del(`/closures/${t.dataset.delclosure}`); return refresh(); }
  if (t.dataset.holidays) {
    const list = standardHolidays(Number(t.dataset.holidays));
    await Promise.all(list.map((h) => api.post('/closures', h)));
    toast(`Added ${list.length} holidays for ${t.dataset.holidays}`);
    return refresh();
  }
  if (t.dataset.delcat) { await api.del(`/catalog/${t.dataset.delcat}/${encodeURIComponent(t.dataset.name)}`); return refresh(); }
  if (t.dataset.deluser) {
    if (!(await confirmDialog({ title: `Remove ${t.dataset.name}?`, message: 'They will be signed out and can no longer sign in.', confirmLabel: 'Remove', danger: true }))) return;
    try { await api.del(`/users/${t.dataset.deluser}`); refresh(); } catch (err) { toast(err.message, 'error'); }
  }
});

export function unmount() { root = null; }
