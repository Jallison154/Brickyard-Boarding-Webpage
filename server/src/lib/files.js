// Stored uploads: type checking and saving to disk.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { db, newId } from '../db.js';
import { badRequest, str } from './util.js';

export const ALLOWED = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/heic': '.heic', 'application/pdf': '.pdf' };
export const filePath = (id) => path.join(config.dataDir, 'uploads', id);

export function removeFileFromDisk(id) {
  fs.rmSync(filePath(id), { force: true });
}

/** Magic-byte check so the declared type matches the content. */
export function sniff(buf) {
  if (buf.length < 12) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  if (buf.subarray(0, 4).toString('ascii') === '%PDF') return 'application/pdf';
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp' && /hei[cfsx]|mif1|msf1/.test(buf.subarray(8, 12).toString('ascii'))) return 'image/heic';
  return '';
}

export const cleanFilename = (name) => str(name, 200).replace(/[\\/]/g, '_') || 'file';

/**
 * Check and store an upload. owner: { petId } | { clientId } | { requestId }.
 * Returns the new file row.
 */
export function saveFile(buf, filename, owner) {
  const mime = sniff(buf);
  if (!ALLOWED[mime]) throw badRequest('Upload a JPG, PNG, WEBP, HEIC or PDF file.');
  const id = newId();
  fs.writeFileSync(filePath(id), buf);
  db.prepare('INSERT INTO files (id, pet_id, client_id, request_id, filename, mime, size) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, owner.petId || null, owner.clientId || null, owner.requestId || null, cleanFilename(filename), mime, buf.length);
  return db.prepare('SELECT * FROM files WHERE id = ?').get(id);
}
