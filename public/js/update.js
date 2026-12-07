// "Update your pet's info" page for existing clients.

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const MAX_FILES = 6;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 30 * 1024 * 1024;
const startedAt = Date.now();

const form = $('#updateForm');
const petsBox = $('#updPets');
const filesBox = $('#updFiles');
const status = $('#updStatus');
let files = []; // { name, size, data (data URL), preview }

/* ---------- header and contact info ---------- */

const header = $('.site-header');
const onScroll = () => header.classList.toggle('scrolled', window.scrollY > 8);
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();

fetch('/api/public/info').then((r) => r.json()).then((info) => {
  if (!info.phone) return;
  $$('[data-phone-link]').forEach((a) => { a.href = 'tel:' + info.phone.replace(/[^\d+]/g, ''); });
  $$('[data-phone-label]').forEach((el) => { el.textContent = `Call ${info.phone}`; });
}).catch(() => {});

/* ---------- pets ---------- */

function renumber() {
  $$('.upd-pet', petsBox).forEach((p, i) => {
    $('[data-num]', p).textContent = String(i + 1);
    const name = $('[data-k=name]', p).value.trim();
    $('h3', p).firstChild.textContent = name ? '' : 'Pet ';
    $('[data-num]', p).textContent = name || String(i + 1);
  });
}

function addPet(focus) {
  const pet = $('#updPetTpl').content.firstElementChild.cloneNode(true);
  petsBox.append(pet);
  $('[data-k=name]', pet).addEventListener('input', renumber);
  renumber();
  if (focus) $('input', pet).focus();
}
$('#updAddPet').addEventListener('click', () => { if ($$('.upd-pet', petsBox).length < 10) addPet(true); });
petsBox.addEventListener('click', (e) => {
  const btn = e.target.closest('.pet-remove');
  if (btn && $$('.upd-pet', petsBox).length > 1) { btn.closest('.upd-pet').remove(); renumber(); }
});
addPet(false);

/* ---------- vaccine record files ---------- */

const readAsDataUrl = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

/** Shrink big phone photos so they upload quickly; keeps them readable. */
async function prepare(file) {
  if (file.type.startsWith('image/')) {
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bmp.width * scale);
      canvas.height = Math.round(bmp.height * scale);
      canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
      if (blob) {
        const data = await readAsDataUrl(blob);
        return { name: file.name.replace(/\.\w+$/, '') + '.jpg', size: blob.size, data, preview: data };
      }
    } catch { /* e.g. HEIC in a browser that can't read it: send the original */ }
  }
  return { name: file.name, size: file.size, data: await readAsDataUrl(file), preview: '' };
}

function drawFiles() {
  filesBox.innerHTML = '';
  files.forEach((f, i) => {
    const el = document.createElement('div');
    el.className = 'upd-file';
    el.innerHTML = f.preview ? '<img alt="">' : '<span class="upd-file-doc">PDF</span>';
    if (f.preview) $('img', el).src = f.preview;
    const name = document.createElement('span');
    name.className = 'upd-file-name';
    name.textContent = f.name;
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'icon-btn';
    rm.setAttribute('aria-label', `Remove ${f.name}`);
    rm.innerHTML = '&times;';
    rm.addEventListener('click', () => { files.splice(i, 1); drawFiles(); });
    el.append(name, rm);
    filesBox.append(el);
  });
}

$('#updFileInput').addEventListener('change', async (e) => {
  const slot = $('[data-error-for=files]', form);
  slot.textContent = '';
  for (const file of [...e.target.files]) {
    if (files.length >= MAX_FILES) { slot.textContent = `Up to ${MAX_FILES} files, please. Bring any others at drop-off.`; break; }
    if (!file.type.startsWith('image/') && file.type !== 'application/pdf') { slot.textContent = `${file.name} isn't a photo or PDF.`; continue; }
    const f = await prepare(file);
    if (f.size > MAX_FILE_BYTES) { slot.textContent = `${file.name} is too large (8 MB max).`; continue; }
    files.push(f);
  }
  e.target.value = '';
  drawFiles();
});

/* ---------- submit ---------- */

function clearErrors() {
  $$('.field.invalid', form).forEach((el) => el.classList.remove('invalid'));
  $$('.field .err', form).forEach((el) => el.remove());
  $$('[data-error-for]', form).forEach((el) => { el.textContent = ''; });
}

function showErrors(details = {}) {
  let first = null;
  for (const [name, msg] of Object.entries(details)) {
    const slot = $(`[data-error-for="${name}"]`, form);
    if (slot) { slot.textContent = msg; first ||= slot; continue; }
    const input = form.elements[name];
    const field = input?.closest?.('.field');
    if (!field) continue;
    field.classList.add('invalid');
    const p = document.createElement('p');
    p.className = 'err';
    p.textContent = msg;
    field.append(p);
    first ||= input;
  }
  if (first) { first.scrollIntoView({ block: 'center', behavior: 'smooth' }); first.focus?.({ preventScroll: true }); }
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearErrors();
  const fd = new FormData(form);
  const val = (k) => String(fd.get(k) || '').trim();
  const pets = $$('.upd-pet', petsBox).map((p) => Object.fromEntries($$('[data-k]', p).map((i) => [i.dataset.k, i.value.trim()])))
    .filter((p) => p.name);
  const payload = {
    name: val('name'), phone: val('phone'), email: val('email'), address: val('address'),
    emergencyContact: val('emergencyContact'), emergencyPhone: val('emergencyPhone'),
    vetName: val('vetName'), vetPhone: val('vetPhone'), notes: val('notes'),
    pets, files: files.map((f) => ({ name: f.name, data: f.data })),
    website: fd.get('website'), startedAt,
  };

  const errs = {};
  if (!payload.name) errs.name = 'Please tell us your name.';
  if (!payload.phone && !payload.email) errs.phone = 'Please give your phone or email so we can find your file.';
  if (!pets.length) errs.pets = 'Add at least one pet\'s name.';
  if (files.reduce((n, f) => n + f.size, 0) > MAX_TOTAL_BYTES) errs.files = 'Those files are too large together. Try fewer, or bring them at drop-off.';
  if (Object.keys(errs).length) { showErrors(errs); status.textContent = 'Please fix the highlighted fields.'; status.className = 'form-status err'; return; }

  const btn = $('button[type=submit]', form);
  btn.disabled = true;
  status.textContent = files.length ? 'Sending (uploading your files)…' : 'Sending…';
  status.className = 'form-status';
  try {
    const res = await fetch('/api/public/updates', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const err = new Error(data.error || 'Something went wrong. Please call us.'); err.details = data.details; throw err; }
    form.innerHTML = `<div class="form-success" tabindex="-1">
      <div class="big-check"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
      <h3>Thank you!</h3><p class="muted"></p><p><a class="btn btn-ghost" href="/">Back to the main site</a></p></div>`;
    $('.form-success p.muted', form).textContent = `We've got the info for ${pets.map((p) => p.name).join(', ')}. We'll look it over and add it to your file. If anything is unclear, we'll give you a call.`;
    $('.form-success', form).focus();
    window.scrollTo({ top: form.offsetTop - 100, behavior: 'smooth' });
  } catch (err) {
    showErrors(err.details);
    status.textContent = err.message;
    status.className = 'form-status err';
    btn.disabled = false;
  }
});
