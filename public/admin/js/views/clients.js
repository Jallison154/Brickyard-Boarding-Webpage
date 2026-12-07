// Clients & pets: list, detail page, forms, photos and documents.
import { api } from '../api.js';
import { store } from '../store.js';
import {
  $, $$, html, raw, icon, modal, toast, confirmDialog, formData, showFieldErrors, busy, debounce,
  fmtDate, today, stayRange, petAvatar, petNames, telLink, statusPill, nights,
} from '../ui.js';
import { openBookingForm, openBookingDetail } from './booking-form.js';
import { MISSING_LABEL, openShareLink } from './quick-add.js';

let root;
let list = [];
let query = '';
let onlyMissing = false;
let detail = null;

export async function mount(el, { params }) {
  root = el;
  if (params[0]) {
    detail = await api.get(`/clients/${params[0]}`);
    renderDetail();
  } else {
    detail = null;
    list = await store.clients(true);
    renderList();
  }
}

export async function refresh() {
  store.invalidateClients();
  if (detail) {
    detail = await api.get(`/clients/${detail.id}`);
    renderDetail();
  } else {
    list = await store.clients(true);
    renderList();
  }
}

/* ---------- list ---------- */

const missingText = (m) => m.map((k) => MISSING_LABEL[k]).join(', ');

function filtered() {
  const q = query.trim().toLowerCase();
  const base = onlyMissing ? list.filter((c) => c.missing.length) : list;
  if (!q) return base;
  const digits = q.replace(/\D/g, '');
  return base.filter((c) => c.familyName.toLowerCase().includes(q) || c.contactName.toLowerCase().includes(q)
    || c.email.toLowerCase().includes(q) || (digits.length >= 3 && c.phone.replace(/\D/g, '').includes(digits))
    || c.pets.some((p) => p.name.toLowerCase().includes(q) || p.breed.toLowerCase().includes(q)));
}

function renderRows() {
  const rows = filtered();
  $('#clientCount', root).textContent = rows.length;
  $('#clientRows', root).innerHTML = rows.length ? html`${rows.map((c) => html`
    <a class="client-row" href="#/clients/${c.id}">
      <div class="avatars">${c.pets.filter((p) => p.active).slice(0, 3).map((p) => petAvatar(p, 40))}</div>
      <div class="client-main">
        <strong>${c.familyName}</strong>${c.contactName ? html`<span class="muted"> · ${c.contactName}</span>` : ''}
        <small>${petNames(c.pets.filter((p) => p.active)) || 'No pets on file'}</small>
        ${c.missing.length ? html`<small class="missing-line">Needs ${missingText(c.missing)}</small>` : ''}
      </div>
      <div class="client-phone">${c.phone}</div>
      <div class="client-stay">${c.hereNow ? html`<span class="pill pill-checked_in">Here now</span>` : c.nextStay ? html`<span class="pill pill-confirmed">Next: ${fmtDate(c.nextStay)}</span>` : c.lastStay ? html`<small class="muted">Last stay ${fmtDate(c.lastStay)}</small>` : ''}</div>
    </a>`)}`.s : html`<div class="empty-small">${query ? 'No clients match that search.' : onlyMissing ? 'Nobody is missing anything. Nice work!' : 'No clients yet.'}</div>`.s;
}

function renderList() {
  root.innerHTML = html`
    <div class="page-head">
      <div><h1>Clients <span class="count" id="clientCount">${list.length}</span></h1></div>
      <div class="page-actions">
        <button class="btn btn-ghost" type="button" id="shareUpdate">${icon('mail')} Update link</button>
        <a class="btn btn-ghost" href="#/quick-add">${icon('bolt')} Quick add</a>
        <button class="btn btn-primary" type="button" id="addClient">${icon('plus')} New client</button>
      </div>
    </div>
    <div class="toolbar">
      <label class="search search-lg">${icon('search')}<input type="search" id="clientSearch" placeholder="Search by family, person, phone, email, pet or breed…" value="${query}" autofocus></label>
      <div class="seg" role="tablist">
        <button type="button" role="tab" aria-selected="${!onlyMissing}" data-missing="0">All</button>
        <button type="button" role="tab" aria-selected="${onlyMissing}" data-missing="1">Needs info <span class="count">${list.filter((c) => c.missing.length).length}</span></button>
      </div>
    </div>
    <div class="client-list" id="clientRows"></div>
  `.s;
  renderRows();
  const s = $('#clientSearch', root);
  s.addEventListener('input', debounce(() => { query = s.value; renderRows(); }, 120));
  $('#shareUpdate', root).addEventListener('click', openShareLink);
  $$('[data-missing]', root).forEach((b) => b.addEventListener('click', () => {
    onlyMissing = b.dataset.missing === '1';
    $$('[data-missing]', root).forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    renderRows();
  }));
  $('#addClient', root).addEventListener('click', () => openClientForm({ onSaved: (c) => { location.hash = `#/clients/${c.id}`; } }));
}

/* ---------- detail ---------- */

function renderDetail() {
  const c = detail;
  const t = today();
  const upcoming = c.bookings.filter((b) => b.endDate >= t && ['confirmed', 'checked_in'].includes(b.status)).reverse();
  const past = c.bookings.filter((b) => !upcoming.includes(b));
  const totalNights = c.bookings.filter((b) => b.status === 'checked_out').reduce((n, b) => n + nights(b.startDate, b.endDate), 0);
  const petName = (id) => c.pets.find((p) => p.id === id)?.name || '';
  const stayRow = (b) => html`<li><button type="button" data-booking="${b.id}">
    <span>${stayRange(b)}</span><span><strong>${b.petIds.map(petName).join(', ')}</strong></span>${statusPill(b.status)}</button></li>`;

  root.innerHTML = html`
    <a class="back-link" href="#/clients">${icon('left')} All clients</a>
    <div class="page-head">
      <div>
        <h1>${c.familyName}</h1>
        <p class="muted">${c.contactName}${c.createdAt ? html` · client since ${new Date(c.createdAt).getFullYear()}` : ''}${totalNights ? ` · ${totalNights} nights boarded` : ''}</p>
      </div>
      <div class="page-actions">
        <button class="btn btn-ghost" type="button" data-act="edit">${icon('edit')} Edit</button>
        <button class="btn btn-primary" type="button" data-act="book">${icon('plus')} New stay</button>
      </div>
    </div>

    ${c.missing.length ? html`<div class="missing-banner">${icon('alert')}<span><strong>Still to fill in:</strong> ${missingText(c.missing)}.
      ${c.files.length ? 'The paper records below may have it.' : ''}</span>
      <button type="button" class="btn btn-ghost btn-sm" data-act="edit">Fill in</button></div>` : ''}

    <div class="detail-grid">
      <section class="panel">
        <h3>Contact</h3>
        <dl class="kv">
          <div><dt>Phone</dt><dd>${telLink(c.phone) || html`<span class="muted">—</span>`}</dd></div>
          <div><dt>Email</dt><dd>${c.email ? html`<a href="mailto:${c.email}">${c.email}</a>` : html`<span class="muted">—</span>`}</dd></div>
          <div><dt>Address</dt><dd>${c.address || html`<span class="muted">—</span>`}</dd></div>
          <div><dt>Emergency</dt><dd>${c.emergencyContact || c.emergencyPhone ? html`${c.emergencyContact} ${telLink(c.emergencyPhone)}` : html`<span class="muted">—</span>`}</dd></div>
          <div><dt>Vet</dt><dd>${c.vetName || c.vetPhone ? html`${c.vetName} ${telLink(c.vetPhone)}` : html`<span class="muted">—</span>`}</dd></div>
        </dl>
        ${c.notes ? html`<h4>Notes</h4><p class="prewrap">${c.notes}</p>` : ''}
      </section>
      <section class="panel">
        <div class="panel-head"><h3>Stays</h3></div>
        ${upcoming.length ? html`<h4>Upcoming</h4><ul class="stay-hist">${upcoming.map(stayRow)}</ul>` : html`<p class="muted small">No upcoming stays.</p>`}
        ${past.length ? html`<h4>History</h4><ul class="stay-hist">${past.slice(0, 15).map(stayRow)}</ul>` : ''}
      </section>
    </div>

    <div class="panel-head pets-head"><h2>Pets</h2><button class="btn btn-ghost btn-sm" type="button" data-act="addpet">${icon('plus')} Add pet</button></div>
    <div class="pet-grid">
      ${c.pets.length ? c.pets.map((p) => petCard(p)) : html`<p class="empty-small">No pets yet.</p>`}
    </div>

    <section class="panel paper-panel">
      <div class="panel-head"><h3>Paper records</h3>
        <label class="btn btn-ghost btn-sm">${icon('upload')} Add photo or PDF<input type="file" accept="image/*,application/pdf" data-clientfile="${c.id}" hidden multiple></label></div>
      ${c.files.length ? html`<div class="paper-grid">${c.files.map((f) => html`<figure class="paper-item">
          <a href="/api/admin/files/${f.id}" target="_blank" rel="noopener">${f.mime.startsWith('image/') ? html`<img src="/api/admin/files/${f.id}" alt="${f.filename}" loading="lazy">` : html`<span class="paper-pdf">${icon('file')}PDF</span>`}</a>
          <figcaption><span>${f.filename}</span><button type="button" class="link-btn" data-delfile="${f.id}" aria-label="Delete ${f.filename}">${icon('x')}</button></figcaption></figure>`)}</div>`
        : html`<p class="muted small">Photos of old index cards, intake forms or vaccine certificates for this family.</p>`}
    </section>

    <p class="danger-zone"><button type="button" class="link-btn btn-danger-text" data-act="delete">Delete this client…</button></p>
  `.s;
}

function petCard(p) {
  const t = today();
  const rabies = !p.rabiesExpires ? { cls: 'warn', text: 'No rabies date' } : p.rabiesExpires < t ? { cls: 'bad', text: `Rabies expired ${fmtDate(p.rabiesExpires)}` } : { cls: 'ok', text: `Rabies until ${fmtDate(p.rabiesExpires)}` };
  return html`<article class="pet-card ${p.active ? '' : 'inactive'}">
    <div class="pet-photo">
      ${petAvatar(p, 88)}
      <label class="pet-photo-btn" title="Upload photo">${icon('upload')}<input type="file" accept="image/*" data-photo="${p.id}" hidden></label>
    </div>
    <div class="pet-info">
      <h3>${p.name} ${p.active ? '' : html`<span class="pill">Inactive</span>`}</h3>
      <p class="muted small">${[p.species === 'dog' ? 'Dog' : p.species === 'cat' ? 'Cat' : 'Other', p.breed, p.sex, p.age && `${p.age} yrs`, p.weight && `${p.weight} lbs`, p.color].filter(Boolean).join(' · ')}</p>
      <p class="vax vax-${rabies.cls}">${rabies.text}${p.vaccinations ? html` · <span>${p.vaccinations}</span>` : ''}</p>
      ${p.food ? html`<p class="care-line">${icon('food')}<span>${p.food}</span></p>` : ''}
      ${p.medications.length ? html`<p class="care-line care-med">${icon('pill')}<span>${p.medications.map((m) => [m.name, m.dose, m.schedule].filter(Boolean).join(' ')).join('; ')}</span></p>` : ''}
      ${p.notes ? html`<p class="care-line">${icon('note')}<span class="prewrap">${p.notes}</span></p>` : ''}
      ${p.files.length ? html`<div class="file-list">${p.files.map((f) => html`<span class="file-chip">
          <a href="/api/admin/files/${f.id}" target="_blank" rel="noopener">${f.mime.startsWith('image/') ? html`<img src="/api/admin/files/${f.id}" alt="">` : icon('file')}<span>${f.filename}</span></a>
          ${f.mime.startsWith('image/') && f.id !== p.photoId ? html`<button type="button" class="link-btn" data-setphoto="${f.id}" data-pet="${p.id}" title="Use as profile photo">${icon('star')}</button>` : ''}
          <button type="button" class="link-btn" data-delfile="${f.id}" aria-label="Delete ${f.filename}">${icon('x')}</button></span>`)}</div>` : ''}
    </div>
    <div class="pet-actions">
      <button type="button" class="btn btn-ghost btn-sm" data-editpet="${p.id}">${icon('edit')} Edit</button>
      <label class="btn btn-ghost btn-sm">${icon('upload')} Add file<input type="file" accept="image/*,application/pdf" data-file="${p.id}" hidden multiple></label>
    </div>
  </article>`;
}

async function uploadFiles(petId, files, asPhoto, clientId) {
  for (const f of files) {
    if (f.size > 12 * 1024 * 1024) { toast(`${f.name} is larger than 12 MB`, 'error'); continue; }
    try {
      await api.upload(clientId ? `/clients/${clientId}/files` : `/pets/${petId}/files${asPhoto ? '?photo=1' : ''}`, f);
    } catch (err) { toast(`${f.name}: ${err.message}`, 'error'); }
  }
  toast(files.length === 1 ? 'Uploaded' : `Uploaded ${files.length} files`);
  refresh();
}

/* ---------- interactions ---------- */

document.addEventListener('click', async (e) => {
  if (!root || !root.isConnected || !root.contains(e.target) || !detail) return;
  const t = e.target.closest('button, a');
  if (!t) return;
  const act = t.dataset.act;
  if (act === 'edit') return openClientForm({ clientId: detail.id, onSaved: refresh });
  if (act === 'book') return openBookingForm({ clientId: detail.id, onSaved: refresh });
  if (act === 'addpet') return openPetForm({ clientId: detail.id, onSaved: refresh });
  if (act === 'delete') {
    const ok = await confirmDialog({
      title: `Delete ${detail.familyName}?`,
      message: `This permanently deletes the client, ${detail.pets.length} pet(s), ${detail.bookings.length} stay(s), care logs and uploaded files. This can't be undone.`,
      confirmLabel: 'Delete everything', danger: true,
    });
    if (!ok) return;
    await api.del(`/clients/${detail.id}`);
    store.invalidateClients();
    toast('Client deleted');
    location.hash = '#/clients';
    return;
  }
  if (t.dataset.editpet) return openPetForm({ clientId: detail.id, pet: detail.pets.find((p) => p.id === t.dataset.editpet), onSaved: refresh });
  if (t.dataset.booking) return openBookingDetail(t.dataset.booking, { onChanged: refresh });
  if (t.dataset.setphoto) { await api.put(`/pets/${t.dataset.pet}/photo`, { fileId: t.dataset.setphoto }); return refresh(); }
  if (t.dataset.delfile) {
    if (!(await confirmDialog({ title: 'Delete this file?', confirmLabel: 'Delete', danger: true }))) return;
    await api.del(`/files/${t.dataset.delfile}`);
    return refresh();
  }
});

document.addEventListener('change', (e) => {
  if (!root || !root.isConnected || !root.contains(e.target)) return;
  const input = e.target;
  if (input.dataset.photo && input.files.length) uploadFiles(input.dataset.photo, [...input.files], true);
  if (input.dataset.file && input.files.length) uploadFiles(input.dataset.file, [...input.files], false);
  if (input.dataset.clientfile && input.files.length) uploadFiles(null, [...input.files], false, input.dataset.clientfile);
});

/* ---------- client form ---------- */

/**
 * opts: { clientId?, prefill?, focusNewPet?, onSaved?(client) }
 * New clients can include pets; existing clients edit contact details only.
 */
export async function openClientForm(opts = {}) {
  if (opts.clientId && opts.focusNewPet) {
    return openPetForm({ clientId: opts.clientId, onSaved: async () => opts.onSaved?.(await api.get(`/clients/${opts.clientId}`)) });
  }
  const c = opts.clientId ? await api.get(`/clients/${opts.clientId}`) : { ...(opts.prefill || {}) };
  const isNew = !opts.clientId;
  const cat = await store.catalog();

  modal({
    title: isNew ? 'New client' : `Edit ${c.familyName}`,
    size: 'md',
    render(body, m) {
      const v = (k) => c[k] || '';
      body.innerHTML = html`<form class="form" novalidate>
        <div class="row-2">
          <label class="field">Family / last name * <input name="familyName" value="${v('familyName')}" required autofocus></label>
          <label class="field">Primary contact <input name="contactName" value="${v('contactName')}" placeholder="First and last name"></label>
        </div>
        <div class="row-2">
          <label class="field">Phone <input name="phone" type="tel" value="${v('phone')}"></label>
          <label class="field">Email <input name="email" type="email" value="${v('email')}"></label>
        </div>
        <label class="field">Address <input name="address" value="${v('address')}"></label>
        <div class="row-2">
          <label class="field">Emergency contact <input name="emergencyContact" value="${v('emergencyContact')}"></label>
          <label class="field">Emergency phone <input name="emergencyPhone" type="tel" value="${v('emergencyPhone')}"></label>
        </div>
        <div class="row-2">
          <label class="field">Veterinarian <input name="vetName" value="${v('vetName')}"></label>
          <label class="field">Vet phone <input name="vetPhone" type="tel" value="${v('vetPhone')}"></label>
        </div>
        <label class="field">Notes <textarea name="notes" rows="2">${v('notes')}</textarea></label>
        ${isNew ? html`<fieldset class="sub-fieldset"><legend>Pets</legend>
          <div id="newPets"></div>
          <button type="button" class="link-btn" id="morePet">+ Another pet</button>
          <p class="small muted">You can add food, medications and vaccination dates on the client page afterwards.</p>
        </fieldset>
        <datalist id="breedList">${cat.breed.map((b) => html`<option value="${b}">`)}</datalist>` : ''}
        <div class="modal-actions"><span class="spacer"></span>
          <button type="button" class="btn btn-ghost" data-close>Cancel</button>
          <button type="submit" class="btn btn-primary">${isNew ? 'Add client' : 'Save'}</button></div>
      </form>`.s;
      const form = $('form', body);
      const addRow = () => {
        const row = document.createElement('div');
        row.className = 'mini-pet';
        row.innerHTML = html`<input name="_petName" placeholder="Pet name" aria-label="Pet name">
          <select name="_petSpecies" aria-label="Type"><option value="dog">Dog</option><option value="cat">Cat</option><option value="other">Other</option></select>
          <input name="_petBreed" placeholder="Breed" list="breedList" aria-label="Breed">`.s;
        $('#newPets', body).append(row);
      };
      if (isNew) { addRow(); $('#morePet', body).addEventListener('click', addRow); }
      $('[data-close]', body).addEventListener('click', () => m.close());
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const d = formData(form);
        for (const k of Object.keys(d)) if (k.startsWith('_')) delete d[k];
        if (isNew) {
          d.pets = $$('.mini-pet', body).map((r) => ({
            name: $('[name=_petName]', r).value.trim(), species: $('[name=_petSpecies]', r).value, breed: $('[name=_petBreed]', r).value.trim(),
          })).filter((p) => p.name);
        }
        await busy($('button[type=submit]', form), async () => {
          try {
            const saved = isNew ? await api.post('/clients', d) : await api.put(`/clients/${c.id}`, d);
            store.invalidateClients();
            toast(isNew ? `Added ${saved.familyName}` : 'Saved');
            m.close();
            opts.onSaved?.(saved);
          } catch (err) {
            showFieldErrors(form, err.details);
            toast(err.message, 'error');
          }
        });
      });
    },
  });
}

/* ---------- pet form ---------- */

export async function openPetForm({ clientId, pet, onSaved }) {
  const cat = await store.catalog();
  const p = pet || { species: 'dog', medications: [], active: true };
  modal({
    title: pet ? `Edit ${pet.name}` : 'Add pet',
    size: 'md',
    render(body, m) {
      const v = (k) => p[k] || '';
      body.innerHTML = html`<form class="form" novalidate>
        <div class="row-3">
          <label class="field">Name * <input name="name" value="${v('name')}" required autofocus></label>
          <label class="field">Type <select name="species">${['dog', 'cat', 'other'].map((s) => html`<option value="${s}" ${p.species === s ? 'selected' : ''}>${s[0].toUpperCase() + s.slice(1)}</option>`)}</select></label>
          <label class="field">Sex <select name="sex">${['', 'Male', 'Female', 'Male (neutered)', 'Female (spayed)'].map((s) => html`<option value="${s}" ${p.sex === s ? 'selected' : ''}>${s || '—'}</option>`)}</select></label>
        </div>
        <div class="row-2">
          <label class="field">Breed <input name="breed" value="${v('breed')}" list="petBreedList"></label>
          <label class="field">Color / markings <input name="color" value="${v('color')}"></label>
        </div>
        <div class="row-2">
          <label class="field">Age (years) <input name="age" value="${v('age')}" inputmode="decimal"></label>
          <label class="field">Weight (lbs) <input name="weight" value="${v('weight')}" inputmode="decimal"></label>
        </div>
        <label class="field">Food &amp; feeding <input name="food" value="${v('food')}" list="foodList" placeholder="e.g. Purina Pro Plan, 2 cups AM and PM"></label>

        <div class="field">
          <span class="label">Medications</span>
          <div id="medRows" class="med-rows"></div>
          <button type="button" class="link-btn" id="addMed">+ Add medication</button>
        </div>

        <div class="row-2">
          <label class="field">Rabies expires <input type="date" name="rabiesExpires" value="${v('rabiesExpires')}"></label>
          <label class="field">Other vaccinations <input name="vaccinations" value="${v('vaccinations')}" placeholder="e.g. DHPP & Bordetella current"></label>
        </div>
        <label class="field">Behavior &amp; care notes <textarea name="notes" rows="3">${v('notes')}</textarea></label>
        ${pet ? html`<label class="check"><input type="checkbox" name="active" ${p.active ? 'checked' : ''}> Active (uncheck for pets that have passed away or no longer board)</label>` : ''}

        <datalist id="petBreedList">${cat.breed.map((b) => html`<option value="${b}">`)}</datalist>
        <datalist id="foodList">${cat.food.map((b) => html`<option value="${b}">`)}</datalist>
        <datalist id="medList">${cat.medication.map((b) => html`<option value="${b}">`)}</datalist>

        <div class="modal-actions">
          ${pet ? html`<button type="button" class="btn btn-ghost btn-danger-text" id="delPet">${icon('trash')} Delete</button>` : ''}
          <span class="spacer"></span>
          <button type="button" class="btn btn-ghost" data-close>Cancel</button>
          <button type="submit" class="btn btn-primary">${pet ? 'Save' : 'Add pet'}</button></div>
      </form>`.s;

      const form = $('form', body);
      const medRows = $('#medRows', body);
      const addMed = (md = {}) => {
        const row = document.createElement('div');
        row.className = 'med-row';
        row.innerHTML = html`<input data-k="name" placeholder="Medication" list="medList" value="${md.name || ''}" aria-label="Medication name">
          <input data-k="dose" placeholder="Dose" value="${md.dose || ''}" aria-label="Dose">
          <input data-k="schedule" placeholder="When (e.g. AM with food)" value="${md.schedule || ''}" aria-label="Schedule">
          <button type="button" class="icon-btn" aria-label="Remove medication">${raw('&times;')}</button>`.s;
        $('button', row).addEventListener('click', () => row.remove());
        medRows.append(row);
        return row;
      };
      p.medications.forEach(addMed);
      $('#addMed', body).addEventListener('click', () => $('input', addMed()).focus());
      $('[data-close]', body).addEventListener('click', () => m.close());
      $('#delPet', body)?.addEventListener('click', async () => {
        const ok = await confirmDialog({ title: `Delete ${pet.name}?`, message: 'This removes the pet, its files, and it from any stays. To keep history, mark the pet inactive instead.', confirmLabel: 'Delete pet', danger: true });
        if (!ok) return;
        await api.del(`/pets/${pet.id}`);
        store.invalidateClients();
        m.close();
        onSaved?.();
      });

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const d = formData(form);
        d.medications = $$('.med-row', medRows).map((r) => Object.fromEntries($$('input', r).map((i) => [i.dataset.k, i.value.trim()]))).filter((md) => md.name);
        if (!pet) d.active = true;
        await busy($('button[type=submit]', form), async () => {
          try {
            const saved = pet ? await api.put(`/pets/${pet.id}`, d) : await api.post(`/clients/${clientId}/pets`, d);
            // Remember new breeds / foods / meds for autocomplete.
            const adds = [];
            if (d.breed && !cat.breed.some((x) => x.toLowerCase() === d.breed.toLowerCase())) adds.push({ kind: 'breed', name: d.breed });
            for (const md of d.medications) if (!cat.medication.some((x) => x.toLowerCase() === md.name.toLowerCase())) adds.push({ kind: 'medication', name: md.name });
            if (adds.length) { await Promise.all(adds.map((a) => api.post('/catalog', a).catch(() => {}))); store.catalog(true); }
            store.invalidateClients();
            toast(pet ? 'Saved' : `Added ${saved.name}`);
            m.close();
            onSaved?.(saved);
          } catch (err) {
            showFieldErrors(form, err.details);
            toast(err.message, 'error');
          }
        });
      });
    },
  });
}

export function unmount() { root = null; }
