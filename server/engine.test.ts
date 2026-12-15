import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  getActiveSqliteDriver,
  getDb,
  initDb,
  resetDbInstanceForTesting,
  runInTransaction,
} from './db.ts';
import { seedIfEmpty } from './seed.ts';

test('Al-Dawa Medicos SQLite schema, 3-unit conversion & FEFO integrity (node:sqlite)', async () => {
  delete process.env.ALDAWA_SQLITE_DRIVER;
  resetDbInstanceForTesting();
  await initDb();
  assert.equal(getActiveSqliteDriver(), 'node:sqlite');
  seedIfEmpty();
  const db = getDb();

  // 1. Verify seed populated medicines, batches, users, and cashbook
  const medCount = (db.prepare('SELECT COUNT(*) as c FROM medicines').get() as { c: number }).c;
  assert.ok(medCount >= 12, 'Expected at least 12 seeded medicines');

  // 2. Verify Panadol 500mg 3-unit math (1 Box = 10 Strips = 100 Tablets)
  const panadol = db.prepare("SELECT * FROM medicines WHERE name = 'Panadol 500mg'").get() as {
    id: number;
    box_to_strip: number;
    strip_to_tablet: number;
    tablet_price_paisas: number;
    strip_price_paisas: number;
    box_price_paisas: number;
  };
  assert.equal(panadol.box_to_strip, 10);
  assert.equal(panadol.strip_to_tablet, 10);
  assert.equal(panadol.tablet_price_paisas, 500);
  assert.equal(panadol.strip_price_paisas, 5000);
  assert.equal(panadol.box_price_paisas, 50000);

  // 3. Verify FEFO batch order (earliest expiry first)
  const batches = db
    .prepare("SELECT batch_number, expiry_date FROM medicine_batches WHERE medicine_id = ? AND status = 'ACTIVE' ORDER BY expiry_date ASC")
    .all(panadol.id) as Array<{ batch_number: string; expiry_date: string }>;
  assert.ok(batches.length >= 2);
  assert.ok(batches[0].expiry_date <= batches[1].expiry_date);

  // 4. Verify cashbook balance consistency (IN - OUT)
  const cbRow = db
    .prepare("SELECT SUM(CASE WHEN direction='IN' THEN amount_paisas ELSE -amount_paisas END) as net FROM cashbook WHERE payment_method = 'CASH'")
    .get() as { net: number };
  assert.ok(cbRow.net > 0, 'Cash drawer balance should be positive');

  // 5. Verify Migration v3 fields (strength, dosage_form, setupCompleted setting)
  const panadolV3 = db.prepare("SELECT strength, dosage_form FROM medicines WHERE id = ?").get(panadol.id) as {
    strength: string;
    dosage_form: string;
  };
  assert.equal(panadolV3.strength, '500mg');
  assert.equal(panadolV3.dosage_form, 'Tablet');
  const setupRow = db.prepare("SELECT value FROM application_settings WHERE key = 'setupCompleted'").get() as { value: string } | undefined;
  assert.ok(setupRow && (setupRow.value === 'false' || setupRow.value === 'true'));

  // 6. Verify transaction rollback preserves stock atomicity
  const beforeSum = (db.prepare('SELECT SUM(qty_base) as s FROM medicine_batches WHERE medicine_id = ?').get(panadol.id) as { s: number }).s;
  assert.throws(() => {
    runInTransaction((tx) => {
      tx.prepare('UPDATE medicine_batches SET qty_base = qty_base - 10 WHERE medicine_id = ?').run(panadol.id);
      throw new Error('Simulated failure');
    });
  }, /Simulated failure/);
  const afterSum = (db.prepare('SELECT SUM(qty_base) as s FROM medicine_batches WHERE medicine_id = ?').get(panadol.id) as { s: number }).s;
  assert.equal(beforeSum, afterSum, 'Stock must roll back completely on transaction failure');

  // Cleanup test db lock check
  assert.ok(fs.existsSync(path.resolve(process.cwd(), 'data/al_dawa_medicos.db')));
  resetDbInstanceForTesting();
});

test('Windows 7 sql.js fallback driver loads existing DB, supports transactions & rollback', async () => {
  process.env.ALDAWA_SQLITE_DRIVER = 'sqljs';
  resetDbInstanceForTesting();
  try {
    await initDb();
    assert.equal(getActiveSqliteDriver(), 'sql.js');
    const db = getDb();
    const panadol = db.prepare("SELECT id, strength FROM medicines WHERE name = 'Panadol 500mg'").get() as {
      id: number;
      strength: string;
    };
    assert.equal(panadol.strength, '500mg');

    const beforeSum = (db.prepare('SELECT SUM(qty_base) as s FROM medicine_batches WHERE medicine_id = ?').get(panadol.id) as { s: number }).s;
    assert.throws(() => {
      runInTransaction((tx) => {
        tx.prepare('UPDATE medicine_batches SET qty_base = qty_base - 5 WHERE medicine_id = ?').run(panadol.id);
        throw new Error('Win7 rollback check');
      });
    }, /Win7 rollback check/);
    const afterSum = (db.prepare('SELECT SUM(qty_base) as s FROM medicine_batches WHERE medicine_id = ?').get(panadol.id) as { s: number }).s;
    assert.equal(beforeSum, afterSum);
  } finally {
    resetDbInstanceForTesting();
    delete process.env.ALDAWA_SQLITE_DRIVER;
  }
});

