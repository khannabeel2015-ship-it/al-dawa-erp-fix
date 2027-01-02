import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { createDailyBackupIfNeeded, createDatabaseBackup, pruneOldDatabaseBackups, recoverDatabaseFile, replaceDatabaseFile } from './db.ts';
import {
  DB_PATH,
  clearBusinessDataPreservingMedicineCatalogue,
  getActiveSqliteDriver,
  getDatabaseHealth,
  getDb,
  initDb,
  resetDbInstanceForTesting,
  runInTransaction,
  runMigrations,
  SqlJsDbAdapter,
} from './db.ts';
import { seedIfEmpty } from './seed.ts';
import { getBusinessDate, shiftBusinessDate } from './business-date.ts';
import { calculatePurchaseLineAmounts } from './purchase-pricing.ts';
import { calculateProfitSummary } from './financial-metrics.ts';

function verifyCleanFirstRun(): void {
  const db = getDb();
  const users = db.prepare('SELECT username FROM users ORDER BY username').all() as Array<{ username: string }>;
  assert.deepEqual(users.map((u) => u.username), ['admin', 'cashier']);

  const walkIn = db.prepare('SELECT name, opening_balance_paisas FROM customers WHERE is_walk_in = 1').all() as Array<{ name: string; opening_balance_paisas: number }>;
  assert.equal(walkIn.length, 1);
  assert.equal(walkIn[0].name, 'Walk-in Customer');
  assert.equal(Number(walkIn[0].opening_balance_paisas), 0);

  for (const table of ['medicines', 'medicine_batches', 'suppliers', 'purchases', 'purchase_items', 'sales', 'sale_items', 'expenses', 'cashbook']) {
    const row = db.prepare(`SELECT COUNT(*) as c FROM ${table}`).get() as { c: number };
    assert.equal(Number(row.c), 0, `Fresh database must not contain demo rows in ${table}`);
  }

  const setting = db.prepare("SELECT value FROM application_settings WHERE key = 'pharmacyAddress'").get() as { value: string };
  assert.equal(setting.value, 'Aqsa Masjid, Main Mominabad Road, Karachi');
}

function verifyRollback(): void {
  const db = getDb();
  const before = Number((db.prepare('SELECT COUNT(*) as c FROM audit_logs').get() as { c: number }).c);
  assert.throws(() => {
    runInTransaction((tx) => {
      tx.prepare(
        `INSERT INTO audit_logs (user_id, username, action, entity_type, entity_id, details, created_at)
         VALUES (1, 'admin', 'TEST', 'test', 'rollback', 'must not persist', ?)`
      ).run(new Date().toISOString());
      throw new Error('Simulated transaction failure');
    });
  }, /Simulated transaction failure/);
  const after = Number((db.prepare('SELECT COUNT(*) as c FROM audit_logs').get() as { c: number }).c);
  assert.equal(after, before);
}

test('Profit summary excludes sales tax and accounts for discounted returns', () => {
  const result = calculateProfitSummary({
    // Sales subtotal is already tax-exclusive; invoice/cash discounts are deducted separately.
    salesSubtotalPaisas: 16000,
    salesDiscountPaisas: 1000,
    returnedNetSalesPaisas: 2000,
    salesCogsPaisas: 9000,
    reversedCogsPaisas: 1000,
  });
  assert.equal(result.netSalesPaisas, 13000);
  assert.equal(result.netCogsPaisas, 8000);
  assert.equal(result.grossProfitPaisas, 5000);
  assert.throws(() => calculateProfitSummary({
    salesSubtotalPaisas: Number.MAX_SAFE_INTEGER + 1,
    salesDiscountPaisas: 0,
    returnedNetSalesPaisas: 0,
    salesCogsPaisas: 0,
    reversedCogsPaisas: 0,
  }), /non-negative whole-number paisas/);
});

test('Purchase TP discounts, extra discounts, manual rates, and free bonus units calculate correctly', () => {
  const automatic = calculatePurchaseLineAmounts({
    qty: 10,
    bonusQty: 1,
    unitCostPaisas: 100000,
    pricingMode: 'AUTO',
    discountPercent: 14.5,
    extraDiscountPercent: 2,
  });
  assert.equal(automatic.grossPaisas, 1000000);
  assert.equal(automatic.discountPaisas, 162100);
  assert.equal(automatic.lineTotalPaisas, 837900);
  assert.equal(automatic.stockCostPaisas, 837900);
  assert.equal(automatic.receivedQty, 11);
  const taxed = calculatePurchaseLineAmounts({ qty: 2, unitCostPaisas: 10000, pricingMode: 'MANUAL', gstPaisas: 500, addGstPaisas: 250 });
  assert.equal(taxed.stockCostPaisas, 20000);
  assert.equal(taxed.lineTotalPaisas, 20750);

  const manual = calculatePurchaseLineAmounts({
    qty: 2,
    bonusQty: 1,
    unitCostPaisas: 50000,
    pricingMode: 'MANUAL',
    discountPercent: 14.5,
    extraDiscountPercent: 2,
  });
  assert.equal(manual.lineTotalPaisas, 100000);
  assert.equal(manual.discountPaisas, 0);
  assert.equal(manual.receivedQty, 3);

  assert.throws(() => calculatePurchaseLineAmounts({
    qty: 1,
    bonusQty: -1,
    unitCostPaisas: 10000,
    pricingMode: 'AUTO',
    discountPercent: 14.5,
  }), /whole numbers/);
});

test('Fresh native SQLite database starts clean and transaction rollback works', async () => {
  delete process.env.ALDAWA_SQLITE_DRIVER;
  resetDbInstanceForTesting();
  await initDb();
  assert.equal(getActiveSqliteDriver(), 'node:sqlite');
  const userCount = Number((getDb().prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c);
  if (userCount === 0) seedIfEmpty();
  verifyCleanFirstRun();
  verifyRollback();
  resetDbInstanceForTesting();
});

test('Windows 7 sql.js driver starts clean and transaction rollback works', async () => {
  process.env.ALDAWA_SQLITE_DRIVER = 'sqljs';
  resetDbInstanceForTesting();
  try {
    await initDb();
    assert.equal(getActiveSqliteDriver(), 'sql.js');
    const userCount = Number((getDb().prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c);
    if (userCount === 0) seedIfEmpty();
    verifyCleanFirstRun();
    verifyRollback();

    // Verify a committed Windows 7/sql.js write survives a full service restart.
    const marker = `sqljs-reopen-${Date.now()}`;
    runInTransaction((tx) => {
      tx.prepare(
        `INSERT INTO audit_logs (user_id, username, action, entity_type, entity_id, details, created_at)
         VALUES (1, 'admin', 'TEST_PERSISTENCE', 'test', ?, 'persistence smoke test', ?)`
      ).run(marker, new Date().toISOString());
    });
    const health = getDatabaseHealth();
    assert.equal(health.ok, true);
    assert.equal(health.driver, 'sql.js');
    assert.equal(health.databaseFileExists, true);
    assert.ok(health.databaseFileSizeBytes > 0);
    assert.ok(health.lastSuccessfulPersistAt);
    assert.ok(fs.existsSync(DB_PATH));

    resetDbInstanceForTesting();
    await initDb();
    const reopened = getDb().prepare(
      'SELECT details FROM audit_logs WHERE entity_id = ?'
    ).get(marker) as { details: string } | undefined;
    assert.equal(reopened?.details, 'persistence smoke test');
    getDb().prepare('DELETE FROM audit_logs WHERE entity_id = ?').run(marker);
  } finally {
    resetDbInstanceForTesting();
    delete process.env.ALDAWA_SQLITE_DRIVER;
  }
});

test('POS and ledger query performance indexes are installed by migration', async () => {
  delete process.env.ALDAWA_SQLITE_DRIVER;
  resetDbInstanceForTesting();
  try {
    await initDb();
    const indexes = getDb().prepare(
      "SELECT name FROM sqlite_master WHERE type = 'index'"
    ).all() as Array<{ name: string }>;
    const names = new Set(indexes.map((row) => row.name));
    for (const expected of [
      'idx_batches_medicine_status_expiry',
      'idx_medicines_name_nocase',
      'idx_medicines_barcode',
      'idx_customers_name_nocase',
      'idx_sales_created_at',
      'idx_purchases_purchase_date',
      'idx_stock_movements_medicine_created',
    ]) {
      assert.ok(names.has(expected), `Missing performance index: ${expected}`);
    }
    const purchaseColumns = getDb().prepare('PRAGMA table_info(purchase_items)').all() as Array<{ name: string }>;
    assert.ok(purchaseColumns.some((column) => column.name === 'bonus_qty'), 'Purchase items must store free bonus quantities');
    assert.ok(purchaseColumns.some((column) => column.name === 'gst_paisas'), 'Purchase items must store GST separately');
    assert.ok(purchaseColumns.some((column) => column.name === 'add_gst_paisas'), 'Purchase items must store ADD.GST separately');
    const purchaseHeaderColumns = getDb().prepare('PRAGMA table_info(purchases)').all() as Array<{ name: string }>;
    assert.ok(purchaseHeaderColumns.some((column) => column.name === 'advance_tax_236h_paisas'), 'Purchase header must store 236H separately');

  } finally {
    resetDbInstanceForTesting();
  }
});

test('Windows-style database replacement safely replaces an existing SQLite file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aldawa-db-replace-'));
  const database = path.join(dir, 'al_dawa_medicos.db');
  const temp = `${database}.tmp`;
  const originalRename = fs.renameSync;

  try {
    fs.writeFileSync(database, 'old-valid-database');
    fs.writeFileSync(temp, 'new-valid-database');

    // Simulate Windows refusing POSIX-style rename-over-existing-file.
    fs.renameSync = ((source: fs.PathLike, destination: fs.PathLike) => {
      if (String(source) === temp && String(destination) === database && fs.existsSync(database)) {
        const error = new Error('Windows cannot replace an existing file with rename') as NodeJS.ErrnoException;
        error.code = 'EPERM';
        throw error;
      }
      return originalRename(source, destination);
    }) as typeof fs.renameSync;

    replaceDatabaseFile(temp, database);
    assert.equal(fs.readFileSync(database, 'utf8'), 'new-valid-database');
    assert.equal(fs.existsSync(`${database}.previous`), false);
    assert.equal(fs.existsSync(temp), false);
  } finally {
    fs.renameSync = originalRename;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Failed Windows-style database replacement restores the previous database', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aldawa-db-rollback-'));
  const database = path.join(dir, 'al_dawa_medicos.db');
  const temp = `${database}.tmp`;
  const originalRename = fs.renameSync;

  try {
    fs.writeFileSync(database, 'old-valid-database');
    fs.writeFileSync(temp, 'new-database-that-cannot-be-installed');

    fs.renameSync = ((source: fs.PathLike, destination: fs.PathLike) => {
      if (String(source) === temp && String(destination) === database) {
        const error = new Error('Simulated Windows file replacement failure') as NodeJS.ErrnoException;
        error.code = 'EPERM';
        throw error;
      }
      return originalRename(source, destination);
    }) as typeof fs.renameSync;

    assert.throws(() => replaceDatabaseFile(temp, database), /Simulated Windows file replacement failure/);
    assert.equal(fs.readFileSync(database, 'utf8'), 'old-valid-database');
    assert.equal(fs.existsSync(`${database}.previous`), false);
  } finally {
    fs.renameSync = originalRename;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('Corrupt main database is recovered from a valid previous snapshot without deleting it', async () => {
  const SQL = await initSqlJs();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aldawa-db-recovery-'));
  const database = path.join(dir, 'al_dawa_medicos.db');
  const previous = `${database}.previous`;
  const db = new SQL.Database();
  db.run('CREATE TABLE recovery_test (value TEXT)');
  db.run("INSERT INTO recovery_test VALUES ('saved-pharmacy-data')");
  const validBytes = Buffer.from(db.export());
  db.close();

  try {
    fs.writeFileSync(database, 'corrupt-database-bytes');
    fs.writeFileSync(previous, validBytes);
    recoverDatabaseFile(database, SQL);

    const recovered = new SQL.Database(new Uint8Array(fs.readFileSync(database)));
    try {
      const rows = recovered.exec('SELECT value FROM recovery_test');
      assert.equal(rows[0].values[0][0], 'saved-pharmacy-data');
    } finally {
      recovered.close();
    }
    assert.equal(fs.existsSync(previous), false);
    assert.equal(fs.readdirSync(dir).some((name) => name.startsWith('al_dawa_medicos.db.corrupt-')), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Unrecoverable database files are preserved and startup fails safely', async () => {
  const SQL = await initSqlJs();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aldawa-db-no-recovery-'));
  const database = path.join(dir, 'al_dawa_medicos.db');
  const previous = `${database}.previous`;
  try {
    fs.writeFileSync(database, 'corrupt-main');
    fs.writeFileSync(previous, 'corrupt-previous');
    assert.throws(() => recoverDatabaseFile(database, SQL), /failed its integrity check/);
    assert.equal(fs.readFileSync(database, 'utf8'), 'corrupt-main');
    assert.equal(fs.readFileSync(previous, 'utf8'), 'corrupt-previous');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('Karachi business date uses Pakistan time, including UTC day boundaries', () => {
  assert.equal(getBusinessDate(new Date('2026-12-16T18:59:59.999Z')), '2026-12-16');
  assert.equal(getBusinessDate(new Date('2026-12-16T19:00:00.000Z')), '2026-12-17');
  assert.equal(getBusinessDate(new Date('2026-12-17T18:59:59.999Z')), '2026-12-17');
  assert.equal(getBusinessDate(new Date('2026-12-17T19:00:00.000Z')), '2026-12-18');
});

test('Business date arithmetic handles month and year boundaries', () => {
  assert.equal(shiftBusinessDate('2026-12-01', -1), '2026-11-30');
  assert.equal(shiftBusinessDate('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftBusinessDate('2024-03-01', -1), '2024-02-29');
});


test('A valid first database snapshot is recovered when only the temporary file exists', async () => {
  const SQL = await initSqlJs();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aldawa-db-first-snapshot-'));
  const database = path.join(dir, 'al_dawa_medicos.db');
  const temp = `${database}.tmp`;
  const db = new SQL.Database();
  db.run('CREATE TABLE first_run (value TEXT)');
  db.run("INSERT INTO first_run VALUES ('first-snapshot-data')");
  const bytes = Buffer.from(db.export());
  db.close();

  try {
    fs.writeFileSync(temp, bytes);
    recoverDatabaseFile(database, SQL);
    const recovered = new SQL.Database(new Uint8Array(fs.readFileSync(database)));
    try {
      const rows = recovered.exec('SELECT value FROM first_run');
      assert.equal(rows[0].values[0][0], 'first-snapshot-data');
    } finally {
      recovered.close();
    }
    assert.equal(fs.existsSync(temp), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('A damaged first temporary snapshot is preserved and startup stops safely', async () => {
  const SQL = await initSqlJs();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aldawa-db-first-corrupt-'));
  const database = path.join(dir, 'al_dawa_medicos.db');
  const temp = `${database}.tmp`;
  try {
    fs.writeFileSync(temp, 'damaged-first-snapshot');
    assert.throws(() => recoverDatabaseFile(database, SQL), /initial pharmacy database snapshot is damaged/);
    assert.equal(fs.existsSync(database), false);
    assert.equal(fs.readdirSync(dir).some((name) => name.startsWith('al_dawa_medicos.db.tmp-corrupt-')), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('Legacy medicine migration makes liquids and creams single-unit and preserves capsule packs', async () => {
  process.env.ALDAWA_SQLITE_DRIVER = 'sqljs';
  try {
    await initDb();
    const db = getDb();
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO medicines
      (name, dosage_form, barcode, created_at, base_unit_name, unit2_enabled, unit2_name, unit3_enabled, unit3_name)
      VALUES (?, ?, ?, ?, 'Tablet', 1, 'Strip', 1, 'Box')`).run('Legacy syrup', 'Syrup', 'TEST-SYRUP-UNIT', now);
    db.prepare(`INSERT INTO medicines
      (name, dosage_form, barcode, created_at, base_unit_name, unit2_enabled, unit2_name, unit3_enabled, unit3_name)
      VALUES (?, ?, ?, ?, 'Tablet', 1, 'Strip', 1, 'Box')`).run('Legacy capsule', 'Capsule', 'TEST-CAPSULE-UNIT', now);
    db.prepare('DELETE FROM schema_migrations WHERE version = 6').run();
    runMigrations(db);

    const syrup = db.prepare('SELECT base_unit_name, unit2_enabled, unit3_enabled FROM medicines WHERE barcode = ?').get('TEST-SYRUP-UNIT') as { base_unit_name: string; unit2_enabled: number; unit3_enabled: number };
    assert.equal(syrup.base_unit_name, 'Bottle');
    assert.equal(syrup.unit2_enabled, 0);
    assert.equal(syrup.unit3_enabled, 0);

    const capsule = db.prepare('SELECT base_unit_name, unit2_enabled, unit3_enabled FROM medicines WHERE barcode = ?').get('TEST-CAPSULE-UNIT') as { base_unit_name: string; unit2_enabled: number; unit3_enabled: number };
    assert.equal(capsule.base_unit_name, 'Capsule');
    assert.equal(capsule.unit2_enabled, 1);
    assert.equal(capsule.unit3_enabled, 1);
  } finally {
    resetDbInstanceForTesting();
    delete process.env.ALDAWA_SQLITE_DRIVER;
  }
});


test('Configured backup destination failure is reported instead of silently falling back', async () => {
  process.env.ALDAWA_SQLITE_DRIVER = 'sqljs';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aldawa-backup-destination-'));
  const notADirectory = path.join(dir, 'usb-drive-unavailable');
  fs.writeFileSync(notADirectory, 'this is a file, not a directory');
  try {
    await initDb();
    assert.throws(
      () => createDatabaseBackup('MANUAL', 'test-user', notADirectory),
      /EEXIST|not a directory|file already exists/i,
      'An unavailable configured USB destination must fail visibly'
    );
    assert.equal(fs.readdirSync(dir).length, 1, 'No fallback backup or partial backup should be created beside the invalid destination');
  } finally {
    resetDbInstanceForTesting();
    delete process.env.ALDAWA_SQLITE_DRIVER;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Daily retention removes only Al-Dawa backups older than 30 days', async () => {
  process.env.ALDAWA_SQLITE_DRIVER = 'sqljs';
  const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aldawa-backup-retention-'));
  try {
    await initDb();
    const now = Date.now();
    const oldTime = new Date(now - 31 * 24 * 60 * 60 * 1000);
    const recentTime = new Date(now - 29 * 24 * 60 * 60 * 1000);
    const expired = path.join(backupDir, 'al_dawa_auto_daily_old.db');
    const recent = path.join(backupDir, 'al_dawa_auto_sale_recent.db');
    const unrelated = path.join(backupDir, 'my_other_backup.db');
    for (const file of [expired, recent, unrelated]) fs.writeFileSync(file, 'test');
    fs.utimesSync(expired, oldTime, oldTime);
    fs.utimesSync(recent, recentTime, recentTime);
    fs.utimesSync(unrelated, oldTime, oldTime);

    const result = pruneOldDatabaseBackups(backupDir, now);
    assert.equal(result.deleted, 1);
    assert.equal(fs.existsSync(expired), false);
    assert.equal(fs.existsSync(recent), true);
    assert.equal(fs.existsSync(unrelated), true);
  } finally {
    resetDbInstanceForTesting();
    delete process.env.ALDAWA_SQLITE_DRIVER;
    fs.rmSync(backupDir, { recursive: true, force: true });
  }
});

test('Automatic daily backup is created once per Pakistan business day', async () => {
  process.env.ALDAWA_SQLITE_DRIVER = 'sqljs';
  const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aldawa-daily-backup-'));
  try {
    await initDb();
    const db = getDb();
    db.prepare("INSERT OR REPLACE INTO application_settings (key, value) VALUES ('autoBackupDaily', 'true')").run();
    db.prepare("INSERT OR REPLACE INTO application_settings (key, value) VALUES ('backupDirectory', ?)").run(backupDir);
    db.prepare("DELETE FROM application_settings WHERE key = 'lastDailyBackupBusinessDate'").run();

    const first = createDailyBackupIfNeeded();
    assert.equal(first.created, true);
    assert.ok(first.backupName);
    assert.equal(fs.readdirSync(backupDir).length, 1);

    const second = createDailyBackupIfNeeded();
    assert.equal(second.created, false);
    assert.equal(fs.readdirSync(backupDir).length, 1);

    db.prepare("UPDATE application_settings SET value = 'false' WHERE key = 'autoBackupDaily'").run();
    db.prepare("DELETE FROM application_settings WHERE key = 'lastDailyBackupBusinessDate'").run();
    const disabled = createDailyBackupIfNeeded();
    assert.equal(disabled.created, false);
    assert.equal(fs.readdirSync(backupDir).length, 1);
  } finally {
    resetDbInstanceForTesting();
    delete process.env.ALDAWA_SQLITE_DRIVER;
    fs.rmSync(backupDir, { recursive: true, force: true });
  }
});


test('sql.js adapter rolls back an in-memory write when snapshot persistence fails', async () => {
  const SQL = await initSqlJs();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aldawa-db-persist-failure-'));
  const database = path.join(dir, 'al_dawa_medicos.db');
  const tmpPath = `${database}.tmp`;
  const initial = new SQL.Database();
  initial.exec('CREATE TABLE persistence_test (value TEXT)');
  fs.writeFileSync(database, Buffer.from(initial.export()));
  initial.close();

  const adapter = new SqlJsDbAdapter(SQL, database);
  const originalWriteFileSync = fs.writeFileSync;
  try {
    fs.writeFileSync = ((filePath: fs.PathLike | number, ...args: unknown[]) => {
      if (String(filePath) === tmpPath) throw new Error('Simulated disk full');
      return (originalWriteFileSync as (...values: unknown[]) => void)(filePath, ...args);
    }) as typeof fs.writeFileSync;

    assert.throws(() => adapter.prepare('INSERT INTO persistence_test (value) VALUES (?)').run('must-not-remain'), /Simulated disk full/);
    fs.writeFileSync = originalWriteFileSync;
    const count = adapter.prepare('SELECT COUNT(*) AS c FROM persistence_test').get() as { c: number };
    assert.equal(Number(count.c), 0, 'A failed disk commit must not remain committed in memory');
  } finally {
    fs.writeFileSync = originalWriteFileSync;
    adapter.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('Business reset preserves the medicine catalogue exactly and clears operational records', async () => {
  delete process.env.ALDAWA_SQLITE_DRIVER;
  resetDbInstanceForTesting();
  try {
    await initDb();
    seedIfEmpty();
    const db = getDb();
    const now = new Date().toISOString();
    const admin = db.prepare("SELECT id FROM users WHERE username = 'admin'").get() as { id: number };
    const category = db.prepare('INSERT INTO medicine_categories (name) VALUES (?)').run('Reset Test Category');
    const manufacturer = db.prepare('INSERT INTO manufacturers (name) VALUES (?)').run('Reset Test Manufacturer');
    const supplier = db.prepare('INSERT INTO suppliers (name, opening_payable_paisas, created_at) VALUES (?, ?, ?)').run('Reset Test Supplier', 250000, now);
    const medicine = db.prepare(`
      INSERT INTO medicines (
        name, generic_name, brand, manufacturer_id, category_id, barcode, description,
        purchase_price_paisas, tablet_price_paisas, strip_price_paisas, box_price_paisas,
        default_supplier_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'Catalogue Must Survive', 'Test Generic', 'Test Brand',
      Number(manufacturer.lastInsertRowid), Number(category.lastInsertRowid),
      'RESET-CATALOGUE-001', 'Keep every catalogue field intact',
      12345, 15000, 150000, 1500000, Number(supplier.lastInsertRowid), now
    );
    const medicineId = Number(medicine.lastInsertRowid);
    const catalogueBefore = db.prepare('SELECT * FROM medicines WHERE id = ?').get(medicineId);
    const categoriesBefore = db.prepare('SELECT * FROM medicine_categories ORDER BY id').all();
    const manufacturersBefore = db.prepare('SELECT * FROM manufacturers ORDER BY id').all();

    const customer = db.prepare('INSERT INTO customers (name, created_at) VALUES (?, ?)').run('Reset Test Customer', now);
    const customerId = Number(customer.lastInsertRowid);
    const batch = db.prepare(`
      INSERT INTO medicine_batches
        (medicine_id, batch_number, expiry_date, purchase_cost_paisas, cost_per_base_x100,
         initial_qty_base, qty_base, supplier_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(medicineId, 'RESET-BATCH-1', '2030-12-31', 10000, 10000, 20, 20, Number(supplier.lastInsertRowid), now);
    const batchId = Number(batch.lastInsertRowid);
    const purchase = db.prepare(`
      INSERT INTO purchases (purchase_no, supplier_id, purchase_date, total_paisas, user_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run('RESET-PUR-1', Number(supplier.lastInsertRowid), '2026-12-23', 20000, admin.id, now);
    const purchaseId = Number(purchase.lastInsertRowid);
    db.prepare(`
      INSERT INTO purchase_items
        (purchase_id, medicine_id, batch_id, batch_number, expiry_date, unit, qty, qty_base, unit_cost_paisas, line_total_paisas)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(purchaseId, medicineId, batchId, 'RESET-BATCH-1', '2030-12-31', 'Tablet', 20, 20, 1000, 20000);
    db.prepare(`
      INSERT INTO stock_movements
        (medicine_id, batch_id, movement_type, qty_delta_base, balance_after_base, reference_type, reference_id, user_id, created_at)
      VALUES (?, ?, 'PURCHASE', 20, 20, 'PURCHASE', ?, ?, ?)
    `).run(medicineId, batchId, String(purchaseId), admin.id, now);
    const sale = db.prepare(`
      INSERT INTO sales (invoice_no, customer_id, sale_date, grand_total_paisas, user_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run('RESET-SALE-1', customerId, '2026-12-23', 5000, admin.id, now);
    const saleId = Number(sale.lastInsertRowid);
    db.prepare(`
      INSERT INTO sale_items (sale_id, medicine_id, unit, qty, qty_base, unit_price_paisas, line_total_paisas)
      VALUES (?, ?, 'Tablet', 1, 1, 5000, 5000)
    `).run(saleId, medicineId);
    db.prepare(`
      INSERT INTO customer_transactions (tx_ref, customer_id, tx_type, debit_paisas, user_id, created_at)
      VALUES ('RESET-CT-1', ?, 'SALE', 5000, ?, ?)
    `).run(customerId, admin.id, now);
    db.prepare(`
      INSERT INTO supplier_transactions (tx_ref, supplier_id, tx_type, credit_paisas, user_id, created_at)
      VALUES ('RESET-ST-1', ?, 'PURCHASE', 20000, ?, ?)
    `).run(Number(supplier.lastInsertRowid), admin.id, now);
    db.prepare(`
      INSERT INTO expenses (expense_ref, category, title, amount_paisas, payment_method, expense_date, user_id, created_at)
      VALUES ('RESET-EXP-1', 'Test', 'Reset test expense', 1000, 'CASH', '2026-12-23', ?, ?)
    `).run(admin.id, now);
    db.prepare(`
      INSERT INTO cashbook (tx_ref, tx_date, tx_type, direction, amount_paisas, payment_method, description, user_id, created_at)
      VALUES ('RESET-CASH-1', '2026-12-23', 'TEST', 'IN', 1000, 'CASH', 'Reset test cash', ?, ?)
    `).run(admin.id, now);
    db.prepare(`
      INSERT INTO daily_sessions (business_date, opening_cash_paisas, opened_at, opened_by)
      VALUES ('2026-12-23', 10000, ?, ?)
    `).run(now, admin.id);

    const userCountBefore = Number((db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c);
    const roleCountBefore = Number((db.prepare('SELECT COUNT(*) AS c FROM roles').get() as { c: number }).c);
    const settingsBefore = db.prepare('SELECT key, value FROM application_settings ORDER BY key').all();

    runInTransaction((tx) => clearBusinessDataPreservingMedicineCatalogue(tx));

    assert.deepEqual(db.prepare('SELECT * FROM medicines WHERE id = ?').get(medicineId), catalogueBefore);
    assert.deepEqual(db.prepare('SELECT * FROM medicine_categories ORDER BY id').all(), categoriesBefore);
    assert.deepEqual(db.prepare('SELECT * FROM manufacturers ORDER BY id').all(), manufacturersBefore);
    assert.equal(Number((db.prepare('SELECT COUNT(*) AS c FROM suppliers').get() as { c: number }).c), 1);
    assert.equal(Number((db.prepare('SELECT opening_payable_paisas FROM suppliers WHERE id = ?').get(Number(supplier.lastInsertRowid)) as { opening_payable_paisas: number }).opening_payable_paisas), 0);
    assert.equal(Number((db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c), userCountBefore);
    assert.equal(Number((db.prepare('SELECT COUNT(*) AS c FROM roles').get() as { c: number }).c), roleCountBefore);
    assert.deepEqual(db.prepare('SELECT key, value FROM application_settings ORDER BY key').all(), settingsBefore);

    for (const table of [
      'medicine_batches', 'stock_movements', 'purchases', 'purchase_items',
      'purchase_payments', 'purchase_returns', 'purchase_return_items',
      'sales', 'sale_items', 'sale_item_allocations', 'sale_payments',
      'sales_returns', 'sales_return_items', 'expenses', 'customer_transactions',
      'supplier_transactions', 'cashbook', 'held_sales', 'daily_sessions'
    ]) {
      const row = db.prepare(`SELECT COUNT(*) AS c FROM "${table}"`).get() as { c: number };
      assert.equal(Number(row.c), 0, `Expected ${table} to be cleared`);
    }
    const walkIn = db.prepare('SELECT name, opening_balance_paisas FROM customers WHERE is_walk_in = 1').get() as { name: string; opening_balance_paisas: number } | undefined;
    assert.ok(walkIn, 'Reset must recreate the Walk-in Customer');
    // Native SQLite returns null-prototype row objects; compare their values, not prototypes.
    assert.deepEqual({ ...walkIn }, { name: 'Walk-in Customer', opening_balance_paisas: 0 });
    assert.equal(Number((db.prepare('SELECT COUNT(*) AS c FROM customers').get() as { c: number }).c), 1);
  } finally {
    resetDbInstanceForTesting();
  }
});

import { findOpenDailySession } from './daily-session.ts';

test('CIH setup only blocks an OPEN session for the current business date', () => {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const fakeDb = {
    prepare(sql: string) {
      return {
        get(...params: unknown[]) {
          calls.push({ sql, params });
          return undefined;
        },
      };
    },
  } as unknown as Pick<import('./db.ts').DbLike, 'prepare'>;

  assert.equal(findOpenDailySession(fakeDb, '2027-01-02'), undefined);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /business_date\s*=\s*\?/);
  assert.match(calls[0].sql, /status\s*=\s*'OPEN'/);
  assert.deepEqual(calls[0].params, ['2027-01-02']);
});

test('CIH setup detects an OPEN session for the current business date', () => {
  const fakeDb = {
    prepare() {
      return { get() { return { id: 42 }; } };
    },
  } as unknown as Pick<import('./db.ts').DbLike, 'prepare'>;
  assert.deepEqual(findOpenDailySession(fakeDb, '2027-01-02'), { id: 42 });
});
