import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..');

// Minimal .env loader (no dependency): KEY=value lines, # comments.
const envFile = path.join(serverRoot, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}

const env = process.env;

export const config = {
  port: Number(env.PORT || 3000),
  host: env.HOST || '0.0.0.0',
  production: env.NODE_ENV === 'production',
  dataDir: path.resolve(serverRoot, env.DATA_DIR || 'data'),
  get dbFile() {
    return env.DB_FILE ? path.resolve(env.DB_FILE) : path.join(this.dataDir, 'brickyard.db');
  },
  publicDir: path.resolve(serverRoot, env.PUBLIC_DIR || '../public'),
  // Set when the site sits behind nginx/a proxy so rate limiting sees real IPs.
  trustProxy: env.TRUST_PROXY ?? 'loopback',
  // Turn on once the site is served over https (cookies then require https).
  secureCookies: env.SECURE_COOKIES === 'true',
  sessionDays: Number(env.SESSION_DAYS || 14),
  // Optional: password-protect the public site while it is being built.
  previewPassword: env.SITE_PREVIEW_PASSWORD || '',
  // Optional bootstrap of the first owner account.
  adminUsername: env.ADMIN_USERNAME || '',
  adminPassword: env.ADMIN_PASSWORD || '',
  smtp: {
    host: env.SMTP_HOST || '',
    port: Number(env.SMTP_PORT || 587),
    secure: env.SMTP_SECURE === 'true',
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.SMTP_FROM || env.SMTP_USER || '',
  },
  timezone: env.TZ || 'America/Denver',
};
