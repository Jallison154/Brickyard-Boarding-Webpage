import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { db, newId } from './db.js';
import { config } from './config.js';
import { HttpError } from './lib/util.js';

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'by_session';
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, keyB64] = parts;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, { N: +N, r: +r, p: +p });
  return crypto.timingSafeEqual(key, expected);
}

export function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) throw new HttpError(400, 'Password must be at least 8 characters.');
  if (pw.length > 200) throw new HttpError(400, 'Password is too long.');
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export async function createUser({ username, name = '', password, role = 'staff' }) {
  username = String(username || '').trim();
  if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) {
    throw new HttpError(400, 'Username must be 3-40 letters, numbers, dots, dashes or underscores.');
  }
  validatePassword(password);
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) {
    throw new HttpError(409, 'That username is already taken.');
  }
  const id = newId();
  db.prepare('INSERT INTO users (id, username, name, password_hash, role) VALUES (?, ?, ?, ?, ?)')
    .run(id, username, String(name).trim() || username, await hashPassword(password), role === 'owner' ? 'owner' : 'staff');
  return id;
}

export const userCount = () => db.prepare('SELECT COUNT(*) AS n FROM users').get().n;

export function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + config.sessionDays * 86400_000);
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(sha256(token), userId, expires.toISOString());
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.secureCookies,
    expires,
    path: '/',
  });
}

export function endSession(req, res) {
  const token = req.cookies?.[COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.clearCookie(COOKIE, { path: '/' });
}

export function endAllSessionsForUser(userId, exceptReq) {
  const keep = exceptReq?.cookies?.[COOKIE] ? sha256(exceptReq.cookies[COOKIE]) : '';
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, keep);
}

/** Tiny cookie parser so we don't need cookie-parser. */
export function cookies(req, _res, next) {
  req.cookies = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    try { req.cookies[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore bad cookie */ }
  }
  next();
}

/** Attaches req.user when a valid session cookie is present. */
export function loadUser(req, _res, next) {
  const token = req.cookies?.[COOKIE];
  if (token) {
    const row = db.prepare(`
      SELECT u.id, u.username, u.name, u.role, s.expires_at
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?`).get(sha256(token));
    if (row && row.expires_at > new Date().toISOString()) {
      req.user = { id: row.id, username: row.username, name: row.name, role: row.role };
    }
  }
  next();
}

export function requireUser(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'Please sign in.'));
  // CSRF defense: state-changing admin calls must come from our own JS,
  // which always sends this header (cross-site forms cannot set it).
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('x-requested-with') !== 'brickyard') {
    return next(new HttpError(403, 'Missing request header.'));
  }
  next();
}

export function requireOwner(req, _res, next) {
  if (req.user?.role !== 'owner') return next(new HttpError(403, 'Only the owner account can do that.'));
  next();
}

export function pruneSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString());
}

/* ---------- optional "under construction" gate for the public site ---------- */

const PREVIEW_COOKIE = 'by_preview';

export function previewGate(req, res, next) {
  if (!config.previewPassword) return next();
  const p = req.path;
  if (p.startsWith('/admin') || p.startsWith('/api/') || p.startsWith('/images/') || p.startsWith('/css/') || p === '/preview-login') return next();
  const expected = sha256('preview:' + config.previewPassword);
  if (req.cookies?.[PREVIEW_COOKIE] === expected) return next();
  res.status(401).type('html').send(previewPage(false));
}

export function previewLogin(req, res) {
  if (!config.previewPassword) return res.redirect('/');
  const given = String(req.body?.password || '');
  const a = Buffer.from(sha256(given));
  const b = Buffer.from(sha256(config.previewPassword));
  if (crypto.timingSafeEqual(a, b)) {
    res.cookie(PREVIEW_COOKIE, sha256('preview:' + config.previewPassword), {
      httpOnly: true, sameSite: 'lax', secure: config.secureCookies, maxAge: 30 * 86400_000, path: '/',
    });
    return res.redirect('/');
  }
  res.status(401).type('html').send(previewPage(true));
}

function previewPage(failed) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Coming soon | Brickyard Boarding Kennel</title><link rel="icon" href="/images/favicon.png"><link rel="stylesheet" href="/css/site.css"></head>
<body class="preview-gate"><main class="gate-card"><img src="/images/logo.png" alt="Brickyard Boarding Kennel" width="320">
<h1>Our new website is almost ready</h1><p>Check back soon. Have a preview password?</p>
<form method="post" action="/preview-login"><label class="sr-only" for="pw">Password</label>
<input id="pw" name="password" type="password" placeholder="Password" required autofocus>
<button class="btn btn-primary" type="submit">Enter</button></form>
${failed ? '<p class="form-error" role="alert">That password didn\'t work.</p>' : ''}</main></body></html>`;
}
