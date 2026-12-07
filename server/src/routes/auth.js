import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, logActivity } from '../db.js';
import { config } from '../config.js';
import {
  createUser, endAllSessionsForUser, endSession, hashPassword, requireUser,
  startSession, userCount, validatePassword, verifyPassword,
} from '../auth.js';
import { HttpError, str } from '../lib/util.js';

const router = Router();
const setupFile = () => path.join(config.dataDir, 'SETUP_CODE.txt');

/**
 * While no account exists, a one-time setup code is printed to the server log
 * and written to data/SETUP_CODE.txt. Only someone with server access can
 * create the first (owner) account.
 */
export function ensureSetupCode() {
  if (userCount() > 0) {
    if (fs.existsSync(setupFile())) fs.rmSync(setupFile());
    return null;
  }
  let code = fs.existsSync(setupFile()) ? fs.readFileSync(setupFile(), 'utf8').trim() : '';
  if (!code) {
    code = crypto.randomBytes(4).toString('hex').toUpperCase();
    fs.writeFileSync(setupFile(), code + '\n', { mode: 0o600 });
  }
  console.log(`\n  No admin account yet. Open /admin and use setup code: ${code}\n  (also saved in ${setupFile()})\n`);
  return code;
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: 'Too many sign-in attempts. Wait 15 minutes and try again.' },
});

router.get('/status', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ setupNeeded: userCount() === 0, user: req.user || null });
});

router.post('/setup', loginLimiter, async (req, res) => {
  if (userCount() > 0) throw new HttpError(409, 'Setup is already complete.');
  const code = fs.existsSync(setupFile()) ? fs.readFileSync(setupFile(), 'utf8').trim() : '';
  const given = str(req.body?.setupCode).toUpperCase();
  if (!code || given.length !== code.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(code))) {
    throw new HttpError(403, 'That setup code is not right. Check the server log or data/SETUP_CODE.txt.');
  }
  const id = await createUser({ username: req.body.username, name: req.body.name, password: req.body.password, role: 'owner' });
  fs.rmSync(setupFile(), { force: true });
  startSession(res, id);
  logActivity({ name: req.body.name || req.body.username }, 'created owner account', 'user', id);
  res.status(201).json({ ok: true });
});

router.post('/login', loginLimiter, async (req, res) => {
  const username = str(req.body?.username, 60);
  const password = String(req.body?.password || '');
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  // Always run a hash so timing doesn't reveal whether the username exists.
  const ok = user ? await verifyPassword(password, user.password_hash) : (await hashPassword(password), false);
  if (!ok) throw new HttpError(401, 'Wrong username or password.');
  startSession(res, user.id);
  res.json({ ok: true, user: { id: user.id, username: user.username, name: user.name, role: user.role } });
});

router.post('/logout', (req, res) => {
  endSession(req, res);
  res.json({ ok: true });
});

router.post('/password', requireUser, async (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!(await verifyPassword(String(req.body?.currentPassword || ''), user.password_hash))) {
    throw new HttpError(400, 'Your current password is not right.');
  }
  validatePassword(req.body?.newPassword);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(req.body.newPassword), user.id);
  endAllSessionsForUser(user.id, req);
  logActivity(req.user, 'changed password', 'user', user.id);
  res.json({ ok: true });
});

export default router;
