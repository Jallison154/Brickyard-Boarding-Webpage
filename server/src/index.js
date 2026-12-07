import { config } from './config.js';
import { createApp } from './app.js';
import { createUser, pruneSessions, userCount } from './auth.js';
import { ensureSetupCode } from './routes/auth.js';
import { db } from './db.js';

if (userCount() === 0 && config.adminUsername && config.adminPassword) {
  await createUser({ username: config.adminUsername, name: config.adminUsername, password: config.adminPassword, role: 'owner' });
  console.log(`Created owner account "${config.adminUsername}" from ADMIN_USERNAME/ADMIN_PASSWORD.`);
}
ensureSetupCode();
pruneSessions();
setInterval(pruneSessions, 6 * 3600_000).unref();

const server = createApp().listen(config.port, config.host, () => {
  console.log(`Brickyard Boarding running at http://localhost:${config.port}  (data: ${config.dataDir})`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
