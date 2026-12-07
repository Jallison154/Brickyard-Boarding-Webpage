// Small shared cache for data many views need.
import { api } from './api.js';

export const store = {
  user: null,
  onCounts: null,
  _catalog: null,
  _settings: null,
  _clients: null,

  reset() {
    this.user = null;
    this._catalog = null;
    this._settings = null;
    this._clients = null;
  },

  async catalog(force) {
    if (!this._catalog || force) this._catalog = await api.get('/catalog');
    return this._catalog;
  },

  async settings(force) {
    if (!this._settings || force) this._settings = await api.get('/settings');
    return this._settings;
  },

  /** Client list (with pets) for pickers; invalidate after edits. */
  async clients(force) {
    if (!this._clients || force) this._clients = await api.get('/clients');
    return this._clients;
  },
  invalidateClients() { this._clients = null; },

  async refreshCounts() {
    try {
      const [reqs, msgs] = await Promise.all([api.get('/requests?status=new'), api.get('/messages')]);
      this.onCounts?.({ requests: reqs.length, messages: msgs.filter((m) => m.status === 'new').length });
    } catch { /* badges are best-effort */ }
  },
};
