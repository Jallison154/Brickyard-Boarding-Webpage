// Contact-form messages from the website.
import { api } from '../api.js';
import { store } from '../store.js';
import { html, icon, toast, confirmDialog, timeAgo, telLink } from '../ui.js';

let root;
let items = [];
let showArchived = false;

export async function mount(el) {
  root = el;
  await refresh();
}

export async function refresh() {
  items = await api.get('/messages');
  render();
  store.refreshCounts();
}

function render() {
  const shown = items.filter((m) => showArchived || m.status !== 'archived');
  const archivedCount = items.filter((m) => m.status === 'archived').length;
  root.innerHTML = html`
    <div class="page-head">
      <div><h1>Messages</h1><p class="muted">From the contact form on the website.</p></div>
      <div class="page-actions">${archivedCount ? html`<button class="btn btn-ghost btn-sm" type="button" data-toggle-archived>${showArchived ? 'Hide' : 'Show'} archived (${archivedCount})</button>` : ''}</div>
    </div>
    ${shown.length ? html`<div class="msg-list">${shown.map((m) => html`
      <article class="msg ${m.status}" data-id="${m.id}">
        <header>
          <div><strong>${m.name}</strong> ${m.status === 'new' ? html`<span class="pill pill-new">New</span>` : ''}
            <p class="small muted">${m.email ? html`<a href="mailto:${m.email}?subject=${encodeURIComponent('Re: your message to Brickyard Boarding Kennel')}">${m.email}</a>` : ''} ${m.phone ? html` · ${telLink(m.phone)}` : ''}</p></div>
          <time class="small muted" datetime="${m.createdAt}">${timeAgo(m.createdAt)}</time>
        </header>
        <p class="prewrap">${m.message}</p>
        <footer>
          ${m.email ? html`<a class="btn btn-ghost btn-sm" href="mailto:${m.email}?subject=${encodeURIComponent('Re: your message to Brickyard Boarding Kennel')}" data-reply="${m.id}">${icon('mail')} Reply</a>` : ''}
          ${m.status === 'new' ? html`<button class="btn btn-ghost btn-sm" data-status="read" data-id="${m.id}">${icon('check')} Mark read</button>` : ''}
          ${m.status !== 'archived' ? html`<button class="btn btn-ghost btn-sm" data-status="archived" data-id="${m.id}">Archive</button>` : html`<button class="btn btn-ghost btn-sm" data-status="read" data-id="${m.id}">Unarchive</button>`}
          <button class="btn btn-ghost btn-sm btn-danger-text" data-delete="${m.id}" aria-label="Delete message">${icon('trash')}</button>
        </footer>
      </article>`)}</div>`
      : html`<div class="empty">${icon('mail')}<h2>No messages</h2><p class="muted">Messages from the website's contact form will show up here.</p></div>`}
  `.s;
}

async function setStatus(id, status) {
  await api.put(`/messages/${id}`, { status });
  const m = items.find((x) => x.id === id);
  if (m) m.status = status;
  render();
  store.refreshCounts();
}

document.addEventListener('click', async (e) => {
  if (!root || !root.isConnected || !root.contains(e.target)) return;
  const t = e.target.closest('button, a');
  if (!t) return;
  if (t.dataset.toggleArchived !== undefined) { showArchived = !showArchived; return render(); }
  if (t.dataset.reply) { setStatus(t.dataset.reply, 'read'); return; }
  if (t.dataset.status) return setStatus(t.dataset.id, t.dataset.status);
  if (t.dataset.delete) {
    if (!(await confirmDialog({ title: 'Delete this message?', confirmLabel: 'Delete', danger: true }))) return;
    await api.del(`/messages/${t.dataset.delete}`);
    toast('Message deleted');
    refresh();
  }
});

export function unmount() { root = null; }
