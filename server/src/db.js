import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(path.join(config.dataDir, 'uploads'), { recursive: true });

export const db = new Database(config.dbFile);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

/**
 * Schema migrations. Each entry runs once, in order, and is recorded in
 * schema_version. Never edit a migration that has shipped: add a new one.
 */
const migrations = [
  `
  CREATE TABLE users (
    id            TEXT PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name          TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('owner','staff')),
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE clients (
    id                TEXT PRIMARY KEY,
    family_name       TEXT NOT NULL,
    contact_name      TEXT NOT NULL DEFAULT '',
    phone             TEXT NOT NULL DEFAULT '',
    email             TEXT NOT NULL DEFAULT '',
    address           TEXT NOT NULL DEFAULT '',
    emergency_contact TEXT NOT NULL DEFAULT '',
    emergency_phone   TEXT NOT NULL DEFAULT '',
    vet_name          TEXT NOT NULL DEFAULT '',
    vet_phone         TEXT NOT NULL DEFAULT '',
    notes             TEXT NOT NULL DEFAULT '',
    created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX idx_clients_family ON clients(family_name COLLATE NOCASE);

  CREATE TABLE pets (
    id                TEXT PRIMARY KEY,
    client_id         TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    name              TEXT NOT NULL,
    species           TEXT NOT NULL DEFAULT 'dog' CHECK (species IN ('dog','cat','other')),
    breed             TEXT NOT NULL DEFAULT '',
    age               TEXT NOT NULL DEFAULT '',
    weight            TEXT NOT NULL DEFAULT '',
    sex               TEXT NOT NULL DEFAULT '',
    color             TEXT NOT NULL DEFAULT '',
    food              TEXT NOT NULL DEFAULT '',
    medications       TEXT NOT NULL DEFAULT '[]',
    vaccinations      TEXT NOT NULL DEFAULT '',
    rabies_expires    TEXT,
    notes             TEXT NOT NULL DEFAULT '',
    photo_id          TEXT,
    active            INTEGER NOT NULL DEFAULT 1,
    created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX idx_pets_client ON pets(client_id);

  CREATE TABLE files (
    id          TEXT PRIMARY KEY,
    pet_id      TEXT REFERENCES pets(id) ON DELETE CASCADE,
    filename    TEXT NOT NULL,
    mime        TEXT NOT NULL,
    size        INTEGER NOT NULL,
    uploaded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX idx_files_pet ON files(pet_id);

  CREATE TABLE bookings (
    id             TEXT PRIMARY KEY,
    client_id      TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    status         TEXT NOT NULL DEFAULT 'confirmed'
                   CHECK (status IN ('confirmed','checked_in','checked_out','cancelled','no_show')),
    start_date     TEXT NOT NULL,
    start_time     TEXT NOT NULL DEFAULT '',
    end_date       TEXT NOT NULL,
    end_time       TEXT NOT NULL DEFAULT '',
    notes          TEXT NOT NULL DEFAULT '',
    source         TEXT NOT NULL DEFAULT 'staff',
    checked_in_at  TEXT,
    checked_out_at TEXT,
    checkin_notes  TEXT NOT NULL DEFAULT '',
    checkout_notes TEXT NOT NULL DEFAULT '',
    created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    CHECK (end_date >= start_date)
  );
  CREATE INDEX idx_bookings_dates ON bookings(start_date, end_date);
  CREATE INDEX idx_bookings_client ON bookings(client_id);

  CREATE TABLE booking_pets (
    booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    pet_id     TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
    PRIMARY KEY (booking_id, pet_id)
  );
  CREATE INDEX idx_booking_pets_pet ON booking_pets(pet_id);

  CREATE TABLE requests (
    id           TEXT PRIMARY KEY,
    status       TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','approved','declined')),
    name         TEXT NOT NULL,
    phone        TEXT NOT NULL DEFAULT '',
    email        TEXT NOT NULL DEFAULT '',
    is_returning INTEGER NOT NULL DEFAULT 0,
    pets         TEXT NOT NULL DEFAULT '[]',
    start_date   TEXT NOT NULL,
    start_time   TEXT NOT NULL DEFAULT '',
    end_date     TEXT NOT NULL,
    end_time     TEXT NOT NULL DEFAULT '',
    notes        TEXT NOT NULL DEFAULT '',
    booking_id   TEXT REFERENCES bookings(id) ON DELETE SET NULL,
    staff_notes  TEXT NOT NULL DEFAULT '',
    created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    handled_at   TEXT
  );
  CREATE INDEX idx_requests_status ON requests(status, created_at);

  CREATE TABLE care_logs (
    id          TEXT PRIMARY KEY,
    booking_id  TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    pet_id      TEXT NOT NULL REFERENCES pets(id) ON DELETE CASCADE,
    date        TEXT NOT NULL,
    breakfast   INTEGER NOT NULL DEFAULT 0,
    dinner      INTEGER NOT NULL DEFAULT 0,
    meds_given  INTEGER NOT NULL DEFAULT 0,
    walks       TEXT NOT NULL DEFAULT '',
    behavior    TEXT NOT NULL DEFAULT '',
    notes       TEXT NOT NULL DEFAULT '',
    updated_by  TEXT NOT NULL DEFAULT '',
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE (booking_id, pet_id, date)
  );

  CREATE TABLE messages (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    email      TEXT NOT NULL DEFAULT '',
    phone      TEXT NOT NULL DEFAULT '',
    message    TEXT NOT NULL,
    status     TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','read','archived')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE activity (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    user_name TEXT NOT NULL DEFAULT '',
    action    TEXT NOT NULL,
    entity    TEXT NOT NULL DEFAULT '',
    entity_id TEXT NOT NULL DEFAULT '',
    detail    TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX idx_activity_at ON activity(at);

  CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE closures (
    date   TEXT PRIMARY KEY,
    label  TEXT NOT NULL DEFAULT '',
    kind   TEXT NOT NULL DEFAULT 'closed' CHECK (kind IN ('closed','sunday_hours'))
  );

  CREATE TABLE catalog (
    kind TEXT NOT NULL CHECK (kind IN ('breed','food','medication')),
    name TEXT NOT NULL COLLATE NOCASE,
    PRIMARY KEY (kind, name)
  );
  `,
  // 2: client-level files (photos of paper records), files sent with a request,
  //    and "update my info" requests from returning clients.
  `
  ALTER TABLE files ADD COLUMN client_id TEXT REFERENCES clients(id) ON DELETE CASCADE;
  ALTER TABLE files ADD COLUMN request_id TEXT REFERENCES requests(id) ON DELETE CASCADE;
  CREATE INDEX idx_files_client ON files(client_id);
  CREATE INDEX idx_files_request ON files(request_id);
  ALTER TABLE requests ADD COLUMN kind TEXT NOT NULL DEFAULT 'booking';
  ALTER TABLE requests ADD COLUMN details TEXT NOT NULL DEFAULT '{}';
  `,
];

db.exec(`CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)`);
const current = db.prepare('SELECT version FROM schema_version').get()?.version ?? 0;
if (current === 0) db.prepare('INSERT INTO schema_version (version) VALUES (0)').run();
for (let v = current; v < migrations.length; v++) {
  db.transaction(() => {
    db.exec(migrations[v]);
    db.prepare('UPDATE schema_version SET version = ?').run(v + 1);
  })();
}

/* ---------- defaults ---------- */

const DEFAULT_SETTINGS = {
  business_name: 'Brickyard Boarding Kennel',
  phone: '',
  email: '',
  address: 'Billings, MT (Lockwood)',
  facebook_url: '',
  capacity_dog: '20',
  capacity_cat: '6',
  notify_email: '',
  announcement: '',
  booking_enabled: '1',
};
const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insertSetting.run(k, v);

if (!db.prepare('SELECT 1 FROM catalog LIMIT 1').get()) {
  const add = db.prepare('INSERT OR IGNORE INTO catalog (kind, name) VALUES (?, ?)');
  const seed = {
    breed: ['Australian Cattle Dog', 'Australian Shepherd', 'Basset Hound', 'Beagle', 'Bernese Mountain Dog', 'Bichon Frise', 'Border Collie', 'Boston Terrier', 'Boxer', 'Bulldog', 'Cavalier King Charles Spaniel', 'Chihuahua', 'Cocker Spaniel', 'Dachshund', 'Doberman Pinscher', 'French Bulldog', 'German Shepherd', 'German Shorthaired Pointer', 'Golden Retriever', 'Goldendoodle', 'Great Dane', 'Havanese', 'Labradoodle', 'Labrador Retriever', 'Maltese', 'Mastiff', 'Miniature Schnauzer', 'Mixed Breed', 'Pomeranian', 'Poodle', 'Pug', 'Rottweiler', 'Shetland Sheepdog', 'Shih Tzu', 'Siberian Husky', 'Yorkshire Terrier', 'Domestic Shorthair', 'Domestic Longhair', 'Maine Coon', 'Siamese'],
    food: ["Acana", 'Blue Buffalo', 'Diamond Naturals', 'Eukanuba', 'Fromm', "Hill's Science Diet", 'Iams', 'Merrick', 'Nutro', 'Orijen', 'Pedigree', 'Purina One', 'Purina Pro Plan', 'Royal Canin', 'Taste of the Wild', 'Victor', 'Wellness', 'Home-cooked', 'Raw diet', 'Prescription diet'],
    medication: ['Apoquel', 'Carprofen (Rimadyl)', 'Cephalexin', 'Cytopoint', 'Fluoxetine (Prozac)', 'Gabapentin', 'Heartgard Plus', 'Metronidazole', 'NexGard', 'Prednisone', 'Simparica', 'Thyroid (Levothyroxine)', 'Trazodone', 'Tramadol'],
  };
  db.transaction(() => {
    for (const [kind, names] of Object.entries(seed)) for (const n of names) add.run(kind, n);
  })();
}

/* ---------- helpers ---------- */

export const newId = () => crypto.randomUUID();
export const nowIso = () => new Date().toISOString();

export function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export function logActivity(user, action, entity = '', entityId = '', detail = '') {
  db.prepare('INSERT INTO activity (user_name, action, entity, entity_id, detail) VALUES (?, ?, ?, ?, ?)')
    .run(user?.name || user?.username || 'system', action, entity, entityId || '', detail || '');
}
