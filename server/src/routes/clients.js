import { Router } from 'express';
import express from 'express';
import fs from 'node:fs';
import { db, logActivity, newId, nowIso } from '../db.js';
import * as S from '../lib/serialize.js';
import { filePath, removeFileFromDisk, saveFile } from '../lib/files.js';
import { badRequest, isDate, notFound, str, today } from '../lib/util.js';

const router = Router();

const CLIENT_FIELDS = {
  familyName: 'family_name', contactName: 'contact_name', phone: 'phone', email: 'email', address: 'address',
  emergencyContact: 'emergency_contact', emergencyPhone: 'emergency_phone', vetName: 'vet_name', vetPhone: 'vet_phone', notes: 'notes',
};
const PET_FIELDS = {
  name: 'name', breed: 'breed', age: 'age', weight: 'weight', sex: 'sex', color: 'color', food: 'food',
  vaccinations: 'vaccinations', notes: 'notes',
};

function clientValues(body, partial) {
  const out = {};
  for (const [k, col] of Object.entries(CLIENT_FIELDS)) {
    if (body[k] === undefined) { if (!partial) out[col] = ''; continue; }
    out[col] = str(body[k], k === 'notes' ? 5000 : 300);
  }
  if (!partial || out.family_name !== undefined) {
    if (!out.family_name) throw badRequest('Family / last name is required.', { familyName: 'Required' });
  }
  return out;
}

export function petValues(body, partial) {
  const out = {};
  for (const [k, col] of Object.entries(PET_FIELDS)) {
    if (body[k] === undefined) { if (!partial) out[col] = ''; continue; }
    out[col] = str(body[k], k === 'notes' ? 5000 : 300);
  }
  if (body.species !== undefined || !partial) out.species = ['dog', 'cat', 'other'].includes(body.species) ? body.species : 'dog';
  if (body.medications !== undefined || !partial) {
    const meds = Array.isArray(body.medications) ? body.medications : [];
    out.medications = JSON.stringify(meds.slice(0, 30).map((m) => ({
      name: str(m?.name, 120), dose: str(m?.dose, 120), schedule: str(m?.schedule, 120), notes: str(m?.notes, 300),
    })).filter((m) => m.name));
  }
  if (body.rabiesExpires !== undefined || !partial) out.rabies_expires = isDate(body.rabiesExpires) ? body.rabiesExpires : null;
  if (body.active !== undefined) out.active = body.active ? 1 : 0;
  if ((!partial || out.name !== undefined) && !out.name) throw badRequest('Pet name is required.', { name: 'Required' });
  return out;
}

function insertRow(table, values) {
  const cols = Object.keys(values);
  db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map((c) => '@' + c).join(',')})`).run(values);
}
function updateRow(table, id, values) {
  const cols = Object.keys(values);
  if (!cols.length) return;
  db.prepare(`UPDATE ${table} SET ${cols.map((c) => `${c} = @${c}`).join(', ')} WHERE id = @id`).run({ ...values, id });
}

export function createPet(clientId, body) {
  const id = newId();
  insertRow('pets', { id, client_id: clientId, ...petValues(body, false) });
  return id;
}

export function createClient(body) {
  const id = newId();
  insertRow('clients', { id, ...clientValues(body, false) });
  for (const p of Array.isArray(body.pets) ? body.pets : []) createPet(id, p);
  return id;
}

export function getClientFull(id) {
  const c = S.client(db.prepare('SELECT * FROM clients WHERE id = ?').get(id));
  if (!c) return null;
  c.pets = db.prepare('SELECT * FROM pets WHERE client_id = ? ORDER BY active DESC, name COLLATE NOCASE').all(id).map(S.pet);
  const files = db.prepare('SELECT f.* FROM files f JOIN pets p ON p.id = f.pet_id WHERE p.client_id = ? ORDER BY f.uploaded_at DESC').all(id).map(S.file);
  for (const p of c.pets) p.files = files.filter((f) => f.petId === p.id);
  // Paper records and other files that belong to the family, not one pet.
  c.files = db.prepare('SELECT * FROM files WHERE client_id = ? ORDER BY uploaded_at DESC').all(id).map(S.file);
  c.missing = missingInfo(c, c.pets);
  c.bookings = db.prepare('SELECT * FROM bookings WHERE client_id = ? ORDER BY start_date DESC LIMIT 100').all(id).map(S.booking);
  const bp = db.prepare(`SELECT bp.booking_id, bp.pet_id FROM booking_pets bp JOIN bookings b ON b.id = bp.booking_id WHERE b.client_id = ?`).all(id);
  for (const b of c.bookings) b.petIds = bp.filter((x) => x.booking_id === b.id).map((x) => x.pet_id);
  return c;
}

/**
 * What's still missing from a client's record, so half-entered clients can be
 * finished later. Keys: phone, pets, rabies, vet.
 */
export function missingInfo(c, pets) {
  const out = [];
  if (!c.phone && !c.email) out.push('phone');
  const active = pets.filter((p) => p.active);
  if (!active.length) out.push('pets');
  if (active.some((p) => p.species !== 'other' && !p.rabiesExpires)) out.push('rabies');
  if (!c.vetName) out.push('vet');
  return out;
}

/* ---------- clients ---------- */

router.get('/clients', (req, res) => {
  const q = str(req.query.q, 100);
  const like = `%${q.replace(/[%_]/g, '')}%`;
  const digits = q.replace(/\D/g, '');
  const rows = db.prepare(`
    SELECT c.*,
      (SELECT MAX(b.end_date) FROM bookings b WHERE b.client_id = c.id AND b.status = 'checked_out') AS last_stay,
      EXISTS (SELECT 1 FROM bookings b WHERE b.client_id = c.id AND b.status = 'checked_in') AS here_now,
      (SELECT MIN(b.start_date) FROM bookings b WHERE b.client_id = c.id AND b.status = 'confirmed' AND b.start_date >= @today) AS next_stay
    FROM clients c
    WHERE @q = ''
       OR c.family_name LIKE @like OR c.contact_name LIKE @like OR c.email LIKE @like
       OR (@digits != '' AND replace(replace(replace(replace(replace(c.phone,'(',''),')',''),'-',''),' ',''),'.','') LIKE '%' || @digits || '%')
       OR EXISTS (SELECT 1 FROM pets p WHERE p.client_id = c.id AND p.name LIKE @like)
    ORDER BY c.family_name COLLATE NOCASE, c.contact_name COLLATE NOCASE
    LIMIT 1000`).all({ q, like, digits: digits.length >= 3 ? digits : '', today: today() });

  const pets = db.prepare('SELECT id, client_id, name, species, breed, photo_id, active, rabies_expires FROM pets ORDER BY name COLLATE NOCASE').all();
  const byClient = {};
  for (const p of pets) (byClient[p.client_id] ||= []).push({
    id: p.id, name: p.name, species: p.species, breed: p.breed, photoId: p.photo_id || '', active: !!p.active, rabiesExpires: p.rabies_expires || '',
  });
  res.json(rows.map((r) => {
    const c = S.client(r);
    const cp = byClient[r.id] || [];
    return { ...c, lastStay: r.last_stay || '', nextStay: r.next_stay || '', hereNow: !!r.here_now, pets: cp, missing: missingInfo(c, cp) };
  }));
});

router.get('/clients/:id', (req, res) => {
  const c = getClientFull(req.params.id);
  if (!c) throw notFound('Client not found');
  res.json(c);
});

router.post('/clients', (req, res) => {
  const id = db.transaction(() => createClient(req.body || {}))();
  logActivity(req.user, 'added client', 'client', id, str(req.body.familyName));
  res.status(201).json(getClientFull(id));
});

router.put('/clients/:id', (req, res) => {
  if (!db.prepare('SELECT 1 FROM clients WHERE id = ?').get(req.params.id)) throw notFound('Client not found');
  updateRow('clients', req.params.id, { ...clientValues(req.body || {}, true), updated_at: nowIso() });
  res.json(getClientFull(req.params.id));
});

router.delete('/clients/:id', (req, res) => {
  const c = db.prepare('SELECT family_name FROM clients WHERE id = ?').get(req.params.id);
  if (!c) throw notFound('Client not found');
  const fileIds = db.prepare(`SELECT f.id FROM files f LEFT JOIN pets p ON p.id = f.pet_id
    WHERE p.client_id = @id OR f.client_id = @id`).all({ id: req.params.id }).map((r) => r.id);
  db.prepare('DELETE FROM clients WHERE id = ?').run(req.params.id);
  for (const fid of fileIds) removeFileFromDisk(fid);
  logActivity(req.user, 'deleted client', 'client', req.params.id, c.family_name);
  res.json({ ok: true });
});

/* ---------- pets ---------- */

router.post('/clients/:id/pets', (req, res) => {
  if (!db.prepare('SELECT 1 FROM clients WHERE id = ?').get(req.params.id)) throw notFound('Client not found');
  const id = createPet(req.params.id, req.body || {});
  res.status(201).json(S.pet(db.prepare('SELECT * FROM pets WHERE id = ?').get(id)));
});

router.put('/pets/:id', (req, res) => {
  if (!db.prepare('SELECT 1 FROM pets WHERE id = ?').get(req.params.id)) throw notFound('Pet not found');
  updateRow('pets', req.params.id, { ...petValues(req.body || {}, true), updated_at: nowIso() });
  res.json(S.pet(db.prepare('SELECT * FROM pets WHERE id = ?').get(req.params.id)));
});

router.delete('/pets/:id', (req, res) => {
  const p = db.prepare('SELECT name FROM pets WHERE id = ?').get(req.params.id);
  if (!p) throw notFound('Pet not found');
  const fileIds = db.prepare('SELECT id FROM files WHERE pet_id = ?').all(req.params.id).map((r) => r.id);
  db.prepare('DELETE FROM pets WHERE id = ?').run(req.params.id);
  for (const fid of fileIds) removeFileFromDisk(fid);
  logActivity(req.user, 'deleted pet', 'pet', req.params.id, p.name);
  res.json({ ok: true });
});

/* ---------- files (pet photos, vaccine records, paper records) ---------- */

const rawUpload = express.raw({ type: () => true, limit: '12mb' });
const uploadName = (req) => decodeURIComponent(req.get('x-filename') || 'file');
const bodyBuf = (req) => (Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));

router.post('/pets/:id/files', rawUpload, (req, res) => {
  const pet = db.prepare('SELECT id, photo_id FROM pets WHERE id = ?').get(req.params.id);
  if (!pet) throw notFound('Pet not found');
  const f = saveFile(bodyBuf(req), uploadName(req), { petId: pet.id });
  // First photo becomes the profile photo, or when explicitly asked.
  if (f.mime.startsWith('image/') && (!pet.photo_id || req.query.photo === '1')) {
    db.prepare('UPDATE pets SET photo_id = ?, updated_at = ? WHERE id = ?').run(f.id, nowIso(), pet.id);
  }
  res.status(201).json(S.file(f));
});

/** Family-level files, e.g. a photo of the paper card from before. */
router.post('/clients/:id/files', rawUpload, (req, res) => {
  if (!db.prepare('SELECT 1 FROM clients WHERE id = ?').get(req.params.id)) throw notFound('Client not found');
  const f = saveFile(bodyBuf(req), uploadName(req), { clientId: req.params.id });
  res.status(201).json(S.file(f));
});

router.get('/files/:id', (req, res) => {
  const f = db.prepare('SELECT * FROM files WHERE id = ?').get(req.params.id);
  if (!f || !fs.existsSync(filePath(f.id))) throw notFound('File not found');
  res.set('Content-Type', f.mime);
  res.set('Cache-Control', 'private, max-age=86400');
  res.set('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${encodeURIComponent(f.filename)}"`);
  res.set('X-Content-Type-Options', 'nosniff');
  res.sendFile(filePath(f.id));
});

router.delete('/files/:id', (req, res) => {
  const f = db.prepare('SELECT * FROM files WHERE id = ?').get(req.params.id);
  if (!f) throw notFound('File not found');
  db.prepare('UPDATE pets SET photo_id = NULL WHERE photo_id = ?').run(f.id);
  db.prepare('DELETE FROM files WHERE id = ?').run(f.id);
  removeFileFromDisk(f.id);
  res.json({ ok: true });
});

router.put('/pets/:id/photo', (req, res) => {
  const f = db.prepare('SELECT * FROM files WHERE id = ? AND pet_id = ?').get(str(req.body?.fileId), req.params.id);
  if (!f || !f.mime.startsWith('image/')) throw badRequest('Choose one of this pet\'s photos.');
  db.prepare('UPDATE pets SET photo_id = ?, updated_at = ? WHERE id = ?').run(f.id, nowIso(), req.params.id);
  res.json({ ok: true });
});

export default router;
