import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getActiveSqliteDriver,
  getDb,
  initDb,
  resetDbInstanceForTesting,
  runInTransaction,
} from './db.ts';
import { seedIfEmpty } from './seed.ts';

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
  } finally {
    resetDbInstanceForTesting();
    delete process.env.ALDAWA_SQLITE_DRIVER;
  }
});
