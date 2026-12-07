// Booking (stay) form and stay detail modals, shared by every view.
import { api } from '../api.js';
import { store } from '../store.js';
import {
  $, $$, html, raw, icon, modal, toast, confirmDialog, formData, showFieldErrors, busy, debounce,
  today, addDays, nights, fmtDate, fmtTime, fmtDateTime, stayRange, petAvatar, petNames, telLink, statusPill, esc,
} from '../ui.js';
import { openClientForm } from './clients.js';

/**
 * Create or edit a stay.
 * opts: { booking?, clientId?, petIds?, startDate?, endDate?, onSaved? }
 */
export async function openBookingForm(opts = {}) {
  const b = opts.booking || null;
  const clients = await store.clients();
  let clientId = b?.clientId || opts.clientId || '';
  let selectedPets = new Set(b?.petIds || opts.petIds || []);

  modal({
    title: b ? 'Edit stay' : 'New stay',
    size: 'md',
    render(body, m) {
      const startDate = b?.startDate || opts.startDate || today();
      const endDate = b?.endDate || opts.endDate || addDays(startDate, 1);
      body.innerHTML = html`
        <form class="form" id="bookingForm" novalidate>
          <div class="field" data-field="clientId">
            <span class="label">Client</span>
            <div class="picker" id="clientPicker">
              <div class="picker-selected" id="pickerSelected" hidden></div>
              <div class="picker-search">
                ${icon('search')}
                <input type="search" id="clientSearch" placeholder="Search family, contact, phone or pet…" autocomplete="off" ${clientId ? '' : 'autofocus'}>
              </div>
              <div class="picker-results" id="clientResults" role="listbox"></div>
            </div>
            <button type="button" class="link-btn" id="newClientBtn">+ New client</button>
          </div>

          <div class="field" data-field="petIds">
            <span class="label">Pets staying</span>
            <div class="pet-chooser" id="petChooser"><p class="muted small">Choose a client first.</p></div>
          </div>

          <div class="row-2">
            <label class="field">Drop-off date <input type="date" name="startDate" value="${startDate}" required></label>
            <label class="field">Drop-off time <input type="time" name="startTime" value="${b?.startTime || ''}" step="900"></label>
          </div>
          <div class="row-2">
            <label class="field">Pick-up date <input type="date" name="endDate" value="${endDate}" required></label>
            <label class="field">Pick-up time <input type="time" name="endTime" value="${b?.endTime || ''}" step="900"></label>
          </div>
          <p class="stay-summary" id="staySummary"></p>
          <div class="check-results" id="checkResults" aria-live="polite"></div>

          ${b ? html`<label class="field">Status
            <select name="status">
              ${['confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show'].map((s) => html`<option value="${s}" ${b.status === s ? 'selected' : ''}>${{ confirmed: 'Confirmed', checked_in: 'Checked in', checked_out: 'Checked out', cancelled: 'Cancelled', no_show: 'No-show' }[s]}</option>`)}
            </select></label>` : ''}

          <label class="field">Notes for this stay
            <textarea name="notes" rows="3" placeholder="Special instructions, belongings, pick-up person…">${b?.notes || ''}</textarea>
          </label>

          <div class="modal-actions">
            ${b ? html`<button type="button" class="btn btn-ghost btn-danger-text" id="deleteBooking">${icon('trash')} Delete</button>` : ''}
            <span class="spacer"></span>
            <button type="button" class="btn btn-ghost" data-close>Cancel</button>
            <button type="submit" class="btn btn-primary">${b ? 'Save changes' : 'Book stay'}</button>
          </div>
        </form>`.s;

      const form = $('#bookingForm', body);
      const search = $('#clientSearch', body);
      const results = $('#clientResults', body);
      let list = clients;

      function renderResults() {
        const q = search.value.trim().toLowerCase();
        const digits = q.replace(/\D/g, '');
        if (!q) { results.innerHTML = ''; return; }
        const matches = list.filter((c) =>
          c.familyName.toLowerCase().includes(q) || c.contactName.toLowerCase().includes(q)
          || (digits.length >= 3 && c.phone.replace(/\D/g, '').includes(digits))
          || c.pets.some((p) => p.name.toLowerCase().includes(q))).slice(0, 8);
        results.innerHTML = matches.length
          ? html`${matches.map((c) => html`<button type="button" class="picker-item" role="option" data-id="${c.id}">
              <strong>${c.familyName}</strong>${c.contactName ? html` <span class="muted">· ${c.contactName}</span>` : ''}
              <small>${petNames(c.pets.filter((p) => p.active)) || 'No pets yet'}${c.phone ? ' · ' + c.phone : ''}</small></button>`)}`.s
          : html`<p class="muted small pad">No matches. <button type="button" class="link-btn" data-new>Add "${search.value}" as a new client</button></p>`.s;
      }

      function choose(id, initial = false) {
        clientId = id;
        const c = list.find((x) => x.id === id);
        if (!c) return;
        const active = c.pets.filter((p) => p.active);
        if (!initial) selectedPets = new Set([...selectedPets].filter((pid) => c.pets.some((p) => p.id === pid)));
        if (!selectedPets.size && active.length === 1) selectedPets.add(active[0].id);
        $('#pickerSelected', body).hidden = false;
        $('#pickerSelected', body).innerHTML = html`<div><strong>${c.familyName}</strong>${c.contactName ? html` · ${c.contactName}` : ''}<small>${c.phone}</small></div>
          <button type="button" class="link-btn" id="changeClient">Change</button>`.s;
        $('.picker-search', body).hidden = true;
        results.innerHTML = '';
        $('#changeClient', body).addEventListener('click', () => {
          $('#pickerSelected', body).hidden = true;
          $('.picker-search', body).hidden = false;
          search.value = '';
          search.focus();
        });
        renderPets(c);
        runCheck();
      }

      function renderPets(c) {
        const pets = c.pets.filter((p) => p.active || selectedPets.has(p.id));
        $('#petChooser', body).innerHTML = pets.length
          ? html`${pets.map((p) => html`<label class="pet-choice ${selectedPets.has(p.id) ? 'on' : ''}">
              <input type="checkbox" value="${p.id}" ${selectedPets.has(p.id) ? 'checked' : ''}>
              ${petAvatar(p, 36)}<span><strong>${p.name}</strong><small>${p.breed || p.species}</small></span></label>`)}
              <button type="button" class="link-btn" id="addPetInline">+ Add a pet</button>`.s
          : html`<p class="muted small">This client has no pets on file. <button type="button" class="link-btn" id="addPetInline">Add a pet</button></p>`.s;
        $$('.pet-choice input', body).forEach((cb) => cb.addEventListener('change', () => {
          cb.checked ? selectedPets.add(cb.value) : selectedPets.delete(cb.value);
          cb.closest('.pet-choice').classList.toggle('on', cb.checked);
          runCheck();
        }));
        $('#addPetInline', body)?.addEventListener('click', () => openClientForm({
          clientId: c.id, focusNewPet: true,
          onSaved: async (saved) => {
            list = await store.clients(true);
            const fresh = list.find((x) => x.id === c.id);
            const newPet = saved.pets.find((p) => !c.pets.some((op) => op.id === p.id));
            if (newPet) selectedPets.add(newPet.id);
            renderPets(fresh);
            runCheck();
          },
        }));
      }

      const openNewClient = () => openClientForm({
        prefill: { familyName: search.value.trim() },
        onSaved: async (saved) => {
          list = await store.clients(true);
          selectedPets = new Set(saved.pets.map((p) => p.id));
          choose(saved.id);
        },
      });

      search.addEventListener('input', renderResults);
      search.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); $('.picker-item', results)?.click(); }
        if (e.key === 'ArrowDown') { e.preventDefault(); $('.picker-item', results)?.focus(); }
      });
      results.addEventListener('click', (e) => {
        if (e.target.closest('[data-new]')) return openNewClient();
        const item = e.target.closest('.picker-item');
        if (item) choose(item.dataset.id);
      });
      results.addEventListener('keydown', (e) => {
        const items = $$('.picker-item', results);
        const i = items.indexOf(document.activeElement);
        if (e.key === 'ArrowDown' && i < items.length - 1) { e.preventDefault(); items[i + 1].focus(); }
        if (e.key === 'ArrowUp') { e.preventDefault(); (i > 0 ? items[i - 1] : search).focus(); }
      });
      $('#newClientBtn', body).addEventListener('click', openNewClient);

      // Dates → summary + live conflict check.
      const sd = form.elements.startDate;
      const ed = form.elements.endDate;
      function summary() {
        const el = $('#staySummary', body);
        if (!sd.value || !ed.value) return (el.textContent = '');
        if (ed.value < sd.value) return (el.textContent = 'Pick-up is before drop-off.');
        const n = nights(sd.value, ed.value);
        el.textContent = n === 0 ? 'Same-day stay' : `${n} night${n === 1 ? '' : 's'}`;
      }
      const runCheck = debounce(async () => {
        summary();
        const box = $('#checkResults', body);
        if (!sd.value || !ed.value || ed.value < sd.value || !selectedPets.size) { box.innerHTML = ''; return; }
        try {
          const r = await api.post('/bookings/check', { startDate: sd.value, endDate: ed.value, petIds: [...selectedPets], excludeBookingId: b?.id || '' });
          box.innerHTML = html`${r.errors.map((t) => html`<p class="alert alert-error">${icon('alert')}${t}</p>`)}${r.warnings.map((t) => html`<p class="alert alert-warn">${icon('alert')}${t}</p>`)}`.s;
        } catch { box.innerHTML = ''; }
      }, 300);
      sd.addEventListener('change', () => { if (ed.value < sd.value) ed.value = sd.value; ed.min = sd.value; runCheck(); });
      ed.addEventListener('change', runCheck);
      ed.min = sd.value;

      $('[data-close]', body).addEventListener('click', () => m.close());
      $('#deleteBooking', body)?.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: 'Delete this stay?', message: 'This removes the stay and its care logs. To keep a record, set the status to Cancelled instead.', confirmLabel: 'Delete stay', danger: true }))) return;
        await api.del(`/bookings/${b.id}`);
        toast('Stay deleted');
        store.invalidateClients();
        m.close();
        opts.onSaved?.();
      });

      async function save(force) {
        const d = formData(form);
        const payload = { ...d, clientId, petIds: [...selectedPets], force };
        const btn = $('button[type=submit]', form);
        await busy(btn, async () => {
          try {
            const saved = b ? await api.put(`/bookings/${b.id}`, payload) : await api.post('/bookings', payload);
            toast(b ? 'Stay updated' : `Booked: ${petNames(saved.pets)}, ${fmtDate(saved.startDate)} → ${fmtDate(saved.endDate)}`);
            store.invalidateClients();
            m.close();
            opts.onSaved?.(saved);
          } catch (err) {
            if (err.status === 409 && err.details?.canForce) {
              const ok = await confirmDialog({
                title: 'Book anyway?',
                message: err.details.warnings.join(' '),
                confirmLabel: 'Book anyway',
              });
              if (ok) await save(true);
              return;
            }
            showFieldErrors(form, err.details);
            toast(err.message, 'error');
          }
        });
      }
      form.addEventListener('submit', (e) => { e.preventDefault(); save(false); });

      if (clientId) choose(clientId, true);
      else summary();
    },
  });
}

/* ---------- stay detail ---------- */

export async function openBookingDetail(id, { onChanged } = {}) {
  const b = await api.get(`/bookings/${id}`);
  const t = today();
  const m = modal({
    title: `${petNames(b.pets)} · ${b.client?.familyName || ''}`,
    size: 'lg',
    render(body) {
      const c = b.client || {};
      const logsByDate = {};
      for (const l of b.careLogs) (logsByDate[l.date] ||= []).push(l);
      body.innerHTML = html`
        <div class="detail-head">
          <div>
            ${statusPill(b.status)} ${b.source === 'online' ? html`<span class="pill pill-online">Online request</span>` : ''}
            <p class="detail-dates">${stayRange(b)} <span class="muted">· ${nights(b.startDate, b.endDate) || 'same day'}${nights(b.startDate, b.endDate) ? ' night' + (nights(b.startDate, b.endDate) === 1 ? '' : 's') : ''}</span></p>
          </div>
          <div class="detail-actions">
            ${b.status === 'confirmed' ? html`<button class="btn btn-primary" data-act="checkin">${icon('in')} Check in</button>` : ''}
            ${b.status === 'checked_in' ? html`<button class="btn btn-primary" data-act="checkout">${icon('out')} Check out</button>` : ''}
            ${['checked_in', 'checked_out'].includes(b.status) ? html`<button class="btn btn-ghost" data-act="undo" title="Undo last check-in/out">${icon('undo')} Undo</button>` : ''}
            <button class="btn btn-ghost" data-act="edit">${icon('edit')} Edit</button>
          </div>
        </div>

        <div class="detail-grid">
          <section class="panel">
            <h3>Client</h3>
            <p><a href="#/clients/${c.id}" data-close-modal><strong>${c.familyName}</strong></a>${c.contactName ? html` · ${c.contactName}` : ''}</p>
            <dl class="kv">
              ${c.phone ? html`<div><dt>Phone</dt><dd>${telLink(c.phone)}</dd></div>` : ''}
              ${c.email ? html`<div><dt>Email</dt><dd><a href="mailto:${c.email}">${c.email}</a></dd></div>` : ''}
              ${c.emergencyContact || c.emergencyPhone ? html`<div><dt>Emergency</dt><dd>${c.emergencyContact} ${telLink(c.emergencyPhone)}</dd></div>` : ''}
              ${c.vetName || c.vetPhone ? html`<div><dt>Vet</dt><dd>${c.vetName} ${telLink(c.vetPhone)}</dd></div>` : ''}
            </dl>
            ${b.notes ? html`<h4>Stay notes</h4><p class="prewrap">${b.notes}</p>` : ''}
            ${b.checkedInAt ? html`<p class="small muted">Checked in ${fmtDateTime(b.checkedInAt)}${b.checkinNotes ? html`: <span class="prewrap">${b.checkinNotes}</span>` : ''}</p>` : ''}
            ${b.checkedOutAt ? html`<p class="small muted">Checked out ${fmtDateTime(b.checkedOutAt)}${b.checkoutNotes ? html`: <span class="prewrap">${b.checkoutNotes}</span>` : ''}</p>` : ''}
          </section>

          <section class="panel">
            <h3>Pets</h3>
            ${b.pets.map((p) => html`
              <div class="pet-care">
                <div class="pet-care-head">${petAvatar(p, 44)}<div><strong>${p.name}</strong><small>${[p.breed, p.sex, p.age && p.age + ' yrs', p.weight && p.weight + ' lbs'].filter(Boolean).join(' · ') || p.species}</small></div></div>
                ${p.food ? html`<p class="care-line">${icon('food')}<span>${p.food}</span></p>` : ''}
                ${p.medications.length ? html`<p class="care-line care-med">${icon('pill')}<span>${p.medications.map((md) => [md.name, md.dose, md.schedule].filter(Boolean).join(' ')).join('; ')}</span></p>` : ''}
                ${p.notes ? html`<p class="care-line">${icon('note')}<span class="prewrap">${p.notes}</span></p>` : ''}
                ${!p.rabiesExpires ? html`<p class="care-line care-warn">${icon('alert')}<span>No rabies date on file</span></p>` : p.rabiesExpires < b.endDate ? html`<p class="care-line care-warn">${icon('alert')}<span>Rabies expires ${fmtDate(p.rabiesExpires)}</span></p>` : ''}
              </div>`)}
          </section>
        </div>

        ${['checked_in', 'checked_out'].includes(b.status) ? html`
        <section class="panel">
          <div class="panel-head"><h3>Care log</h3>${b.status === 'checked_in' ? html`<button class="btn btn-ghost btn-sm" data-act="log">${icon('plus')} Log for today</button>` : ''}</div>
          ${Object.keys(logsByDate).length ? html`<div class="log-list">${Object.entries(logsByDate).map(([d, logs]) => html`
            <div class="log-day"><strong>${fmtDate(d)}</strong>
              ${logs.map((l) => { const p = b.pets.find((x) => x.id === l.petId); return html`<div class="log-row">
                <span class="log-pet">${p?.name || ''}</span>
                <span class="log-flags">${l.breakfast ? html`<i class="flag on">AM meal</i>` : html`<i class="flag">AM meal</i>`}${l.dinner ? html`<i class="flag on">PM meal</i>` : html`<i class="flag">PM meal</i>`}${p?.medications?.length ? (l.medsGiven ? html`<i class="flag on">Meds</i>` : html`<i class="flag">Meds</i>`) : ''}</span>
                <span class="log-text">${[l.walks, l.behavior, l.notes].filter(Boolean).join(' · ')}</span>
                <small class="muted">${l.updatedBy}</small></div>`; })}
            </div>`)}</div>` : html`<p class="muted">No care logged yet.</p>`}
        </section>` : ''}
      `.s;

      body.addEventListener('click', async (e) => {
        if (e.target.closest('[data-close-modal]')) { m.close(); return; }
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (!act) return;
        const done = async () => { m.close(); onChanged?.(); };
        if (act === 'edit') { m.close(); openBookingForm({ booking: b, onSaved: onChanged }); }
        if (act === 'checkin') checkInOut(b, 'in', done);
        if (act === 'checkout') checkInOut(b, 'out', done);
        if (act === 'undo') {
          await api.post(`/bookings/${b.id}/undo`);
          toast('Undone');
          done();
        }
        if (act === 'log') openCareLog(b, b.pets[0], t, () => { m.close(); openBookingDetail(b.id, { onChanged }); });
      });
    },
  });
}

/* ---------- check-in / out ---------- */

export function checkInOut(b, dir, onDone) {
  const isIn = dir === 'in';
  const missingRabies = isIn ? b.pets.filter((p) => !p.rabiesExpires || p.rabiesExpires < b.endDate) : [];
  modal({
    title: isIn ? `Check in ${petNames(b.pets)}` : `Check out ${petNames(b.pets)}`,
    size: 'sm',
    render(body, m) {
      body.innerHTML = html`<form class="form">
        ${missingRabies.length ? html`<p class="alert alert-warn">${icon('alert')}Check rabies proof for ${petNames(missingRabies)}. ${raw(missingRabies.some((p) => p.rabiesExpires) ? '' : 'No date is on file.')}</p>` : ''}
        ${!isIn && b.endDate > today() ? html`<p class="alert alert-info">Leaving early. The stay will end today, which frees up the run.</p>` : ''}
        <label class="field">${isIn ? 'Arrival notes' : 'Departure notes'}
          <textarea name="notes" rows="3" placeholder="${isIn ? 'Belongings, condition on arrival, who dropped off…' : 'Who picked up, items returned, balance…'}"></textarea></label>
        <div class="modal-actions"><span class="spacer"></span>
          <button type="button" class="btn btn-ghost" data-close>Cancel</button>
          <button type="submit" class="btn btn-primary" autofocus>${isIn ? 'Check in' : 'Check out'}</button></div>
      </form>`.s;
      $('[data-close]', body).addEventListener('click', () => m.close());
      $('form', body).addEventListener('submit', async (e) => {
        e.preventDefault();
        await busy($('button[type=submit]', body), async () => {
          try {
            await api.post(`/bookings/${b.id}/check-${dir}`, { notes: e.target.elements.notes.value });
            toast(`${petNames(b.pets)} ${isIn ? 'checked in' : 'checked out'}`, 'ok', {
              action: { label: 'Undo', run: async () => { await api.post(`/bookings/${b.id}/undo`); onDone?.(); } },
            });
            m.close();
            onDone?.();
          } catch (err) { toast(err.message, 'error'); }
        });
      });
    },
  });
}

/* ---------- care log ---------- */

export function openCareLog(b, pet, date, onSaved) {
  const existing = (b.careLogs || []).find((l) => l.petId === pet.id && l.date === date) || {};
  modal({
    title: `Care log · ${fmtDate(date)}`,
    size: 'sm',
    render(body, m) {
      body.innerHTML = html`<form class="form">
        ${b.pets.length > 1 ? html`<label class="field">Pet <select name="petId">${b.pets.map((p) => html`<option value="${p.id}" ${p.id === pet.id ? 'selected' : ''}>${p.name}</option>`)}</select></label>` : html`<input type="hidden" name="petId" value="${pet.id}">`}
        <div class="toggles">
          <label class="toggle"><input type="checkbox" name="breakfast" ${existing.breakfast ? 'checked' : ''}><span>Breakfast</span></label>
          <label class="toggle"><input type="checkbox" name="dinner" ${existing.dinner ? 'checked' : ''}><span>Dinner</span></label>
          <label class="toggle"><input type="checkbox" name="medsGiven" ${existing.medsGiven ? 'checked' : ''}><span>Meds given</span></label>
        </div>
        <label class="field">Walks / exercise <input name="walks" value="${existing.walks || ''}" placeholder="e.g. 3 yard breaks, 20 min play"></label>
        <label class="field">Behavior / appetite <textarea name="behavior" rows="2">${existing.behavior || ''}</textarea></label>
        <label class="field">Other notes <textarea name="notes" rows="2">${existing.notes || ''}</textarea></label>
        <div class="modal-actions"><span class="spacer"></span>
          <button type="button" class="btn btn-ghost" data-close>Cancel</button>
          <button type="submit" class="btn btn-primary">Save log</button></div>
      </form>`.s;
      const form = $('form', body);
      form.elements.petId.addEventListener?.('change', () => {
        const l = (b.careLogs || []).find((x) => x.petId === form.elements.petId.value && x.date === date) || {};
        form.elements.breakfast.checked = !!l.breakfast;
        form.elements.dinner.checked = !!l.dinner;
        form.elements.medsGiven.checked = !!l.medsGiven;
        form.elements.walks.value = l.walks || '';
        form.elements.behavior.value = l.behavior || '';
        form.elements.notes.value = l.notes || '';
      });
      $('[data-close]', body).addEventListener('click', () => m.close());
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        await busy($('button[type=submit]', form), async () => {
          try {
            await api.put('/care-logs', { ...formData(form), bookingId: b.id, date });
            toast('Care log saved');
            m.close();
            onSaved?.();
          } catch (err) { toast(err.message, 'error'); }
        });
      });
    },
  });
}

export { esc };
