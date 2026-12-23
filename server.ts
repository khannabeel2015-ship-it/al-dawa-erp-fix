import express from 'express';
import fs from 'fs';
import path from 'path';
import { createDailyBackupIfNeeded, getDatabaseHealth, initDb } from './server/db.ts';
import { seedIfEmpty } from './server/seed.ts';
import { createApiRouter } from './server/routes.ts';

function acquireDesktopServiceLock(): void {
  const dataDir = process.env.ALDAWA_DATA_DIR;
  if (!dataDir) return; // Development server: no desktop process lock needed.

  fs.mkdirSync(dataDir, { recursive: true });
  const lockPath = path.join(dataDir, '.desktop-service.lock');
  const tryAcquire = (): boolean => {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      try {
        fs.writeFileSync(fd, String(process.pid), 'utf8');
      } finally {
        fs.closeSync(fd);
      }
      process.on('exit', () => {
        try {
          if (fs.readFileSync(lockPath, 'utf8').trim() === String(process.pid)) {
            fs.unlinkSync(lockPath);
          }
        } catch {
          // A forced shutdown may already have removed or replaced the lock.
        }
      });
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      let ownerPid = 0;
      try {
        ownerPid = Number(fs.readFileSync(lockPath, 'utf8').trim());
      } catch {
        ownerPid = 0;
      }
      if (Number.isInteger(ownerPid) && ownerPid > 0) {
        try {
          process.kill(ownerPid, 0);
          return false; // A previous service process is still alive.
        } catch (processError) {
          if ((processError as NodeJS.ErrnoException).code !== 'ESRCH') return false;
        }
      }
      try { fs.unlinkSync(lockPath); } catch { return false; }
      return tryAcquire();
    }
  };

  if (!tryAcquire()) {
    console.log('Another Al-Dawa local service already owns the database lock; this duplicate service will exit.');
    process.exit(0);
  }
}

async function startServer() {
  // Acquire before opening SQLite so two desktop launches cannot write the same database.
  acquireDesktopServiceLock();
  // Initialize SQLite database (native node:sqlite on Node 22+, sql.js fallback on Windows 7).
  await initDb();
  seedIfEmpty();

  const checkDailyBackup = () => {
    try {
      const result = createDailyBackupIfNeeded();
      if (result.created) console.log(`Automatic daily database backup created: ${result.backupName}`);
    } catch (error) {
      console.error('Automatic daily database backup failed:', error);
    }
  };
  checkDailyBackup();
  const dailyBackupTimer = setInterval(checkDailyBackup, 60 * 1000);
  dailyBackupTimer.unref();

  const app = express();
  // Allow bounded base64 uploads for restoring SQLite backups selected from removable drives.
  app.use(express.json({ limit: '40mb' }));

  app.use('/api', createApiRouter());
  app.get('/healthz', (_req, res) => {
    try {
      const health = getDatabaseHealth();
      res.status(health.ok ? 200 : 503).json(health);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('Database health check failed:', message);
      res.status(503).json({ ok: false, error: message });
    }
  });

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
