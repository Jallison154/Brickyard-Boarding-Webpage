// Brickyard Boarding Kennel — public site behaviour.

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const pad = (n) => String(n).padStart(2, '0');
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseDate(s); d.setDate(d.getDate() + n); return isoDate(d); };
const todayIso = () => isoDate(new Date());
const fmtDate = (s) => parseDate(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

async function api(path, body) {
  const res = await fetch('/api/public' + path, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : undefined);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'Something went wrong. Please call us.'); e.details = data.details; throw e; }
  return data;
}

/* ---------- header, nav, small touches ---------- */

const header = $('.site-header');
const onScroll = () => header.classList.toggle('scrolled', window.scrollY > 8);
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();

const nav = $('#siteNav');
const menuBtn = $('#menuToggle');
function setMenu(open) {
  nav.classList.toggle('open', open);
  menuBtn.setAttribute('aria-expanded', String(open));
  menuBtn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
}
menuBtn.addEventListener('click', () => setMenu(!nav.classList.contains('open')));
nav.addEventListener('click', (e) => { if (e.target.closest('a')) setMenu(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });

// Highlight the nav link for the section on screen.
const navLinks = $$('.site-nav a');
const spy = new IntersectionObserver((entries) => {
  for (const en of entries) {
    if (!en.isIntersecting) continue;
    navLinks.forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#' + en.target.id));
  }
}, { rootMargin: '-45% 0px -50% 0px' });
['boarding', 'hours', 'story', 'faq', 'contact'].forEach((id) => { const el = document.getElementById(id); if (el) spy.observe(el); });

// Gentle reveal-on-scroll.
const reveal = new IntersectionObserver((entries) => {
  for (const en of entries) if (en.isIntersecting) { en.target.classList.add('in'); reveal.unobserve(en.target); }
}, { rootMargin: '0px 0px -8% 0px' });
$$('.section-head, .card, .gallery-item, .story-photo, .faq details').forEach((el) => { el.classList.add('reveal'); reveal.observe(el); });

const year = new Date().getFullYear();
$('#year').textContent = year;
$('#yearsNum').textContent = String(year - 1995);

/* ---------- today's hours ---------- */

const HOURS_TEXT = {
  0: 'Today (Sunday): convenience hour 5–6 PM only.',
  6: 'Today (Saturday): open 8–10 AM.',
};
const dow = new Date().getDay();
$('#todayHours').textContent = HOURS_TEXT[dow] || 'Today: drop-off from 8 AM, pick-up by 6 PM.';
$$('.hours-card').forEach((c) => { if (c.dataset.days.split(',').map(Number).includes(dow)) c.classList.add('today'); });

/* ---------- business info from the server ---------- */

let bookingEnabled = true;
api('/info').then((info) => {
  if (info.phone) {
    const tel = 'tel:' + info.phone.replace(/[^\d+]/g, '');
    $$('[data-phone-link]').forEach((a) => { a.href = tel; });
    $$('[data-phone-label]').forEach((el) => {
      if (el.matches('a')) el.textContent = info.phone;
      else el.textContent = `Call ${info.phone}`;
    });
  }
  if (info.email) {
    const row = $('[data-email-row]');
    row.hidden = false;
    const a = $('[data-email-link]');
    a.href = 'mailto:' + info.email;
    a.textContent = info.email;
  }
  if (info.address) $$('[data-address]').forEach((el) => { el.textContent = info.address; });
  if (info.facebookUrl) { const fb = $('[data-facebook-link]'); fb.href = info.facebookUrl; fb.hidden = false; fb.rel = 'noopener'; }
  if (info.announcement) { const bar = $('#announcement'); bar.textContent = info.announcement; bar.hidden = false; }
  bookingEnabled = info.bookingEnabled;
  if (!bookingEnabled) {
    $('#requestPaused').hidden = false;
    $$('#requestForm input, #requestForm select, #requestForm textarea, #requestForm button').forEach((el) => { el.disabled = true; });
  }
}).catch(() => { /* site still works with the defaults in the HTML */ });

/* ---------- gallery lightbox ---------- */

const lightbox = $('#lightbox');
$$('.gallery-item').forEach((btn) => btn.addEventListener('click', () => {
  const img = $('img', lightbox);
  img.src = btn.dataset.full;
  img.alt = $('img', btn).alt;
  lightbox.showModal();
}));
lightbox.addEventListener('click', (e) => { if (e.target === lightbox || e.target.closest('.lightbox-close')) lightbox.close(); });

/* ---------- availability calendar ---------- */

const form = $('#requestForm');
const startInput = $('#startDate');
const endInput = $('#endDate');
const availDays = {};
let viewMonth = new Date(); viewMonth.setDate(1);
const minDate = todayIso();
startInput.min = minDate;
endInput.min = minDate;

async function loadAvailability(from) {
  const to = addDays(from, 75);
  try {
    const { days } = await api(`/availability?from=${from}&to=${to}`);
    Object.assign(availDays, days);
  } catch { /* calendar still works for picking dates */ }
}

function renderCalendar() {
  const grid = $('#availGrid');
  const y = viewMonth.getFullYear();
  const m = viewMonth.getMonth();
  $('#availTitle').textContent = viewMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const now = new Date();
  $('#availPrev').disabled = y === now.getFullYear() && m === now.getMonth();

  const cells = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => `<div class="avail-dow" aria-hidden="true">${d}</div>`);
  const first = new Date(y, m, 1).getDay();
  for (let i = 0; i < first; i++) cells.push('<div></div>');
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const s = startInput.value;
  const e = endInput.value;
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${y}-${pad(m + 1)}-${pad(d)}`;
    const info = availDays[iso];
    const past = iso < minDate;
    const cls = ['avail-day'];
    let label = fmtDate(iso);
    if (info) {
      cls.push('st-' + info.status, 'h-' + info.hours);
      label += ' — ' + ({ open: 'open', few: 'filling up', full: 'full for dogs' }[info.status]);
      if (info.hours === 'closed') label += ', closed' + (info.label ? ` (${info.label})` : '');
      if (info.hours === 'limited') label += ', 5–6 PM drop-off/pick-up only';
    }
    if (iso === s || iso === e) cls.push('sel');
    else if (s && e && iso > s && iso < e) cls.push('in-range');
    cells.push(`<button type="button" class="${cls.join(' ')}" data-date="${iso}" ${past ? 'disabled' : ''} aria-label="${label}" aria-pressed="${iso === s || iso === e}">${d}</button>`);
  }
  grid.innerHTML = cells.join('');
}

$('#availGrid').addEventListener('click', (ev) => {
  const btn = ev.target.closest('.avail-day');
  if (!btn || btn.disabled || !bookingEnabled) return;
  const d = btn.dataset.date;
  if (!startInput.value || endInput.value || d < startInput.value) {
    startInput.value = d;
    endInput.value = '';
  } else {
    endInput.value = d;
  }
  onDatesChanged();
});

async function shiftMonth(n) {
  viewMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + n, 1);
  const from = isoDate(viewMonth) < minDate ? minDate : isoDate(viewMonth);
  if (!availDays[from] || !availDays[addDays(from, 40)]) await loadAvailability(from);
  renderCalendar();
}
$('#availPrev').addEventListener('click', () => shiftMonth(-1));
$('#availNext').addEventListener('click', () => shiftMonth(1));

/* ---------- date hints ---------- */

function dateHint() {
  const s = startInput.value;
  const e = endInput.value;
  const notes = [];
  let warn = false;
  if (s) {
    const info = availDays[s];
    const wd = parseDate(s).getDay();
    if (info?.hours === 'closed') { notes.push(`We're closed on ${fmtDate(s)}${info.label ? ` (${info.label})` : ''}. Please pick another drop-off day.`); warn = true; }
    else if (wd === 0 || info?.hours === 'limited') notes.push(`Drop-off on ${fmtDate(s)} is during the 5–6 PM hour only.`);
    else if (wd === 6) notes.push('Saturday drop-off is 8–10 AM.');
    if (info?.status === 'full') { notes.push('We look full for dogs on your drop-off night. Send the request anyway and we\'ll do our best, or call us.'); warn = true; }
  }
  if (s && e) {
    if (e < s) { notes.push('Pick-up must be on or after drop-off.'); warn = true; }
    else {
      const info = availDays[e];
      const wd = parseDate(e).getDay();
      if (info?.hours === 'closed') { notes.push(`We're closed on ${fmtDate(e)}${info.label ? ` (${info.label})` : ''}. Please pick another pick-up day.`); warn = true; }
      else if (wd === 0 || info?.hours === 'limited') notes.push(`Pick-up on ${fmtDate(e)} is 5–6 PM only, and that day is charged.`);
      else if (wd === 6) { notes.push('Saturday pick-ups must be between 8 and 10 AM. Later pick-ups may be charged for two more days.'); }
      const nights = Math.round((parseDate(e) - parseDate(s)) / 86400000);
      notes.unshift(`${nights === 0 ? 'Same-day stay' : `${nights} night${nights === 1 ? '' : 's'}`}: ${fmtDate(s)} → ${fmtDate(e)}.`);
    }
  }
  const el = $('#dateHint');
  el.textContent = notes.join(' ');
  el.classList.toggle('warn', warn);
}

function onDatesChanged() {
  if (startInput.value) endInput.min = startInput.value;
  if (startInput.value) {
    const d = parseDate(startInput.value);
    if (d.getMonth() !== viewMonth.getMonth() || d.getFullYear() !== viewMonth.getFullYear()) {
      viewMonth = new Date(d.getFullYear(), d.getMonth(), 1);
      loadAvailability(startInput.value).then(() => { renderCalendar(); dateHint(); });
    }
  }
  renderCalendar();
  dateHint();
}
startInput.addEventListener('change', () => { if (endInput.value && endInput.value < startInput.value) endInput.value = ''; onDatesChanged(); });
endInput.addEventListener('change', onDatesChanged);

loadAvailability(minDate).then(renderCalendar);
renderCalendar();

/* ---------- pets ---------- */

const petRows = $('#petRows');
function addPetRow(focus) {
  const row = $('#petRowTpl').content.firstElementChild.cloneNode(true);
  petRows.append(row);
  if (focus) $('input', row).focus();
}
$('#addPet').addEventListener('click', () => { if (petRows.children.length < 10) addPetRow(true); });
petRows.addEventListener('click', (e) => {
  const btn = e.target.closest('.pet-remove');
  if (btn && petRows.children.length > 1) btn.closest('.pet-row').remove();
});
addPetRow(false);

/* ---------- form helpers ---------- */

function clearErrors(f) {
  $$('.field.invalid', f).forEach((el) => el.classList.remove('invalid'));
  $$('.field .err', f).forEach((el) => el.remove());
  $$('[data-error-for]', f).forEach((el) => { el.textContent = ''; });
}

function showErrors(f, details = {}) {
  let first = null;
  for (const [name, msg] of Object.entries(details)) {
    const slot = $(`[data-error-for="${name}"]`, f);
    if (slot) { slot.textContent = msg; first ||= slot; continue; }
    const input = f.elements[name];
    if (!input || !input.closest) continue;
    const field = input.closest('.field');
    if (!field) continue;
    field.classList.add('invalid');
    const p = document.createElement('p');
    p.className = 'err';
    p.textContent = msg;
    field.append(p);
    first ||= input;
  }
  if (first) { first.scrollIntoView({ block: 'center', behavior: 'smooth' }); if (first.focus) first.focus({ preventScroll: true }); }
}

function setStatus(el, text, kind) {
  el.textContent = text;
  el.className = 'form-status' + (kind ? ' ' + kind : '');
}

function successPanel(title, text) {
  return `<div class="form-success" tabindex="-1">
    <div class="big-check"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
    <h3>${title}</h3><p class="muted">${text}</p></div>`;
}

const startedAt = Date.now();

/* ---------- request form ---------- */

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearErrors(form);
  const status = $('#requestStatus');
  const fd = new FormData(form);
  const pets = $$('.pet-row', petRows).map((row) => ({
    name: $('[name=petName]', row).value.trim(),
    species: $('[name=petSpecies]', row).value,
    breed: $('[name=petBreed]', row).value.trim(),
  })).filter((p) => p.name);

  const payload = {
    name: fd.get('name'), phone: fd.get('phone'), email: fd.get('email'),
    startDate: fd.get('startDate'), startTime: fd.get('startTime'),
    endDate: fd.get('endDate'), endTime: fd.get('endTime'),
    notes: fd.get('notes'), returning: fd.get('returning') === 'on', agree: fd.get('agree') === 'on',
    pets, website: fd.get('website'), startedAt,
  };

  // Quick client-side checks; the server re-checks everything.
  const errs = {};
  if (!payload.startDate) errs.startDate = 'Choose a drop-off date.';
  if (!payload.endDate) errs.endDate = 'Choose a pick-up date.';
  if (!pets.length) errs.pets = 'Add at least one pet\'s name.';
  if (!String(payload.name).trim()) errs.name = 'Please tell us your name.';
  if (!String(payload.phone).trim() && !String(payload.email).trim()) errs.phone = 'Give a phone number or email so we can reach you.';
  if (!payload.agree) errs.agree = 'Please confirm vaccinations are current.';
  if (Object.keys(errs).length) { showErrors(form, errs); setStatus(status, 'Please fix the highlighted fields.', 'err'); return; }

  const btn = $('button[type=submit]', form);
  btn.disabled = true;
  setStatus(status, 'Sending…');
  try {
    await api('/requests', payload);
    const nights = Math.round((parseDate(payload.endDate) - parseDate(payload.startDate)) / 86400000);
    form.innerHTML = successPanel('Request sent. Thank you!',
      `We've got your request for ${pets.map((p) => p.name).join(', ')}, ${fmtDate(payload.startDate)} → ${fmtDate(payload.endDate)} (${nights || 'same day'}${nights ? ' night' + (nights === 1 ? '' : 's') : ''}). We'll contact you to confirm. Your stay isn't booked until we do.`);
    $('.form-success', form).focus();
  } catch (err) {
    showErrors(form, err.details);
    setStatus(status, err.message, 'err');
    btn.disabled = false;
  }
});

/* ---------- contact form ---------- */

const contactForm = $('#contactForm');
contactForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearErrors(contactForm);
  const status = $('#contactStatus');
  const fd = new FormData(contactForm);
  const payload = Object.fromEntries(fd.entries());
  payload.startedAt = startedAt;
  const errs = {};
  if (!payload.name.trim()) errs.name = 'Please tell us your name.';
  if (!payload.email.trim() && !payload.phone.trim()) errs.email = 'Give an email or phone so we can reply.';
  if (payload.message.trim().length < 2) errs.message = 'Please write a message.';
  if (Object.keys(errs).length) { showErrors(contactForm, errs); return; }
  const btn = $('button[type=submit]', contactForm);
  btn.disabled = true;
  setStatus(status, 'Sending…');
  try {
    await api('/messages', payload);
    contactForm.innerHTML = successPanel('Message sent', 'Thanks for reaching out. We\'ll get back to you soon.');
  } catch (err) {
    showErrors(contactForm, err.details);
    setStatus(status, err.message, 'err');
    btn.disabled = false;
  }
});
