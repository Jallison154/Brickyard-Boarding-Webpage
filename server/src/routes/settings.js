import { Router } from 'express';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, getSettings, logActivity, newId } from '../db.js';
import { config } from '../config.js';
import { createUser, requireOwner } from '../auth.js';
import { mailEnabled } from '../lib/mailer.js';
import { badRequest, HttpError, isDate, isEmail, isTime, notFound, str } from '../lib/util.js';

const router = Router();

/* ---------- business settings ---------- */

const EDITABLE = {
  business_name: 120, phone: 40, email: 200, address: 300, facebook_url: 300,
  capacity_dog: 5, capacity_cat: 5, notify_email: 200, announcement: 500, booking_enabled: 1,
};

router.get('/settings', (_req, res) => {
  res.json({ ...getSettings(), mail_configured: mailEnabled() ? '1' : '0' });
});

router.put('/settings', requireOwner, (req, res) => {
  const b = req.body || {};
  const set = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  db.transaction(() => {
    for (const [k, max] of Object.entries(EDITABLE)) {
      if (b[k] === undefined) continue;
      let v = str(b[k], max);
      if (k.startsWith('capacity_')) {
        const n = Number(v);
        if (!Number.isInteger(n) || n < 0 || n > 999) throw badRequest('Capacity must be a whole number.');
        v = String(n);
      }
      if (k === 'booking_enabled') v = b[k] === true || v === '1' ? '1' : '0';
      if ((k === 'notify_email' || k === 'email') && v && !isEmail(v)) throw badRequest('That email address looks incomplete.');
      if (k === 'facebook_url' && v && !/^https:\/\//.test(v)) throw badRequest('The Facebook link should start with https://');
      set.run(k, v);
    }
  })();
  logActivity(req.user, 'updated settings');
  res.json(getSettings());
});

/* ---------- closures / holidays ---------- */

router.get('/closures', (_req, res) => {
  res.json(db.prepare(`SELECT date, label, kind FROM closures WHERE date >= date('now','-30 days') ORDER BY date`).all());
});

router.post('/closures', (req, res) => {
  const b = req.body || {};
  const from = str(b.date);
  const to = str(b.endDate) || from;
  if (!isDate(from) || !isDate(to) || to < from) throw badRequest('Choose a valid date.');
  const kind = b.kind === 'sunday_hours' ? 'sunday_hours' : 'closed';
  const label = str(b.label, 100);
  const up = db.prepare('INSERT INTO closures (date, label, kind) VALUES (?, ?, ?) ON CONFLICT(date) DO UPDATE SET label=excluded.label, kind=excluded.kind');
  let n = 0;
  db.transaction(() => {
    for (let d = new Date(from + 'T00:00:00Z'); d.toISOString().slice(0, 10) <= to && n < 60; d.setUTCDate(d.getUTCDate() + 1), n++) {
      up.run(d.toISOString().slice(0, 10), label, kind);
    }
  })();
  res.status(201).json({ ok: true, added: n });
});

router.delete('/closures/:date', (req, res) => {
  db.prepare('DELETE FROM closures WHERE date = ?').run(req.params.date);
  res.json({ ok: true });
});

/* ---------- autocomplete lists ---------- */

router.get('/catalog', (_req, res) => {
  const rows = db.prepare('SELECT kind, name FROM catalog ORDER BY name COLLATE NOCASE').all();
  const out = { breed: [], food: [], medication: [] };
  for (const r of rows) out[r.kind].push(r.name);
  res.json(out);
});

router.post('/catalog', (req, res) => {
  const kind = req.body?.kind;
  const name = str(req.body?.name, 120);
  if (!['breed', 'food', 'medication'].includes(kind) || !name) throw badRequest('Give a name.');
  db.prepare('INSERT OR IGNORE INTO catalog (kind, name) VALUES (?, ?)').run(kind, name);
  res.status(201).json({ ok: true });
});

router.delete('/catalog/:kind/:name', (req, res) => {
  db.prepare('DELETE FROM catalog WHERE kind = ? AND name = ?').run(req.params.kind, req.params.name);
  res.json({ ok: true });
});

/* ---------- staff accounts ---------- */

router.get('/users', (_req, res) => {
  res.json(db.prepare('SELECT id, username, name, role, created_at AS createdAt FROM users ORDER BY created_at').all());
});

router.post('/users', requireOwner, async (req, res) => {
  const id = await createUser({ username: req.body?.username, name: req.body?.name, password: req.body?.password, role: req.body?.role });
  logActivity(req.user, 'added staff account', 'user', id, str(req.body?.username));
  res.status(201).json({ ok: true, id });
});

router.delete('/users/:id', requireOwner, (req, res) => {
  if (req.params.id === req.user.id) throw badRequest('You can\'t delete your own account.');
  const u = db.prepare('SELECT username, role FROM users WHERE id = ?').get(req.params.id);
  if (!u) throw notFound('Account not found');
  if (u.role === 'owner' && db.prepare(`SELECT COUNT(*) AS n FROM users WHERE role = 'owner'`).get().n <= 1) {
    throw badRequest('There must always be at least one owner account.');
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
  logActivity(req.user, 'removed staff account', 'user', req.params.id, u.username);
  res.json({ ok: true });
});

/* ---------- activity log ---------- */

router.get('/activity', (_req, res) => {
  res.json(db.prepare('SELECT at, user_name AS user, action, entity, entity_id AS entityId, detail FROM activity ORDER BY id DESC LIMIT 200').all());
});

/* ---------- backup ---------- */

router.get('/export', requireOwner, (_req, res) => {
  const tables = ['clients', 'pets', 'files', 'bookings', 'booking_pets', 'requests', 'care_logs', 'messages', 'settings', 'closures', 'catalog'];
  const data = { exportedAt: new Date().toISOString(), version: 2 };
  for (const t of tables) data[t] = db.prepare(`SELECT * FROM ${t}`).all();
  res.set('Content-Disposition', `attachment; filename="brickyard-backup-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json(data);
});

/* ---------- import from the old browser-only admin ---------- */

const legacySpecies = (t) => (/cat/i.test(t || '') ? 'cat' : /dog/i.test(t || '') || !t ? 'dog' : 'other');
const legacyStatus = (a) => {
  if (a.checkedOut || a.status === 'completed') return 'checked_out';
  if (a.checkedIn || a.status === 'in-progress') return 'checked_in';
  if (a.status === 'cancelled') return 'cancelled';
  return 'confirmed';
};
const legacyMeds = (meds) => (Array.isArray(meds) ? meds : []).map((m) => (typeof m === 'string'
  ? { name: m, dose: '', schedule: '', notes: '' }
  : { name: str(m.name, 120), dose: str(m.dosage ?? m.dose, 120), schedule: str(m.frequency ?? m.schedule, 120), notes: str(m.notes, 300) }))
  .filter((m) => m.name);
const toIso = (s) => {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

router.post('/import/legacy', requireOwner, express.json({ limit: '60mb' }), (req, res) => {
  const b = req.body || {};
  const clients = Array.isArray(b.clients) ? b.clients : [];
  const appts = Array.isArray(b.appointments) ? b.appointments : [];
  const careLogs = Array.isArray(b.careLogs) ? b.careLogs : [];
  const subs = Array.isArray(b.contactSubmissions) ? b.contactSubmissions : [];
  if (!clients.length && !appts.length && !subs.length) throw badRequest('No old data found to import.');
  const earlier = db.prepare("SELECT at FROM activity WHERE action = 'imported old data' ORDER BY at DESC LIMIT 1").get();
  if (earlier && b.again !== true) {
    throw new HttpError(409, 'Old data was already imported. Importing again would add duplicate clients and stays.', { alreadyImported: true, at: earlier.at });
  }

  const stats = { clients: 0, pets: 0, files: 0, bookings: 0, careLogs: 0, messages: 0, skipped: 0 };
  const clientMap = {}; // legacy id -> new id
  const petMap = {};
  const uploads = path.join(config.dataDir, 'uploads');

  db.transaction(() => {
    const insClient = db.prepare(`INSERT INTO clients (id, family_name, contact_name, phone, email, address, emergency_contact, emergency_phone, vet_name, vet_phone, notes, created_at, updated_at)
      VALUES (@id, @family_name, @contact_name, @phone, @email, @address, @emergency_contact, @emergency_phone, @vet_name, @vet_phone, @notes, @created_at, @updated_at)`);
    const insPet = db.prepare(`INSERT INTO pets (id, client_id, name, species, breed, age, weight, sex, color, food, medications, vaccinations, rabies_expires, notes)
      VALUES (@id, @client_id, @name, @species, @breed, @age, @weight, @sex, @color, @food, @medications, @vaccinations, @rabies_expires, @notes)`);
    const insFile = db.prepare('INSERT INTO files (id, pet_id, filename, mime, size) VALUES (?, ?, ?, ?, ?)');
    const setPhoto = db.prepare('UPDATE pets SET photo_id = ? WHERE id = ? AND photo_id IS NULL');

    for (const c of clients) {
      const family = str(c.familyName || c.contactName || c.lastName, 300);
      if (!family) { stats.skipped++; continue; }
      const id = newId();
      const created = toIso(c.createdAt) || new Date().toISOString();
      insClient.run({
        id, family_name: family, contact_name: str(c.contactName, 300), phone: str(c.phone, 300), email: str(c.email, 300),
        address: str(c.address, 300), emergency_contact: str(c.emergencyContact, 300), emergency_phone: str(c.emergencyPhone, 300),
        vet_name: str(c.vetName, 300), vet_phone: str(c.vetPhone, 300), notes: str(c.notes, 5000),
        created_at: created, updated_at: toIso(c.updatedAt) || created,
      });
      clientMap[c.id] = id;
      stats.clients++;
      for (const d of Array.isArray(c.dogs) ? c.dogs : Array.isArray(c.animals) ? c.animals : []) {
        if (!str(d.name)) { stats.skipped++; continue; }
        const pid = newId();
        insPet.run({
          id: pid, client_id: id, name: str(d.name, 300), species: legacySpecies(d.animalType || d.species),
          breed: str(d.breed, 300), age: str(d.age, 300), weight: str(d.weight, 300), sex: str(d.gender ?? d.sex, 300),
          color: str(d.color, 300), food: str(d.foodRequirements ?? d.food, 300), medications: JSON.stringify(legacyMeds(d.medications)),
          vaccinations: str(d.vaccinations, 300), rabies_expires: isDate(d.rabiesExpiration) ? d.rabiesExpiration : null,
          notes: str([d.notes, d.groomingNotes].filter(Boolean).join('\n'), 5000),
        });
        petMap[d.id] = pid;
        stats.pets++;
        for (const doc of Array.isArray(d.documents) ? d.documents : []) {
          const m = /^data:([\w/+.-]+);base64,(.*)$/s.exec(doc?.data || '');
          if (!m || !/^(image\/(jpeg|png|webp|gif)|application\/pdf)$/.test(m[1])) continue;
          const buf = Buffer.from(m[2], 'base64');
          const fid = newId();
          fs.writeFileSync(path.join(uploads, fid), buf);
          insFile.run(fid, pid, str(doc.name, 200) || 'file', m[1], buf.length);
          if (m[1].startsWith('image/')) setPhoto.run(fid, pid);
          stats.files++;
        }
      }
    }

    const insBooking = db.prepare(`INSERT INTO bookings (id, client_id, status, start_date, start_time, end_date, end_time, notes, source, checked_in_at, checked_out_at, checkin_notes, checkout_notes, created_at, updated_at)
      VALUES (@id, @client_id, @status, @start_date, @start_time, @end_date, @end_time, @notes, 'import', @in, @out, @inn, @outn, @created, @created)`);
    const insBP = db.prepare('INSERT OR IGNORE INTO booking_pets (booking_id, pet_id) VALUES (?, ?)');
    const apptMap = {};
    for (const a of appts) {
      const clientId = clientMap[a.clientId];
      const petId = petMap[a.dogId];
      const start = isDate(a.startDate) ? a.startDate : null;
      const end = isDate(a.endDate) && a.endDate >= (start || '') ? a.endDate : start;
      if (!clientId || !petId || !start) { stats.skipped++; continue; }
      const id = newId();
      insBooking.run({
        id, client_id: clientId, status: legacyStatus(a), start_date: start, end_date: end,
        start_time: isTime(a.startTime) ? a.startTime : '', end_time: isTime(a.endTime) ? a.endTime : '',
        notes: str(a.notes, 5000), in: toIso(a.checkinDateTime), out: toIso(a.checkoutDateTime),
        inn: str(a.checkinNotes, 2000), outn: str(a.checkoutNotes, 2000), created: toIso(a.createdAt) || new Date().toISOString(),
      });
      insBP.run(id, petId);
      apptMap[a.id] = { id, petId };
      stats.bookings++;
    }

    const insLog = db.prepare(`INSERT OR IGNORE INTO care_logs (id, booking_id, pet_id, date, breakfast, dinner, meds_given, walks, behavior, notes, updated_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'import')`);
    for (const l of careLogs) {
      const m = apptMap[l.appointmentId];
      if (!m || !isDate(l.date)) { stats.skipped++; continue; }
      const medsText = str(l.medications, 1000);
      insLog.run(newId(), m.id, m.petId, l.date, l.breakfast ? 1 : 0, l.dinner ? 1 : 0, medsText ? 1 : 0,
        str(l.walks, 1000), str(l.behavior, 2000), str([medsText && `Meds: ${medsText}`, l.notes].filter(Boolean).join('\n'), 2000));
      stats.careLogs++;
    }

    const insMsg = db.prepare('INSERT INTO messages (id, name, email, phone, message, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const s of subs) {
      if (!str(s.name) || !str(s.message)) { stats.skipped++; continue; }
      insMsg.run(newId(), str(s.name, 120), str(s.email, 200), str(s.phone, 40), str(s.message, 4000),
        s.contacted || s.status === 'contacted' ? 'read' : 'new', toIso(s.date || s.timestamp) || new Date().toISOString());
      stats.messages++;
    }
  })();

  logActivity(req.user, 'imported old data', '', '', JSON.stringify(stats));
  res.json({ ok: true, stats });
});

export default router;
