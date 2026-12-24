import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import initSqlJs from 'sql.js';
import type { Database as SqlJsDatabase, SqlJsStatic } from 'sql.js';
import { getBusinessDate } from './business-date.ts';

const DATA_DIR = path.resolve(process.env.ALDAWA_DATA_DIR || path.join(process.cwd(), 'data'));
const BACKUP_DIR = path.resolve(process.env.ALDAWA_BACKUP_DIR || path.join(process.cwd(), 'backups'));
export const DB_PATH = path.join(DATA_DIR, 'al_dawa_medicos.db');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

export interface DbRunResult {
  lastInsertRowid: number | bigint;
  changes: number | bigint;
}

export interface DbStatement {
  run(...params: unknown[]): DbRunResult;
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

export interface DbLike {
  exec(sql: string): void;
  prepare(sql: string): DbStatement;
  close(): void;
}

type NodeSqliteModule = {
  DatabaseSync: new (dbPath: string) => DbLike;
};

let dbInstance: DbLike | null = null;
let activeDriver: 'node:sqlite' | 'sql.js' | null = null;
let cachedSqlJs: SqlJsStatic | null = null;

let lastSuccessfulPersistAt: string | null = null;
let lastPersistError: string | null = null;

function getRuntimeRequire(): NodeRequire | null {
  if (typeof require === 'function') {
    return require;
  }
  try {
    return createRequire(import.meta.url);
  } catch {
    return null;
  }
}

function tryLoadNodeSqlite(): NodeSqliteModule | null {
  if (process.env.ALDAWA_SQLITE_DRIVER === 'sqljs') {
    return null;
  }
  try {
    const req = getRuntimeRequire();
    if (!req) return null;
    const modName = 'node:' + 'sqlite';
    return req(modName) as NodeSqliteModule;
  } catch {
    return null;
  }
}

function sanitizeParams(params: unknown[]): Array<string | number | Uint8Array | null> {
  return params.map((p) => {
    if (p === undefined || p === null) return null;
    if (typeof p === 'bigint') return Number(p);
    if (typeof p === 'boolean') return p ? 1 : 0;
    if (typeof p === 'number' || typeof p === 'string' || p instanceof Uint8Array) return p;
    return String(p);
  });
}

/**
 * Windows does not reliably allow rename(temp, existingDatabase) to replace an
 * existing file. Keep a recoverable previous copy while swapping the database.
 * This also recovers safely if Windows shuts down between the two renames.
 */
export function recoverDatabaseFile(filePath: string, SQL: SqlJsStatic): void {
  const previousPath = `${filePath}.previous`;
  const tempPath = `${filePath}.tmp`;

  const isValidDatabase = (candidatePath: string, fullCheck = true): boolean => {
    if (!fs.existsSync(candidatePath)) return false;
    let candidate: SqlJsDatabase | null = null;
    try {
      candidate = new SQL.Database(new Uint8Array(fs.readFileSync(candidatePath)));
      // quick_check is sufficient for the normal startup path. Run the more
      // expensive full integrity_check only when validating a recovery copy.
      const result = candidate.exec(fullCheck ? 'PRAGMA integrity_check;' : 'PRAGMA quick_check(1);');
      const message = result[0]?.values?.[0]?.[0];
      return String(message || '').toLowerCase() === 'ok';
    } catch {
      return false;
    } finally {
      try { candidate?.close(); } catch { /* ignore close failure during recovery */ }
    }
  };

  const mainExists = fs.existsSync(filePath);
  const previousExists = fs.existsSync(previousPath);
  const mainValid = mainExists && isValidDatabase(filePath, false);
  // Do not load and fully scan the previous snapshot on every normal launch.
  // It is checked thoroughly only if the active database fails quick_check.
  const previousValid = !mainValid && previousExists && isValidDatabase(previousPath, true);

  if (mainValid) {
    // The main database is sound; a leftover .previous file is only stale recovery data.
    if (previousExists) {
      try { fs.unlinkSync(previousPath); } catch (error) {
        console.warn('The active database is valid, but its stale recovery snapshot could not be removed:', error);
      }
    }
  } else if (previousValid) {
    // Never discard the last known-good snapshot when the main file is corrupt.
    if (mainExists) {
      const corruptPath = `${filePath}.corrupt-${Date.now()}`;
      fs.renameSync(filePath, corruptPath);
      console.error(`Database integrity check failed; preserved damaged file at ${corruptPath}`);
    }
    fs.renameSync(previousPath, filePath);
    console.error('Recovered the pharmacy database from its last known-good .previous snapshot.');
  } else if (mainExists || previousExists) {
    // Preserve both candidates and stop. Creating a fresh empty database here
    // could make existing pharmacy records appear to have vanished.
    throw new Error(
      'The pharmacy database failed its integrity check and no valid recovery snapshot was found. Existing database files have been preserved; do not delete or reset them.'
    );
  } else if (fs.existsSync(tempPath)) {
    // On a brand-new database, Windows may shut down after the first complete
    // snapshot was flushed but before it could be renamed into place. If this
    // is the only candidate, recover it only after a full integrity check.
    if (!isValidDatabase(tempPath)) {
      const damagedTempPath = `${filePath}.tmp-corrupt-${Date.now()}`;
      fs.renameSync(tempPath, damagedTempPath);
      throw new Error(
        `The initial pharmacy database snapshot is damaged and was preserved at ${damagedTempPath}. Startup stopped to avoid silently creating an empty database.`
      );
    }
    fs.renameSync(tempPath, filePath);
    console.error('Recovered the initial pharmacy database from a complete temporary snapshot.');
  }

  // A .tmp snapshot beside an already valid main/previous database is stale
  // and can be discarded after the committed database has been selected.
  if (fs.existsSync(tempPath)) {
    try { fs.unlinkSync(tempPath); } catch (error) {
      console.warn('A stale temporary database snapshot could not be removed:', error);
    }
  }
}

export function installDatabaseSnapshot(sourcePath: string, destinationPath: string): void {
  const tempPath = `${destinationPath}.tmp`;
  fs.copyFileSync(sourcePath, tempPath);
  const fd = fs.openSync(tempPath, 'r+');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  replaceDatabaseFile(tempPath, destinationPath);
}

export function replaceDatabaseFile(tempPath: string, filePath: string): void {
  try {
    fs.renameSync(tempPath, filePath);
    return;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (!fs.existsSync(filePath) || !['EPERM', 'EEXIST', 'ENOTEMPTY'].includes(String(code))) {
      throw error;
    }
  }

  const previousPath = `${filePath}.previous`;
  if (fs.existsSync(previousPath)) fs.unlinkSync(previousPath);
  fs.renameSync(filePath, previousPath);

  try {
    fs.renameSync(tempPath, filePath);
  } catch (error) {
    // Restore the last known-good database if the new file could not be installed.
    if (!fs.existsSync(filePath) && fs.existsSync(previousPath)) {
      fs.renameSync(previousPath, filePath);
    }
    throw error;
  }

  // The new main file is installed. A stale previous snapshot is safe to leave;
  // startup validates the main file before removing it.
  if (fs.existsSync(previousPath)) {
    try { fs.unlinkSync(previousPath); } catch { /* recoverDatabaseFile cleans it on next launch */ }
  }
}

export class SqlJsDbAdapter implements DbLike {
  private raw: SqlJsDatabase;
  private SQL: SqlJsStatic;
  private filePath: string | null;
  private txDepth = 0;
  private closed = false;
  // Reuse the exact committed snapshot for the immediate post-sale backup.
  // This avoids exporting the entire sql.js database a second time on each bill.
  private lastPersistedBytes: Buffer | null = null;

  constructor(SQL: SqlJsStatic, filePath: string | null, initialBytes?: Uint8Array) {
    this.SQL = SQL;
    this.filePath = filePath;
    if (filePath) recoverDatabaseFile(filePath, SQL);
    if (initialBytes) {
      this.raw = new SQL.Database(initialBytes);
    } else if (filePath && fs.existsSync(filePath)) {
      const bytes = fs.readFileSync(filePath);
      this.lastPersistedBytes = Buffer.from(bytes);
      this.raw = new SQL.Database(new Uint8Array(bytes));
    } else {
      this.raw = new SQL.Database();
    }
    this.raw.exec('PRAGMA foreign_keys = ON;');
  }

  persist(): void {
    if (this.closed || !this.filePath) return;
    const tmpPath = `${this.filePath}.tmp`;
    try {
      const bytes = Buffer.from(this.raw.export());
      fs.writeFileSync(tmpPath, bytes);
      // Flush the completed snapshot before replacing the last known-good DB.
      // This reduces the chance that a power loss leaves a renamed but unwritten file.
      const fd = fs.openSync(tmpPath, 'r+');
      try {
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      replaceDatabaseFile(tmpPath, this.filePath);
      this.lastPersistedBytes = bytes;
      lastSuccessfulPersistAt = new Date().toISOString();
      lastPersistError = null;
    } catch (error) {
      lastPersistError = error instanceof Error ? error.message : String(error);
      console.error(`SQLite snapshot persistence failed for ${this.filePath}: ${lastPersistError}`);
      // sql.js COMMIT changes memory before its snapshot reaches disk. Restore
      // the last committed bytes so a failed request cannot remain committed in RAM.
      try {
        const rollbackBytes = this.lastPersistedBytes ||
          (this.filePath && fs.existsSync(this.filePath) ? Buffer.from(fs.readFileSync(this.filePath)) : null) ||
          (this.filePath && fs.existsSync(`${this.filePath}.previous`) ? Buffer.from(fs.readFileSync(`${this.filePath}.previous`)) : null);
        this.raw.close();
        this.raw = rollbackBytes
          ? new this.SQL.Database(new Uint8Array(rollbackBytes))
          : new this.SQL.Database();
        this.raw.exec('PRAGMA foreign_keys = ON;');
        this.txDepth = 0;
      } catch (restoreError) {
        this.closed = true;
        console.error('Could not restore the last committed in-memory database snapshot:', restoreError);
        throw new Error(`Database persistence failed and in-memory recovery also failed. Stop using the ERP and restart it. Original error: ${lastPersistError}`);
      }
      throw error;
    }
  }

  exportBytes(): Buffer {
    // The buffer is immutable from callers' perspective; writeFileSync and
    // sql.js Database constructors only read it. Fall back before first commit.
    return this.lastPersistedBytes || Buffer.from(this.raw.export());
  }

  exec(sql: string): void {
    const upper = sql.trim().toUpperCase();
    if (upper.startsWith('BEGIN')) {
      this.txDepth += 1;
      this.raw.exec(sql);
      return;
    }
    if (upper.startsWith('COMMIT')) {
      this.raw.exec(sql);
      this.txDepth = Math.max(0, this.txDepth - 1);
      if (this.txDepth === 0) {
        this.persist();
      }
      return;
    }
    if (upper.startsWith('ROLLBACK')) {
      try {
        this.raw.exec(sql);
      } finally {
        this.txDepth = Math.max(0, this.txDepth - 1);
      }
      return;
    }
    this.raw.exec(sql);
    if (
      this.txDepth === 0 &&
      /\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|REPLACE)\b/i.test(upper)
    ) {
      this.persist();
    }
  }

  prepare(sql: string): DbStatement {
    const self = this;
    return {
      run(...params: unknown[]): DbRunResult {
        const stmt = self.raw.prepare(sql);
        try {
          const clean = sanitizeParams(params);
          if (clean.length > 0) stmt.bind(clean);
          stmt.step();
        } finally {
          stmt.free();
        }
        const changes = self.raw.getRowsModified();
        const rowidRes = self.raw.exec('SELECT last_insert_rowid()');
        const lastInsertRowid = Number(rowidRes[0]?.values?.[0]?.[0] ?? 0);
        if (self.txDepth === 0) {
          self.persist();
        }
        return { lastInsertRowid, changes };
      },
      get(...params: unknown[]): unknown {
        const stmt = self.raw.prepare(sql);
        try {
          const clean = sanitizeParams(params);
          if (clean.length > 0) stmt.bind(clean);
          return stmt.step() ? stmt.getAsObject() : undefined;
        } finally {
          stmt.free();
        }
      },
      all(...params: unknown[]): unknown[] {
        const stmt = self.raw.prepare(sql);
        try {
          const clean = sanitizeParams(params);
          if (clean.length > 0) stmt.bind(clean);
          const rows: unknown[] = [];
          while (stmt.step()) {
            rows.push(stmt.getAsObject());
          }
          return rows;
        } finally {
          stmt.free();
        }
      },
    };
  }

  close(): void {
    if (this.closed) return;
    if (this.filePath) {
      this.persist();
    }
    this.raw.close();
    this.closed = true;
  }
}

async function getSqlJs(): Promise<SqlJsStatic> {
  if (cachedSqlJs) return cachedSqlJs;
  const wasmCandidates = [
    // Prefer the WASM shipped beside the currently installed sql.js JS loader.
    // A stale copied win7-dist WASM can otherwise mismatch sql-wasm.js in CI.
    path.resolve(process.cwd(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'),
    path.resolve(process.cwd(), 'win7-dist', 'sql-wasm.wasm'),
    typeof __dirname === 'string' ? path.join(__dirname, 'sql-wasm.wasm') : '',
  ].filter(Boolean);

  const wasmPath = wasmCandidates.find((p) => fs.existsSync(p));
  cachedSqlJs = await initSqlJs(
    wasmPath
      ? {
          // Supplying the exact WASM bytes avoids browser-style asset resolution
          // differences in Node 22 CI and the bundled Node 13 Windows 7 runtime.
          wasmBinary: (() => { const bytes = fs.readFileSync(wasmPath); return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer; })(),
          locateFile: () => wasmPath,
        }
      : undefined
  );
  return cachedSqlJs;
}

export async function initDb(): Promise<DbLike> {
  if (dbInstance) return dbInstance;
  const nodeSqlite = tryLoadNodeSqlite();
  if (nodeSqlite) {
    dbInstance = openNodeSqlite(nodeSqlite, DB_PATH);
    activeDriver = 'node:sqlite';
  } else {
    const SQL = await getSqlJs();
    dbInstance = new SqlJsDbAdapter(SQL, DB_PATH);
    activeDriver = 'sql.js';
  }
  runMigrations(dbInstance);
  return dbInstance;
}

export function getActiveSqliteDriver(): 'node:sqlite' | 'sql.js' | null {
  return activeDriver;
}

/**
 * Read-only service health details. This intentionally performs no test write:
 * health polling must never create or modify pharmacy records.
 */
export function getDatabaseHealth(): {
  ok: boolean;
  driver: 'node:sqlite' | 'sql.js' | null;
  databaseFileExists: boolean;
  databaseFileSizeBytes: number;
  lastSuccessfulPersistAt: string | null;
  lastPersistError: string | null;
} {
  const db = getDb();
  const probe = db.prepare('SELECT 1 AS ok').get() as { ok?: number } | undefined;
  const exists = fs.existsSync(DB_PATH);
  const size = exists ? fs.statSync(DB_PATH).size : 0;
  const ok = Number(probe?.ok) === 1 && exists && size > 0 && !lastPersistError;
  return {
    ok,
    driver: activeDriver,
    databaseFileExists: exists,
    databaseFileSizeBytes: size,
    lastSuccessfulPersistAt,
    lastPersistError,
  };
}

export function resetDbInstanceForTesting(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    activeDriver = null;
  }
}

export function getDb(): DbLike {
  if (!dbInstance) {
    const nodeSqlite = tryLoadNodeSqlite();
    if (!nodeSqlite) {
      throw new Error('Database not initialized. Call await initDb() before getDb() when using sql.js driver.');
    }
    dbInstance = openNodeSqlite(nodeSqlite, DB_PATH);
    activeDriver = 'node:sqlite';
    runMigrations(dbInstance);
  }
  return dbInstance;
}

function openNodeSqlite(mod: NodeSqliteModule, dbPath: string): DbLike {
  const db = new mod.DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  return db;
}

export function runInTransaction<T>(fn: (db: DbLike) => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn(db);
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback errors if connection already closed
    }
    throw err;
  }
}

/**
 * Clear operational/business records while preserving the medicine catalogue and
 * its lookup records exactly. Supplier master records are retained because
 * medicines may reference them; their opening payable is reset with ledgers.
 * The caller must run this inside runInTransaction.
 */
export function clearBusinessDataPreservingMedicineCatalogue(db: DbLike): void {
  const preservedTables = new Set([
    'medicines',
    'medicine_categories',
    'manufacturers',
    'suppliers',
    'users',
    'roles',
    'application_settings',
    'backup_history',
    'schema_migrations',
    'audit_logs',
  ]);
  const tables = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid DESC"
  ).all() as Array<{ name: string }>;

  for (const table of tables) {
    if (!preservedTables.has(table.name)) {
      // Table names come from sqlite_master, not user input.
      db.exec(`DELETE FROM "${table.name.replace(/"/g, '""')}"`);
    }
  }

  // Keep supplier identities/contact details for medicine catalogue references,
  // but clear any opening payable as part of the business-balance reset.
  db.exec('UPDATE suppliers SET opening_payable_paisas = 0');

  const now = new Date().toISOString();
  db.prepare(`INSERT INTO customers
    (name, phone, address, opening_balance_paisas, credit_limit_paisas, notes, is_walk_in, created_at)
    VALUES ('Walk-in Customer', '', '', 0, 0, '', 1, ?)`).run(now);
}

export function getDefaultBackupDir(): string {
  return BACKUP_DIR;
}

export function createDatabaseBackup(
  triggerType: 'AUTO_SALE' | 'AUTO_DAILY' | 'MANUAL',
  createdBy: string,
  customDir?: string
): { backupName: string; filePath: string; sizeBytes: number; integrityStatus: string } {
  const db = getDb();
  // An explicitly configured directory is authoritative. Never silently fall
  // back to the PC when the user expects a removable USB backup.
  const targetDir = customDir && customDir.trim()
    ? path.resolve(customDir.trim())
    : BACKUP_DIR;
  fs.mkdirSync(targetDir, { recursive: true });
  if (!fs.statSync(targetDir).isDirectory()) {
    throw new Error(`Backup destination is not a directory: ${targetDir}`);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const baseName = `al_dawa_${triggerType.toLowerCase()}_${stamp}`;
  let backupName = `${baseName}.db`;
  let filePath = path.join(targetDir, backupName);
  let suffix = 1;
  while (fs.existsSync(filePath) || fs.existsSync(`${filePath}.tmp`)) {
    backupName = `${baseName}-${suffix++}.db`;
    filePath = path.join(targetDir, backupName);
  }
  const tempPath = `${filePath}.tmp`;

  let integrityStatus = 'UNKNOWN';
  try {
    if (db instanceof SqlJsDbAdapter) {
      const bytes = db.exportBytes();
      fs.writeFileSync(tempPath, bytes, { flag: 'wx' });
      if (cachedSqlJs) {
        const checkDb = new SqlJsDbAdapter(cachedSqlJs, null, new Uint8Array(bytes));
        try {
          const pragma = triggerType === 'MANUAL' ? 'PRAGMA integrity_check;' : 'PRAGMA quick_check(1);';
          const checkRows = checkDb.prepare(pragma).all() as Array<Record<string, unknown>>;
          const checkResult = checkRows[0] ? Object.values(checkRows[0])[0] : undefined;
          if (checkResult !== 'ok') throw new Error(`Backup integrity verification failed: ${String(checkResult || 'UNKNOWN')}`);
          integrityStatus = 'VERIFIED';
        } finally {
          checkDb.close();
        }
      } else {
        throw new Error('SQLite verification engine is unavailable; backup was not accepted.');
      }
    } else {
      const nodeSqlite = tryLoadNodeSqlite();
      if (!nodeSqlite) throw new Error('SQLite verification engine is unavailable; backup was not accepted.');
      const escaped = tempPath.replace(/'/g, "''");
      db.exec(`VACUUM INTO '${escaped}';`);
      const checkDb = new nodeSqlite.DatabaseSync(tempPath);
      try {
        const pragma = triggerType === 'MANUAL' ? 'PRAGMA integrity_check;' : 'PRAGMA quick_check(1);';
        const checkRows = checkDb.prepare(pragma).all() as Array<Record<string, unknown>>;
        const checkResult = checkRows[0] ? Object.values(checkRows[0])[0] : undefined;
        if (checkResult !== 'ok') throw new Error(`Backup integrity verification failed: ${String(checkResult || 'UNKNOWN')}`);
        integrityStatus = 'VERIFIED';
      } finally {
        checkDb.close();
      }
    }

    const tempStats = fs.statSync(tempPath);
    if (!tempStats.isFile() || tempStats.size <= 0) throw new Error('Backup file is empty or invalid.');
    // Publish only a complete, verified snapshot. A failed write leaves no
    // misleading .db file that could later be mistaken for a usable backup.
    fs.renameSync(tempPath, filePath);
    const stats = fs.statSync(filePath);

    db.prepare(
      `INSERT INTO backup_history (backup_name, file_path, size_bytes, integrity_status, trigger_type, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(backupName, filePath, stats.size, integrityStatus, triggerType, createdBy, new Date().toISOString());

    return { backupName, filePath, sizeBytes: stats.size, integrityStatus };
  } catch (error) {
    try { if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath); } catch { /* preserve the original backup error */ }
    throw error;
  }
}

/**
 * Keep only the most recent 30 days of Al-Dawa generated backup files.
 * Only files with our exact generated naming convention are eligible; unrelated
 * files in a user-selected folder are never touched. If a removable drive is
 * unavailable, skip pruning and let the backup attempt report its own failure.
 */
export function pruneOldDatabaseBackups(directory: string, nowMs = Date.now()): { deleted: number } {
  const targetDir = path.resolve(directory);
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(targetDir, { withFileTypes: true });
  } catch (error) {
    console.warn(`Backup retention skipped; destination is unavailable: ${targetDir}`, error);
    return { deleted: 0 };
  }

  const cutoff = nowMs - 30 * 24 * 60 * 60 * 1000;
  let deleted = 0;
  const db = getDb();
  for (const entry of entries) {
    if (!entry.isFile() || !/^al_dawa_(auto_sale|auto_daily|manual)_.*\.db$/i.test(entry.name)) continue;
    const filePath = path.join(targetDir, entry.name);
    try {
      const stats = fs.statSync(filePath);
      if (stats.mtimeMs >= cutoff) continue;
      fs.unlinkSync(filePath);
      db.prepare('DELETE FROM backup_history WHERE file_path = ?').run(filePath);
      deleted += 1;
    } catch (error) {
      console.warn(`Could not prune expired backup ${filePath}:`, error);
    }
  }
  return { deleted };
}

export function createDailyBackupIfNeeded(): { created: boolean; backupName?: string } {
  const db = getDb();
  const rows = db.prepare(
    "SELECT key, value FROM application_settings WHERE key IN ('autoBackupDaily', 'backupDirectory', 'lastDailyBackupBusinessDate')"
  ).all() as Array<{ key: string; value: string }>;
  const settings = new Map(rows.map((row) => [row.key, row.value]));

  const backupDirectory = settings.get('backupDirectory') || BACKUP_DIR;
  // Run retention on each daily check, even if today's daily snapshot already
  // exists or daily snapshots are disabled. A disconnected USB is never
  // replaced with the internal directory when explicitly configured.
  pruneOldDatabaseBackups(backupDirectory);

  if (settings.get('autoBackupDaily') === 'false') return { created: false };

  const businessDate = getBusinessDate();
  if (settings.get('lastDailyBackupBusinessDate') === businessDate) return { created: false };

  const backup = createDatabaseBackup('AUTO_DAILY', 'system', backupDirectory);
  db.prepare(
    `INSERT INTO application_settings (key, value) VALUES ('lastDailyBackupBusinessDate', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(businessDate);
  return { created: true, backupName: backup.backupName };
}

export function restoreDatabaseFromFile(sourcePath: string, restoredBy: string): void {
  if (!fs.existsSync(sourcePath)) {
    throw new Error('Selected backup file does not exist.');
  }

  const nodeSqlite = tryLoadNodeSqlite();
  if (dbInstance instanceof SqlJsDbAdapter && cachedSqlJs) {
    const rawBytes = new Uint8Array(fs.readFileSync(sourcePath));
    const verifyDb = new SqlJsDbAdapter(cachedSqlJs, null, rawBytes);
    try {
      const row = verifyDb.prepare('PRAGMA integrity_check;').get() as { integrity_check: string } | undefined;
      if (row?.integrity_check !== 'ok') {
        throw new Error('Backup integrity check failed. Restore aborted.');
      }
    } finally {
      verifyDb.close();
    }

    createDatabaseBackup('MANUAL', `${restoredBy} (Pre-Restore Safety)`, BACKUP_DIR);
    dbInstance.close();
    dbInstance = null;

    for (const suffix of ['-wal', '-shm']) {
      const sideFile = DB_PATH + suffix;
      if (fs.existsSync(sideFile)) fs.unlinkSync(sideFile);
    }

    installDatabaseSnapshot(sourcePath, DB_PATH);
    dbInstance = new SqlJsDbAdapter(cachedSqlJs, DB_PATH);
    activeDriver = 'sql.js';
    runMigrations(dbInstance);
  } else if (nodeSqlite) {
    const verifyDb = new nodeSqlite.DatabaseSync(sourcePath);
    try {
      const row = verifyDb.prepare('PRAGMA integrity_check;').get() as { integrity_check: string } | undefined;
      if (row?.integrity_check !== 'ok') {
        throw new Error('Backup integrity check failed. Restore aborted.');
      }
    } finally {
      verifyDb.close();
    }

    createDatabaseBackup('MANUAL', `${restoredBy} (Pre-Restore Safety)`, BACKUP_DIR);

    if (dbInstance) {
      dbInstance.close();
      dbInstance = null;
    }

    for (const suffix of ['-wal', '-shm']) {
      const sideFile = DB_PATH + suffix;
      if (fs.existsSync(sideFile)) {
        fs.unlinkSync(sideFile);
      }
    }

    fs.copyFileSync(sourcePath, DB_PATH);
    dbInstance = openNodeSqlite(nodeSqlite, DB_PATH);
    activeDriver = 'node:sqlite';
    runMigrations(dbInstance);
  } else {
    throw new Error('No SQLite engine available for restore.');
  }

  dbInstance.prepare(
    `INSERT INTO audit_logs (user_id, username, action, entity_type, entity_id, details, created_at)
     VALUES (0, ?, 'RESTORE_DATABASE', 'backup', ?, ?, ?)`
  ).run(restoredBy, path.basename(sourcePath), `Restored database from ${sourcePath}`, new Date().toISOString());
}

export function writeAuditLog(
  db: DbLike,
  userId: number,
  username: string,
  action: string,
  entityType: string,
  entityId: string | number,
  details: string
): void {
  db.prepare(
    `INSERT INTO audit_logs (user_id, username, action, entity_type, entity_id, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(userId, username, action, entityType, String(entityId), details, new Date().toISOString());
}

interface Migration {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_core_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS roles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        permissions_json TEXT NOT NULL DEFAULT '[]'
      );

      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        full_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role_id INTEGER NOT NULL REFERENCES roles(id),
        active INTEGER NOT NULL DEFAULT 1,
        last_login TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS medicine_categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE
      );

      CREATE TABLE IF NOT EXISTS manufacturers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE
      );

      CREATE TABLE IF NOT EXISTS suppliers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        company TEXT NOT NULL DEFAULT '',
        contact_person TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        opening_payable_paisas INTEGER NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS customers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '',
        opening_balance_paisas INTEGER NOT NULL DEFAULT 0,
        credit_limit_paisas INTEGER NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        is_walk_in INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS medicines (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        generic_name TEXT NOT NULL DEFAULT '',
        brand TEXT NOT NULL DEFAULT '',
        manufacturer_id INTEGER REFERENCES manufacturers(id),
        category_id INTEGER REFERENCES medicine_categories(id),
        barcode TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        purchase_price_paisas INTEGER NOT NULL DEFAULT 0,
        tablet_price_paisas INTEGER NOT NULL DEFAULT 0,
        strip_price_paisas INTEGER NOT NULL DEFAULT 0,
        box_price_paisas INTEGER NOT NULL DEFAULT 0,
        box_to_strip INTEGER NOT NULL DEFAULT 10 CHECK(box_to_strip > 0),
        strip_to_tablet INTEGER NOT NULL DEFAULT 10 CHECK(strip_to_tablet > 0),
        default_supplier_id INTEGER REFERENCES suppliers(id),
        min_stock_base INTEGER NOT NULL DEFAULT 100,
        rack_location TEXT NOT NULL DEFAULT '',
        tax_percent REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS medicine_batches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        medicine_id INTEGER NOT NULL REFERENCES medicines(id),
        batch_number TEXT NOT NULL,
        mfg_date TEXT NOT NULL DEFAULT '',
        expiry_date TEXT NOT NULL,
        purchase_cost_paisas INTEGER NOT NULL DEFAULT 0,
        cost_per_base_x100 INTEGER NOT NULL DEFAULT 0,
        initial_qty_base INTEGER NOT NULL DEFAULT 0,
        qty_base INTEGER NOT NULL DEFAULT 0,
        supplier_id INTEGER REFERENCES suppliers(id),
        purchase_id INTEGER,
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        created_at TEXT NOT NULL,
        UNIQUE(medicine_id, batch_number)
      );

      CREATE TABLE IF NOT EXISTS stock_movements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        medicine_id INTEGER NOT NULL REFERENCES medicines(id),
        batch_id INTEGER REFERENCES medicine_batches(id),
        movement_type TEXT NOT NULL,
        qty_delta_base INTEGER NOT NULL,
        balance_after_base INTEGER NOT NULL,
        reference_type TEXT NOT NULL DEFAULT '',
        reference_id TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        user_id INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS purchases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        purchase_no TEXT NOT NULL UNIQUE,
        supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
        supplier_invoice_no TEXT NOT NULL DEFAULT '',
        purchase_date TEXT NOT NULL,
        subtotal_paisas INTEGER NOT NULL DEFAULT 0,
        discount_paisas INTEGER NOT NULL DEFAULT 0,
        tax_paisas INTEGER NOT NULL DEFAULT 0,
        total_paisas INTEGER NOT NULL DEFAULT 0,
        paid_paisas INTEGER NOT NULL DEFAULT 0,
        payment_method TEXT NOT NULL DEFAULT 'CASH',
        notes TEXT NOT NULL DEFAULT '',
        user_id INTEGER NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS purchase_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        purchase_id INTEGER NOT NULL REFERENCES purchases(id),
        medicine_id INTEGER NOT NULL REFERENCES medicines(id),
        batch_id INTEGER REFERENCES medicine_batches(id),
        batch_number TEXT NOT NULL,
        mfg_date TEXT NOT NULL DEFAULT '',
        expiry_date TEXT NOT NULL,
        unit TEXT NOT NULL,
        qty INTEGER NOT NULL,
        qty_base INTEGER NOT NULL,
        unit_cost_paisas INTEGER NOT NULL,
        discount_paisas INTEGER NOT NULL DEFAULT 0,
        tax_paisas INTEGER NOT NULL DEFAULT 0,
        line_total_paisas INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS purchase_payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        payment_ref TEXT NOT NULL UNIQUE,
        purchase_id INTEGER REFERENCES purchases(id),
        supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
        amount_paisas INTEGER NOT NULL,
        payment_method TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        user_id INTEGER NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS purchase_returns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        return_no TEXT NOT NULL UNIQUE,
        purchase_id INTEGER REFERENCES purchases(id),
        supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
        return_date TEXT NOT NULL,
        total_paisas INTEGER NOT NULL,
        refund_received_paisas INTEGER NOT NULL DEFAULT 0,
        reason TEXT NOT NULL DEFAULT '',
        user_id INTEGER NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS purchase_return_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        purchase_return_id INTEGER NOT NULL REFERENCES purchase_returns(id),
        medicine_id INTEGER NOT NULL REFERENCES medicines(id),
        batch_id INTEGER NOT NULL REFERENCES medicine_batches(id),
        unit TEXT NOT NULL,
        qty INTEGER NOT NULL,
        qty_base INTEGER NOT NULL,
        unit_cost_paisas INTEGER NOT NULL,
        line_total_paisas INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sales (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_no TEXT NOT NULL UNIQUE,
        customer_id INTEGER NOT NULL REFERENCES customers(id),
        sale_date TEXT NOT NULL,
        subtotal_paisas INTEGER NOT NULL DEFAULT 0,
        discount_percent REAL NOT NULL DEFAULT 0,
        discount_paisas INTEGER NOT NULL DEFAULT 0,
        tax_paisas INTEGER NOT NULL DEFAULT 0,
        grand_total_paisas INTEGER NOT NULL DEFAULT 0,
        paid_paisas INTEGER NOT NULL DEFAULT 0,
        change_paisas INTEGER NOT NULL DEFAULT 0,
        credit_paisas INTEGER NOT NULL DEFAULT 0,
        payment_method TEXT NOT NULL DEFAULT 'CASH',
        payment_split_json TEXT,
        total_cogs_paisas INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'PAID',
        notes TEXT NOT NULL DEFAULT '',
        user_id INTEGER NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sale_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sale_id INTEGER NOT NULL REFERENCES sales(id),
        medicine_id INTEGER NOT NULL REFERENCES medicines(id),
        unit TEXT NOT NULL,
        qty INTEGER NOT NULL,
        qty_base INTEGER NOT NULL,
        unit_price_paisas INTEGER NOT NULL,
        line_discount_paisas INTEGER NOT NULL DEFAULT 0,
        line_total_paisas INTEGER NOT NULL,
        cogs_paisas INTEGER NOT NULL DEFAULT 0,
        returned_qty_base INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS sale_item_allocations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sale_item_id INTEGER NOT NULL REFERENCES sale_items(id),
        batch_id INTEGER NOT NULL REFERENCES medicine_batches(id),
        qty_base INTEGER NOT NULL,
        cost_per_base_x100 INTEGER NOT NULL,
        returned_qty_base INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS sale_payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        payment_ref TEXT NOT NULL UNIQUE,
        sale_id INTEGER REFERENCES sales(id),
        customer_id INTEGER NOT NULL REFERENCES customers(id),
        amount_paisas INTEGER NOT NULL,
        payment_method TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        user_id INTEGER NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sales_returns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        return_no TEXT NOT NULL UNIQUE,
        sale_id INTEGER NOT NULL REFERENCES sales(id),
        customer_id INTEGER NOT NULL REFERENCES customers(id),
        return_date TEXT NOT NULL,
        total_paisas INTEGER NOT NULL,
        refund_paid_paisas INTEGER NOT NULL DEFAULT 0,
        payment_method TEXT NOT NULL DEFAULT 'CASH',
        reason TEXT NOT NULL DEFAULT '',
        user_id INTEGER NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sales_return_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sales_return_id INTEGER NOT NULL REFERENCES sales_returns(id),
        sale_item_id INTEGER NOT NULL REFERENCES sale_items(id),
        medicine_id INTEGER NOT NULL REFERENCES medicines(id),
        batch_id INTEGER REFERENCES medicine_batches(id),
        unit TEXT NOT NULL,
        qty INTEGER NOT NULL,
        qty_base INTEGER NOT NULL,
        unit_price_paisas INTEGER NOT NULL,
        line_total_paisas INTEGER NOT NULL,
        cogs_reversed_paisas INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS expenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        expense_ref TEXT NOT NULL UNIQUE,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        amount_paisas INTEGER NOT NULL,
        payment_method TEXT NOT NULL,
        expense_date TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        user_id INTEGER NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS customer_transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tx_ref TEXT NOT NULL UNIQUE,
        customer_id INTEGER NOT NULL REFERENCES customers(id),
        tx_type TEXT NOT NULL,
        debit_paisas INTEGER NOT NULL DEFAULT 0,
        credit_paisas INTEGER NOT NULL DEFAULT 0,
        reference_type TEXT NOT NULL DEFAULT '',
        reference_id TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        user_id INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS supplier_transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tx_ref TEXT NOT NULL UNIQUE,
        supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
        tx_type TEXT NOT NULL,
        debit_paisas INTEGER NOT NULL DEFAULT 0,
        credit_paisas INTEGER NOT NULL DEFAULT 0,
        reference_type TEXT NOT NULL DEFAULT '',
        reference_id TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        user_id INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cashbook (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tx_ref TEXT NOT NULL UNIQUE,
        tx_date TEXT NOT NULL,
        tx_type TEXT NOT NULL,
        direction TEXT NOT NULL CHECK(direction IN ('IN', 'OUT')),
        amount_paisas INTEGER NOT NULL,
        payment_method TEXT NOT NULL,
        reference_type TEXT NOT NULL DEFAULT '',
        reference_id TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        user_id INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL DEFAULT 0,
        username TEXT NOT NULL DEFAULT 'system',
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL DEFAULT '',
        details TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS application_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS backup_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        backup_name TEXT NOT NULL,
        file_path TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        integrity_status TEXT NOT NULL DEFAULT 'VERIFIED',
        trigger_type TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS held_sales (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        hold_ref TEXT NOT NULL UNIQUE,
        customer_id INTEGER NOT NULL REFERENCES customers(id),
        discount_percent REAL NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        items_json TEXT NOT NULL,
        user_id INTEGER NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_medicines_name ON medicines(name);
      CREATE INDEX IF NOT EXISTS idx_medicines_generic ON medicines(generic_name);
      CREATE INDEX IF NOT EXISTS idx_medicines_barcode ON medicines(barcode);
      CREATE INDEX IF NOT EXISTS idx_batches_med_expiry ON medicine_batches(medicine_id, expiry_date);
      CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(sale_date);
      CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(customer_id);
      CREATE INDEX IF NOT EXISTS idx_purchases_date ON purchases(purchase_date);
      CREATE INDEX IF NOT EXISTS idx_cust_tx_cust ON customer_transactions(customer_id);
      CREATE INDEX IF NOT EXISTS idx_supp_tx_supp ON supplier_transactions(supplier_id);
      CREATE INDEX IF NOT EXISTS idx_cashbook_date ON cashbook(tx_date);
      CREATE INDEX IF NOT EXISTS idx_stock_movements_med ON stock_movements(medicine_id);
    `,
  },
  {
    version: 2,
    name: 'update_pharmacy_logo_asset',
    sql: `
      INSERT INTO application_settings (key, value)
      VALUES ('pharmacyLogoUrl', '/assets/aistudio/WhatsApp_Image_2026-12-14_at_6.13.51_PM_1ff17390.jpeg')
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
      WHERE value = '/src/assets/images/al_dawa_logo_1797327763334.jpg';
    `,
  },
  {
    version: 3,
    name: 'medicine_strength_dosage_and_setup_flag',
    sql: `
      ALTER TABLE medicines ADD COLUMN strength TEXT NOT NULL DEFAULT '';
      ALTER TABLE medicines ADD COLUMN dosage_form TEXT NOT NULL DEFAULT 'Tablet';
      UPDATE medicines SET strength = '500mg', dosage_form = 'Tablet' WHERE name LIKE '%500mg%';
      UPDATE medicines SET strength = '625mg', dosage_form = 'Tablet' WHERE name LIKE '%625mg%';
      UPDATE medicines SET strength = '20mg', dosage_form = 'Capsule' WHERE name LIKE '%20mg%';
      UPDATE medicines SET strength = '400mg', dosage_form = 'Tablet' WHERE name LIKE '%400mg%';
      UPDATE medicines SET strength = '5mg', dosage_form = 'Tablet' WHERE name LIKE '%5mg%';
      UPDATE medicines SET strength = '10mg', dosage_form = 'Tablet' WHERE name LIKE '%10mg%';
      UPDATE medicines SET strength = '500mg', dosage_form = 'Capsule' WHERE name LIKE 'Azomax%';
      UPDATE medicines SET strength = 'Forte', dosage_form = 'Tablet' WHERE name LIKE 'Arinac%';
      UPDATE medicines SET strength = '1000mg', dosage_form = 'Effervescent Tablet' WHERE name LIKE 'CaC-1000%';
      INSERT OR IGNORE INTO application_settings (key, value) VALUES ('setupCompleted', 'false');
    `,
  },
  {
    version: 4,
    name: 'daily_opening_closing_sessions',
    sql: `
      CREATE TABLE IF NOT EXISTS daily_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        business_date TEXT NOT NULL UNIQUE,
        opening_cash_paisas INTEGER NOT NULL,
        opened_at TEXT NOT NULL,
        opened_by INTEGER NOT NULL REFERENCES users(id),
        status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN', 'CLOSED')),
        closing_expected_paisas INTEGER,
        closing_actual_paisas INTEGER,
        closing_difference_paisas INTEGER,
        closed_at TEXT,
        closed_by INTEGER REFERENCES users(id),
        opening_notes TEXT NOT NULL DEFAULT '',
        closing_notes TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_daily_sessions_status ON daily_sessions(status, business_date);
    `,
  },
  {
    version: 5,
    name: 'configurable_medicine_selling_units',
    sql: `
      ALTER TABLE medicines ADD COLUMN base_unit_name TEXT NOT NULL DEFAULT 'Tablet';
      ALTER TABLE medicines ADD COLUMN unit2_enabled INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE medicines ADD COLUMN unit2_name TEXT NOT NULL DEFAULT 'Strip';
      ALTER TABLE medicines ADD COLUMN unit2_factor INTEGER NOT NULL DEFAULT 10;
      ALTER TABLE medicines ADD COLUMN unit3_enabled INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE medicines ADD COLUMN unit3_name TEXT NOT NULL DEFAULT 'Box';
      ALTER TABLE medicines ADD COLUMN unit3_factor INTEGER NOT NULL DEFAULT 10;
      UPDATE medicines SET unit2_factor = strip_to_tablet, unit3_factor = box_to_strip;
      UPDATE medicines SET base_unit_name = CASE lower(dosage_form) WHEN 'syrup' THEN 'Bottle' WHEN 'injection' THEN 'Vial' WHEN 'drops' THEN 'Bottle' WHEN 'cream' THEN 'Tube' WHEN 'ointment' THEN 'Tube' WHEN 'gel' THEN 'Tube' WHEN 'sachet' THEN 'Sachet' ELSE 'Tablet' END;
    `,
  },
  {
    version: 6,
    name: 'correct_legacy_medicine_selling_units',
    sql: `
      UPDATE medicines
      SET base_unit_name = CASE lower(dosage_form)
        WHEN 'capsule' THEN 'Capsule'
        WHEN 'cap' THEN 'Capsule'
        WHEN 'syrup' THEN 'Bottle'
        WHEN 'suspension' THEN 'Bottle'
        WHEN 'lotion' THEN 'Bottle'
        WHEN 'drops' THEN 'Bottle'
        WHEN 'injection' THEN 'Vial'
        WHEN 'cream' THEN 'Tube'
        WHEN 'ointment' THEN 'Tube'
        WHEN 'gel' THEN 'Tube'
        WHEN 'sachet' THEN 'Sachet'
        WHEN 'effervescent tablet' THEN 'Tablet'
        ELSE base_unit_name
      END;
      UPDATE medicines
      SET unit2_enabled = 0, unit2_name = '', unit3_enabled = 0, unit3_name = ''
      WHERE lower(dosage_form) NOT IN ('tablet', 'capsule', 'cap', 'effervescent tablet');
    `,
  },
  {
    version: 7,
    name: 'performance_indexes_for_pos_and_ledgers',
    sql: `
      CREATE INDEX IF NOT EXISTS idx_batches_medicine_status_expiry ON medicine_batches(medicine_id, status, expiry_date, qty_base);
      CREATE INDEX IF NOT EXISTS idx_medicines_name_nocase ON medicines(name COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS idx_medicines_barcode ON medicines(barcode);
      CREATE INDEX IF NOT EXISTS idx_customers_name_nocase ON customers(name COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS idx_sales_created_at ON sales(created_at);
      CREATE INDEX IF NOT EXISTS idx_purchases_purchase_date ON purchases(purchase_date);
      CREATE INDEX IF NOT EXISTS idx_stock_movements_medicine_created ON stock_movements(medicine_id, created_at);
    `,
  },
  {
    version: 8,
    name: 'track_item_tax_for_accurate_sale_returns',
    sql: `
      ALTER TABLE sale_items ADD COLUMN tax_paisas INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE sales_return_items ADD COLUMN tax_paisas INTEGER NOT NULL DEFAULT 0;
      -- Older invoices stored tax only at header level. Allocate it proportionally
      -- to historical item values; the last item receives the exact remainder so
      -- every invoice's allocated item tax still sums to its original header tax.
      UPDATE sale_items
      SET tax_paisas = CASE
        WHEN id = (SELECT MAX(si2.id) FROM sale_items si2 WHERE si2.sale_id = sale_items.sale_id) THEN 0
        ELSE COALESCE((
          SELECT CAST((s.tax_paisas * 1.0 * sale_items.line_total_paisas) / NULLIF(s.subtotal_paisas, 0) AS INTEGER)
          FROM sales s WHERE s.id = sale_items.sale_id
        ), 0)
      END;
      UPDATE sale_items
      SET tax_paisas = COALESCE((
        SELECT s.tax_paisas - COALESCE((
          SELECT SUM(si2.tax_paisas) FROM sale_items si2
          WHERE si2.sale_id = sale_items.sale_id AND si2.id <> sale_items.id
        ), 0)
        FROM sales s WHERE s.id = sale_items.sale_id
      ), 0)
      WHERE id = (SELECT MAX(si3.id) FROM sale_items si3 WHERE si3.sale_id = sale_items.sale_id);
    `,
  },
  {
    version: 9,
    name: 'track_free_bonus_quantity_on_purchase_items',
    sql: `
      ALTER TABLE purchase_items ADD COLUMN bonus_qty INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 10,
    name: 'add_indexes_for_dashboard_and_customer_queries',
    sql: `
      CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
      CREATE INDEX IF NOT EXISTS idx_sales_customer_date ON sales(customer_id, sale_date);
      CREATE INDEX IF NOT EXISTS idx_customer_tx_customer_type ON customer_transactions(customer_id, tx_type);
      CREATE INDEX IF NOT EXISTS idx_returns_date ON sales_returns(return_date);
      CREATE INDEX IF NOT EXISTS idx_return_items_return ON sales_return_items(sales_return_id);
      CREATE INDEX IF NOT EXISTS idx_cashbook_method_date ON cashbook(payment_method, tx_date);
      CREATE INDEX IF NOT EXISTS idx_batches_med_status_expiry ON medicine_batches(medicine_id, status, expiry_date, qty_base);
      CREATE INDEX IF NOT EXISTS idx_batches_status_expiry_qty ON medicine_batches(status, expiry_date, qty_base);
      CREATE INDEX IF NOT EXISTS idx_medicines_status_name ON medicines(status, name);
    `,
  },
  {
    version: 11,
    name: 'separate_purchase_item_gst_and_advance_tax_236h',
    sql: `
      ALTER TABLE purchases ADD COLUMN gst_paisas INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE purchases ADD COLUMN add_gst_paisas INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE purchases ADD COLUMN advance_tax_236h_paisas INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE purchase_items ADD COLUMN gst_paisas INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE purchase_items ADD COLUMN add_gst_paisas INTEGER NOT NULL DEFAULT 0;
      UPDATE purchases SET advance_tax_236h_paisas = tax_paisas WHERE tax_paisas > 0;
    `,
  },
  {
    version: 12,
    name: 'audited_cash_in_hand_reset_and_one_time_opening_balance',
    sql: `
      CREATE TABLE IF NOT EXISTS cash_balance_control (
        id INTEGER PRIMARY KEY CHECK(id = 1),
        effective_from TEXT NOT NULL,
        reset_at TEXT,
        reset_by INTEGER NOT NULL DEFAULT 0,
        opening_balance_set_at TEXT,
        opening_balance_set_by INTEGER NOT NULL DEFAULT 0
      );
      INSERT OR IGNORE INTO cash_balance_control
        (id, effective_from, reset_at, reset_by, opening_balance_set_at, opening_balance_set_by)
      VALUES (1, '1970-01-01T00:00:00.000Z', NULL, 0, NULL, 0);
    `,
  },
];

export function runMigrations(db: DbLike): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>;
  const applied = new Set(appliedRows.map((r) => r.version));

  for (const m of MIGRATIONS) {
    if (!applied.has(m.version)) {
      db.exec('BEGIN IMMEDIATE;');
      try {
        db.exec(m.sql);
        db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
          m.version,
          m.name,
          new Date().toISOString()
        );
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    }
  }
}
