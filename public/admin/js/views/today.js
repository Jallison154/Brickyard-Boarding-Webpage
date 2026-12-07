// "Today" board: arrivals, departures, who's here, quick care logging.
import { api } from '../api.js';
import { store } from '../store.js';
import { $, $$, html, icon, toast, fmtDate, fmtTime, relDay, today, petAvatar, petNames, telLink, addDays, parseDate } from '../ui.js';
import { openBookingDetail, openBookingForm, checkInOut, openCareLog } from './booking-form.js';

let root;
let data;

export async function mount(el) {
  root = el;
  await refresh();
}

export async function refresh() {
  data = await api.get('/today');
  render();
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function stayCard(b, kind) {
  const c = b.client || {};
  const time = kind === 'arrive' ? b.startTime : kind === 'leave' ? b.endTime : '';
  const needsMeds = b.pets.some((p) => p.medications.length);
  const vacc = b.pets.some((p) => !p.rabiesExpires || p.rabiesExpires < b.endDate);
  return html`
    <article class="stay-card" data-id="${b.id}">
      <button type="button" class="stay-main" data-open="${b.id}">
        <div class="avatars">${b.pets.slice(0, 3).map((p) => petAvatar(p, 44))}</div>
        <div class="stay-text">
          <strong>${petNames(b.pets)}</strong>
          <span>${c.familyName}${time ? html` · <b>${fmtTime(time)}</b>` : ''}</span>
          <small>${kind === 'here' ? `Leaves ${relDay(b.endDate)}${b.endTime ? ' ' + fmtTime(b.endTime) : ''}` : kind === 'leave' ? `Since ${fmtDate(b.startDate)}` : `Until ${fmtDate(b.endDate)}`}</small>
        </div>
        <div class="stay-tags">
          ${needsMeds ? html`<span class="tag tag-med" title="Has medications">${icon('pill')}</span>` : ''}
          ${vacc ? html`<span class="tag tag-warn" title="Check vaccinations">${icon('alert')}</span>` : ''}
          ${b.notes ? html`<span class="tag" title="${b.notes}">${icon('note')}</span>` : ''}
        </div>
      </button>
      ${kind === 'arrive' ? html`<button type="button" class="btn btn-primary btn-sm" data-checkin="${b.id}">${icon('in')} Check in</button>` : ''}
      ${kind === 'leave' ? html`<button type="button" class="btn btn-primary btn-sm" data-checkout="${b.id}">${icon('out')} Check out</button>` : ''}
      ${kind === 'here' ? careStrip(b) : ''}
    </article>`;
}

function careStrip(b) {
  return html`<div class="care-strip">${b.pets.map((p) => {
    const l = b.careLogs.find((x) => x.petId === p.id) || {};
    return html`<div class="care-pet">
      ${b.pets.length > 1 ? html`<span class="care-name">${p.name}</span>` : ''}
      <button type="button" class="care-chip ${l.breakfast ? 'on' : ''}" data-care="breakfast" data-b="${b.id}" data-p="${p.id}" aria-pressed="${!!l.breakfast}">AM meal</button>
      <button type="button" class="care-chip ${l.dinner ? 'on' : ''}" data-care="dinner" data-b="${b.id}" data-p="${p.id}" aria-pressed="${!!l.dinner}">PM meal</button>
      ${p.medications.length ? html`<button type="button" class="care-chip ${l.medsGiven ? 'on' : ''}" data-care="medsGiven" data-b="${b.id}" data-p="${p.id}" aria-pressed="${!!l.medsGiven}" title="${p.medications.map((m) => [m.name, m.dose, m.schedule].filter(Boolean).join(' ')).join('; ')}">Meds</button>` : ''}
      <button type="button" class="care-chip care-more" data-log="${b.id}" data-p="${p.id}" aria-label="Write care notes for ${p.name}">${icon('note')}</button>
    </div>`;
  })}</div>`;
}

function column(title, items, kind, emptyText, extra = '') {
  return html`<section class="board-col">
    <header><h2>${title}</h2><span class="count">${items.length}</span></header>
    ${extra}
    <div class="stay-list">${items.length ? items.map((b) => stayCard(b, kind)) : html`<p class="empty-small">${emptyText}</p>`}</div>
  </section>`;
}

function occupancyStrip() {
  const cap = data.capacity;
  const days = Object.entries(data.occupancy);
  return html`<div class="occ-strip">${days.map(([d, o]) => {
    const pct = cap.dog ? Math.min(100, Math.round((o.dog / cap.dog) * 100)) : 0;
    const lvl = pct >= 100 ? 'full' : pct >= 80 ? 'high' : 'ok';
    const dt = parseDate(d);
    return html`<a class="occ-day occ-${lvl}" href="#/calendar?date=${d}" title="${fmtDate(d)}: ${o.dog} dog${o.dog === 1 ? '' : 's'}${o.cat ? `, ${o.cat} cat${o.cat === 1 ? '' : 's'}` : ''}">
      <span class="occ-dow">${dt.toLocaleDateString(undefined, { weekday: 'narrow' })}</span>
      <span class="occ-bar"><i style="height:${Math.max(4, pct)}%"></i></span>
      <span class="occ-num">${o.dog}${o.cat ? html`<small>+${o.cat}</small>` : ''}</span>
      <span class="occ-date">${dt.getDate()}</span>
    </a>`;
  })}</div>`;
}

function render() {
  const d = data;
  const here = d.inHouse;
  const dogs = here.reduce((n, b) => n + b.pets.filter((p) => p.species === 'dog').length, 0);
  const cats = here.reduce((n, b) => n + b.pets.filter((p) => p.species === 'cat').length, 0);
  const arrivePets = d.arrivals.reduce((n, b) => n + b.pets.length, 0);
  const leavePets = d.departures.reduce((n, b) => n + b.pets.length, 0);
  const isToday = d.date === today();

  const overdue = [
    ...d.overdueArrivals.map((b) => html`<li><button type="button" class="link-btn" data-open="${b.id}">${petNames(b.pets)} (${b.client?.familyName})</button> was due to arrive ${relDay(b.startDate).toLowerCase()}. <button type="button" class="link-btn" data-checkin="${b.id}">Check in</button> or <button type="button" class="link-btn" data-noshow="${b.id}">mark no-show</button>.</li>`),
    ...d.overdueDepartures.map((b) => html`<li><button type="button" class="link-btn" data-open="${b.id}">${petNames(b.pets)} (${b.client?.familyName})</button> was due to leave ${relDay(b.endDate).toLowerCase()}. ${telLink(b.client?.phone)}</li>`),
  ];

  root.innerHTML = html`
    <div class="page-head">
      <div>
        <h1>${isToday ? `${greeting()}, ${store.user.name.split(' ')[0]}` : fmtDate(d.date)}</h1>
        <p class="muted">${parseDate(d.date).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}${d.closure ? html` · <b class="closure-tag">${d.closure.kind === 'closed' ? 'Closed' : 'Sunday hours'}${d.closure.label ? ': ' + d.closure.label : ''}</b>` : ''}</p>
      </div>
      <div class="page-actions">
        <div class="day-nav">
          <button class="icon-btn" type="button" data-day="-1" aria-label="Previous day">${icon('left')}</button>
          ${isToday ? '' : html`<button class="btn btn-ghost btn-sm" type="button" data-day="0">Today</button>`}
          <button class="icon-btn" type="button" data-day="1" aria-label="Next day">${icon('right')}</button>
        </div>
        <button class="btn btn-primary" type="button" id="newStay">${icon('plus')} New stay</button>
      </div>
    </div>

    <div class="stats">
      <div class="stat"><span class="stat-num">${dogs}<small>/${d.capacity.dog}</small></span><span class="stat-label">Dogs here</span></div>
      <div class="stat"><span class="stat-num">${cats}<small>/${d.capacity.cat}</small></span><span class="stat-label">Cats here</span></div>
      <div class="stat"><span class="stat-num">${arrivePets}</span><span class="stat-label">Arriving</span></div>
      <div class="stat"><span class="stat-num">${leavePets}</span><span class="stat-label">Leaving</span></div>
      <a class="stat stat-link ${d.counts.requests ? 'stat-hot' : ''}" href="#/requests"><span class="stat-num">${d.counts.requests}</span><span class="stat-label">New requests</span></a>
    </div>

    ${overdue.length ? html`<div class="alert alert-warn alert-block">${icon('alert')}<ul>${overdue}</ul></div>` : ''}

    <div class="board">
      ${column('Arriving', d.arrivals, 'arrive', isToday ? 'No arrivals today.' : 'No arrivals.')}
      ${column('Leaving', d.departures, 'leave', isToday ? 'No departures today.' : 'No departures.')}
      ${column('In the kennel', here, 'here', 'The kennel is empty.')}
    </div>

    <div class="two-col">
      <section class="panel">
        <div class="panel-head"><h2>Next two weeks</h2><a href="#/calendar" class="link-btn">Open calendar →</a></div>
        ${occupancyStrip()}
        <p class="small muted">Dogs per night against capacity of ${d.capacity.dog}. Cats shown as +n.</p>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Coming up this week</h2></div>
        ${d.upcoming.length ? html`<ul class="up-list">${d.upcoming.map((b) => html`<li><button type="button" data-open="${b.id}">
            <span class="up-day">${relDay(b.startDate)}${b.startTime ? ' ' + fmtTime(b.startTime) : ''}</span>
            <span><strong>${petNames(b.pets)}</strong> <span class="muted">· ${b.client?.familyName}</span></span>
            <span class="muted small">until ${fmtDate(b.endDate)}</span></button></li>`)}</ul>` : html`<p class="empty-small">No arrivals in the next 7 days.</p>`}
      </section>
    </div>

    ${d.alerts.length ? html`<section class="panel">
      <div class="panel-head"><h2>Vaccination check</h2></div>
      <ul class="alert-list">${d.alerts.map((a) => html`<li>${icon('alert')}<a href="#/clients/${a.clientId}"><strong>${a.petName}</strong> (${a.familyName})</a><span class="muted">${a.text}</span></li>`)}</ul>
    </section>` : ''}
  `.s;
}

/* ---------- interactions ---------- */

function findBooking(id) {
  const d = data;
  return [...d.arrivals, ...d.departures, ...d.inHouse, ...d.overdueArrivals, ...d.overdueDepartures, ...d.upcoming].find((b) => b.id === id);
}

document.addEventListener('click', async (e) => {
  if (!root || !root.isConnected || !root.contains(e.target)) return;
  const t = e.target.closest('button, a');
  if (!t) return;

  if (t.id === 'newStay') return openBookingForm({ startDate: data.date, onSaved: refresh });
  if (t.dataset.day !== undefined) {
    const n = Number(t.dataset.day);
    data = await api.get(`/today?date=${n === 0 ? today() : addDays(data.date, n)}`);
    return render();
  }
  if (t.dataset.open) return openBookingDetail(t.dataset.open, { onChanged: refresh });
  if (t.dataset.checkin) return checkInOut(findBooking(t.dataset.checkin), 'in', refresh);
  if (t.dataset.checkout) return checkInOut(findBooking(t.dataset.checkout), 'out', refresh);
  if (t.dataset.noshow) {
    const b = findBooking(t.dataset.noshow);
    await api.put(`/bookings/${b.id}`, { status: 'no_show' });
    toast(`${petNames(b.pets)} marked no-show`);
    return refresh();
  }
  if (t.dataset.log) {
    const b = findBooking(t.dataset.log);
    return openCareLog(b, b.pets.find((p) => p.id === t.dataset.p), data.date, refresh);
  }
  if (t.dataset.care) {
    const on = !t.classList.contains('on');
    t.classList.toggle('on', on);
    t.setAttribute('aria-pressed', String(on));
    try {
      const log = await api.put('/care-logs', { bookingId: t.dataset.b, petId: t.dataset.p, date: data.date, [t.dataset.care]: on });
      const b = findBooking(t.dataset.b);
      b.careLogs = [...b.careLogs.filter((l) => l.petId !== log.petId), log];
    } catch (err) {
      t.classList.toggle('on', !on);
      toast(err.message, 'error');
    }
  }
});

export function unmount() { root = null; }
