#!/usr/bin/env node
// Safe online backup of the SQLite database (works while the site is running).
//   npm run backup                 -> <data>/backups/brickyard-YYYY-MM-DD-HHMM.db
//   npm run backup -- /path/to.db  -> custom destination
// Keeps the newest 30 automatic backups.
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../src/db.js';
import { config } from '../src/config.js';

const dir = path.join(config.dataDir, 'backups');
const stamp = new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', '');
const dest = process.argv[2] ? path.resolve(process.argv[2]) : path.join(dir, `brickyard-${stamp}.db`);
fs.mkdirSync(path.dirname(dest), { recursive: true });

await db.backup(dest);
console.log(`Backup written: ${dest}`);

if (!process.argv[2]) {
  const old = fs.readdirSync(dir).filter((f) => /^brickyard-.*\.db$/.test(f)).sort().reverse().slice(30);
  for (const f of old) fs.rmSync(path.join(dir, f));
  if (old.length) console.log(`Removed ${old.length} old backup(s).`);
}
db.close();
