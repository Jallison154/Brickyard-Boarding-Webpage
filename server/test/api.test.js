import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'brickyard-test-'));
process.env.DATA_DIR = tmp;
process.env.NODE_ENV = 'test';
process.env.TZ = 'America/Denver';

const { createApp } = await import('../src/app.js');
const { ensureSetupCode } = await import('../src/routes/auth.js');
const { addDays, today } = await import('../src/lib/util.js');

let server;
let base;
let cookie = '';

async function call(method, url, body, extraHeaders = {}) {
  const headers = { 'x-requested-with': 'brickyard', ...extraHeaders };
  if (cookie) headers.cookie = cookie;
  let payload;
  if (body !== undefined && !(body instanceof Buffer)) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  } else payload = body;
  const res = await fetch(base + url, { method, headers, body: payload, redirect: 'manual' });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

before(async () => {
  ensureSetupCode();
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const T = today();
const D = (n) => addDays(T, n);
const state = {};

test('admin API requires sign-in', async () => {
  const r = await call('GET', '/api/admin/clients');
  assert.equal(r.status, 401);
});

test('first account needs the setup code', async () => {
  let r = await call('GET', '/api/auth/status');
  assert.equal(r.data.setupNeeded, true);
  r = await call('POST', '/api/auth/setup', { setupCode: 'WRONG000', username: 'owner', password: 'password123' });
  assert.equal(r.status, 403);
  const code = fs.readFileSync(path.join(tmp, 'SETUP_CODE.txt'), 'utf8').trim();
  r = await call('POST', '/api/auth/setup', { setupCode: code, username: 'owner', name: 'Owner', password: 'password123' });
  assert.equal(r.status, 201);
  r = await call('GET', '/api/auth/status');
  assert.equal(r.data.user.username, 'owner');
  assert.equal(fs.existsSync(path.join(tmp, 'SETUP_CODE.txt')), false);
});

test('mutations without the CSRF header are refused', async () => {
  const res = await fetch(base + '/api/admin/clients', {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ familyName: 'X' }),
  });
  assert.equal(res.status, 403);
});

test('create client with pets', async () => {
  const r = await call('POST', '/api/admin/clients', {
    familyName: 'Smith', contactName: 'Jane Smith', phone: '(406) 555-0101', email: 'jane@example.com',
    pets: [{ name: 'Max', species: 'dog', breed: 'Labrador Retriever', medications: [{ name: 'Apoquel', dose: '16mg', schedule: 'AM' }] },
           { name: 'Whiskers', species: 'cat' }],
  });
  assert.equal(r.status, 201);
  assert.equal(r.data.pets.length, 2);
  state.client = r.data;
  state.max = r.data.pets.find((p) => p.name === 'Max');
  state.cat = r.data.pets.find((p) => p.name === 'Whiskers');
  assert.equal(state.max.medications[0].dose, '16mg');
});

test('search finds clients by pet name and phone digits', async () => {
  let r = await call('GET', '/api/admin/clients?q=max');
  assert.equal(r.data.length, 1);
  r = await call('GET', '/api/admin/clients?q=5550101');
  assert.equal(r.data.length, 1);
  r = await call('GET', '/api/admin/clients?q=nobody');
  assert.equal(r.data.length, 0);
});

test('booking validation and double-booking protection', async () => {
  let r = await call('POST', '/api/admin/bookings', { clientId: state.client.id, petIds: [state.max.id], startDate: D(5), endDate: D(2) });
  assert.equal(r.status, 400);
  assert.ok(r.data.details.endDate);

  r = await call('POST', '/api/admin/bookings', { clientId: state.client.id, petIds: [state.max.id, state.cat.id], startDate: D(0), endDate: D(3), startTime: '09:00' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  state.booking = r.data;
  assert.equal(r.data.pets.length, 2);

  r = await call('POST', '/api/admin/bookings', { clientId: state.client.id, petIds: [state.max.id], startDate: D(2), endDate: D(6) });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /Max is already booked/);

  // Back-to-back (pick-up day = next drop-off day) is fine.
  r = await call('POST', '/api/admin/bookings', { clientId: state.client.id, petIds: [state.max.id], startDate: D(3), endDate: D(4) });
  assert.equal(r.status, 201);
  await call('DELETE', `/api/admin/bookings/${r.data.id}`);
});

test('capacity warnings can be overridden', async () => {
  await call('PUT', '/api/admin/settings', { capacity_dog: 1 });
  const c = await call('POST', '/api/admin/clients', { familyName: 'Jones', pets: [{ name: 'Rex' }] });
  const rex = c.data.pets[0];
  let r = await call('POST', '/api/admin/bookings', { clientId: c.data.id, petIds: [rex.id], startDate: D(1), endDate: D(2) });
  assert.equal(r.status, 409);
  assert.equal(r.data.details.canForce, true);
  r = await call('POST', '/api/admin/bookings', { clientId: c.data.id, petIds: [rex.id], startDate: D(1), endDate: D(2), force: true });
  assert.equal(r.status, 201);
  assert.equal(r.data.warnings.length, 1);
  state.rexBooking = r.data;

  const pub = await call('GET', `/api/public/availability?from=${D(1)}&to=${D(1)}`);
  assert.equal(pub.data.days[D(1)].status, 'full');
  assert.equal(pub.data.days[D(1)].dog, undefined, 'public API must not leak counts');
  await call('PUT', '/api/admin/settings', { capacity_dog: 20 });
});

test('check-in, care log and check-out', async () => {
  let r = await call('GET', '/api/admin/today');
  assert.ok(r.data.arrivals.some((b) => b.id === state.booking.id));

  r = await call('POST', `/api/admin/bookings/${state.booking.id}/check-in`, { notes: 'Brought blanket' });
  assert.equal(r.data.status, 'checked_in');
  r = await call('POST', `/api/admin/bookings/${state.booking.id}/check-in`, {});
  assert.equal(r.status, 400);

  r = await call('PUT', '/api/admin/care-logs', { bookingId: state.booking.id, petId: state.max.id, breakfast: true });
  assert.equal(r.data.breakfast, true);
  r = await call('PUT', '/api/admin/care-logs', { bookingId: state.booking.id, petId: state.max.id, dinner: true });
  assert.equal(r.data.breakfast, true, 'partial update keeps other fields');
  assert.equal(r.data.dinner, true);

  r = await call('GET', '/api/admin/today');
  assert.ok(r.data.inHouse.some((b) => b.id === state.booking.id));
  assert.ok(r.data.alerts.some((a) => a.petName === 'Max' && a.kind === 'missing'));

  // Early pick-up shortens the stay so the run frees up.
  r = await call('POST', `/api/admin/bookings/${state.booking.id}/check-out`, {});
  assert.equal(r.data.status, 'checked_out');
  assert.equal(r.data.endDate, T);
});

test('public booking request → approve creates client, pets and stay', async () => {
  let r = await call('POST', '/api/public/requests', { name: 'Bob Lee', phone: '406-555-0199', pets: [], startDate: D(10), endDate: D(12) });
  assert.equal(r.status, 400);
  assert.ok(r.data.details.pets);
  assert.ok(r.data.details.agree);

  r = await call('POST', '/api/public/requests', {
    name: 'Bob Lee', phone: '406-555-0199', email: 'bob@example.com', agree: true,
    pets: [{ name: 'Buddy', species: 'dog', breed: 'Beagle' }], startDate: D(10), endDate: D(12), startTime: '08:30',
  });
  assert.equal(r.status, 201);

  r = await call('GET', '/api/admin/requests?status=new');
  assert.equal(r.data.length, 1);
  const reqId = r.data[0].id;

  r = await call('GET', `/api/admin/requests/${reqId}/matches`);
  assert.equal(r.data.length, 0);

  r = await call('POST', `/api/admin/requests/${reqId}/approve`, {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.booking.pets[0].name, 'Buddy');
  assert.equal(r.data.booking.client.familyName, 'Lee');
  assert.equal(r.data.booking.startTime, '08:30');

  r = await call('POST', `/api/admin/requests/${reqId}/approve`, {});
  assert.equal(r.status, 400);
});

test('honeypot silently drops bots', async () => {
  const r = await call('POST', '/api/public/messages', { name: 'Spam', email: 'a@b.co', message: 'hi', website: 'http://spam' });
  assert.equal(r.status, 201);
  const list = await call('GET', '/api/admin/messages');
  assert.equal(list.data.length, 0);
});

test('contact message is stored', async () => {
  const r = await call('POST', '/api/public/messages', { name: 'Ann', email: 'ann@example.com', message: 'Do you take cats?' });
  assert.equal(r.status, 201);
  const list = await call('GET', '/api/admin/messages');
  assert.equal(list.data[0].message, 'Do you take cats?');
});

test('file upload checks real file type', async () => {
  let r = await call('POST', `/api/admin/pets/${state.max.id}/files`, Buffer.from('not an image at all'), { 'content-type': 'image/png', 'x-filename': 'x.png' });
  assert.equal(r.status, 400);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4a00000000049454e44ae426082', 'hex');
  r = await call('POST', `/api/admin/pets/${state.max.id}/files`, png, { 'content-type': 'image/png', 'x-filename': 'max.png' });
  assert.equal(r.status, 201);
  const c = await call('GET', `/api/admin/clients/${state.client.id}`);
  assert.equal(c.data.pets.find((p) => p.id === state.max.id).photoId, r.data.id);
});

test('paper records attach to a client and missing info is listed', async () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4a00000000049454e44ae426082', 'hex');
  let r = await call('POST', `/api/admin/clients/${state.client.id}/files`, png, { 'content-type': 'image/png', 'x-filename': 'card.png' });
  assert.equal(r.status, 201);
  const c = await call('GET', `/api/admin/clients/${state.client.id}`);
  assert.equal(c.data.files.length, 1);
  assert.equal(c.data.files[0].filename, 'card.png');
  assert.ok(c.data.missing.includes('vet'));
  assert.ok(c.data.missing.includes('rabies'));
  r = await call('POST', '/api/admin/clients', { familyName: 'Bare' });
  const list = await call('GET', '/api/admin/clients');
  assert.deepEqual(list.data.find((x) => x.id === r.data.id).missing, ['phone', 'pets', 'vet']);
});

test('client info update from the website is applied to the matching client', async () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4a00000000049454e44ae426082', 'hex');
  const bad = await call('POST', '/api/public/updates', { name: 'Jane Smith', phone: '406-555-0101', pets: [{ name: 'Max' }],
    files: [{ name: 'x.png', data: 'data:image/png;base64,' + Buffer.from('nope nope nope').toString('base64') }] });
  assert.equal(bad.status, 400);
  assert.ok(bad.data.details.files);

  let r = await call('POST', '/api/public/updates', {
    name: 'Jane Smith', phone: '406-555-0101', email: 'jane@example.com', vetName: 'Yellowstone Vet', vetPhone: '406-555-0199',
    pets: [{ name: 'max', species: 'dog', rabiesExpires: '2029-05-01', notes: 'Afraid of thunder' }, { name: 'Pepper', species: 'cat', breed: 'Siamese' }],
    files: [{ name: 'rabies.png', data: 'data:image/png;base64,' + png.toString('base64') }],
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const reqs = await call('GET', '/api/admin/requests?status=new');
  const upd = reqs.data.find((x) => x.id === r.data.id);
  assert.equal(upd.kind, 'update');
  assert.equal(upd.details.vetName, 'Yellowstone Vet');
  assert.equal(upd.files.length, 1);
  const m = await call('GET', `/api/admin/requests/${upd.id}/matches`);
  assert.equal(m.data[0].id, state.client.id);

  r = await call('POST', `/api/admin/requests/${upd.id}/approve`, { clientId: state.client.id });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.summary.petsAdded, ['Pepper']);
  assert.deepEqual(r.data.summary.petsUpdated, ['Max']);
  assert.ok(r.data.summary.client.includes('vetName'));
  const c = await call('GET', `/api/admin/clients/${state.client.id}`);
  assert.equal(c.data.vetName, 'Yellowstone Vet');
  assert.equal(c.data.phone, '406-555-0101');
  const max = c.data.pets.find((p) => p.name === 'Max');
  assert.equal(max.rabiesExpires, '2029-05-01');
  assert.equal(max.medications[0].name, 'Apoquel');
  assert.match(max.notes, /Afraid of thunder/);
  assert.equal(c.data.pets.find((p) => p.name === 'Pepper').breed, 'Siamese');
  assert.equal(c.data.files.length, 2);
  const cal = await call('GET', `/api/admin/calendar?from=${D(0)}&to=${D(30)}`);
  assert.ok(!cal.data.requests.some((x) => x.id === upd.id));
});

test('legacy browser data imports', async () => {
  const r = await call('POST', '/api/admin/import/legacy', {
    clients: [{ id: 'c1', familyName: 'Old Family', contactName: 'Pat', phone: '555', dogs: [
      { id: 'd1', name: 'Rover', animalType: 'Dog', medications: [{ name: 'Rimadyl', dosage: '75mg', frequency: 'Once daily' }], rabiesExpiration: '2030-01-01' },
      { id: 'd2', name: 'Tom', animalType: 'Cat' },
    ] }],
    appointments: [{ id: 'a1', clientId: 'c1', dogId: 'd1', startDate: D(20), endDate: D(22), status: 'scheduled' },
                   { id: 'a2', clientId: 'missing', dogId: 'x', startDate: D(1), endDate: D(2) }],
    careLogs: [{ appointmentId: 'a1', date: D(20), breakfast: true, medications: 'Rimadyl 75mg' }],
    contactSubmissions: [{ name: 'Old', email: 'o@example.com', message: 'hello', date: '2025-01-01T00:00:00Z' }],
  });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.stats, { clients: 1, pets: 2, files: 0, bookings: 1, careLogs: 1, messages: 1, skipped: 1 });
  const list = await call('GET', '/api/admin/clients?q=rover');
  assert.equal(list.data[0].pets.find((p) => p.name === 'Tom').species, 'cat');

  const twice = await call('POST', '/api/admin/import/legacy', { contactSubmissions: [{ name: 'A', message: 'b' }] });
  assert.equal(twice.status, 409);
  assert.equal(twice.data.details.alreadyImported, true);
  const forced = await call('POST', '/api/admin/import/legacy', { contactSubmissions: [{ name: 'A', message: 'b' }], again: true });
  assert.equal(forced.status, 200);
});

test('logout ends the session', async () => {
  await call('POST', '/api/auth/logout', {});
  cookie = '';
  const r = await call('GET', '/api/admin/clients');
  assert.equal(r.status, 401);
});
