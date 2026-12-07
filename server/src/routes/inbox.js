import { Router } from 'express';
import { db, logActivity, nowIso } from '../db.js';
import * as S from '../lib/serialize.js';
import { checkStay } from '../lib/availability.js';
import { badRequest, HttpError, notFound, str } from '../lib/util.js';
import { createClient, createPet, petValues } from './clients.js';
import { removeFileFromDisk } from '../lib/files.js';
import { getBooking, insertBooking } from './bookings.js';

const router = Router();

/* ---------- booking requests from the website ---------- */

router.get('/requests', (req, res) => {
  const status = ['new', 'approved', 'declined'].includes(req.query.status) ? req.query.status : '';
  const rows = db.prepare(`SELECT * FROM requests WHERE (@s = '' OR status = @s)
    ORDER BY CASE status WHEN 'new' THEN 0 ELSE 1 END, created_at DESC LIMIT 500`).all({ s: status });
  const files = db.prepare('SELECT * FROM files WHERE request_id IS NOT NULL').all().map((f) => ({ ...S.file(f), requestId: f.request_id }));
  res.json(rows.map((r) => ({ ...S.request(r), files: files.filter((f) => f.requestId === r.id) })));
});

/** Existing clients that look like the person who sent a request. */
router.get('/requests/:id/matches', (req, res) => {
  const r = db.prepare('SELECT * FROM requests WHERE id = ?').get(req.params.id);
  if (!r) throw notFound('Request not found');
  const digits = r.phone.replace(/\D/g, '').slice(-7);
  const last = r.name.trim().split(/\s+/).pop() || '';
  const rows = db.prepare(`
    SELECT c.*,
      (CASE WHEN @email != '' AND lower(c.email) = lower(@email) THEN 3 ELSE 0 END) +
      (CASE WHEN length(@digits) = 7 AND replace(replace(replace(replace(replace(c.phone,'(',''),')',''),'-',''),' ',''),'.','') LIKE '%' || @digits THEN 3 ELSE 0 END) +
      (CASE WHEN @last != '' AND (c.family_name LIKE '%' || @last || '%' OR c.contact_name LIKE '%' || @last || '%') THEN 1 ELSE 0 END) AS score
    FROM clients c
    WHERE score > 0
    ORDER BY score DESC, c.family_name LIMIT 5`).all({ email: r.email, digits, last });
  const pets = db.prepare('SELECT * FROM pets WHERE client_id = ?');
  res.json(rows.map((c) => ({ ...S.client(c), score: c.score, pets: pets.all(c.id).map(S.pet) })));
});

/**
 * Approve a request: link it to an existing client (or create one), match or
 * create the pets, and create a confirmed stay.
 * Body: { clientId?, petIds?: string[] (existing pets to include), createPets?: bool,
 *         startDate?, endDate?, startTime?, endTime?, force? }
 */
router.post('/requests/:id/approve', (req, res) => {
  const r = db.prepare('SELECT * FROM requests WHERE id = ?').get(req.params.id);
  if (!r) throw notFound('Request not found');
  if (r.status !== 'new') throw badRequest('This request was already handled.');
  const b = req.body || {};
  if (r.kind === 'update') return applyUpdate(req, res, r, b);
  const reqPets = JSON.parse(r.pets);

  const result = db.transaction(() => {
    let clientId = str(b.clientId);
    if (clientId) {
      if (!db.prepare('SELECT 1 FROM clients WHERE id = ?').get(clientId)) throw badRequest('That client no longer exists.');
    } else {
      const parts = r.name.trim().split(/\s+/);
      clientId = createClient({
        familyName: parts.length > 1 ? parts[parts.length - 1] : r.name,
        contactName: r.name,
        phone: r.phone,
        email: r.email,
        notes: '',
        pets: [],
      });
    }

    // Pets: use the ones staff picked; any requested pet whose name doesn't
    // match an existing pet of this client is created.
    let petIds = Array.isArray(b.petIds) ? b.petIds.map(String) : [];
    const existing = db.prepare('SELECT id, name FROM pets WHERE client_id = ?').all(clientId);
    if (petIds.length) {
      const ok = existing.filter((p) => petIds.includes(p.id)).map((p) => p.id);
      if (ok.length !== petIds.length) throw badRequest('Some chosen pets don\'t belong to this client.');
    }
    if (b.createPets !== false) {
      for (const rp of reqPets) {
        const match = existing.find((p) => p.name.toLowerCase() === rp.name.toLowerCase());
        if (match) { if (!petIds.includes(match.id)) petIds.push(match.id); }
        else petIds.push(createPet(clientId, { name: rp.name, species: rp.species, breed: rp.breed }));
      }
    }
    if (!petIds.length) throw badRequest('Choose at least one pet for this stay.');

    const stay = {
      clientId,
      petIds,
      startDate: str(b.startDate) || r.start_date,
      endDate: str(b.endDate) || r.end_date,
      startTime: b.startTime !== undefined ? str(b.startTime) : r.start_time,
      endTime: b.endTime !== undefined ? str(b.endTime) : r.end_time,
      notes: r.notes,
      status: 'confirmed',
    };
    if (stay.endDate < stay.startDate) throw badRequest('Pick-up must be on or after drop-off.');
    const { errors, warnings } = checkStay(stay);
    if (errors.length) throw new HttpError(409, errors.join(' '), { conflicts: errors });
    if (warnings.length && !b.force) throw new HttpError(409, 'This stay needs a second look.', { warnings, canForce: true });

    const bookingId = insertBooking(stay, 'online');
    db.prepare(`UPDATE requests SET status='approved', booking_id=?, handled_at=?, staff_notes=? WHERE id=?`)
      .run(bookingId, nowIso(), str(b.staffNotes, 2000), r.id);
    return { bookingId, clientId, warnings };
  })();

  logActivity(req.user, 'approved request', 'request', r.id, r.name);
  res.json({ ok: true, ...result, booking: getBooking(result.bookingId) });
});

/** Client fields an update request can fill in, with their DB columns. */
const UPDATE_FIELDS = {
  phone: 'phone', email: 'email', address: 'address', emergencyContact: 'emergency_contact',
  emergencyPhone: 'emergency_phone', vetName: 'vet_name', vetPhone: 'vet_phone',
};

/**
 * Apply an "update your info" request to a client (existing or new).
 * Body: { clientId?, fields?: string[] (client fields to overwrite; default all that changed) }
 * Pets are matched by name: details they sent fill in or replace what's on
 * file; pets we don't have yet are added. Their files move to the client.
 */
function applyUpdate(req, res, r, b) {
  const sent = { phone: r.phone, email: r.email, ...JSON.parse(r.details || '{}') };
  const reqPets = JSON.parse(r.pets);
  const fields = Array.isArray(b.fields) ? b.fields.map(String) : null;
  const stamp = new Date().toISOString().slice(0, 10);

  const result = db.transaction(() => {
    let clientId = str(b.clientId);
    const summary = { client: [], petsUpdated: [], petsAdded: [], files: 0 };
    if (clientId) {
      const c = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId);
      if (!c) throw badRequest('That client no longer exists.');
      const set = {};
      for (const [k, col] of Object.entries(UPDATE_FIELDS)) {
        const v = str(sent[k], 300);
        if (!v || v === c[col] || (fields && !fields.includes(k))) continue;
        set[col] = v;
        summary.client.push(k);
      }
      if (!c.contact_name) set.contact_name = r.name;
      const cols = Object.keys(set);
      if (cols.length) {
        db.prepare(`UPDATE clients SET ${cols.map((col) => `${col} = @${col}`).join(', ')}, updated_at = @now WHERE id = @id`)
          .run({ ...set, now: nowIso(), id: clientId });
      }
    } else {
      const parts = r.name.trim().split(/\s+/);
      clientId = createClient({
        familyName: parts.length > 1 ? parts[parts.length - 1] : r.name,
        contactName: r.name,
        ...Object.fromEntries(Object.keys(UPDATE_FIELDS).map((k) => [k, sent[k] || ''])),
        pets: [],
      });
    }

    const existing = db.prepare('SELECT * FROM pets WHERE client_id = ?').all(clientId);
    for (const rp of reqPets) {
      const match = existing.find((p) => p.name.toLowerCase() === rp.name.toLowerCase());
      const meds = rp.medications ? [{ name: rp.medications, dose: '', schedule: '', notes: 'From owner update' }] : [];
      if (!match) {
        createPet(clientId, { ...rp, medications: meds, rabiesExpires: rp.rabiesExpires || null, notes: rp.notes });
        summary.petsAdded.push(rp.name);
        continue;
      }
      // Fill in / replace with what the owner sent; never blank anything out.
      const upd = {};
      for (const k of ['breed', 'sex', 'age', 'weight', 'color', 'food', 'vaccinations', 'rabiesExpires']) if (rp[k]) upd[k] = rp[k];
      if (rp.species && rp.species !== match.species) upd.species = rp.species;
      const extra = [];
      if (rp.medications) {
        if (JSON.parse(match.medications || '[]').length) extra.push(`Meds per owner (${stamp}): ${rp.medications}`);
        else upd.medications = meds;
      }
      if (rp.notes && !match.notes.includes(rp.notes)) extra.push(`Owner note (${stamp}): ${rp.notes}`);
      if (extra.length) upd.notes = [match.notes, ...extra].filter(Boolean).join('\n');
      const vals = petValues(upd, true);
      const cols = Object.keys(vals);
      if (cols.length) {
        db.prepare(`UPDATE pets SET ${cols.map((col) => `${col} = @${col}`).join(', ')}, updated_at = @now WHERE id = @id`)
          .run({ ...vals, now: nowIso(), id: match.id });
        summary.petsUpdated.push(match.name);
      }
    }

    summary.files = db.prepare('UPDATE files SET client_id = ?, request_id = NULL WHERE request_id = ?').run(clientId, r.id).changes;
    db.prepare(`UPDATE requests SET status='approved', handled_at=?, staff_notes=?, details=json_set(details, '$.appliedClientId', ?) WHERE id=?`)
      .run(nowIso(), str(b.staffNotes, 2000), clientId, r.id);
    return { clientId, summary };
  })();

  logActivity(req.user, 'applied info update', 'request', r.id, r.name);
  res.json({ ok: true, ...result });
}

router.post('/requests/:id/decline', (req, res) => {
  const r = db.prepare('SELECT * FROM requests WHERE id = ?').get(req.params.id);
  if (!r) throw notFound('Request not found');
  db.prepare(`UPDATE requests SET status='declined', handled_at=?, staff_notes=? WHERE id=?`)
    .run(nowIso(), str(req.body?.staffNotes, 2000), r.id);
  logActivity(req.user, 'declined request', 'request', r.id, r.name);
  res.json({ ok: true });
});

router.post('/requests/:id/reopen', (req, res) => {
  const r = db.prepare('SELECT * FROM requests WHERE id = ?').get(req.params.id);
  if (!r) throw notFound('Request not found');
  if (r.status !== 'declined') throw badRequest('Only declined requests can be reopened.');
  db.prepare(`UPDATE requests SET status='new', handled_at=NULL WHERE id=?`).run(r.id);
  res.json({ ok: true });
});

router.delete('/requests/:id', (req, res) => {
  const fileIds = db.prepare('SELECT id FROM files WHERE request_id = ?').all(req.params.id).map((f) => f.id);
  db.prepare('DELETE FROM requests WHERE id = ?').run(req.params.id);
  for (const fid of fileIds) removeFileFromDisk(fid);
  res.json({ ok: true });
});

/* ---------- contact messages ---------- */

router.get('/messages', (_req, res) => {
  const rows = db.prepare(`SELECT * FROM messages WHERE status != 'archived' OR created_at > date('now','-180 days')
    ORDER BY CASE status WHEN 'new' THEN 0 WHEN 'read' THEN 1 ELSE 2 END, created_at DESC LIMIT 500`).all();
  res.json(rows.map(S.message));
});

router.put('/messages/:id', (req, res) => {
  const status = req.body?.status;
  if (!['new', 'read', 'archived'].includes(status)) throw badRequest('Unknown status.');
  const r = db.prepare('UPDATE messages SET status = ? WHERE id = ?').run(status, req.params.id);
  if (!r.changes) throw notFound('Message not found');
  res.json({ ok: true });
});

router.delete('/messages/:id', (req, res) => {
  db.prepare('DELETE FROM messages WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

export default router;
