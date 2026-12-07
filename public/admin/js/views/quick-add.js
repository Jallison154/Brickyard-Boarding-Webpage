// Quick add: get clients off paper (and out of memory) fast.
// Only a family name and one pet are needed; the rest can be finished later
// from Clients → Needs info, or by the client through the update link.
import { api } from '../api.js';
import { store } from '../store.js';
import { $, $$, html, raw, icon, modal, toast, showFieldErrors, busy, debounce, petAvatar } from '../ui.js';

let root;
const SESSION_KEY = 'by-quick-added';
let added = JSON.parse(sessionStorage.getItem(SESSION_KEY) || '[]');
let paper = []; // File objects waiting to be attached to the next saved client

export const MISSING_LABEL = { phone: 'phone or email', pets: 'pets', rabies: 'rabies date', vet: 'vet' };

export async function mount(el) {
  root = el;
  paper = [];
  render();
}

function render() {
  root.innerHTML = html`
    <div class="page-head">
      <div>
        <h1>Quick add</h1>
        <p class="muted">Get everyone off paper and into the system. Only the family name and one pet are needed. Anything you skip shows up later under Clients → Needs info.</p>
      </div>
      <div class="page-actions">
        <button class="btn btn-ghost" type="button" id="shareLink">${icon('mail')} Send clients the update link</button>
      </div>
    </div>

    <div class="qa-layout">
      <form class="panel form qa-form" id="qaForm" novalidate autocomplete="off">
        <div class="row-2">
          <label class="field">Family / last name * <input name="familyName" required autofocus></label>
          <label class="field">Person's name <input name="contactName" placeholder="e.g. Jane Smith"></label>
        </div>
        <div class="row-2">
          <label class="field">Phone <input name="phone" type="tel" inputmode="tel"></label>
          <label class="field">Email <input name="email" type="email"></label>
        </div>
        <div class="qa-dupes" id="qaDupes" hidden></div>

        <fieldset class="sub-fieldset">
          <legend>Pets</legend>
          <div id="qaPets" class="qa-pets"></div>
          <button type="button" class="link-btn" id="qaMorePet">+ Another pet</button>
        </fieldset>

        <label class="field">Notes <textarea name="notes" rows="2" placeholder="Anything you remember: vet, usual dates, quirks, who to call…"></textarea></label>

        <div class="field">
          <span class="label">Paper records</span>
          <div class="qa-paper" id="qaPaper"></div>
          <label class="btn btn-ghost btn-sm qa-paper-btn">${icon('upload')} Add a photo of the card or records
            <input type="file" accept="image/*,application/pdf" multiple hidden id="qaPaperInput"></label>
          <p class="small muted">On a phone this opens the camera. The photo is saved with the client so nothing on paper is lost, even if you don't type it all out.</p>
        </div>

        <div class="qa-actions">
          <button type="submit" class="btn btn-primary btn-lg">${icon('check')} Save &amp; add next</button>
          <span class="small muted">or press Enter</span>
        </div>
      </form>

      <aside>
        <section class="panel">
          <div class="panel-head"><h3>Added this session <span class="count">${added.length}</span></h3>
            ${added.length ? html`<button type="button" class="link-btn small" id="qaClear">Clear list</button>` : ''}</div>
          ${added.length ? html`<ul class="qa-added">${added.map((c) => html`<li><a href="#/clients/${c.id}">
              <span class="avatars">${c.pets.slice(0, 3).map((p) => petAvatar(p, 30))}</span>
              <span><strong>${c.familyName}</strong><small>${c.pets.map((p) => p.name).join(', ')}</small></span>
              ${c.missing.length ? html`<span class="pill pill-missing" title="Still missing: ${c.missing.map((k) => MISSING_LABEL[k]).join(', ')}">${c.missing.length} to finish</span>` : html`<span class="pill pill-checked_in">Complete</span>`}
            </a></li>`)}</ul>`
            : html`<p class="muted small">Clients you add here will be listed so you can keep track of where you are.</p>`}
        </section>
        <section class="panel qa-tips">
          <h3>A good order to go in</h3>
          <ol>
            <li><strong>Upcoming stays first.</strong> Add anyone booked in the next couple of months, then put their stays on the calendar.</li>
            <li><strong>Send regulars the update link.</strong> They fill in their own pets, vet and vaccine records, and it lands in Requests for you to approve.</li>
            <li><strong>Everyone else as they call.</strong> No need to remember everybody up front.</li>
          </ol>
        </section>
      </aside>
    </div>
    <datalist id="qaBreeds"></datalist>`.s;

  store.catalog().then((cat) => { $('#qaBreeds', root).innerHTML = html`${cat.breed.map((b) => html`<option value="${b}">`)}`.s; }).catch(() => {});
  const form = $('#qaForm', root);
  addPetRow();
  $('#qaMorePet', root).addEventListener('click', () => $('input', addPetRow()).focus());
  $('#qaPaperInput', root).addEventListener('change', (e) => { paper.push(...e.target.files); e.target.value = ''; drawPaper(); });
  $('#shareLink', root).addEventListener('click', openShareLink);
  $('#qaClear', root)?.addEventListener('click', () => { added = []; sessionStorage.removeItem(SESSION_KEY); render(); });
  const checkDupes = debounce(() => showDupes(form), 200);
  form.elements.familyName.addEventListener('input', checkDupes);
  form.elements.phone.addEventListener('input', checkDupes);
  form.addEventListener('submit', (e) => { e.preventDefault(); save(form); });
  drawPaper();
  form.elements.familyName.focus();
}

function addPetRow() {
  const row = document.createElement('div');
  row.className = 'qa-pet';
  row.innerHTML = html`
    <label class="field">Name <input data-k="name" placeholder="Pet's name"></label>
    <label class="field">Type <select data-k="species"><option value="dog">Dog</option><option value="cat">Cat</option><option value="other">Other</option></select></label>
    <label class="field">Breed <input data-k="breed" list="qaBreeds" placeholder="Optional"></label>
    <label class="field">Rabies expires <input data-k="rabiesExpires" type="date"></label>
    <button type="button" class="icon-btn qa-pet-x" aria-label="Remove this pet">${raw('&times;')}</button>`.s;
  $('.qa-pet-x', row).addEventListener('click', () => { if ($$('.qa-pet', root).length > 1) row.remove(); else $$('input', row).forEach((i) => { i.value = ''; }); });
  $('#qaPets', root).append(row);
  return row;
}

function drawPaper() {
  const box = $('#qaPaper', root);
  box.hidden = !paper.length;
  box.innerHTML = html`${paper.map((f, i) => html`<span class="file-chip">${icon(f.type.startsWith('image/') ? 'upload' : 'file')}<span>${f.name}</span>
    <button type="button" class="link-btn" data-unpaper="${i}" aria-label="Remove ${f.name}">${icon('x')}</button></span>`)}`.s;
  $$('[data-unpaper]', box).forEach((b) => b.addEventListener('click', () => { paper.splice(Number(b.dataset.unpaper), 1); drawPaper(); }));
}

/** Warn before adding someone who is already on file. */
async function showDupes(form) {
  const name = form.elements.familyName.value.trim().toLowerCase();
  const digits = form.elements.phone.value.replace(/\D/g, '').slice(-7);
  const box = $('#qaDupes', root);
  if (name.length < 2 && digits.length < 7) { box.hidden = true; return; }
  const list = await store.clients().catch(() => []);
  const hits = list.filter((c) => (name.length >= 2 && c.familyName.toLowerCase().startsWith(name))
    || (digits.length === 7 && c.phone.replace(/\D/g, '').endsWith(digits))).slice(0, 4);
  box.hidden = !hits.length;
  box.innerHTML = hits.length ? html`<strong>Already on file?</strong>
    ${hits.map((c) => html`<a href="#/clients/${c.id}" target="_blank" rel="noopener">${c.familyName}${c.contactName ? ' · ' + c.contactName : ''}<small>${c.pets.map((p) => p.name).join(', ') || 'no pets'}${c.phone ? ' · ' + c.phone : ''}</small></a>`)}`.s : '';
}

async function save(form) {
  const f = form.elements;
  const pets = $$('.qa-pet', root).map((row) => Object.fromEntries($$('[data-k]', row).map((i) => [i.dataset.k, i.value.trim()])))
    .filter((p) => p.name);
  const body = {
    familyName: f.familyName.value.trim(), contactName: f.contactName.value.trim(),
    phone: f.phone.value.trim(), email: f.email.value.trim(), notes: f.notes.value.trim(), pets,
  };
  const errs = {};
  if (!body.familyName) errs.familyName = 'Required';
  if (Object.keys(errs).length) return showFieldErrors(form, errs);
  if (!pets.length && !(await confirmNoPets())) return;

  await busy($('button[type=submit]', form), async () => {
    let client;
    try {
      client = await api.post('/clients', body);
    } catch (err) {
      showFieldErrors(form, err.details);
      return toast(err.message, 'error');
    }
    let failed = 0;
    for (const file of paper) {
      try { await api.upload(`/clients/${client.id}/files`, file); } catch { failed++; }
    }
    if (failed) toast(`${failed} photo(s) couldn't be saved. Add them from the client page.`, 'error');
    const fresh = await api.get(`/clients/${client.id}`).catch(() => client);
    added.unshift({ id: fresh.id, familyName: fresh.familyName, pets: fresh.pets.map((p) => ({ name: p.name, species: p.species, photoId: p.photoId })), missing: fresh.missing || [] });
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(added.slice(0, 200)));
    store.invalidateClients();
    toast(`Saved ${fresh.familyName}`, 'ok', { action: { label: 'Open', run: () => { location.hash = `#/clients/${fresh.id}`; } } });
    paper = [];
    render();
  });
}

function confirmNoPets() {
  return new Promise((resolve) => {
    let ok = false;
    modal({
      title: 'No pets added', size: 'sm',
      render(body, m) {
        body.innerHTML = html`<p>Save this client without any pets? You can add them later.</p>
          <div class="modal-actions"><button type="button" class="btn btn-ghost" data-n>Go back</button><button type="button" class="btn btn-primary" data-y autofocus>Save anyway</button></div>`.s;
        $('[data-n]', body).addEventListener('click', () => m.close());
        $('[data-y]', body).addEventListener('click', () => { ok = true; m.close(); });
      },
      onClose: () => resolve(ok),
    });
  });
}

/** The link (and a ready-to-send text) for clients to update their own info. */
export async function openShareLink() {
  const s = await store.settings().catch(() => ({}));
  const link = `${location.origin}/update`;
  const biz = s.business_name || 'Brickyard Boarding Kennel';
  const text = `Hi! This is ${biz}. We're moving our records online. Could you take a couple of minutes to check your pets' info and send a photo of their vaccine records here? ${link}  Thank you!`;
  modal({
    title: 'Send clients the update link', size: 'md',
    render(body) {
      body.innerHTML = html`
        <p>Clients open this page, fill in their pets, vet and emergency contact, and can snap a photo of vaccine records. Each one shows up in <strong>Requests</strong> for you to check and approve. Nothing changes on file until you do.</p>
        <label class="field">Link <input readonly value="${link}" id="shareUrl"></label>
        <label class="field">Message to text or email <textarea rows="4" id="shareText">${text}</textarea></label>
        <div class="modal-actions">
          <a class="btn btn-ghost" href="${link}" target="_blank" rel="noopener">Preview the page</a>
          <span class="spacer"></span>
          <button type="button" class="btn btn-ghost" data-copy="shareUrl">Copy link</button>
          <button type="button" class="btn btn-primary" data-copy="shareText">Copy message</button>
        </div>
        ${location.hostname === 'localhost' || /^[\d.]+$/.test(location.hostname) ? html`<p class="small muted">This link uses the address you're on now. Once the site is on its real web address, the link will use that.</p>` : ''}`.s;
      $$('[data-copy]', body).forEach((b) => b.addEventListener('click', async () => {
        const el = $('#' + b.dataset.copy, body);
        try { await navigator.clipboard.writeText(el.value); } catch { el.select(); document.execCommand('copy'); }
        toast('Copied');
      }));
    },
  });
}

export function unmount() { root = null; }
