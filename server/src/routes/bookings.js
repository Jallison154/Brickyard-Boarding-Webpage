import { Router } from 'express';
import { db, logActivity, newId, nowIso } from '../db.js';
import * as S from '../lib/serialize.js';
import { capacity, checkStay, closures, occupancy } from '../lib/availability.js';
import { addDays, badRequest, HttpError, isDate, isTime, notFound, str, today } from '../lib/util.js';

const router = Router();
const STATUSES = ['confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show'];

/** Load bookings with their client and pets attached. */
export function hydrate(rows) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const ph = ids.map(() => '?').join(',');
  const pets = db.prepare(`
    SELECT bp.booking_id, p.* FROM booking_pets bp JOIN pets p ON p.id = bp.pet_id
    WHERE bp.booking_id IN (${ph}) ORDER BY p.name COLLATE NOCASE`).all(...ids);
  const clientIds = [...new Set(rows.map((r) => r.client_id))];
  const clients = db.prepare(`SELECT * FROM clients WHERE id IN (${clientIds.map(() => '?').join(',')})`).all(...clientIds);
  const cmap = Object.fromEntries(clients.map((c) => [c.id, S.client(c)]));
  return rows.map((r) => {
    const b = S.booking(r);
    b.client = cmap[r.client_id] || null;
    b.pets = pets.filter((p) => p.booking_id === r.id).map(S.pet);
    b.petIds = b.pets.map((p) => p.id);
    return b;
  });
}

export const getBooking = (id) => hydrate(db.prepare('SELECT * FROM bookings WHERE id = ?').all(id))[0] || null;

function parseStay(body, existing) {
  const v = {
    clientId: str(body.clientId ?? existing?.client_id),
    startDate: str(body.startDate ?? existing?.start_date),
    endDate: str(body.endDate ?? existing?.end_date),
    startTime: body.startTime !== undefined ? (isTime(body.startTime) ? body.startTime : '') : existing?.start_time || '',
    endTime: body.endTime !== undefined ? (isTime(body.endTime) ? body.endTime : '') : existing?.end_time || '',
    notes: body.notes !== undefined ? str(body.notes, 5000) : existing?.notes || '',
    status: body.status !== undefined ? body.status : existing?.status || 'confirmed',
    petIds: Array.isArray(body.petIds) ? [...new Set(body.petIds.map(String))] : null,
  };
  const errors = {};
  if (!isDate(v.startDate)) errors.startDate = 'Choose a drop-off date.';
  if (!isDate(v.endDate)) errors.endDate = 'Choose a pick-up date.';
  if (isDate(v.startDate) && isDate(v.endDate) && v.endDate < v.startDate) errors.endDate = 'Pick-up must be on or after drop-off.';
  if (!STATUSES.includes(v.status)) errors.status = 'Unknown status.';
  if (!db.prepare('SELECT 1 FROM clients WHERE id = ?').get(v.clientId)) errors.clientId = 'Choose a client.';
  if (v.petIds) {
    if (!v.petIds.length) errors.petIds = 'Choose at least one pet.';
    else {
      const owned = db.prepare(`SELECT COUNT(*) AS n FROM pets WHERE client_id = ? AND id IN (${v.petIds.map(() => '?').join(',')})`).get(v.clientId, ...v.petIds).n;
      if (owned !== v.petIds.length) errors.petIds = 'Those pets don\'t belong to this client.';
    }
  }
  if (Object.keys(errors).length) throw badRequest('Please fix the highlighted fields.', errors);
  return v;
}

/**
 * Validate a stay; throw on hard errors, or 409 with warnings unless `force`.
 * Cancelled / finished stays skip capacity checks.
 */
function enforce(v, { force, excludeBookingId = '' }) {
  if (!['confirmed', 'checked_in'].includes(v.status)) return [];
  const { errors, warnings } = checkStay({ startDate: v.startDate, endDate: v.endDate, petIds: v.petIds, excludeBookingId });
  if (errors.length) throw new HttpError(409, errors.join(' '), { conflicts: errors });
  if (warnings.length && !force) throw new HttpError(409, 'This stay needs a second look.', { warnings, canForce: true });
  return warnings;
}

export function insertBooking(v, source = 'staff') {
  const id = newId();
  db.prepare(`INSERT INTO bookings (id, client_id, status, start_date, start_time, end_date, end_time, notes, source)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, v.clientId, v.status, v.startDate, v.startTime, v.endDate, v.endTime, v.notes, source);
  const add = db.prepare('INSERT INTO booking_pets (booking_id, pet_id) VALUES (?, ?)');
  for (const pid of v.petIds) add.run(id, pid);
  return id;
}

/* ---------- list / read ---------- */

router.get('/bookings', (req, res) => {
  const from = isDate(req.query.from) ? req.query.from : addDays(today(), -30);
  const to = isDate(req.query.to) ? req.query.to : addDays(today(), 180);
  const status = STATUSES.includes(req.query.status) ? req.query.status : '';
  const rows = db.prepare(`
    SELECT * FROM bookings
    WHERE start_date <= @to AND end_date >= @from AND (@status = '' OR status = @status)
    ORDER BY start_date, start_time, created_at LIMIT 2000`).all({ from, to, status });
  res.json(hydrate(rows));
});

router.get('/bookings/:id', (req, res) => {
  const b = getBooking(req.params.id);
  if (!b) throw notFound('Booking not found');
  b.careLogs = db.prepare('SELECT * FROM care_logs WHERE booking_id = ? ORDER BY date DESC').all(b.id).map(S.careLog);
  res.json(b);
});

/** Dry-run validation, for live feedback in the booking form. */
router.post('/bookings/check', (req, res) => {
  const b = req.body || {};
  if (!isDate(b.startDate) || !isDate(b.endDate) || b.endDate < b.startDate) return res.json({ errors: [], warnings: [] });
  const petIds = Array.isArray(b.petIds) ? b.petIds.map(String) : [];
  res.json(checkStay({ startDate: b.startDate, endDate: b.endDate, petIds, excludeBookingId: str(b.excludeBookingId) }));
});

/* ---------- create / update ---------- */

router.post('/bookings', (req, res) => {
  const v = parseStay(req.body || {}, null);
  if (!v.petIds) throw badRequest('Choose at least one pet.', { petIds: 'Choose at least one pet.' });
  let id;
  const warnings = db.transaction(() => {
    const w = enforce(v, { force: !!req.body.force });
    id = insertBooking(v, 'staff');
    return w;
  })();
  logActivity(req.user, 'booked stay', 'booking', id, `${v.startDate} → ${v.endDate}`);
  res.status(201).json({ ...getBooking(id), warnings });
});

router.put('/bookings/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM bookings WHERE id = ?').get(req.params.id);
  if (!existing) throw notFound('Booking not found');
  const v = parseStay(req.body || {}, existing);
  if (!v.petIds) v.petIds = db.prepare('SELECT pet_id FROM booking_pets WHERE booking_id = ?').all(existing.id).map((r) => r.pet_id);
  const warnings = db.transaction(() => {
    const w = enforce(v, { force: !!req.body.force, excludeBookingId: existing.id });
    db.prepare(`UPDATE bookings SET client_id=?, status=?, start_date=?, start_time=?, end_date=?, end_time=?, notes=?, updated_at=? WHERE id=?`)
      .run(v.clientId, v.status, v.startDate, v.startTime, v.endDate, v.endTime, v.notes, nowIso(), existing.id);
    db.prepare('DELETE FROM booking_pets WHERE booking_id = ?').run(existing.id);
    const add = db.prepare('INSERT INTO booking_pets (booking_id, pet_id) VALUES (?, ?)');
    for (const pid of v.petIds) add.run(existing.id, pid);
    return w;
  })();
  if (existing.status !== v.status) logActivity(req.user, `marked stay ${v.status.replace('_', ' ')}`, 'booking', existing.id);
  res.json({ ...getBooking(existing.id), warnings });
});

router.delete('/bookings/:id', (req, res) => {
  const r = db.prepare('DELETE FROM bookings WHERE id = ?').run(req.params.id);
  if (!r.changes) throw notFound('Booking not found');
  logActivity(req.user, 'deleted stay', 'booking', req.params.id);
  res.json({ ok: true });
});

/* ---------- check-in / check-out ---------- */

router.post('/bookings/:id/check-in', (req, res) => {
  const b = db.prepare('SELECT * FROM bookings WHERE id = ?').get(req.params.id);
  if (!b) throw notFound('Booking not found');
  if (b.status !== 'confirmed') throw badRequest(`This stay is ${b.status.replace('_', ' ')}, so it can't be checked in.`);
  const at = str(req.body?.at) || nowIso();
  db.prepare(`UPDATE bookings SET status='checked_in', checked_in_at=?, checkin_notes=?, updated_at=? WHERE id=?`)
    .run(at, str(req.body?.notes, 2000), nowIso(), b.id);
  logActivity(req.user, 'checked in', 'booking', b.id);
  res.json(getBooking(b.id));
});

router.post('/bookings/:id/check-out', (req, res) => {
  const b = db.prepare('SELECT * FROM bookings WHERE id = ?').get(req.params.id);
  if (!b) throw notFound('Booking not found');
  if (b.status !== 'checked_in') throw badRequest('Only pets that are checked in can be checked out.');
  const at = str(req.body?.at) || nowIso();
  const t = today();
  // An early pick-up frees the run for the rest of the stay.
  const endDate = b.end_date > t ? t : b.end_date;
  db.prepare(`UPDATE bookings SET status='checked_out', checked_out_at=?, checkout_notes=?, end_date=?, updated_at=? WHERE id=?`)
    .run(at, str(req.body?.notes, 2000), endDate < b.start_date ? b.start_date : endDate, nowIso(), b.id);
  logActivity(req.user, 'checked out', 'booking', b.id);
  res.json(getBooking(b.id));
});

router.post('/bookings/:id/undo', (req, res) => {
  const b = db.prepare('SELECT * FROM bookings WHERE id = ?').get(req.params.id);
  if (!b) throw notFound('Booking not found');
  if (b.status === 'checked_in') {
    db.prepare(`UPDATE bookings SET status='confirmed', checked_in_at=NULL, updated_at=? WHERE id=?`).run(nowIso(), b.id);
  } else if (b.status === 'checked_out') {
    db.prepare(`UPDATE bookings SET status='checked_in', checked_out_at=NULL, updated_at=? WHERE id=?`).run(nowIso(), b.id);
  } else throw badRequest('Nothing to undo.');
  logActivity(req.user, 'undid check-in/out', 'booking', b.id);
  res.json(getBooking(b.id));
});

/* ---------- care logs ---------- */

router.put('/care-logs', (req, res) => {
  const b = req.body || {};
  const bk = db.prepare('SELECT id FROM bookings WHERE id = ?').get(str(b.bookingId));
  if (!bk) throw notFound('Booking not found');
  if (!db.prepare('SELECT 1 FROM booking_pets WHERE booking_id = ? AND pet_id = ?').get(bk.id, str(b.petId))) throw badRequest('That pet is not on this stay.');
  const date = isDate(b.date) ? b.date : today();
  const existing = db.prepare('SELECT * FROM care_logs WHERE booking_id = ? AND pet_id = ? AND date = ?').get(bk.id, b.petId, date);
  const merged = {
    breakfast: b.breakfast !== undefined ? (b.breakfast ? 1 : 0) : existing?.breakfast || 0,
    dinner: b.dinner !== undefined ? (b.dinner ? 1 : 0) : existing?.dinner || 0,
    meds_given: b.medsGiven !== undefined ? (b.medsGiven ? 1 : 0) : existing?.meds_given || 0,
    walks: b.walks !== undefined ? str(b.walks, 1000) : existing?.walks || '',
    behavior: b.behavior !== undefined ? str(b.behavior, 2000) : existing?.behavior || '',
    notes: b.notes !== undefined ? str(b.notes, 2000) : existing?.notes || '',
  };
  db.prepare(`INSERT INTO care_logs (id, booking_id, pet_id, date, breakfast, dinner, meds_given, walks, behavior, notes, updated_by, updated_at)
              VALUES (@id, @booking_id, @pet_id, @date, @breakfast, @dinner, @meds_given, @walks, @behavior, @notes, @by, @at)
              ON CONFLICT (booking_id, pet_id, date) DO UPDATE SET
                breakfast=@breakfast, dinner=@dinner, meds_given=@meds_given, walks=@walks, behavior=@behavior, notes=@notes, updated_by=@by, updated_at=@at`)
    .run({ id: existing?.id || newId(), booking_id: bk.id, pet_id: b.petId, date, ...merged, by: req.user.name, at: nowIso() });
  res.json(S.careLog(db.prepare('SELECT * FROM care_logs WHERE booking_id = ? AND pet_id = ? AND date = ?').get(bk.id, b.petId, date)));
});

/* ---------- calendar & today ---------- */

router.get('/calendar', (req, res) => {
  const from = isDate(req.query.from) ? req.query.from : today();
  let to = isDate(req.query.to) ? req.query.to : addDays(from, 41);
  if (to < from) to = from;
  if (to > addDays(from, 120)) to = addDays(from, 120);
  const rows = db.prepare(`
    SELECT * FROM bookings
    WHERE start_date <= ? AND end_date >= ? AND status IN ('confirmed','checked_in','checked_out')
    ORDER BY start_date, start_time`).all(to, from);
  const pendingRequests = db.prepare(`SELECT id, name, pets, start_date, end_date FROM requests WHERE status = 'new' AND kind = 'booking' AND start_date <= ? AND end_date >= ?`).all(to, from)
    .map((r) => ({ id: r.id, name: r.name, petCount: JSON.parse(r.pets).length, startDate: r.start_date, endDate: r.end_date }));
  res.json({
    from, to,
    capacity: capacity(),
    occupancy: occupancy(from, to),
    closures: closures(from, to),
    bookings: hydrate(rows),
    requests: pendingRequests,
  });
});

router.get('/today', (req, res) => {
  const t = isDate(req.query.date) ? req.query.date : today();
  const rows = db.prepare(`
    SELECT * FROM bookings
    WHERE status IN ('confirmed','checked_in','checked_out')
      AND (start_date = @t OR end_date = @t OR status = 'checked_in'
           OR (status = 'confirmed' AND start_date < @t AND end_date >= @t))
    ORDER BY start_time, start_date`).all({ t });
  const all = hydrate(rows);

  const logs = db.prepare('SELECT * FROM care_logs WHERE date = ?').all(t).map(S.careLog);
  for (const b of all) b.careLogs = logs.filter((l) => l.bookingId === b.id);

  const arrivals = all.filter((b) => b.startDate === t && b.status === 'confirmed');
  // Confirmed stays that started earlier but were never checked in.
  const overdueArrivals = all.filter((b) => b.status === 'confirmed' && b.startDate < t);
  const departures = all.filter((b) => b.endDate === t && b.status === 'checked_in')
    .sort((a, b) => (a.endTime || '99').localeCompare(b.endTime || '99'));
  const overdueDepartures = all.filter((b) => b.status === 'checked_in' && b.endDate < t);
  const inHouse = all.filter((b) => b.status === 'checked_in');
  const departedToday = all.filter((b) => b.status === 'checked_out' && (b.checkedOutAt || '').slice(0, 10) <= t && b.endDate === t);

  const week = occupancy(t, addDays(t, 13));
  const upcoming = hydrate(db.prepare(`
    SELECT * FROM bookings WHERE status = 'confirmed' AND start_date > ? AND start_date <= ? ORDER BY start_date, start_time`).all(t, addDays(t, 7)));

  // Vaccination problems for anyone here now or arriving within 7 days.
  const soon = [...inHouse, ...arrivals, ...upcoming];
  const alerts = [];
  const seen = new Set();
  for (const b of soon) {
    for (const p of b.pets) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      if (!p.rabiesExpires) alerts.push({ petId: p.id, clientId: b.clientId, petName: p.name, familyName: b.client?.familyName, kind: 'missing', text: 'No rabies date on file' });
      else if (p.rabiesExpires < b.endDate) alerts.push({ petId: p.id, clientId: b.clientId, petName: p.name, familyName: b.client?.familyName, kind: 'expired', text: `Rabies expires ${p.rabiesExpires}` });
    }
  }

  res.json({
    date: t,
    capacity: capacity(),
    occupancy: week,
    closure: closures(t, t)[t] || null,
    arrivals, overdueArrivals, departures, overdueDepartures, inHouse, departedToday, upcoming, alerts,
    counts: {
      requests: db.prepare(`SELECT COUNT(*) AS n FROM requests WHERE status = 'new'`).get().n,
      messages: db.prepare(`SELECT COUNT(*) AS n FROM messages WHERE status = 'new'`).get().n,
    },
  });
});

export default router;
