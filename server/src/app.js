import express from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { config } from './config.js';
import { cookies, loadUser, previewGate, previewLogin, requireUser } from './auth.js';
import { HttpError } from './lib/util.js';
import publicRoutes from './routes/public.js';
import authRoutes from './routes/auth.js';
import clientRoutes from './routes/clients.js';
import bookingRoutes from './routes/bookings.js';
import inboxRoutes from './routes/inbox.js';
import settingsRoutes from './routes/settings.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", 'https://fonts.googleapis.com'],
        // Inline style *attributes* only (sizes, bar widths); no inline <style> or scripts.
        'style-src-attr': ["'unsafe-inline'"],
        'font-src': ["'self'", 'https://fonts.gstatic.com'],
        'img-src': ["'self'", 'data:', 'blob:'],
        'connect-src': ["'self'"],
        'frame-src': ['https://www.google.com'],
        'form-action': ["'self'"],
        'upgrade-insecure-requests': config.secureCookies ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
    hsts: config.secureCookies,
  }));

  app.use(cookies);
  const json = express.json({ limit: '1mb' });
  // These routes parse their own (larger) bodies.
  const bigBody = new Set(['/api/admin/import/legacy', '/api/public/updates']);
  app.use((req, res, next) => (bigBody.has(req.path) ? next() : json(req, res, next)));
  app.use(express.urlencoded({ extended: false, limit: '10kb' }));
  app.use(loadUser);

  app.get('/api/health', (_req, res) => res.json({ ok: true, time: new Date().toISOString() }));
  app.use('/api/public', publicRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/admin', requireUser, clientRoutes, bookingRoutes, inboxRoutes, settingsRoutes);
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));

  // Optional "coming soon" gate for the public website.
  app.post('/preview-login', previewLogin);
  app.use(previewGate);

  // Old URLs from the previous site.
  app.get(['/home.html', '/index.html'], (_req, res) => res.redirect(301, '/'));
  app.get('/hours.html', (_req, res) => res.redirect(301, '/#hours'));
  app.get('/admin.html', (_req, res) => res.redirect(301, '/admin/'));

  const staticOpts = {
    extensions: ['html'],
    setHeaders(res, file) {
      if (/\.(jpg|png|webp|svg|woff2?)$/.test(file)) res.setHeader('Cache-Control', 'public, max-age=604800');
      else res.setHeader('Cache-Control', 'no-cache');
    },
  };
  app.use(express.static(config.publicDir, staticOpts));
  app.get(/^\/admin(\/.*)?$/, (_req, res) => res.sendFile(path.join(config.publicDir, 'admin', 'index.html')));

  app.use((req, res) => {
    res.status(404).sendFile(path.join(config.publicDir, '404.html'), (err) => {
      if (err) res.type('text').send('Not found');
    });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500) console.error(err);
    const body = { error: status >= 500 ? 'Something went wrong on our end. Please try again.' : err.message };
    if (err.details) body.details = err.details;
    if (err.type === 'entity.too.large') body.error = 'That upload is too large.';
    res.status(status).json(body);
  });

  return app;
}
