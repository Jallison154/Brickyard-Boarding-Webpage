import { db, getSettings } from '../db.js';
import { addDays, eachDate, weekday } from './util.js';

/** Statuses that take up a kennel run. */
export const ACTIVE_STATUSES = ['confirmed', 'checked_in'];

/**
 * A booking occupies the nights from start_date up to (not including) end_date.
 * A same-day booking (start = end) occupies that one day.
 */
const effEndSql = (alias) => `CASE WHEN ${alias}.start_date = ${alias}.end_date THEN date(${alias}.end_date, '+1 day') ELSE ${alias}.end_date END`;
const effEnd = (start, end) => (start === end ? addDays(end, 1) : end);
const nice = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function capacity() {
  const s = getSettings();
  return { dog: Math.max(0, Number(s.capacity_dog) || 0), cat: Math.max(0, Number(s.capacity_cat) || 0) };
}

/** Occupied counts per species for every date in [from, to]. */
export function occupancy(from, to, { excludeBookingId = '' } = {}) {
  const rows = db.prepare(`
    SELECT b.id, b.start_date, b.end_date, p.species
    FROM bookings b
    JOIN booking_pets bp ON bp.booking_id = b.id
    JOIN pets p ON p.id = bp.pet_id
    WHERE b.status IN ('confirmed','checked_in')
      AND b.start_date <= @to AND b.end_date >= @from
      AND b.id != @ex`).all({ from, to, ex: excludeBookingId });

  const out = {};
  for (const d of eachDate(from, to)) out[d] = { dog: 0, cat: 0, other: 0 };
  for (const r of rows) {
    for (const d of eachDate(r.start_date < from ? from : r.start_date, r.end_date > to ? to : r.end_date)) {
      const occupies = d < r.end_date || (r.start_date === r.end_date && d === r.start_date);
      if (occupies) out[d][r.species] = (out[d][r.species] || 0) + 1;
    }
  }
  return out;
}

export function closures(from, to) {
  const rows = db.prepare('SELECT date, label, kind FROM closures WHERE date BETWEEN ? AND ? ORDER BY date').all(from, to);
  return Object.fromEntries(rows.map((r) => [r.date, r]));
}

/**
 * Public, privacy-safe view of the calendar: no counts, just a status per day.
 *   closed  - kennel is closed (no drop-off or pick-up)
 *   limited - Sunday / holiday hours (5-6 PM only)
 *   full    - no room for a dog (cats tracked separately)
 *   few     - 80%+ full
 *   open
 */
export function publicAvailability(from, to) {
  const occ = occupancy(from, to);
  const cl = closures(from, to);
  const cap = capacity();
  const days = {};
  for (const d of eachDate(from, to)) {
    const o = occ[d];
    const dogFull = cap.dog > 0 && o.dog >= cap.dog;
    const catFull = cap.cat > 0 && o.cat >= cap.cat;
    const busy = cap.dog > 0 && o.dog >= Math.ceil(cap.dog * 0.8);
    let status = 'open';
    if (dogFull) status = 'full';
    else if (busy) status = 'few';
    const hours = cl[d]?.kind === 'closed' ? 'closed' : (cl[d]?.kind === 'sunday_hours' || weekday(d) === 0) ? 'limited' : weekday(d) === 6 ? 'saturday' : 'regular';
    days[d] = { status, hours, label: cl[d]?.label || '', dogFull, catFull };
  }
  return days;
}

/**
 * Checks a proposed stay for problems.
 * Returns { errors: [], warnings: [] } — errors block saving, warnings can be overridden.
 */
export function checkStay({ startDate, endDate, petIds = [], excludeBookingId = '' }) {
  const errors = [];
  const warnings = [];

  // A pet can't be in two overlapping stays.
  if (petIds.length) {
    const placeholders = petIds.map(() => '?').join(',');
    const clashes = db.prepare(`
      SELECT p.name, b.start_date, b.end_date
      FROM booking_pets bp
      JOIN bookings b ON b.id = bp.booking_id
      JOIN pets p ON p.id = bp.pet_id
      WHERE bp.pet_id IN (${placeholders})
        AND b.id != ?
        AND b.status IN ('confirmed','checked_in')
        AND b.start_date < ? AND ${effEndSql('b')} > ?`).all(...petIds, excludeBookingId, effEnd(startDate, endDate), startDate);
    for (const c of clashes) errors.push(`${c.name} is already booked ${nice(c.start_date)} → ${nice(c.end_date)}.`);
  }

  // Capacity per night.
  if (petIds.length) {
    const species = db.prepare(`SELECT species, COUNT(*) AS n FROM pets WHERE id IN (${petIds.map(() => '?').join(',')}) GROUP BY species`).all(...petIds);
    const adding = Object.fromEntries(species.map((s) => [s.species, s.n]));
    const occ = occupancy(startDate, endDate, { excludeBookingId });
    const cap = capacity();
    const overDays = { dog: [], cat: [] };
    for (const [d, o] of Object.entries(occ)) {
      const counts = d < endDate || startDate === endDate;
      if (!counts) continue;
      for (const sp of ['dog', 'cat']) {
        if (adding[sp] && cap[sp] > 0 && o[sp] + adding[sp] > cap[sp]) overDays[sp].push(d);
      }
    }
    for (const sp of ['dog', 'cat']) {
      if (overDays[sp].length) {
        warnings.push(`Over ${sp} capacity (${cap[sp]}) on ${overDays[sp].length} night${overDays[sp].length === 1 ? '' : 's'}: ${overDays[sp].slice(0, 5).map(nice).join(', ')}${overDays[sp].length > 5 ? '…' : ''}.`);
      }
    }
  }

  // Closed days for drop-off / pick-up.
  const cl = closures(startDate, endDate);
  if (cl[startDate]?.kind === 'closed') warnings.push(`Drop-off day ${nice(startDate)} is a closed day (${cl[startDate].label || 'closed'}).`);
  if (cl[endDate]?.kind === 'closed') warnings.push(`Pick-up day ${nice(endDate)} is a closed day (${cl[endDate].label || 'closed'}).`);

  return { errors, warnings };
}
