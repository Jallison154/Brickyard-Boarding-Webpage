// Admin app: auth, navigation and routing.
import { api, setUnauthorizedHandler } from './api.js';
import { $, $$, html, icon, ICONS, toast, formData } from './ui.js';
import { store } from './store.js';
import { openBookingForm } from './views/booking-form.js';
import * as today from './views/today.js';
import * as calendar from './views/calendar.js';
import * as requests from './views/requests.js';
import * as clients from './views/clients.js';
import * as quickAdd from './views/quick-add.js';
import * as messages from './views/messages.js';
import * as settings from './views/settings.js';

const ROUTES = {
  today: { label: 'Today', icon: 'today', view: today },
  calendar: { label: 'Calendar', icon: 'calendar', view: calendar },
  requests: { label: 'Requests', icon: 'inbox', view: requests, badge: 'requests' },
  clients: { label: 'Clients', icon: 'users', view: clients },
  'quick-add': { label: 'Quick add', icon: 'bolt', view: quickAdd },
  messages: { label: 'Messages', icon: 'mail', view: messages, badge: 'messages' },
  settings: { label: 'Settings', icon: 'settings', view: settings },
};

/* ---------- auth ---------- */

function showAuth(setupNeeded) {
  $('#boot').hidden = true;
  $('#app').hidden = true;
  $('#auth').hidden = false;
  $('#loginForm').hidden = setupNeeded;
  $('#setupForm').hidden = !setupNeeded;
  $(setupNeeded ? '#setupForm [autofocus]' : '#loginForm [autofocus]').focus();
}

async function handleAuthForm(form, call) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = $('.form-msg', form);
    const btn = $('button[type=submit]', form);
    msg.textContent = '';
    btn.disabled = true;
    try {
      await call(formData(form));
      form.reset();
      await start();
    } catch (err) {
      msg.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });
}
handleAuthForm($('#loginForm'), (d) => api.auth.login(d));
handleAuthForm($('#setupForm'), (d) => api.auth.setup(d));

setUnauthorizedHandler(() => {
  toast('Your session ended. Please sign in again.', 'error');
  showAuth(false);
});

/* ---------- shell ---------- */

function buildNav() {
  const items = Object.entries(ROUTES).map(([key, r]) => html`
    <a class="side-link" href="#/${key}" data-route="${key}">
      ${icon(r.icon)}<span>${r.label}</span>${r.badge ? html`<b class="badge" data-badge="${r.badge}" hidden></b>` : ''}
    </a>`);
  $('#sideNav').innerHTML = html`${items}`.s;
  const tabs = ['today', 'calendar', 'requests', 'clients'].map((key) => html`
    <a href="#/${key}" data-route="${key}">${icon(ROUTES[key].icon)}<span>${ROUTES[key].label}</span>${ROUTES[key].badge ? html`<b class="badge" data-badge="${ROUTES[key].badge}" hidden></b>` : ''}</a>`);
  $('#tabbar').innerHTML = html`${tabs}<button type="button" id="tabMore">${icon('menu')}<span>More</span><b class="badge" data-badge="messages" hidden></b></button>`.s;
  $('#tabMore').addEventListener('click', () => document.body.classList.toggle('nav-open'));

  $('.i-sun-wrap').innerHTML = ICONS.moon;
  $('.i-globe-wrap').innerHTML = ICONS.globe;
  $('#logoutBtn').innerHTML = ICONS.logout;
  $('#navToggle').innerHTML = ICONS.menu;
  $('#navToggle').addEventListener('click', () => document.body.classList.toggle('nav-open'));
  $('#topNewStay').addEventListener('click', () => openBookingForm({ onSaved: refreshCurrent }));
  $('#sidebar').addEventListener('click', (e) => { if (e.target.closest('a')) document.body.classList.remove('nav-open'); });
  document.addEventListener('click', (e) => {
    if (document.body.classList.contains('nav-open') && !e.target.closest('#sidebar, #navToggle, #tabMore')) document.body.classList.remove('nav-open');
  });

  $('#logoutBtn').addEventListener('click', async () => {
    await api.auth.logout().catch(() => {});
    store.reset();
    showAuth(false);
  });
}

export function setBadges(counts) {
  for (const [key, n] of Object.entries(counts || {})) {
    $$(`[data-badge="${key}"]`).forEach((b) => { b.hidden = !n; b.textContent = n > 99 ? '99+' : n; });
  }
}
store.onCounts = setBadges;

/* ---------- routing ---------- */

let current = null;
let currentKey = '';

function parseHash() {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [key, ...rest] = path.split('/');
  return { key: ROUTES[key] ? key : 'today', params: rest, query: Object.fromEntries(new URLSearchParams(query)) };
}

async function route() {
  const { key, params, query } = parseHash();
  $$('[data-route]').forEach((a) => a.classList.toggle('active', a.dataset.route === key));
  const viewEl = $('#view');
  if (current?.unmount) current.unmount();
  current = ROUTES[key].view;
  currentKey = key;
  document.title = `${ROUTES[key].label} · Brickyard Admin`;
  viewEl.innerHTML = '<div class="loading"><span></span></div>';
  try {
    await current.mount(viewEl, { params, query, refresh: refreshCurrent });
  } catch (err) {
    viewEl.innerHTML = html`<div class="empty"><h2>Couldn't load this page</h2><p>${err.message}</p><button class="btn btn-primary" type="button" id="retry">Try again</button></div>`.s;
    $('#retry')?.addEventListener('click', route);
  }
  if (!params.length) viewEl.focus({ preventScroll: true });
  store.refreshCounts();
}

export function refreshCurrent() {
  if (current?.refresh) return current.refresh();
  return route();
}

window.addEventListener('hashchange', route);

// Keep "Today" fresh when staff come back to the tab.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !$('#app').hidden) {
    store.refreshCounts();
    if (currentKey === 'today' && !document.body.classList.contains('has-modal')) refreshCurrent();
  }
});

/* ---------- start ---------- */

let navBuilt = false;
async function start() {
  let status;
  try {
    status = await api.auth.status();
  } catch (err) {
    $('#boot').innerHTML = html`<p>Can't reach the server. <a href="">Retry</a></p>`.s;
    return;
  }
  if (!status.user) return showAuth(status.setupNeeded);
  store.user = status.user;
  $('#userName').textContent = status.user.name;
  $('#userRole').textContent = status.user.role === 'owner' ? 'Owner' : 'Staff';
  if (!navBuilt) { buildNav(); navBuilt = true; }
  $('#boot').hidden = true;
  $('#auth').hidden = true;
  $('#app').hidden = false;
  await route();
}

start();
