// Online stay requests: review, match to a client, approve or decline.
import { api } from '../api.js';
import { store } from '../store.js';
import { $, $$, html, icon, modal, toast, confirmDialog, busy, fmtDate, fmtTime, timeAgo, nights, telLink, statusPill, petAvatar } from '../ui.js';
import { openBookingDetail } from './booking-form.js';

let root;
let filter = 'new';
let items = [];

export async function mount(el) {
  root = el;
  await refresh();
}

export async function refresh() {
  items = await api.get(`/requests${filter ? '?status=' + filter : ''}`);
  render();
  store.refreshCounts();
}

function card(r) {
  const n = nights(r.startDate, r.endDate);
  return html`<article class="req-card ${r.status}">
    <header>
      <div>
        <h3>${r.name} ${r.returning ? html`<span class="pill pill-returning">Returning</span>` : html`<span class="pill pill-new-client">New client</span>`}</h3>
        <p class="muted small">Sent ${timeAgo(r.createdAt)}${r.status !== 'new' ? html` · ${statusPill(r.status)}` : ''}</p>
      </div>
      <div class="req-dates">
        <strong>${fmtDate(r.startDate)}${r.startTime ? ' · ' + fmtTime(r.startTime) : ''}</strong>
        <span>→ ${fmtDate(r.endDate)}${r.endTime ? ' · ' + fmtTime(r.endTime) : ''}</span>
        <small>${n ? `${n} night${n === 1 ? '' : 's'}` : 'Same day'}</small>
      </div>
    </header>
    <div class="req-body">
      <ul class="req-pets">${r.pets.map((p) => html`<li>${petAvatar(p, 28)}<strong>${p.name}</strong><span class="muted">${p.breed || p.species}</span></li>`)}</ul>
      <p class="req-contact">${r.phone ? html`${icon('phone')} ${telLink(r.phone)}` : ''} ${r.email ? html`${icon('mail')} <a href="mailto:${r.email}">${r.email}</a>` : ''}</p>
      ${r.notes ? html`<p class="req-notes prewrap">${r.notes}</p>` : ''}
      ${r.staffNotes ? html`<p class="small muted">Staff note: ${r.staffNotes}</p>` : ''}
    </div>
    <footer>
      ${r.status === 'new' ? html`
        <button class="btn btn-ghost btn-sm" data-decline="${r.id}">Decline</button>
        <button class="btn btn-primary btn-sm" data-review="${r.id}">${icon('check')} Review &amp; book</button>` : ''}
      ${r.status === 'approved' && r.bookingId ? html`<button class="btn btn-ghost btn-sm" data-booking="${r.bookingId}">Open stay</button>` : ''}
      ${r.status === 'declined' ? html`<button class="btn btn-ghost btn-sm" data-reopen="${r.id}">Reopen</button><button class="btn btn-ghost btn-sm btn-danger-text" data-delete="${r.id}">${icon('trash')} Delete</button>` : ''}
    </footer>
  </article>`;
}

function render() {
  root.innerHTML = html`
    <div class="page-head">
      <div><h1>Stay requests</h1><p class="muted">Requests sent from the website. Nothing is booked until you approve it.</p></div>
      <div class="page-actions">
        <div class="seg" role="tablist">
          ${[['new', 'New'], ['approved', 'Approved'], ['declined', 'Declined'], ['', 'All']].map(([v, l]) => html`<button type="button" role="tab" aria-selected="${filter === v}" data-filter="${v}">${l}</button>`)}
        </div>
      </div>
    </div>
    ${items.length ? html`<div class="req-list">${items.map(card)}</div>`
      : html`<div class="empty">${icon('inbox')}<h2>${filter === 'new' ? 'All caught up' : 'Nothing here'}</h2><p class="muted">${filter === 'new' ? 'New requests from the website will show up here.' : ''}</p></div>`}
  `.s;
}

async function review(r) {
  const matches = await api.get(`/requests/${r.id}/matches`);
  let chosen = matches.find((mt) => mt.score >= 3)?.id || '';

  modal({
    title: `Book ${r.pets.map((p) => p.name).join(', ')}`,
    size: 'md',
    render(body, m) {
      const draw = () => {
        const client = matches.find((x) => x.id === chosen);
        body.innerHTML = html`<form class="form">
          <div class="field">
            <span class="label">Which client is this?</span>
            <div class="choice-list">
              ${matches.map((mt) => html`<label class="choice ${chosen === mt.id ? 'on' : ''}"><input type="radio" name="client" value="${mt.id}" ${chosen === mt.id ? 'checked' : ''}>
                <span><strong>${mt.familyName}</strong>${mt.contactName ? ' · ' + mt.contactName : ''}<small>${mt.phone} ${mt.email} · ${mt.pets.map((p) => p.name).join(', ') || 'no pets'}</small></span>
                ${mt.score >= 3 ? html`<span class="pill pill-match">Likely match</span>` : ''}</label>`)}
              <label class="choice ${!chosen ? 'on' : ''}"><input type="radio" name="client" value="" ${!chosen ? 'checked' : ''}>
                <span><strong>Create a new client</strong><small>${r.name} · ${r.phone} ${r.email}</small></span></label>
            </div>
          </div>
          <div class="field">
            <span class="label">Pets</span>
            <ul class="plain small">${r.pets.map((p) => {
              const match = client?.pets.find((cp) => cp.name.toLowerCase() === p.name.toLowerCase());
              return html`<li>${match ? html`${icon('check')} <strong>${p.name}</strong> matches the existing pet on file` : html`${icon('plus')} <strong>${p.name}</strong> (${p.species}${p.breed ? ', ' + p.breed : ''}) will be added`}</li>`;
            })}</ul>
          </div>
          <div class="row-2">
            <label class="field">Drop-off <input type="date" name="startDate" value="${r.startDate}"></label>
            <label class="field">Time <input type="time" name="startTime" value="${r.startTime}"></label>
          </div>
          <div class="row-2">
            <label class="field">Pick-up <input type="date" name="endDate" value="${r.endDate}"></label>
            <label class="field">Time <input type="time" name="endTime" value="${r.endTime}"></label>
          </div>
          <label class="field">Note to keep with this request (optional) <input name="staffNotes" placeholder="e.g. Confirmed by phone"></label>
          <p class="small muted">After booking, remember to let ${r.name.split(' ')[0]} know it's confirmed${r.phone ? html` (${telLink(r.phone)})` : ''}.</p>
          <div class="modal-actions"><span class="spacer"></span>
            <button type="button" class="btn btn-ghost" data-close>Cancel</button>
            <button type="submit" class="btn btn-primary">${icon('check')} Approve &amp; book</button></div>
        </form>`.s;
        $$('input[name=client]', body).forEach((rb) => rb.addEventListener('change', () => { chosen = rb.value; draw(); }));
        $('[data-close]', body).addEventListener('click', () => m.close());
        $('form', body).addEventListener('submit', (e) => { e.preventDefault(); approve(e.target, false); });
      };

      async function approve(form, force) {
        const f = form.elements;
        const payload = {
          clientId: chosen, startDate: f.startDate.value, endDate: f.endDate.value,
          startTime: f.startTime.value, endTime: f.endTime.value, staffNotes: f.staffNotes.value, force,
        };
        await busy($('button[type=submit]', form), async () => {
          try {
            const res = await api.post(`/requests/${r.id}/approve`, payload);
            toast(`Booked ${r.pets.map((p) => p.name).join(', ')}`, 'ok', { action: { label: 'View stay', run: () => openBookingDetail(res.bookingId, { onChanged: refresh }) } });
            store.invalidateClients();
            m.close();
            refresh();
          } catch (err) {
            if (err.status === 409 && err.details?.canForce) {
              if (await confirmDialog({ title: 'Book anyway?', message: err.details.warnings.join(' '), confirmLabel: 'Book anyway' })) await approve(form, true);
              return;
            }
            toast(err.message, 'error');
          }
        });
      }
      draw();
    },
  });
}

async function decline(r) {
  modal({
    title: `Decline request from ${r.name}?`,
    size: 'sm',
    render(body, m) {
      body.innerHTML = html`<form class="form">
        <p class="muted">This doesn't contact them. Please call or email to let them know.</p>
        <label class="field">Reason (staff only, optional) <input name="staffNotes" placeholder="e.g. Full that week"></label>
        <div class="modal-actions"><span class="spacer"></span>
          <button type="button" class="btn btn-ghost" data-close>Cancel</button>
          <button type="submit" class="btn btn-danger">Decline</button></div></form>`.s;
      $('[data-close]', body).addEventListener('click', () => m.close());
      $('form', body).addEventListener('submit', async (e) => {
        e.preventDefault();
        await api.post(`/requests/${r.id}/decline`, { staffNotes: e.target.elements.staffNotes.value });
        toast('Request declined');
        m.close();
        refresh();
      });
    },
  });
}

document.addEventListener('click', async (e) => {
  if (!root || !root.isConnected || !root.contains(e.target)) return;
  const t = e.target.closest('button');
  if (!t) return;
  const find = (id) => items.find((x) => x.id === id);
  if (t.dataset.filter !== undefined) { filter = t.dataset.filter; return refresh(); }
  if (t.dataset.review) return review(find(t.dataset.review));
  if (t.dataset.decline) return decline(find(t.dataset.decline));
  if (t.dataset.booking) return openBookingDetail(t.dataset.booking, { onChanged: refresh });
  if (t.dataset.reopen) { await api.post(`/requests/${t.dataset.reopen}/reopen`); toast('Request reopened'); return refresh(); }
  if (t.dataset.delete) {
    if (!(await confirmDialog({ title: 'Delete this request?', message: 'It will be removed for good.', confirmLabel: 'Delete', danger: true }))) return;
    await api.del(`/requests/${t.dataset.delete}`);
    return refresh();
  }
});

export function unmount() { root = null; }
