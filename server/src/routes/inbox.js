import { Router } from 'express';
import { db, logActivity, nowIso } from '../db.js';
import * as S from '../lib/serialize.js';
import { checkStay } from '../lib/availability.js';
import { badRequest, HttpError, notFound, str } from '../lib/util.js';
import { createClient, createPet } from './clients.js';
import { getBooking, insertBooking } from './bookings.js';

const router = Router();

/* ---------- booking requests from the website ---------- */

router.get('/requests', (req, res) => {
  const status = ['new', 'approved', 'declined'].includes(req.query.status) ? req.query.status : '';
  const rows = db.prepare(`SELECT * FROM requests WHERE (@s = '' OR status = @s)
    ORDER BY CASE status WHEN 'new' THEN 0 ELSE 1 END, created_at DESC LIMIT 500`).all({ s: status });
  res.json(rows.map(S.request));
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
  db.prepare('DELETE FROM requests WHERE id = ?').run(req.params.id);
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
