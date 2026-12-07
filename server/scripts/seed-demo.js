#!/usr/bin/env node
// Fills an EMPTY database with made-up clients, pets, stays and requests for
// trying out the admin. Refuses to run if any clients exist.
//   npm run demo
import { db, newId } from '../src/db.js';
import { addDays, today } from '../src/lib/util.js';

if (db.prepare('SELECT COUNT(*) AS n FROM clients').get().n > 0) {
  console.error('The database already has clients. Demo data is only for an empty database.');
  process.exit(1);
}

const T = today();
const families = [
  ['Anderson', 'Kim Anderson', '(406) 555-0142', [['Moose', 'dog', 'Bernese Mountain Dog', 'Purina Pro Plan, 3 cups AM/PM', [{ name: 'Carprofen (Rimadyl)', dose: '75mg', schedule: 'AM with food' }]], ['Pepper', 'dog', 'Border Collie', 'Own food, 1.5 cups twice daily', []]]],
  ['Baker', 'Tom Baker', '(406) 555-0177', [['Luna', 'cat', 'Domestic Shorthair', 'Wet food AM, dry free-feed', []]]],
  ['Chavez', 'Maria Chavez', '(406) 555-0119', [['Rocky', 'dog', 'German Shepherd', 'Taste of the Wild, 4 cups/day', [{ name: 'Apoquel', dose: '16mg', schedule: 'Once daily' }]]]],
  ['Dawson', 'Lee Dawson', '(406) 555-0163', [['Biscuit', 'dog', 'Golden Retriever', "Hill's Science Diet", []], ['Daisy', 'dog', 'Labrador Retriever', "Hill's Science Diet", []]]],
  ['Erickson', 'Sam Erickson', '(406) 555-0108', [['Ziggy', 'dog', 'Australian Cattle Dog', 'Blue Buffalo, 2 cups AM/PM', []]]],
  ['Fischer', 'Dana Fischer', '(406) 555-0191', [['Tank', 'dog', 'Boxer', 'Royal Canin', [{ name: 'Gabapentin', dose: '100mg', schedule: 'PM' }]], ['Mittens', 'cat', 'Maine Coon', 'Own food', []]]],
  ['Garcia', 'Ana Garcia', '(406) 555-0135', [['Coco', 'dog', 'Poodle', 'Small breed kibble', []]]],
  ['Hughes', 'Pat Hughes', '(406) 555-0150', [['Bear', 'dog', 'Mixed Breed', 'Own food, 3 cups/day', []]]],
];

const insClient = db.prepare('INSERT INTO clients (id, family_name, contact_name, phone, email, emergency_contact, emergency_phone, vet_name, vet_phone) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
const insPet = db.prepare('INSERT INTO pets (id, client_id, name, species, breed, food, medications, rabies_expires, vaccinations, sex, age, weight) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
const insBooking = db.prepare('INSERT INTO bookings (id, client_id, status, start_date, start_time, end_date, end_time, notes, checked_in_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
const insBP = db.prepare('INSERT INTO booking_pets (booking_id, pet_id) VALUES (?, ?)');

const stays = [
  // [familyIndex, startOffset, endOffset, status, startTime, endTime, notes]
  [0, -3, 2, 'checked_in', '09:00', '17:00', 'Brought own bed and two toys.'],
  [2, -1, 0, 'checked_in', '08:30', '16:30', ''],
  [5, -2, 4, 'checked_in', '10:00', '09:00', 'Tank is nervous at feeding time; feed separately.'],
  [1, 0, 5, 'confirmed', '08:00', '17:30', ''],
  [3, 0, 3, 'confirmed', '11:00', '17:00', 'Grandma picking up.'],
  [4, 2, 6, 'confirmed', '08:00', '09:30', ''],
  [6, 4, 9, 'confirmed', '17:00', '17:30', ''],
  [7, 6, 13, 'confirmed', '09:00', '17:00', ''],
  [3, 18, 24, 'confirmed', '', '', 'Christmas trip'],
  [4, -20, -14, 'checked_out', '09:00', '16:00', ''],
];

db.transaction(() => {
  const ids = families.map(([fam, contact, phone, pets], i) => {
    const id = newId();
    insClient.run(id, fam, contact, phone, `${contact.split(' ')[0].toLowerCase()}@example.com`, i % 2 ? 'Chris ' + fam : '', i % 2 ? '(406) 555-0100' : '', 'Lockwood Animal Clinic', '(406) 555-0199');
    const petIds = pets.map(([name, species, breed, food, meds], j) => {
      const pid = newId();
      const rabies = (i + j) % 5 === 0 ? null : addDays(T, (i + j) % 4 === 0 ? 3 : 300);
      insPet.run(pid, id, name, species, breed, food, JSON.stringify(meds), rabies, 'DHPP & Bordetella current', j % 2 ? 'Female (spayed)' : 'Male (neutered)', String(2 + ((i + j) % 9)), species === 'cat' ? '11' : String(30 + i * 7));
      return pid;
    });
    return { id, petIds };
  });
  for (const [fi, s, e, status, st, et, notes] of stays) {
    const bid = newId();
    insBooking.run(bid, ids[fi].id, status, addDays(T, s), st, addDays(T, e), et, notes, status === 'checked_in' || status === 'checked_out' ? new Date(Date.now() + s * 86400000).toISOString() : null);
    for (const pid of ids[fi].petIds) insBP.run(bid, pid);
  }
  db.prepare(`INSERT INTO requests (id, name, phone, email, is_returning, pets, start_date, start_time, end_date, end_time, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(newId(), 'Jamie Iverson', '(406) 555-0124', 'jamie@example.com', 0, JSON.stringify([{ name: 'Scout', species: 'dog', breed: 'Beagle' }]), addDays(T, 9), '08:30', addDays(T, 12), '17:00', 'Scout is shy at first but warms up quickly.');
  db.prepare(`INSERT INTO requests (id, name, phone, email, is_returning, pets, start_date, start_time, end_date, end_time, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(newId(), 'Kim Anderson', '(406) 555-0142', 'kim@example.com', 1, JSON.stringify([{ name: 'Moose', species: 'dog', breed: '' }, { name: 'Pepper', species: 'dog', breed: '' }]), addDays(T, 27), '', addDays(T, 30), '', '');
  db.prepare('INSERT INTO messages (id, name, email, phone, message) VALUES (?, ?, ?, ?, ?)')
    .run(newId(), 'Riley Jensen', 'riley@example.com', '', 'Hi! Do you have room for two cats over New Year\'s? They\'re both very calm.');
})();

console.log(`Demo data added: ${families.length} clients, ${stays.length} stays, 2 requests, 1 message.`);
