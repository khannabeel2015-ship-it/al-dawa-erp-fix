import { hashPassword } from './crypto.ts';
import { getDb, getDefaultBackupDir, runInTransaction } from './db.ts';
import type { PermissionKey } from '../src/types.ts';

const ALL_PERMISSIONS: PermissionKey[] = [
  'pos', 'sales', 'purchases', 'medicines', 'stock_adjustment', 'discounts',
  'returns', 'customers', 'suppliers', 'expenses', 'reports', 'settings',
  'backup', 'users',
];

const CASHIER_PERMISSIONS: PermissionKey[] = [
  'pos', 'sales', 'medicines', 'discounts', 'returns', 'customers',
];

/**
 * Creates only the minimum records required to sign in and start using a
 * genuinely empty pharmacy database. Never seed demo medicines, batches,
 * purchases, sales, expenses, opening balances, customers, or suppliers.
 */
export function seedIfEmpty(): void {
  const db = getDb();
  const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  if (userCount > 0) return;

  runInTransaction((tx) => {
    const nowIso = new Date().toISOString();

    const adminRole = tx.prepare(
      'INSERT INTO roles (name, description, permissions_json) VALUES (?, ?, ?)'
    ).run('Administrator', 'Full system access', JSON.stringify(ALL_PERMISSIONS));

    const cashierRole = tx.prepare(
      'INSERT INTO roles (name, description, permissions_json) VALUES (?, ?, ?)'
    ).run('Cashier', 'Counter POS access', JSON.stringify(CASHIER_PERMISSIONS));

    tx.prepare(
      'INSERT INTO users (username, full_name, password_hash, role_id, active, created_at) VALUES (?, ?, ?, ?, 1, ?)'
    ).run('admin', 'Administrator', hashPassword('admin123'), Number(adminRole.lastInsertRowid), nowIso);

    tx.prepare(
      'INSERT INTO users (username, full_name, password_hash, role_id, active, created_at) VALUES (?, ?, ?, ?, 1, ?)'
    ).run('cashier', 'Cashier', hashPassword('cashier123'), Number(cashierRole.lastInsertRowid), nowIso);

    const defaults: Record<string, string> = {
      pharmacyName: 'AL-DAWA MEDICOS',
      pharmacyAddress: 'Aqsa Masjid, Main Mominabad Road, Karachi',
      pharmacyPhone: '',
      pharmacyLogoUrl: '/assets/aistudio/WhatsApp_Image_2026-12-14_at_6.13.51_PM_1ff17390.jpeg',
      receiptSize: '80mm',
      printerName: '',
      backupDirectory: getDefaultBackupDir(),
      autoBackupAfterSale: 'true',
      autoBackupDaily: 'true',
      currencyCode: 'PKR',
      dateFormat: 'YYYY-MM-DD',
      maxDiscountPercent: '15',
      profitProtectionEnabled: 'true',
      allowNegativeStock: 'false',
      allowExpiredSaleOverride: 'false',
      lowStockDefaultThreshold: '100',
      expiryAlertDays: '60',
      defaultTaxPercent: '0',
      theme: 'light',
      setupCompleted: 'false',
    };

    const insertSetting = tx.prepare(
      'INSERT OR IGNORE INTO application_settings (key, value) VALUES (?, ?)'
    );
    for (const [key, value] of Object.entries(defaults)) {
      insertSetting.run(key, value);
    }

    // One neutral walk-in customer is needed by the POS. It has no balance.
    tx.prepare(
      `INSERT INTO customers
       (name, phone, address, opening_balance_paisas, credit_limit_paisas, notes, is_walk_in, created_at)
       VALUES (?, ?, ?, 0, 0, ?, 1, ?)`
    ).run('Walk-in Customer', '', '', '', nowIso);

    tx.prepare(
      `INSERT INTO audit_logs
       (user_id, username, action, entity_type, entity_id, details, created_at)
       VALUES (1, 'admin', 'SYSTEM_INIT', 'database', 'v1',
       'Initialized a clean Al-Dawa Medicos database; no demo business records were added', ?)`
    ).run(nowIso);
  });
}
