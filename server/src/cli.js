#!/usr/bin/env node
// Manage admin accounts from the server's command line.
//   npm run user -- add <username> [owner|staff]
//   npm run user -- reset <username>
//   npm run user -- list
import readline from 'node:readline';
import { db } from './db.js';
import { createUser, endAllSessionsForUser, hashPassword, validatePassword } from './auth.js';

const [cmd, username, role] = process.argv.slice(2);

function ask(q) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(q, (a) => { rl.close(); resolve(a); }));
}

try {
  if (cmd === 'list') {
    for (const u of db.prepare('SELECT username, name, role, created_at FROM users ORDER BY created_at').all()) {
      console.log(`${u.username.padEnd(20)} ${u.role.padEnd(6)} ${u.name}`);
    }
  } else if (cmd === 'add' && username) {
    const pw = process.env.NEW_PASSWORD || await ask(`Password for ${username}: `);
    await createUser({ username, name: username, password: pw, role: role === 'staff' ? 'staff' : 'owner' });
    console.log(`Created ${role === 'staff' ? 'staff' : 'owner'} account "${username}".`);
  } else if (cmd === 'reset' && username) {
    const u = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (!u) throw new Error(`No account named "${username}".`);
    const pw = process.env.NEW_PASSWORD || await ask(`New password for ${username}: `);
    validatePassword(pw);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(pw), u.id);
    endAllSessionsForUser(u.id);
    console.log(`Password reset for "${username}". They have been signed out everywhere.`);
  } else {
    console.log('Usage:\n  npm run user -- add <username> [owner|staff]\n  npm run user -- reset <username>\n  npm run user -- list');
    process.exitCode = 1;
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
