import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { db, getSettings, newId } from '../db.js';
import { publicAvailability } from '../lib/availability.js';
import { notifyStaff } from '../lib/mailer.js';
import { addDays, badRequest, isDate, isEmail, isTime, str, today } from '../lib/util.js';

const router = Router();

const submitLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many submissions. Please call us instead.' },
});

/** Public business info used to fill in phone numbers etc. on the website. */
router.get('/info', (_req, res) => {
  const s = getSettings();
  res.set('Cache-Control', 'public, max-age=300');
  res.json({
    businessName: s.business_name,
    phone: s.phone,
    email: s.email,
    address: s.address,
    facebookUrl: s.facebook_url,
    announcement: s.announcement,
    bookingEnabled: s.booking_enabled === '1',
  });
});

/** Day-by-day availability for the booking calendar (no counts exposed). */
router.get('/availability', (req, res) => {
  const t = today();
  const from = isDate(req.query.from) && req.query.from >= t ? req.query.from : t;
  let to = isDate(req.query.to) ? req.query.to : addDays(from, 62);
  if (to < from) to = from;
  if (to > addDays(from, 186)) to = addDays(from, 186);
  res.set('Cache-Control', 'no-store');
  res.json({ from, to, days: publicAvailability(from, to) });
});

/** Honeypot + minimum fill time: cheap bot filtering without a CAPTCHA. */
function looksLikeBot(body) {
  if (str(body.website)) return true;
  const started = Number(body.startedAt);
  return Number.isFinite(started) && started > 0 && Date.now() - started < 2500;
}

router.post('/requests', submitLimiter, async (req, res) => {
  const b = req.body || {};
  if (looksLikeBot(b)) return res.status(201).json({ ok: true });
  if (getSettings().booking_enabled !== '1') throw badRequest('Online requests are paused right now. Please call us.');

  const name = str(b.name, 120);
  const phone = str(b.phone, 40);
  const email = str(b.email, 200);
  const startDate = str(b.startDate, 10);
  const endDate = str(b.endDate, 10);
  const startTime = isTime(b.startTime) ? b.startTime : '';
  const endTime = isTime(b.endTime) ? b.endTime : '';
  const notes = str(b.notes, 2000);
  const pets = (Array.isArray(b.pets) ? b.pets : [])
    .slice(0, 10)
    .map((p) => ({
      name: str(p?.name, 80),
      species: ['dog', 'cat', 'other'].includes(p?.species) ? p.species : 'dog',
      breed: str(p?.breed, 80),
    }))
    .filter((p) => p.name);

  const errors = {};
  if (!name) errors.name = 'Please tell us your name.';
  if (!phone && !email) errors.phone = 'Please give a phone number or email so we can reach you.';
  if (email && !isEmail(email)) errors.email = 'That email address looks incomplete.';
  if (!isDate(startDate)) errors.startDate = 'Choose a drop-off date.';
  if (!isDate(endDate)) errors.endDate = 'Choose a pick-up date.';
  if (isDate(startDate) && startDate < today()) errors.startDate = 'Drop-off can\'t be in the past.';
  if (isDate(startDate) && isDate(endDate) && endDate < startDate) errors.endDate = 'Pick-up must be on or after drop-off.';
  if (isDate(startDate) && isDate(endDate) && endDate > addDays(startDate, 90)) errors.endDate = 'For stays over 90 days, please call us.';
  if (!pets.length) errors.pets = 'Add at least one pet.';
  if (!b.agree) errors.agree = 'Please confirm vaccinations are current.';
  if (Object.keys(errors).length) throw badRequest('Please fix the highlighted fields.', errors);

  const id = newId();
  db.prepare(`INSERT INTO requests (id, name, phone, email, is_returning, pets, start_date, start_time, end_date, end_time, notes)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, name, phone, email, b.returning ? 1 : 0, JSON.stringify(pets), startDate, startTime, endDate, endTime, notes);

  notifyStaff(`New stay request: ${name} (${startDate} → ${endDate})`, {
    Name: name,
    Phone: phone,
    Email: email,
    'Returning customer': b.returning ? 'Yes' : 'No',
    Pets: pets.map((p) => `${p.name} (${p.species}${p.breed ? ', ' + p.breed : ''})`).join('\n'),
    'Drop-off': `${startDate} ${startTime}`,
    'Pick-up': `${endDate} ${endTime}`,
    Notes: notes,
  }, email);

  res.status(201).json({ ok: true, id });
});

router.post('/messages', submitLimiter, async (req, res) => {
  const b = req.body || {};
  if (looksLikeBot(b)) return res.status(201).json({ ok: true });
  const name = str(b.name, 120);
  const email = str(b.email, 200);
  const phone = str(b.phone, 40);
  const message = str(b.message, 4000);
  const errors = {};
  if (!name) errors.name = 'Please tell us your name.';
  if (!email && !phone) errors.email = 'Please give an email or phone number so we can reply.';
  if (email && !isEmail(email)) errors.email = 'That email address looks incomplete.';
  if (message.length < 2) errors.message = 'Please write a message.';
  if (Object.keys(errors).length) throw badRequest('Please fix the highlighted fields.', errors);

  db.prepare('INSERT INTO messages (id, name, email, phone, message) VALUES (?, ?, ?, ?, ?)')
    .run(newId(), name, email, phone, message);
  notifyStaff(`New website message from ${name}`, { Name: name, Email: email, Phone: phone, Message: message }, email);
  res.status(201).json({ ok: true });
});

export default router;
