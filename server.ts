import express from 'express';
import fs from 'fs';
import path from 'path';
import { initDb } from './server/db.ts';
import { seedIfEmpty } from './server/seed.ts';
import { createApiRouter } from './server/routes.ts';

async function startServer() {
  // Initialize SQLite database (native node:sqlite on Node 22+, sql.js fallback on Windows 7/Node 13)
  await initDb();
  seedIfEmpty();

  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.use('/api', createApiRouter());
  app.get('/healthz', (_req, res) => res.json({ ok: true }));

  const appRoot = path.resolve(process.env.ALDAWA_APP_ROOT || process.cwd());
  const primaryDist = path.resolve(appRoot, 'dist');
  const win7Public = path.resolve(appRoot, 'win7-dist', 'public');
  const distDir = fs.existsSync(primaryDist) ? primaryDist : win7Public;
  const hasVite = fs.existsSync(path.resolve(appRoot, 'node_modules', 'vite'));
  const isProd = (process.env.NODE_ENV === 'production' || !hasVite) && fs.existsSync(distDir);

  if (!isProd && hasVite) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  const httpServer = app.listen(PORT, '127.0.0.1', () => {
    console.log(`Al-Dawa Medicos POS & ERP server listening on port ${PORT}`);
  });
  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    console.error(`Local service could not listen on 127.0.0.1:${PORT}:`, err);
    process.exit(1);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
