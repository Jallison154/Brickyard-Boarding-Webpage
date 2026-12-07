import { Router } from 'express';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, logActivity, newId, nowIso } from '../db.js';
import { config } from '../config.js';
import * as S from '../lib/serialize.js';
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
  c.bookings = db.prepare('SELECT * FROM bookings WHERE client_id = ? ORDER BY start_date DESC LIMIT 100').all(id).map(S.booking);
  const bp = db.prepare(`SELECT bp.booking_id, bp.pet_id FROM booking_pets bp JOIN bookings b ON b.id = bp.booking_id WHERE b.client_id = ?`).all(id);
  for (const b of c.bookings) b.petIds = bp.filter((x) => x.booking_id === b.id).map((x) => x.pet_id);
  return c;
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
  res.json(rows.map((r) => ({ ...S.client(r), lastStay: r.last_stay || '', nextStay: r.next_stay || '', hereNow: !!r.here_now, pets: byClient[r.id] || [] })));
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
  const fileIds = db.prepare('SELECT f.id FROM files f JOIN pets p ON p.id = f.pet_id WHERE p.client_id = ?').all(req.params.id).map((r) => r.id);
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

/* ---------- pet files (photos, vaccine records) ---------- */

const ALLOWED = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/heic': '.heic', 'application/pdf': '.pdf' };
const uploadsDir = () => path.join(config.dataDir, 'uploads');
const filePath = (id) => path.join(uploadsDir(), id);

function removeFileFromDisk(id) {
  fs.rmSync(filePath(id), { force: true });
}

/** Magic-byte check so the declared type matches the content. */
function sniff(buf) {
  if (buf.length < 12) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  if (buf.subarray(0, 4).toString('ascii') === '%PDF') return 'application/pdf';
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp' && /hei[cfsx]|mif1|msf1/.test(buf.subarray(8, 12).toString('ascii'))) return 'image/heic';
  return '';
}

router.post('/pets/:id/files',
  express.raw({ type: () => true, limit: '12mb' }),
  (req, res) => {
    const pet = db.prepare('SELECT id, photo_id FROM pets WHERE id = ?').get(req.params.id);
    if (!pet) throw notFound('Pet not found');
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const mime = sniff(buf);
    if (!ALLOWED[mime]) throw badRequest('Upload a JPG, PNG, WEBP, HEIC or PDF file.');
    const name = str(decodeURIComponent(req.get('x-filename') || 'file'), 200).replace(/[\\/]/g, '_') || 'file';
    const id = newId();
    fs.writeFileSync(filePath(id), buf);
    db.prepare('INSERT INTO files (id, pet_id, filename, mime, size) VALUES (?, ?, ?, ?, ?)').run(id, pet.id, name, mime, buf.length);
    // First photo becomes the profile photo, or when explicitly asked.
    if (mime.startsWith('image/') && (!pet.photo_id || req.query.photo === '1')) {
      db.prepare('UPDATE pets SET photo_id = ?, updated_at = ? WHERE id = ?').run(id, nowIso(), pet.id);
    }
    res.status(201).json(S.file(db.prepare('SELECT * FROM files WHERE id = ?').get(id)));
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
