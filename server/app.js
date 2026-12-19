import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bootstrapOwnerAccount, openDatabase, seedInitialCatalog } from './db.js';
import { createStorageService } from './storage.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createPublicRouter } from './routes/publicRoutes.js';
import { createAdminRouter } from './routes/adminRoutes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

export function createApp({
  dbPath = path.resolve(PROJECT_ROOT, process.env.DB_PATH || 'server/data/fresh_veg_mart.sqlite'),
  uploadsDir = path.resolve(PROJECT_ROOT, 'server/uploads'),
  bootstrapFilePath = path.resolve(PROJECT_ROOT, 'server/.owner-bootstrap.txt'),
  initialOwnerPassword,
  serveDist = true
} = {}) {
  const db = openDatabase(dbPath);
  const bootstrapInfo = bootstrapOwnerAccount(db, {
    bootstrapFilePath,
    initialPasswordOverride: initialOwnerPassword
  });
  seedInitialCatalog(db);

  const storageService = createStorageService({ uploadsDir });
  const app = express();

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });

  app.use(express.json({ limit: '2mb' }));

  // Serve uploaded images safely with browser caching for faster loads
  app.use(
    '/media',
    express.static(uploadsDir, {
      dotfiles: 'deny',
      index: false,
      maxAge: '7d',
      etag: true
    })
  );

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'fresh-veg-mart' });
  });

  app.use('/api/public', createPublicRouter(db));
  app.use('/api/auth', createAuthRouter(db));
  app.use('/api/admin', createAdminRouter(db, storageService));

  // Serve built React app if present
  const distDir = path.resolve(PROJECT_ROOT, 'dist');
  if (serveDist && fs.existsSync(path.join(distDir, 'index.html'))) {
    app.use('/assets', express.static(path.join(distDir, 'assets'), { maxAge: '30d', immutable: true }));
    app.use(express.static(distDir, { maxAge: '1h' }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (req.path.startsWith('/api/') || req.path.startsWith('/media/')) return next();
      return res.sendFile('index.html', { root: distDir });
    });
  }

  // Error handler
  app.use((err, _req, res, _next) => {
    res.status(err.statusCode || 500).json({ error: err.message || 'Internal server error' });
  });

  return { app, db, storageService, bootstrapInfo };
}
