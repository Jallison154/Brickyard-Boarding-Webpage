// Calendar: month grid with occupancy, plus a day panel and a list view.
import { api } from '../api.js';
import { $, html, icon, fmtDate, fmtTime, today, addDays, parseDate, isoDate, petNames, statusPill, stayRange, debounce } from '../ui.js';
import { openBookingDetail, openBookingForm } from './booking-form.js';

let root;
let month; // Date at the 1st of the shown month
let selected;
let mode = 'month';
let data;
let listData;
let listQuery = '';
let listStatus = '';

export async function mount(el, { query }) {
  root = el;
  selected = query.date || selected || today();
  const d = parseDate(selected);
  month = new Date(d.getFullYear(), d.getMonth(), 1);
  await refresh();
}

export async function refresh() {
  if (mode === 'list') {
    listData = await api.get(`/bookings?from=${addDays(today(), -60)}&to=${addDays(today(), 365)}${listStatus ? '&status=' + listStatus : ''}`);
  } else {
    const first = new Date(month);
    first.setDate(1 - first.getDay());
    const from = isoDate(first);
    data = await api.get(`/calendar?from=${from}&to=${addDays(from, 41)}`);
  }
  render();
}

function dayInfo(d) {
  const here = [];
  const arriving = [];
  const leaving = [];
  for (const b of data.bookings) {
    if (b.startDate === d) arriving.push(b);
    if (b.endDate === d && b.startDate !== d) leaving.push(b);
    if (b.startDate <= d && (b.endDate > d || (b.startDate === b.endDate && b.startDate === d))) here.push(b);
  }
  const reqs = data.requests.filter((r) => r.startDate <= d && r.endDate >= d);
  return { here, arriving, leaving, reqs };
}

function renderMonth() {
  const cap = data.capacity;
  const t = today();
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = addDays(data.from, i);
    const dt = parseDate(d);
    const o = data.occupancy[d] || { dog: 0, cat: 0 };
    const pct = cap.dog ? Math.min(100, Math.round((o.dog / cap.dog) * 100)) : 0;
    const lvl = pct >= 100 ? 'full' : pct >= 80 ? 'high' : 'ok';
    const info = dayInfo(d);
    const cl = data.closures[d];
    cells.push(html`
      <button type="button" class="cal-day ${dt.getMonth() !== month.getMonth() ? 'other' : ''} ${d === t ? 'is-today' : ''} ${d === selected ? 'is-sel' : ''} ${cl ? 'closed-' + cl.kind : ''}" data-date="${d}">
        <span class="cal-num">${dt.getDate()}</span>
        ${cl ? html`<span class="cal-closed" title="${cl.label}">${cl.kind === 'closed' ? 'Closed' : '5–6 PM'}</span>` : ''}
        <span class="cal-occ occ-${lvl}"><i style="width:${pct}%"></i></span>
        <span class="cal-count">${o.dog ? html`<b>${o.dog}</b> dog${o.dog === 1 ? '' : 's'}` : ''}${o.cat ? html` · <b>${o.cat}</b> cat${o.cat === 1 ? '' : 's'}` : ''}</span>
        <span class="cal-moves">
          ${info.arriving.length ? html`<span class="mv mv-in">▸ ${info.arriving.length} in</span>` : ''}
          ${info.leaving.length ? html`<span class="mv mv-out">◂ ${info.leaving.length} out</span>` : ''}
          ${info.reqs.length ? html`<span class="mv mv-req">${info.reqs.length} req</span>` : ''}
        </span>
      </button>`);
  }
  return html`<div class="cal">
    <div class="cal-dow">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((x) => html`<span>${x}</span>`)}</div>
    <div class="cal-grid">${cells}</div>
  </div>`;
}

function renderDayPanel() {
  if (!selected || !data || selected < data.from || selected > addDays(data.from, 41)) return html`<aside class="day-panel"><p class="muted">Pick a day.</p></aside>`;
  const info = dayInfo(selected);
  const o = data.occupancy[selected] || { dog: 0, cat: 0 };
  const cl = data.closures[selected];
  const row = (b, tag) => html`<li><button type="button" data-open="${b.id}">
    <strong>${petNames(b.pets)}</strong><span class="muted"> · ${b.client?.familyName}</span>
    <small>${tag}${b.status !== 'confirmed' ? ' · ' : ''}${b.status === 'checked_in' ? 'here' : b.status === 'checked_out' ? 'left' : ''}</small></button></li>`;
  const staying = info.here.filter((b) => b.startDate !== selected);
  return html`<aside class="day-panel">
    <header>
      <h2>${parseDate(selected).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</h2>
      <p class="muted">${o.dog} of ${data.capacity.dog} dog runs · ${o.cat} of ${data.capacity.cat} cat spots${cl ? html` · <b class="closure-tag">${cl.kind === 'closed' ? 'Closed' : 'Sunday hours'}${cl.label ? ': ' + cl.label : ''}</b>` : ''}</p>
      <button type="button" class="btn btn-primary btn-sm" data-new="${selected}">${icon('plus')} New stay starting this day</button>
    </header>
    ${info.arriving.length ? html`<h3>Arriving</h3><ul class="day-list">${info.arriving.map((b) => row(b, b.startTime ? fmtTime(b.startTime) : 'drop-off'))}</ul>` : ''}
    ${info.leaving.length ? html`<h3>Leaving</h3><ul class="day-list">${info.leaving.map((b) => row(b, b.endTime ? fmtTime(b.endTime) : 'pick-up'))}</ul>` : ''}
    ${staying.length ? html`<h3>Staying over</h3><ul class="day-list">${staying.map((b) => row(b, `until ${fmtDate(b.endDate)}`))}</ul>` : ''}
    ${info.reqs.length ? html`<h3>Pending requests</h3><ul class="day-list">${info.reqs.map((r) => html`<li><a href="#/requests"><strong>${r.name}</strong><small>${r.petCount} pet${r.petCount === 1 ? '' : 's'} · ${fmtDate(r.startDate)} → ${fmtDate(r.endDate)}</small></a></li>`)}</ul>` : ''}
    ${!info.arriving.length && !info.leaving.length && !staying.length ? html`<p class="empty-small">Nobody booked.</p>` : ''}
  </aside>`;
}

function renderList() {
  const q = listQuery.trim().toLowerCase();
  const rows = listData.filter((b) => !q || b.client?.familyName.toLowerCase().includes(q) || b.pets.some((p) => p.name.toLowerCase().includes(q)) || b.client?.contactName.toLowerCase().includes(q));
  const t = today();
  const upcoming = rows.filter((b) => b.endDate >= t);
  const past = rows.filter((b) => b.endDate < t).reverse();
  const table = (list) => html`<div class="table-wrap"><table class="table">
    <thead><tr><th>Dates</th><th>Pets</th><th>Client</th><th>Status</th></tr></thead>
    <tbody>${list.map((b) => html`<tr data-open="${b.id}" tabindex="0">
      <td>${stayRange(b)}</td><td><strong>${petNames(b.pets)}</strong></td><td>${b.client?.familyName}</td><td>${statusPill(b.status)}</td></tr>`)}</tbody>
  </table></div>`;
  return html`
    <div class="toolbar">
      <label class="search">${icon('search')}<input type="search" id="listSearch" placeholder="Filter by pet or family…" value="${listQuery}"></label>
      <select id="listStatus" class="select">
        ${[['', 'All statuses'], ['confirmed', 'Confirmed'], ['checked_in', 'Checked in'], ['checked_out', 'Checked out'], ['cancelled', 'Cancelled'], ['no_show', 'No-show']].map(([v, l]) => html`<option value="${v}" ${listStatus === v ? 'selected' : ''}>${l}</option>`)}
      </select>
    </div>
    <h2 class="list-h">Current &amp; upcoming <span class="count">${upcoming.length}</span></h2>
    ${upcoming.length ? table(upcoming) : html`<p class="empty-small">Nothing booked.</p>`}
    ${past.length ? html`<details class="past"><summary>Past stays (last 60 days) <span class="count">${past.length}</span></summary>${table(past)}</details>` : ''}`;
}

function render() {
  root.innerHTML = html`
    <div class="page-head">
      <div>
        <h1>${mode === 'month' ? month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) : 'All stays'}</h1>
      </div>
      <div class="page-actions">
        ${mode === 'month' ? html`<div class="day-nav">
          <button class="icon-btn" type="button" data-month="-1" aria-label="Previous month">${icon('left')}</button>
          <button class="btn btn-ghost btn-sm" type="button" data-month="0">Today</button>
          <button class="icon-btn" type="button" data-month="1" aria-label="Next month">${icon('right')}</button>
        </div>` : ''}
        <div class="seg" role="tablist">
          <button type="button" role="tab" aria-selected="${mode === 'month'}" data-mode="month">Month</button>
          <button type="button" role="tab" aria-selected="${mode === 'list'}" data-mode="list">List</button>
        </div>
        <button class="btn btn-primary" type="button" data-new="${selected || today()}">${icon('plus')} New stay</button>
      </div>
    </div>
    ${mode === 'month' ? html`<div class="cal-layout">${renderMonth()}${renderDayPanel()}</div>` : renderList()}
  `.s;

  if (mode === 'list') {
    $('#listSearch', root).addEventListener('input', debounce((e) => {
      listQuery = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const s = $('#listSearch', root);
      s.focus();
      s.setSelectionRange(pos, pos);
    }, 200));
    $('#listStatus', root).addEventListener('change', (e) => { listStatus = e.target.value; refresh(); });
  }
}

document.addEventListener('click', async (e) => {
  if (!root || !root.isConnected || !root.contains(e.target)) return;
  const t = e.target.closest('button, a, tr[data-open]');
  if (!t) return;
  if (t.dataset.mode) { mode = t.dataset.mode; root.innerHTML = '<div class="loading"><span></span></div>'; return refresh(); }
  if (t.dataset.month !== undefined) {
    const n = Number(t.dataset.month);
    if (n === 0) { const d = new Date(); month = new Date(d.getFullYear(), d.getMonth(), 1); selected = today(); }
    else month = new Date(month.getFullYear(), month.getMonth() + n, 1);
    return refresh();
  }
  if (t.dataset.date) {
    selected = t.dataset.date;
    const d = parseDate(selected);
    if (d.getMonth() !== month.getMonth()) { month = new Date(d.getFullYear(), d.getMonth(), 1); await refresh(); }
    else render();
    if (window.innerWidth < 1100) $('.day-panel', root)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (t.dataset.new) return openBookingForm({ startDate: t.dataset.new, endDate: addDays(t.dataset.new, 1), onSaved: refresh });
  if (t.dataset.open) return openBookingDetail(t.dataset.open, { onChanged: refresh });
});
document.addEventListener('keydown', (e) => {
  if (!root || !root.isConnected) return;
  if (e.key === 'Enter' && e.target.matches?.('tr[data-open]') && root.contains(e.target)) openBookingDetail(e.target.dataset.open, { onChanged: refresh });
});

export function unmount() { root = null; }
