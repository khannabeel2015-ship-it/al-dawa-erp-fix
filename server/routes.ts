import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { hashPassword, signSessionToken, verifyPassword, verifySessionToken } from './crypto.ts';
import {
  clearBusinessDataPreservingMedicineCatalogue,
  createDatabaseBackup,
  getDb,
  restoreDatabaseFromFile,
  runInTransaction,
  writeAuditLog,
} from './db.ts';
import type { AppSettings, PaymentMethod, PermissionKey, SellingUnit } from '../src/types.ts';
import { getBusinessDate, shiftBusinessDate } from './business-date.ts';
import { calculatePurchaseLineAmounts } from './purchase-pricing.ts';
import { calculateProfitSummary } from './financial-metrics.ts';

interface AuthedUser {
  id: number;
  username: string;
  fullName: string;
  roleId: number;
  roleName: string;
  permissions: PermissionKey[];
}

interface AuthedRequest extends Request {
  user?: AuthedUser;
}

function getSettingsMap(): AppSettings {
  const db = getDb();
  const rows = db.prepare('SELECT key, value FROM application_settings').all() as Array<{ key: string; value: string }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    pharmacyName: map.get('pharmacyName') || 'AL-DAWA MEDICOS',
    pharmacyAddress: map.get('pharmacyAddress') || 'Aqsa Masjid, Main Mominabad Road, Karachi',
    pharmacyPhone: map.get('pharmacyPhone') || '',
    pharmacyLogoUrl: map.get('pharmacyLogoUrl') || '/assets/aistudio/WhatsApp_Image_2026-12-14_at_6.13.51_PM_1ff17390.jpeg',
    receiptSize: (map.get('receiptSize') as '58mm' | '80mm') || '80mm',
    printerName: map.get('printerName') || 'POS-80 Thermal Receipt Printer',
    backupDirectory: map.get('backupDirectory') || '',
    autoBackupAfterSale: map.get('autoBackupAfterSale') !== 'false',
    autoBackupDaily: map.get('autoBackupDaily') !== 'false',
    currencyCode: map.get('currencyCode') || 'PKR',
    dateFormat: map.get('dateFormat') || 'YYYY-MM-DD',
    maxDiscountPercent: Number(map.get('maxDiscountPercent') ?? '15'),
    profitProtectionEnabled: map.get('profitProtectionEnabled') !== 'false',
    allowNegativeStock: map.get('allowNegativeStock') === 'true',
    allowExpiredSaleOverride: map.get('allowExpiredSaleOverride') === 'true',
    lowStockDefaultThreshold: Number(map.get('lowStockDefaultThreshold') ?? '100'),
    expiryAlertDays: Number(map.get('expiryAlertDays') ?? '60'),
    defaultTaxPercent: Number(map.get('defaultTaxPercent') ?? '0'),
    theme: 'light',
    setupCompleted: map.get('setupCompleted') === 'true',
  };
}

function loadUserById(userId: number): AuthedUser | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.role_id, u.active, r.name as role_name, r.permissions_json
       FROM users u JOIN roles r ON u.role_id = r.id WHERE u.id = ?`
    )
    .get(userId) as
    | { id: number; username: string; full_name: string; role_id: number; active: number; role_name: string; permissions_json: string }
    | undefined;
  if (!row || row.active !== 1) return null;
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    roleId: row.role_id,
    roleName: row.role_name,
    permissions: JSON.parse(row.permissions_json) as PermissionKey[],
  };
}

function authMiddleware(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  const user = loadUserById(payload.userId);
  if (!user) {
    res.status(401).json({ error: 'Account is inactive or not found.' });
    return;
  }
  req.user = user;
  next();
}

function requirePerm(perm: PermissionKey) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (req.user.roleName === 'Administrator' || req.user.permissions.includes(perm)) {
      next();
      return;
    }
    res.status(403).json({ error: `Permission denied: requires '${perm}' capability.` });
  };
}

function ensureSellingUnitEnabled(unit: SellingUnit, unit2Enabled: number, unit3Enabled: number): void {
  if (unit === 'STRIP' && unit2Enabled === 0) throw new Error('This medicine has its second selling unit disabled.');
  if (unit === 'BOX' && unit3Enabled === 0) throw new Error('This medicine has its third selling unit disabled.');
}

function getUnitFactor(unit: SellingUnit, boxToStrip: number, stripToTablet: number): number {
  if (unit === 'BOX') return boxToStrip * stripToTablet;
  if (unit === 'STRIP') return stripToTablet;
  return 1;
}

function genSeqRef(prefix: string): string {
  const ts = Date.now().toString(36).toUpperCase();
  const rnd = Math.floor(100 + Math.random() * 900);
  return `${prefix}-${ts}-${rnd}`;
}

function mapDailySession(row: Record<string, unknown> | undefined) {
  if (!row) return null;
  return {
    id: Number(row.id),
    businessDate: String(row.business_date),
    openingCashPaisas: Number(row.opening_cash_paisas),
    openedAt: String(row.opened_at),
    openedBy: Number(row.opened_by),
    status: String(row.status),
    closingExpectedPaisas: row.closing_expected_paisas == null ? null : Number(row.closing_expected_paisas),
    closingActualPaisas: row.closing_actual_paisas == null ? null : Number(row.closing_actual_paisas),
    closingDifferencePaisas: row.closing_difference_paisas == null ? null : Number(row.closing_difference_paisas),
    closedAt: row.closed_at == null ? null : String(row.closed_at),
    closedBy: row.closed_by == null ? null : Number(row.closed_by),
    openingNotes: String(row.opening_notes || ''),
    closingNotes: String(row.closing_notes || ''),
  };
}

export function createApiRouter(): express.Router {
  const router = express.Router();

  // --- AUTH ---
  router.post('/auth/login', (req: Request, res: Response) => {
    const { username, password } = req.body as { username?: string; password?: string };
    if (!username || !password) {
      res.status(400).json({ error: 'Username and password are required.' });
      return;
    }
    const db = getDb();
    const row = db
      .prepare(
        `SELECT u.id, u.username, u.full_name, u.password_hash, u.role_id, u.active, r.name as role_name, r.permissions_json
         FROM users u JOIN roles r ON u.role_id = r.id WHERE lower(u.username) = lower(?)`
      )
      .get(username.trim()) as
      | {
          id: number;
          username: string;
          full_name: string;
          password_hash: string;
          role_id: number;
          active: number;
          role_name: string;
          permissions_json: string;
        }
      | undefined;

    if (!row || !verifyPassword(password, row.password_hash)) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }
    if (row.active !== 1) {
      res.status(403).json({ error: 'This user account is deactivated.' });
      return;
    }

    const nowIso = new Date().toISOString();
    db.prepare('UPDATE users SET last_login = ? WHERE id = ?').run(nowIso, row.id);
    writeAuditLog(db, row.id, row.username, 'USER_LOGIN', 'user', row.id, `Signed in (${row.role_name})`);

    const token = signSessionToken({ userId: row.id, username: row.username, roleId: row.role_id });
    res.json({
      token,
      user: {
        id: row.id,
        username: row.username,
        fullName: row.full_name,
        roleId: row.role_id,
        roleName: row.role_name,
        permissions: JSON.parse(row.permissions_json),
        lastLogin: nowIso,
      },
      settings: getSettingsMap(),
    });
  });

  router.get('/auth/me', authMiddleware, (req: AuthedRequest, res: Response) => {
    res.json({ user: req.user, settings: getSettingsMap() });
  });

  router.post('/auth/logout', authMiddleware, (req: AuthedRequest, res: Response) => {
    const db = getDb();
    if (req.user) {
      writeAuditLog(db, req.user.id, req.user.username, 'USER_LOGOUT', 'user', req.user.id, 'User signed out');
    }
    res.json({ ok: true });
  });

  // Protect all remaining routes
  router.use(authMiddleware);

  // --- SETTINGS ---
  router.get('/settings', (_req: AuthedRequest, res: Response) => {
    res.json(getSettingsMap());
  });

  router.put('/settings', requirePerm('settings'), (req: AuthedRequest, res: Response) => {
    const body = req.body as Partial<AppSettings>;
    const numericSettings: Array<{ key: keyof AppSettings; min: number; max: number; integer?: boolean }> = [
      { key: 'maxDiscountPercent', min: 0, max: 100 },
      { key: 'defaultTaxPercent', min: 0, max: 100 },
      { key: 'lowStockDefaultThreshold', min: 0, max: 100000000, integer: true },
      { key: 'expiryAlertDays', min: 0, max: 3650, integer: true },
    ];
    for (const rule of numericSettings) {
      const value = body[rule.key];
      if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < rule.min || value > rule.max || (rule.integer && !Number.isSafeInteger(value)))) {
        res.status(400).json({ error: `Invalid setting value for ${rule.key}.` });
        return;
      }
    }
    const booleanSettings: Array<keyof AppSettings> = ['autoBackupAfterSale', 'autoBackupDaily', 'profitProtectionEnabled', 'allowNegativeStock', 'allowExpiredSaleOverride', 'setupCompleted'];
    for (const key of booleanSettings) {
      if (body[key] !== undefined && typeof body[key] !== 'boolean') {
        res.status(400).json({ error: `Setting ${key} must be true or false.` });
        return;
      }
    }
    if (body.receiptSize !== undefined && !['58mm', '80mm'].includes(String(body.receiptSize))) {
      res.status(400).json({ error: 'Receipt size must be 58mm or 80mm.' });
      return;
    }
    const allowedKeys: Array<keyof AppSettings> = [
      'pharmacyName',
      'pharmacyAddress',
      'pharmacyPhone',
      'pharmacyLogoUrl',
      'receiptSize',
      'printerName',
      'backupDirectory',
      'autoBackupAfterSale',
      'autoBackupDaily',
      'currencyCode',
      'dateFormat',
      'maxDiscountPercent',
      'profitProtectionEnabled',
      'allowNegativeStock',
      'allowExpiredSaleOverride',
      'lowStockDefaultThreshold',
      'expiryAlertDays',
      'defaultTaxPercent',
      'setupCompleted',
    ];

    runInTransaction((tx) => {
      const stmt = tx.prepare(
        `INSERT INTO application_settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      );
      for (const k of allowedKeys) {
        if (body[k] !== undefined) {
          stmt.run(k, String(body[k]));
        }
      }
      writeAuditLog(tx, req.user!.id, req.user!.username, 'UPDATE_SETTINGS', 'settings', 'app', 'Updated application settings');
    });
    res.json(getSettingsMap());
  });

  // --- DASHBOARD ---
  router.get('/dashboard', (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const settings = getSettingsMap();
    const preset = String(req.query.preset || 'today');
    const todayStr = getBusinessDate();

    let fromDate = todayStr;
    let toDate = todayStr;
    if (preset === 'yesterday') {
      const y = shiftBusinessDate(todayStr, -1);
      fromDate = y;
      toDate = y;
    } else if (preset === 'week') {
      fromDate = shiftBusinessDate(todayStr, -6);
    } else if (preset === 'month') {
      fromDate = `${todayStr.slice(0, 7)}-01`;
    } else if (preset === 'custom' && req.query.from && req.query.to) {
      fromDate = String(req.query.from);
      toDate = String(req.query.to);
    }

    const salesAgg = db
      .prepare(
        `SELECT COALESCE(SUM(subtotal_paisas - discount_paisas), 0) as total_sales,
                COALESCE(SUM(total_cogs_paisas), 0) as total_cogs
         FROM sales WHERE sale_date BETWEEN ? AND ?`
      )
      .get(fromDate, toDate) as { total_sales: number; total_cogs: number };

    const returnsAgg = db
      .prepare(
        `SELECT COALESCE(SUM(sri.line_total_paisas), 0) as total_returns,
                COALESCE(SUM(sri.cogs_reversed_paisas), 0) as reversed_cogs
         FROM sales_returns sr
         LEFT JOIN sales_return_items sri ON sri.sales_return_id = sr.id
         WHERE sr.return_date BETWEEN ? AND ?`
      )
      .get(fromDate, toDate) as { total_returns: number; reversed_cogs: number };

    const purchasesAgg = db
      .prepare(`SELECT COALESCE(SUM(total_paisas), 0) as total_purchases FROM purchases WHERE purchase_date BETWEEN ? AND ?`)
      .get(fromDate, toDate) as { total_purchases: number };

    const expensesAgg = db
      .prepare(`SELECT COALESCE(SUM(amount_paisas), 0) as total_expenses FROM expenses WHERE expense_date BETWEEN ? AND ?`)
      .get(fromDate, toDate) as { total_expenses: number };

    const cashInHandRow = db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN direction='IN' THEN amount_paisas ELSE -amount_paisas END), 0) as cash_balance
         FROM cashbook WHERE payment_method = 'CASH'`
      )
      .get() as { cash_balance: number };

    const receivablesRow = db
      .prepare(
        `SELECT COALESCE(SUM(c.opening_balance_paisas + COALESCE(tx.net_delta, 0)), 0) as total_receivables
         FROM customers c
         LEFT JOIN (
           SELECT customer_id, SUM(debit_paisas - credit_paisas) as net_delta
           FROM customer_transactions WHERE tx_type != 'OPENING'
           GROUP BY customer_id
         ) tx ON tx.customer_id = c.id`
      )
      .get() as { total_receivables: number };

    const payablesRow = db
      .prepare(
        `SELECT COALESCE(SUM(s.opening_payable_paisas + COALESCE(tx.net_delta, 0)), 0) as total_payables
         FROM suppliers s
         LEFT JOIN (
           SELECT supplier_id, SUM(credit_paisas - debit_paisas) as net_delta
           FROM supplier_transactions WHERE tx_type != 'OPENING'
           GROUP BY supplier_id
         ) tx ON tx.supplier_id = s.id`
      )
      .get() as { total_payables: number };

    const medStocks = db
      .prepare(
        `SELECT m.id, m.min_stock_base,
                COALESCE(SUM(CASE WHEN b.status = 'ACTIVE' AND b.expiry_date >= ? THEN b.qty_base ELSE 0 END), 0) as active_stock,
                COALESCE(SUM(CASE WHEN b.status = 'ACTIVE' AND b.expiry_date >= ? THEN ROUND(b.qty_base * b.cost_per_base_x100 / 100.0) ELSE 0 END), 0) as val_paisas
         FROM medicines m
         LEFT JOIN medicine_batches b ON b.medicine_id = m.id
         WHERE m.status = 'ACTIVE'
         GROUP BY m.id`
      )
      .all(todayStr, todayStr) as Array<{ id: number; min_stock_base: number; active_stock: number; val_paisas: number }>;

    let lowStockCount = 0;
    let outOfStockCount = 0;
    let healthyCount = 0;
    let totalValuationPaisas = 0;
    for (const ms of medStocks) {
      totalValuationPaisas += ms.val_paisas;
      if (ms.active_stock <= 0) {
        outOfStockCount++;
      } else if (ms.active_stock <= ms.min_stock_base) {
        lowStockCount++;
      } else {
        healthyCount++;
      }
    }

    const alertHorizon = shiftBusinessDate(todayStr, Math.max(0, Math.trunc(settings.expiryAlertDays || 0)));
    const expiryCounts = db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN qty_base > 0 AND expiry_date < ? THEN 1 ELSE 0 END), 0) as expired_cnt,
           COALESCE(SUM(CASE WHEN qty_base > 0 AND expiry_date >= ? AND expiry_date <= ? THEN 1 ELSE 0 END), 0) as soon_cnt
         FROM medicine_batches WHERE status IN ('ACTIVE', 'EXPIRED')`
      )
      .get(todayStr, todayStr, alertHorizon) as { expired_cnt: number; soon_cnt: number };

    const recentSalesRows = db
      .prepare(
        `SELECT s.*, c.name as customer_name, c.phone as customer_phone, u.full_name as cashier_name
         FROM sales s
         JOIN customers c ON s.customer_id = c.id
         JOIN users u ON s.user_id = u.id
         ORDER BY s.id DESC LIMIT 8`
      )
      .all() as Array<Record<string, unknown>>;

    const recentPurchaseRows = db
      .prepare(
        `SELECT p.*, s.name as supplier_name, u.full_name as created_by
         FROM purchases p
         JOIN suppliers s ON p.supplier_id = s.id
         JOIN users u ON p.user_id = u.id
         ORDER BY p.id DESC LIMIT 8`
      )
      .all() as Array<Record<string, unknown>>;

    // 7-day sales chart series
    const salesSeries: Array<{ label: string; salesPaisas: number; profitPaisas: number }> = [];
    for (let i = 6; i >= 0; i--) {
      const d = shiftBusinessDate(todayStr, -i);
      const dayRow = db
        .prepare(
          `SELECT COALESCE(SUM(subtotal_paisas - discount_paisas), 0) as s, COALESCE(SUM(total_cogs_paisas), 0) as c
           FROM sales WHERE sale_date = ?`
        )
        .get(d) as { s: number; c: number };
      const dayReturns = db.prepare(
        `SELECT COALESCE(SUM(sri.line_total_paisas), 0) as r,
                COALESCE(SUM(sri.cogs_reversed_paisas), 0) as rc
         FROM sales_returns sr LEFT JOIN sales_return_items sri ON sri.sales_return_id = sr.id
         WHERE sr.return_date = ?`
      ).get(d) as { r: number; rc: number };
      const dayProfit = calculateProfitSummary({
        salesSubtotalPaisas: dayRow.s,
        salesDiscountPaisas: 0,
        returnedNetSalesPaisas: dayReturns.r,
        salesCogsPaisas: dayRow.c,
        reversedCogsPaisas: dayReturns.rc,
      });
      salesSeries.push({
        label: d.slice(5),
        salesPaisas: dayProfit.netSalesPaisas,
        profitPaisas: dayProfit.grossProfitPaisas,
      });
    }

    // Last 6 months performance series
    const monthlySeries: Array<{ month: string; salesPaisas: number; purchasesPaisas: number; expensesPaisas: number }> = [];
    const [businessYear, businessMonth] = todayStr.split('-').map(Number);
    for (let m = 5; m >= 0; m--) {
      const dt = new Date(Date.UTC(businessYear, businessMonth - 1 - m, 1));
      const ym = dt.toISOString().slice(0, 7);
      const monthStart = `${ym}-01`;
      const monthEnd = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
      const sRow = db.prepare(`SELECT COALESCE(SUM(subtotal_paisas - discount_paisas), 0) as v FROM sales WHERE sale_date >= ? AND sale_date < ?`).get(monthStart, monthEnd) as { v: number };
      const pRow = db.prepare(`SELECT COALESCE(SUM(total_paisas), 0) as v FROM purchases WHERE purchase_date >= ? AND purchase_date < ?`).get(monthStart, monthEnd) as { v: number };
      const eRow = db.prepare(`SELECT COALESCE(SUM(amount_paisas), 0) as v FROM expenses WHERE expense_date >= ? AND expense_date < ?`).get(monthStart, monthEnd) as { v: number };
      monthlySeries.push({
        month: ym,
        salesPaisas: sRow.v,
        purchasesPaisas: pRow.v,
        expensesPaisas: eRow.v,
      });
    }

    const profitSummary = calculateProfitSummary({
      salesSubtotalPaisas: salesAgg.total_sales,
      salesDiscountPaisas: 0,
      returnedNetSalesPaisas: returnsAgg.total_returns,
      salesCogsPaisas: salesAgg.total_cogs,
      reversedCogsPaisas: returnsAgg.reversed_cogs,
    });
    const netSales = profitSummary.netSalesPaisas;
    const grossProfitPaisas = profitSummary.grossProfitPaisas;
    const netProfitPaisas = grossProfitPaisas - expensesAgg.total_expenses;

    res.json({
      salesTotalPaisas: netSales,
      grossProfitPaisas,
      netProfitPaisas,
      purchasesTotalPaisas: purchasesAgg.total_purchases,
      cashInHandPaisas: cashInHandRow.cash_balance,
      customerReceivablesPaisas: Math.max(0, receivablesRow.total_receivables),
      supplierPayablesPaisas: Math.max(0, payablesRow.total_payables),
      expensesTotalPaisas: expensesAgg.total_expenses,
      totalMedicines: medStocks.length,
      lowStockCount,
      expiringSoonCount: expiryCounts.soon_cnt,
      expiredCount: expiryCounts.expired_cnt,
      outOfStockCount,
      recentSales: recentSalesRows.map(mapSaleRow),
      recentPurchases: recentPurchaseRows.map((r) => ({
        id: Number(r.id),
        purchaseNo: String(r.purchase_no),
        supplierId: Number(r.supplier_id),
        supplierName: String(r.supplier_name),
        supplierInvoiceNo: String(r.supplier_invoice_no),
        purchaseDate: String(r.purchase_date),
        subtotalPaisas: Number(r.subtotal_paisas),
        discountPaisas: Number(r.discount_paisas),
        taxPaisas: Number(r.tax_paisas),
        totalPaisas: Number(r.total_paisas),
        paidPaisas: Number(r.paid_paisas),
        outstandingPaisas: Math.max(0, Number(r.total_paisas) - Number(r.paid_paisas)),
        paymentMethod: String(r.payment_method),
        notes: String(r.notes || ''),
        userId: Number(r.user_id),
        createdBy: String(r.created_by),
        createdAt: String(r.created_at),
      })),
      salesSeries,
      monthlySeries,
      inventoryOverview: {
        healthyCount,
        lowStockCount,
        outOfStockCount,
        totalValuationPaisas,
      },
    });
  });

  // --- MEDICINES, CATEGORIES, MANUFACTURERS ---
  router.get('/medicines/meta', (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const categories = db.prepare('SELECT id, name FROM medicine_categories ORDER BY name').all();
    const manufacturers = db.prepare('SELECT id, name FROM manufacturers ORDER BY name').all();
    res.json({ categories, manufacturers });
  });

  router.post('/medicines/categories', requirePerm('medicines'), (req: AuthedRequest, res: Response) => {
    const { name } = req.body as { name?: string };
    if (!name?.trim()) {
      res.status(400).json({ error: 'Category name is required.' });
      return;
    }
    const db = getDb();
    const result = db.prepare('INSERT OR IGNORE INTO medicine_categories (name) VALUES (?)').run(name.trim());
    res.json({ id: Number(result.lastInsertRowid), name: name.trim() });
  });

  router.post('/medicines/manufacturers', requirePerm('medicines'), (req: AuthedRequest, res: Response) => {
    const { name } = req.body as { name?: string };
    if (!name?.trim()) {
      res.status(400).json({ error: 'Manufacturer name is required.' });
      return;
    }
    const db = getDb();
    const result = db.prepare('INSERT OR IGNORE INTO manufacturers (name) VALUES (?)').run(name.trim());
    res.json({ id: Number(result.lastInsertRowid), name: name.trim() });
  });

  router.get('/medicines', (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const q = String(req.query.q || '').trim();
    const todayStr = getBusinessDate();

    let where = '1=1';
    const params: Array<string | number> = [];
    const idsParam = String(req.query.ids || '').trim();
    if (idsParam) {
      const ids = idsParam.split(',').map((value) => Number(value.trim()));
      if (ids.length > 100 || ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
        res.status(400).json({ error: 'Medicine IDs must be a comma-separated list of up to 100 valid IDs.' });
        return;
      }
      where += ` AND m.id IN (${ids.map(() => '?').join(',')})`;
      params.push(...ids);
    }
    if (q) {
      where += ' AND (lower(m.name) LIKE lower(?) OR lower(m.generic_name) LIKE lower(?) OR lower(m.strength) LIKE lower(?) OR lower(m.brand) LIKE lower(?) OR m.barcode LIKE ?)';
      const pat = `%${q}%`;
      params.push(pat, pat, pat, pat, pat);
    }
    const requestedStatus = String(req.query.status || '').toUpperCase();
    if (requestedStatus === 'ACTIVE' || requestedStatus === 'INACTIVE') {
      where += ' AND m.status = ?';
      params.push(requestedStatus);
    }
    const requestedLimit = Number(req.query.limit);
    const limitSql = Number.isInteger(requestedLimit) && requestedLimit > 0
      ? ' LIMIT ?'
      : '';
    if (limitSql) params.push(Math.min(requestedLimit, 100));

    const rows = db
      .prepare(
        `SELECT m.*,
                COALESCE(c.name, 'General') as category_name,
                COALESCE(mf.name, '-') as manufacturer_name,
                COALESCE(s.name, '-') as default_supplier_name,
                COALESCE(bs.total_stock_base, 0) as total_stock_base,
                bs.nearest_expiry as nearest_expiry
         FROM medicines m
         LEFT JOIN medicine_categories c ON m.category_id = c.id
         LEFT JOIN manufacturers mf ON m.manufacturer_id = mf.id
         LEFT JOIN suppliers s ON m.default_supplier_id = s.id
         LEFT JOIN (
           SELECT medicine_id,
                  SUM(CASE WHEN expiry_date >= ? THEN qty_base ELSE 0 END) as total_stock_base,
                  MIN(CASE WHEN qty_base > 0 AND expiry_date >= ? THEN expiry_date END) as nearest_expiry
           FROM medicine_batches
           WHERE status = 'ACTIVE'
           GROUP BY medicine_id
         ) bs ON bs.medicine_id = m.id
         WHERE ${where}
         ORDER BY m.name ASC${limitSql}`
      )
      .all(todayStr, todayStr, ...params) as Array<Record<string, unknown>>;

    res.json(
      rows.map((r) => ({
        id: Number(r.id),
        name: String(r.name),
        genericName: String(r.generic_name),
        strength: String(r.strength || ''),
        dosageForm: String(r.dosage_form || 'Tablet'),
        brand: String(r.brand),
        manufacturerId: r.manufacturer_id ? Number(r.manufacturer_id) : null,
        manufacturerName: String(r.manufacturer_name),
        categoryId: r.category_id ? Number(r.category_id) : null,
        categoryName: String(r.category_name),
        barcode: String(r.barcode),
        description: String(r.description),
        purchasePricePaisas: Number(r.purchase_price_paisas),
        tabletPricePaisas: Number(r.tablet_price_paisas),
        stripPricePaisas: Number(r.strip_price_paisas),
        boxPricePaisas: Number(r.box_price_paisas),
        boxToStrip: Number(r.box_to_strip),
        stripToTablet: Number(r.strip_to_tablet),
        baseUnitName: String(r.base_unit_name || 'Tablet'),
        unit2Enabled: Number(r.unit2_enabled ?? 1) === 1,
        unit2Name: String(r.unit2_name || 'Strip'),
        unit2Factor: Number(r.unit2_factor || r.strip_to_tablet || 10),
        unit3Enabled: Number(r.unit3_enabled ?? 1) === 1,
        unit3Name: String(r.unit3_name || 'Box'),
        unit3Factor: Number(r.unit3_factor || r.box_to_strip || 10),
        defaultSupplierId: r.default_supplier_id ? Number(r.default_supplier_id) : null,
        defaultSupplierName: String(r.default_supplier_name),
        minStockBase: Number(r.min_stock_base),
        rackLocation: String(r.rack_location),
        taxPercent: Number(r.tax_percent),
        status: String(r.status),
        totalStockBase: Number(r.total_stock_base),
        nearestExpiry: r.nearest_expiry ? String(r.nearest_expiry) : null,
      }))
    );
  });

  router.post('/medicines/activate-priced-inactive', requirePerm('medicines'), (req: AuthedRequest, res: Response) => {
    const db = getDb();
    try {
      const result = runInTransaction((tx) => {
        const eligible = tx.prepare(`
          SELECT id FROM medicines
          WHERE status = 'INACTIVE'
            AND CASE
              WHEN unit3_enabled = 1 THEN box_price_paisas > 0
              WHEN unit2_enabled = 1 THEN strip_price_paisas > 0
              ELSE tablet_price_paisas > 0
            END
        `).all() as Array<{ id: number }>;
        const skipped = tx.prepare(`
          SELECT COUNT(*) AS count FROM medicines
          WHERE status = 'INACTIVE'
            AND NOT CASE
              WHEN unit3_enabled = 1 THEN box_price_paisas > 0
              WHEN unit2_enabled = 1 THEN strip_price_paisas > 0
              ELSE tablet_price_paisas > 0
            END
        `).get() as { count: number };
        if (eligible.length > 0) {
          tx.prepare(`
            UPDATE medicines SET status = 'ACTIVE'
            WHERE status = 'INACTIVE'
              AND CASE
                WHEN unit3_enabled = 1 THEN box_price_paisas > 0
                WHEN unit2_enabled = 1 THEN strip_price_paisas > 0
                ELSE tablet_price_paisas > 0
              END
          `).run();
          writeAuditLog(tx, req.user!.id, req.user!.username, 'ACTIVATE_MEDICINES', 'medicine', 'bulk',
            `Activated ${eligible.length} inactive medicines with valid retail prices`);
        }
        return { activated: eligible.length, skippedNoRetailPrice: Number(skipped.count) };
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: 'Could not activate medicines: ' + (err as Error).message });
    }
  });

  router.post('/medicines', requirePerm('medicines'), (req: AuthedRequest, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const name = String(body.name || '').trim();
    const barcode = String(body.barcode || '').trim();
    const boxToStrip = Math.max(1, Number(body.unit3Factor || body.boxToStrip || 1));
    const stripToTablet = Math.max(1, Number(body.unit2Factor || body.stripToTablet || 1));
    const dosageForm = String(body.dosageForm || 'Tablet').trim();
    const baseUnitName = String(body.baseUnitName || 'Tablet').trim();
    // Respect the explicit unit toggles for every dosage form. Non-tablet
    // medicines default to one unit in the UI, but users may enable custom
    // selling packs such as a carton of bottles or a pack of tubes.
    const unit2Enabled = body.unit2Enabled !== false ? 1 : 0;
    const unit2Name = unit2Enabled ? String(body.unit2Name || 'Unit 2').trim() : '';
    const unit3Enabled = unit2Enabled && body.unit3Enabled !== false ? 1 : 0;
    const unit3Name = unit3Enabled ? String(body.unit3Name || 'Unit 3').trim() : '';

    if (!name || !barcode) {
      res.status(400).json({ error: 'Medicine name and barcode are required.' });
      return;
    }

    try {
      const createdId = runInTransaction((tx) => {
        const dup = tx
          .prepare('SELECT id, name FROM medicines WHERE barcode = ? OR lower(name) = lower(?)')
          .get(barcode, name) as { id: number; name: string } | undefined;
        if (dup) {
          throw new Error(`Duplicate medicine detected (${dup.name} / Barcode ${barcode}).`);
        }

        const r = tx
          .prepare(
            `INSERT INTO medicines (
              name, generic_name, strength, dosage_form, brand, manufacturer_id, category_id, barcode, description,
              purchase_price_paisas, tablet_price_paisas, strip_price_paisas, box_price_paisas,
              box_to_strip, strip_to_tablet, default_supplier_id, min_stock_base, rack_location, tax_percent, status, created_at,
              base_unit_name, unit2_enabled, unit2_name, unit2_factor, unit3_enabled, unit3_name, unit3_factor
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            name,
            String(body.genericName || '').trim(),
            String(body.strength || '').trim(),
            dosageForm,
            String(body.brand || '').trim(),
            body.manufacturerId ? Number(body.manufacturerId) : null,
            body.categoryId ? Number(body.categoryId) : null,
            barcode,
            String(body.description || '').trim(),
            Math.round(Number(body.purchasePricePaisas || 0)),
            Math.round(Number(body.tabletPricePaisas || 0)),
            Math.round(Number(body.stripPricePaisas || 0)),
            Math.round(Number(body.boxPricePaisas || 0)),
            boxToStrip,
            stripToTablet,
            body.defaultSupplierId ? Number(body.defaultSupplierId) : null,
            Math.max(0, Math.round(Number(body.minStockBase || 100))),
            String(body.rackLocation || '').trim(),
            Number(body.taxPercent || 0),
            String(body.status || 'ACTIVE'),
            new Date().toISOString(),
            baseUnitName, unit2Enabled, unit2Name, stripToTablet, unit3Enabled, unit3Name, boxToStrip
          );
        const newId = Number(r.lastInsertRowid);

        // Optional opening batch
        const openQtyBoxes = Number(body.openingBoxes || 0);
        const openBatchNo = String(body.openingBatchNumber || '').trim();
        const openExpiry = String(body.openingExpiryDate || '').trim();
        if (openQtyBoxes > 0 && openBatchNo && openExpiry) {
          const basePerBox = unit3Enabled ? boxToStrip * stripToTablet : unit2Enabled ? stripToTablet : 1;
          const qtyBase = Math.round(openQtyBoxes * basePerBox);
          const costBox = Math.round(Number(body.purchasePricePaisas || 0));
          const costPerBaseX100 = Math.round((costBox * 100) / basePerBox);
          const br = tx
            .prepare(
              `INSERT INTO medicine_batches (
                medicine_id, batch_number, mfg_date, expiry_date, purchase_cost_paisas,
                cost_per_base_x100, initial_qty_base, qty_base, supplier_id, status, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`
            )
            .run(
              newId,
              openBatchNo,
              String(body.openingMfgDate || ''),
              openExpiry,
              costBox,
              costPerBaseX100,
              qtyBase,
              qtyBase,
              body.defaultSupplierId ? Number(body.defaultSupplierId) : null,
              new Date().toISOString()
            );
          tx.prepare(
            `INSERT INTO stock_movements (medicine_id, batch_id, movement_type, qty_delta_base, balance_after_base, reference_type, reference_id, notes, user_id, created_at)
             VALUES (?, ?, 'OPENING', ?, ?, 'MEDICINE_CREATE', ?, 'Opening stock batch on medicine creation', ?, ?)`
          ).run(newId, Number(br.lastInsertRowid), qtyBase, qtyBase, openBatchNo, req.user!.id, new Date().toISOString());
        }

        writeAuditLog(tx, req.user!.id, req.user!.username, 'CREATE_MEDICINE', 'medicine', newId, `Added medicine ${name}`);
        return newId;
      });
      res.status(201).json({ id: createdId });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.put('/medicines/:id', requirePerm('medicines'), (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const body = req.body as Record<string, unknown>;
    const name = String(body.name || '').trim();
    const barcode = String(body.barcode || '').trim();
    const boxToStrip = Math.max(1, Number(body.unit3Factor || body.boxToStrip || 1));
    const stripToTablet = Math.max(1, Number(body.unit2Factor || body.stripToTablet || 1));
    const dosageForm = String(body.dosageForm || 'Tablet').trim();
    const baseUnitName = String(body.baseUnitName || 'Tablet').trim();
    // Respect the explicit unit toggles for every dosage form. Non-tablet
    // medicines default to one unit in the UI, but users may enable custom
    // selling packs such as a carton of bottles or a pack of tubes.
    const unit2Enabled = body.unit2Enabled !== false ? 1 : 0;
    const unit2Name = unit2Enabled ? String(body.unit2Name || 'Unit 2').trim() : '';
    const unit3Enabled = unit2Enabled && body.unit3Enabled !== false ? 1 : 0;
    const unit3Name = unit3Enabled ? String(body.unit3Name || 'Unit 3').trim() : '';

    if (!name || !barcode) {
      res.status(400).json({ error: 'Medicine name and barcode are required.' });
      return;
    }

    try {
      runInTransaction((tx) => {
        const dup = tx
          .prepare('SELECT id FROM medicines WHERE (barcode = ? OR lower(name) = lower(?)) AND id != ?')
          .get(barcode, name, id) as { id: number } | undefined;
        if (dup) {
          throw new Error('Another medicine already uses this name or barcode.');
        }

        tx.prepare(
          `UPDATE medicines SET
            name = ?, generic_name = ?, strength = ?, dosage_form = ?, brand = ?, manufacturer_id = ?, category_id = ?,
            barcode = ?, description = ?, purchase_price_paisas = ?, tablet_price_paisas = ?,
            strip_price_paisas = ?, box_price_paisas = ?, box_to_strip = ?, strip_to_tablet = ?,
            base_unit_name = ?, unit2_enabled = ?, unit2_name = ?, unit2_factor = ?, unit3_enabled = ?, unit3_name = ?, unit3_factor = ?,
            default_supplier_id = ?, min_stock_base = ?, rack_location = ?, tax_percent = ?, status = ?
           WHERE id = ?`
        ).run(
          name,
          String(body.genericName || '').trim(),
          String(body.strength || '').trim(),
          dosageForm,
          String(body.brand || '').trim(),
          body.manufacturerId ? Number(body.manufacturerId) : null,
          body.categoryId ? Number(body.categoryId) : null,
          barcode,
          String(body.description || '').trim(),
          Math.round(Number(body.purchasePricePaisas || 0)),
          Math.round(Number(body.tabletPricePaisas || 0)),
          Math.round(Number(body.stripPricePaisas || 0)),
          Math.round(Number(body.boxPricePaisas || 0)),
          boxToStrip,
          stripToTablet,
          baseUnitName, unit2Enabled, unit2Name, stripToTablet, unit3Enabled, unit3Name, boxToStrip,
          body.defaultSupplierId ? Number(body.defaultSupplierId) : null,
          Math.max(0, Math.round(Number(body.minStockBase || 100))),
          String(body.rackLocation || '').trim(),
          Number(body.taxPercent || 0),
          String(body.status || 'ACTIVE'),
          id
        );
        writeAuditLog(tx, req.user!.id, req.user!.username, 'UPDATE_MEDICINE', 'medicine', id, `Updated medicine ${name}`);
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.delete('/medicines/:id', requirePerm('medicines'), (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    try {
      runInTransaction((tx) => {
        const usedInSales = (tx.prepare('SELECT COUNT(*) as c FROM sale_items WHERE medicine_id = ?').get(id) as { c: number }).c;
        const usedInPurchases = (tx.prepare('SELECT COUNT(*) as c FROM purchase_items WHERE medicine_id = ?').get(id) as { c: number }).c;
        const hasStock = (tx.prepare('SELECT COALESCE(SUM(qty_base), 0) as q FROM medicine_batches WHERE medicine_id = ?').get(id) as { q: number }).q;
        if (usedInSales > 0 || usedInPurchases > 0 || hasStock > 0) {
          throw new Error('Cannot delete a medicine with existing stock or transaction history. Mark it Inactive instead.');
        }
        tx.prepare('DELETE FROM stock_movements WHERE medicine_id = ?').run(id);
        tx.prepare('DELETE FROM medicine_batches WHERE medicine_id = ?').run(id);
        tx.prepare('DELETE FROM medicines WHERE id = ?').run(id);
        writeAuditLog(tx, req.user!.id, req.user!.username, 'DELETE_MEDICINE', 'medicine', id, `Deleted medicine #${id}`);
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/medicines/import-csv', requirePerm('medicines'), (req: AuthedRequest, res: Response) => {
    const { rows } = req.body as { rows?: Array<Record<string, string>> };
    if (!Array.isArray(rows) || rows.length === 0) {
      res.status(400).json({ error: 'No CSV rows supplied.' });
      return;
    }

    let imported = 0;
    let skipped = 0;
    let autoBarcodes = 0;
    let inactive = 0;
    const numberValue = (value: unknown, fallback = 0): number => {
      if (value === undefined || value === null || String(value).trim() === '') return fallback;
      const parsed = Number(String(value).replace(/,/g, '').trim());
      return Number.isFinite(parsed) ? parsed : fallback;
    };

    runInTransaction((tx) => {
      rows.forEach((r, index) => {
        const name = String(r.name || r.Name || '').trim();
        if (!name) {
          skipped++;
          return;
        }
        const duplicateName = tx.prepare('SELECT id FROM medicines WHERE lower(name) = lower(?)').get(name);
        if (duplicateName) {
          skipped++;
          return;
        }

        const dosageFormInput = String(r.dosageForm || r.dosage_form || '').trim();
        const unitDefaults: Record<string, string> = {
          capsule: 'Capsule',
          cap: 'Capsule',
          syrup: 'Bottle',
          suspension: 'Bottle',
          lotion: 'Bottle',
          drops: 'Bottle',
          injection: 'Vial',
          cream: 'Tube',
          ointment: 'Tube',
          gel: 'Tube',
          sachet: 'Sachet',
          tablet: 'Tablet',
          'effervescent tablet': 'Tablet',
        };
        const defaultBaseUnit = unitDefaults[dosageFormInput.toLowerCase()] || (dosageFormInput || 'Tablet');
        const baseUnitName = String(r.baseUnitName || r.unit1_name || r.unit_name || defaultBaseUnit).trim() || defaultBaseUnit;
        const dosageForm = dosageFormInput || baseUnitName;
        const isTabletOrCapsule = /^(tablet|capsule|cap|effervescent tablet)$/i.test(dosageForm);
        const unit2Enabled = isTabletOrCapsule ? 1 : 0;
        const unit3Enabled = isTabletOrCapsule ? 1 : 0;
        const stripToTablet = isTabletOrCapsule
          ? Math.max(1, Math.round(numberValue(r.unit2Factor || r.strip_units || r.stripToTablet, 10)))
          : 1;
        const boxToStrip = isTabletOrCapsule
          ? Math.max(1, Math.round(numberValue(r.unit3Factor || r.box_strips || r.boxToStrip, 10)))
          : 1;

        let tabletPrice = numberValue(r.tabletPrice ?? r.tablet_price, 0);
        let stripPrice = numberValue(r.stripPrice ?? r.strip_price, 0);
        let boxPrice = numberValue(r.boxPrice ?? r.box_price, 0);
        if (isTabletOrCapsule) {
          if (boxPrice > 0) {
            if (stripPrice <= 0) stripPrice = boxPrice / boxToStrip;
            if (tabletPrice <= 0) tabletPrice = stripPrice / stripToTablet;
          } else if (stripPrice > 0) {
            if (tabletPrice <= 0) tabletPrice = stripPrice / stripToTablet;
            if (boxPrice <= 0) boxPrice = stripPrice * boxToStrip;
          } else if (tabletPrice > 0) {
            if (stripPrice <= 0) stripPrice = tabletPrice * stripToTablet;
            if (boxPrice <= 0) boxPrice = stripPrice * boxToStrip;
          }
        } else {
          const singleUnitPrice = tabletPrice > 0 ? tabletPrice : stripPrice > 0 ? stripPrice : boxPrice;
          tabletPrice = singleUnitPrice;
          stripPrice = 0;
          boxPrice = 0;
        }

        const hasSellingPrice = tabletPrice > 0 || stripPrice > 0 || boxPrice > 0;
        const requestedStatus = String(r.status || (hasSellingPrice ? 'ACTIVE' : 'INACTIVE')).trim().toUpperCase();
        const status = requestedStatus === 'INACTIVE' || !hasSellingPrice ? 'INACTIVE' : 'ACTIVE';

        let barcode = String(r.barcode || r.Barcode || '').trim();
        if (!barcode) {
          let suffix = index + 1;
          do {
            barcode = 'ADM' + String(suffix).padStart(8, '0');
            suffix++;
          } while (tx.prepare('SELECT id FROM medicines WHERE barcode = ?').get(barcode));
          autoBarcodes++;
        }
        const duplicateBarcode = tx.prepare('SELECT id FROM medicines WHERE barcode = ?').get(barcode);
        if (duplicateBarcode) {
          skipped++;
          return;
        }

        const unit2Name = unit2Enabled ? String(r.unit2Name || r.unit2_name || 'Strip').trim() || 'Strip' : '';
        const unit3Name = unit3Enabled ? String(r.unit3Name || r.unit3_name || 'Box').trim() || 'Box' : '';
        tx.prepare(
          'INSERT INTO medicines (' +
          'name, generic_name, strength, dosage_form, brand, barcode, description, ' +
          'purchase_price_paisas, tablet_price_paisas, strip_price_paisas, box_price_paisas, ' +
          'box_to_strip, strip_to_tablet, min_stock_base, rack_location, status, created_at, ' +
          'base_unit_name, unit2_enabled, unit2_name, unit2_factor, unit3_enabled, unit3_name, unit3_factor' +
          ') VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(
          name,
          String(r.genericName || r.generic_name || '').trim(),
          String(r.strength || '').trim(),
          dosageForm,
          String(r.brand || '').trim(),
          barcode,
          String(r.description || '').trim(),
          Math.round(numberValue(r.purchasePrice || r.purchase_price, 0) * 100),
          Math.round(tabletPrice * 100),
          Math.round(stripPrice * 100),
          Math.round(boxPrice * 100),
          boxToStrip,
          stripToTablet,
          Math.max(0, Math.round(numberValue(r.minStockBase || r.reorder_level, 100))),
          String(r.rackLocation || r.shelf_location || '').trim(),
          status,
          new Date().toISOString(),
          baseUnitName,
          unit2Enabled,
          unit2Name,
          stripToTablet,
          unit3Enabled,
          unit3Name,
          boxToStrip
        );
        imported++;
        if (status === 'INACTIVE') inactive++;
      });
      writeAuditLog(tx, req.user!.id, req.user!.username, 'CSV_IMPORT_MEDICINES', 'medicine', 'bulk', 'Imported ' + imported + ', skipped ' + skipped + ', generated barcodes ' + autoBarcodes + ', inactive ' + inactive);
    });
    res.json({ imported, skipped, autoBarcodes, inactive });
  });

  // --- BATCHES, EXPIRY & STOCK ADJUSTMENTS ---
  router.get('/batches', (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const medicineId = req.query.medicineId ? Number(req.query.medicineId) : null;
    const rows = db
      .prepare(
        `SELECT b.*, m.name as medicine_name, m.generic_name, COALESCE(s.name, '-') as supplier_name
         FROM medicine_batches b
         JOIN medicines m ON b.medicine_id = m.id
         LEFT JOIN suppliers s ON b.supplier_id = s.id
         ${medicineId ? 'WHERE b.medicine_id = ?' : ''}
         ORDER BY b.expiry_date ASC, b.id ASC`
      )
      .all(...(medicineId ? [medicineId] : [])) as Array<Record<string, unknown>>;

    res.json(
      rows.map((r) => ({
        id: Number(r.id),
        medicineId: Number(r.medicine_id),
        medicineName: String(r.medicine_name),
        genericName: String(r.generic_name),
        batchNumber: String(r.batch_number),
        mfgDate: String(r.mfg_date),
        expiryDate: String(r.expiry_date),
        purchaseCostPaisas: Number(r.purchase_cost_paisas),
        costPerBaseX100: Number(r.cost_per_base_x100),
        initialQtyBase: Number(r.initial_qty_base),
        qtyBase: Number(r.qty_base),
        supplierId: r.supplier_id ? Number(r.supplier_id) : null,
        supplierName: String(r.supplier_name),
        purchaseId: r.purchase_id ? Number(r.purchase_id) : null,
        status: String(r.status),
        createdAt: String(r.created_at),
      }))
    );
  });

  router.post('/batches/expiry-action', requirePerm('stock_adjustment'), (req: AuthedRequest, res: Response) => {
    const { batchId, action, notes } = req.body as { batchId?: number; action?: 'QUARANTINE' | 'WRITEOFF'; notes?: string };
    if (!batchId || !action) {
      res.status(400).json({ error: 'Batch and action are required.' });
      return;
    }

    try {
      runInTransaction((tx) => {
        const batch = tx.prepare('SELECT * FROM medicine_batches WHERE id = ?').get(batchId) as
          | { id: number; medicine_id: number; batch_number: string; qty_base: number; status: string }
          | undefined;
        if (!batch) throw new Error('Batch not found.');

        if (action === 'QUARANTINE') {
          tx.prepare("UPDATE medicine_batches SET status = 'QUARANTINE' WHERE id = ?").run(batchId);
          writeAuditLog(tx, req.user!.id, req.user!.username, 'QUARANTINE_BATCH', 'batch', batchId, `Quarantined batch ${batch.batch_number}`);
        } else {
          const deduct = batch.qty_base;
          tx.prepare("UPDATE medicine_batches SET qty_base = 0, status = 'EXPIRED' WHERE id = ?").run(batchId);
          const rem = (tx.prepare('SELECT COALESCE(SUM(qty_base), 0) as t FROM medicine_batches WHERE medicine_id = ?').get(batch.medicine_id) as { t: number }).t;
          tx.prepare(
            `INSERT INTO stock_movements (medicine_id, batch_id, movement_type, qty_delta_base, balance_after_base, reference_type, reference_id, notes, user_id, created_at)
             VALUES (?, ?, 'EXPIRY_WRITEOFF', ?, ?, 'EXPIRY', ?, ?, ?, ?)`
          ).run(batch.medicine_id, batchId, -deduct, rem, batch.batch_number, notes || 'Expired stock write-off', req.user!.id, new Date().toISOString());
          writeAuditLog(tx, req.user!.id, req.user!.username, 'EXPIRY_WRITEOFF', 'batch', batchId, `Wrote off ${deduct} base units of ${batch.batch_number}`);
        }
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.get('/stock-movements', (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT sm.*, m.name as medicine_name, COALESCE(b.batch_number, '-') as batch_number, COALESCE(u.full_name, 'System') as created_by
         FROM stock_movements sm
         JOIN medicines m ON sm.medicine_id = m.id
         LEFT JOIN medicine_batches b ON sm.batch_id = b.id
         LEFT JOIN users u ON sm.user_id = u.id
         ORDER BY sm.id DESC LIMIT 200`
      )
      .all() as Array<Record<string, unknown>>;

    res.json(
      rows.map((r) => ({
        id: Number(r.id),
        medicineId: Number(r.medicine_id),
        medicineName: String(r.medicine_name),
        batchId: r.batch_id ? Number(r.batch_id) : null,
        batchNumber: String(r.batch_number),
        movementType: String(r.movement_type),
        qtyDeltaBase: Number(r.qty_delta_base),
        balanceAfterBase: Number(r.balance_after_base),
        referenceType: String(r.reference_type),
        referenceId: String(r.reference_id),
        notes: String(r.notes),
        createdBy: String(r.created_by),
        createdAt: String(r.created_at),
      }))
    );
  });

  router.post('/stock-adjustments', requirePerm('stock_adjustment'), (req: AuthedRequest, res: Response) => {
    const { batchId, adjustmentType, unit, qty, reason } = req.body as {
      batchId?: number;
      adjustmentType?: 'ADD' | 'DEDUCT';
      unit?: SellingUnit;
      qty?: number;
      reason?: string;
    };
    if (!Number.isSafeInteger(batchId) || Number(batchId) <= 0 ||
        !['ADD', 'DEDUCT'].includes(String(adjustmentType)) ||
        !['TABLET', 'STRIP', 'BOX'].includes(String(unit)) ||
        !Number.isSafeInteger(qty) || Number(qty) <= 0) {
      res.status(400).json({ error: 'Valid batch, adjustment type, selling unit, and whole-number positive quantity are required.' });
      return;
    }
    const validBatchId = Number(batchId);
    const validAdjustmentType = adjustmentType as 'ADD' | 'DEDUCT';
    const validUnit = unit as SellingUnit;
    const validQty = Number(qty);

    try {
      runInTransaction((tx) => {
        const batch = tx
          .prepare(
            `SELECT b.*, m.box_to_strip, m.strip_to_tablet, m.unit2_enabled, m.unit3_enabled, m.name as med_name
             FROM medicine_batches b JOIN medicines m ON b.medicine_id = m.id WHERE b.id = ?`
          )
          .get(validBatchId) as
          | { id: number; medicine_id: number; batch_number: string; qty_base: number; box_to_strip: number; strip_to_tablet: number; unit2_enabled: number; unit3_enabled: number; med_name: string }
          | undefined;
        if (!batch) throw new Error('Batch not found.');
        ensureSellingUnitEnabled(validUnit, batch.unit2_enabled, batch.unit3_enabled);

        const factor = getUnitFactor(validUnit, batch.box_to_strip, batch.strip_to_tablet);
        const adjustedBaseQty = validQty * factor;
        if (!Number.isSafeInteger(adjustedBaseQty) || adjustedBaseQty <= 0) throw new Error('Stock adjustment quantity is too large or invalid.');
        const delta = adjustedBaseQty * (validAdjustmentType === 'ADD' ? 1 : -1);
        const settings = getSettingsMap();
        if (batch.qty_base + delta < 0 && !settings.allowNegativeStock) {
          throw new Error(`Insufficient stock in batch ${batch.batch_number}. Available: ${batch.qty_base} base units.`);
        }

        tx.prepare('UPDATE medicine_batches SET qty_base = qty_base + ? WHERE id = ?').run(delta, validBatchId);
        const totalAfter = (tx.prepare('SELECT COALESCE(SUM(qty_base), 0) as t FROM medicine_batches WHERE medicine_id = ?').get(batch.medicine_id) as { t: number }).t;

        tx.prepare(
          `INSERT INTO stock_movements (medicine_id, batch_id, movement_type, qty_delta_base, balance_after_base, reference_type, reference_id, notes, user_id, created_at)
           VALUES (?, ?, 'ADJUSTMENT', ?, ?, 'ADJUSTMENT', ?, ?, ?, ?)`
        ).run(
          batch.medicine_id,
          validBatchId,
          delta,
          totalAfter,
          batch.batch_number,
          reason || `Manual ${validAdjustmentType} (${validQty} ${validUnit})`,
          req.user!.id,
          new Date().toISOString()
        );
        writeAuditLog(
          tx,
          req.user!.id,
          req.user!.username,
          'STOCK_ADJUSTMENT',
          'batch',
          validBatchId,
          `${batch.med_name} (${batch.batch_number}): ${delta > 0 ? '+' : ''}${delta} base units. Reason: ${reason || '-'}`
        );
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- POS HELD SALES ---
  router.get('/pos/held', (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT h.*, c.name as customer_name FROM held_sales h
         JOIN customers c ON h.customer_id = c.id ORDER BY h.id DESC`
      )
      .all() as Array<Record<string, unknown>>;
    res.json(
      rows.map((r) => ({
        id: Number(r.id),
        holdRef: String(r.hold_ref),
        customerId: Number(r.customer_id),
        customerName: String(r.customer_name),
        discountPercent: Number(r.discount_percent),
        notes: String(r.notes),
        items: JSON.parse(String(r.items_json)),
        createdAt: String(r.created_at),
      }))
    );
  });

  router.post('/pos/held', requirePerm('pos'), (req: AuthedRequest, res: Response) => {
    const { customerId, discountPercent, notes, items } = req.body as {
      customerId?: number;
      discountPercent?: number;
      notes?: string;
      items?: unknown[];
    };
    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Cannot hold an empty cart.' });
      return;
    }
    const db = getDb();
    const holdRef = genSeqRef('HOLD');
    const r = db
      .prepare('INSERT INTO held_sales (hold_ref, customer_id, discount_percent, notes, items_json, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(holdRef, Number(customerId || 1), Number(discountPercent || 0), notes || '', JSON.stringify(items), req.user!.id, new Date().toISOString());
    res.status(201).json({ id: Number(r.lastInsertRowid), holdRef });
  });

  router.delete('/pos/held/:id', requirePerm('pos'), (req: AuthedRequest, res: Response) => {
    const db = getDb();
    db.prepare('DELETE FROM held_sales WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  // --- DAILY CASH OPENING & CLOSING ---
  router.get('/daily-sessions/current', (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const businessDate = getBusinessDate();
    const row = db.prepare('SELECT * FROM daily_sessions WHERE business_date = ?').get(businessDate) as Record<string, unknown> | undefined;
    if (!row) {
      res.json({ session: null, businessDate, cashInPaisas: 0, cashOutPaisas: 0, expectedCashPaisas: 0, salesTotalPaisas: 0, cashSalesPaisas: 0, creditSalesPaisas: 0 });
      return;
    }
    const session = mapDailySession(row);
    const cash = db.prepare(
      `SELECT COALESCE(SUM(CASE WHEN direction='IN' THEN amount_paisas ELSE 0 END),0) as cash_in,
              COALESCE(SUM(CASE WHEN direction='OUT' THEN amount_paisas ELSE 0 END),0) as cash_out
       FROM cashbook WHERE payment_method='CASH' AND created_at >= ?`
    ).get(String(row.opened_at)) as { cash_in: number; cash_out: number };
    const sales = db.prepare(
      `SELECT COALESCE(SUM(grand_total_paisas),0) as total,
              COALESCE(SUM(CASE WHEN payment_method='CASH' THEN paid_paisas-change_paisas ELSE 0 END),0) as cash_sales,
              COALESCE(SUM(credit_paisas),0) as credit_sales
       FROM sales WHERE created_at >= ?`
    ).get(String(row.opened_at)) as { total: number; cash_sales: number; credit_sales: number };
    const cashIn = Number(cash.cash_in || 0);
    const cashOut = Number(cash.cash_out || 0);
    const expected = Number(row.opening_cash_paisas) + cashIn - cashOut;
    res.json({
      session, businessDate, cashInPaisas: cashIn, cashOutPaisas: cashOut,
      expectedCashPaisas: expected, salesTotalPaisas: Number(sales.total || 0),
      cashSalesPaisas: Number(sales.cash_sales || 0), creditSalesPaisas: Number(sales.credit_sales || 0),
    });
  });

  router.get('/daily-sessions/history', requirePerm('reports'), (req: AuthedRequest, res: Response) => {
    const rows = getDb().prepare(
      `SELECT ds.*, u.full_name as opened_by_name, cu.full_name as closed_by_name
       FROM daily_sessions ds
       LEFT JOIN users u ON u.id=ds.opened_by
       LEFT JOIN users cu ON cu.id=ds.closed_by
       ORDER BY ds.business_date DESC LIMIT 90`
    ).all() as Array<Record<string, unknown>>;
    res.json(rows.map((r) => ({ ...mapDailySession(r), openedByName: r.opened_by_name || '', closedByName: r.closed_by_name || '' })));
  });

  router.post('/daily-sessions/open', (req: AuthedRequest, res: Response) => {
    const openingCash = Number(req.body?.openingCashPaisas);
    if (!Number.isSafeInteger(openingCash) || openingCash < 0) {
      res.status(400).json({ error: 'Enter a valid opening cash amount.' });
      return;
    }
    const db = getDb();
    const date = getBusinessDate();
    const now = new Date().toISOString();
    const sessionId = runInTransaction((tx) => {
      const existing = tx.prepare('SELECT status FROM daily_sessions WHERE business_date = ?').get(date) as { status: string } | undefined;
      if (existing) {
        throw new Error(existing.status === 'OPEN' ? 'Today is already open.' : 'Today has already been closed. Ask an Administrator to review the day.');
      }
      const result = tx.prepare(
        `INSERT INTO daily_sessions (business_date, opening_cash_paisas, opened_at, opened_by, opening_notes)
         VALUES (?, ?, ?, ?, ?)`
      ).run(date, openingCash, now, req.user!.id, String(req.body?.notes || '').trim());
      const id = Number(result.lastInsertRowid);
      writeAuditLog(tx, req.user!.id, req.user!.username, 'OPEN_DAILY_SESSION', 'daily_session', id, `Opened ${date} with Rs. ${(openingCash / 100).toFixed(2)}`);
      return id;
    });
    res.status(201).json({ ok: true, session: mapDailySession(db.prepare('SELECT * FROM daily_sessions WHERE id = ?').get(sessionId) as Record<string, unknown>) });
  });

  router.post('/daily-sessions/close', (req: AuthedRequest, res: Response) => {
    const actual = Number(req.body?.actualCashPaisas);
    if (!Number.isSafeInteger(actual) || actual < 0) {
      res.status(400).json({ error: 'Enter a valid counted cash amount.' });
      return;
    }
    const db = getDb();
    const date = getBusinessDate();
    const result = runInTransaction((tx) => {
      const row = tx.prepare('SELECT * FROM daily_sessions WHERE business_date = ?').get(date) as Record<string, unknown> | undefined;
      if (!row || row.status !== 'OPEN') throw new Error('There is no open session to close.');
      const movements = tx.prepare(
        `SELECT COALESCE(SUM(CASE WHEN direction='IN' THEN amount_paisas ELSE -amount_paisas END),0) as net
         FROM cashbook WHERE payment_method='CASH' AND created_at >= ?`
      ).get(String(row.opened_at)) as { net: number };
      const expected = Number(row.opening_cash_paisas) + Number(movements.net || 0);
      const difference = actual - expected;
      const now = new Date().toISOString();
      const updated = tx.prepare(
        `UPDATE daily_sessions SET status='CLOSED', closing_expected_paisas=?, closing_actual_paisas=?,
         closing_difference_paisas=?, closed_at=?, closed_by=?, closing_notes=? WHERE id=? AND status='OPEN'`
      ).run(expected, actual, difference, now, req.user!.id, String(req.body?.notes || '').trim(), Number(row.id));
      if (Number(updated.changes) !== 1) throw new Error('The daily session changed before it could be closed. Refresh and try again.');
      writeAuditLog(tx, req.user!.id, req.user!.username, 'CLOSE_DAILY_SESSION', 'daily_session', Number(row.id), `Closed ${date}; expected Rs. ${(expected / 100).toFixed(2)}, counted Rs. ${(actual / 100).toFixed(2)}, difference Rs. ${(difference / 100).toFixed(2)}`);
      return { expected, difference };
    });
    res.json({ ok: true, expectedCashPaisas: result.expected, actualCashPaisas: actual, differencePaisas: result.difference });
  });

  router.put('/daily-sessions/:id/correction', (req: AuthedRequest, res: Response) => {
    if (req.user?.roleName !== 'Administrator') {
      res.status(403).json({ error: 'Only an Administrator can correct a closed daily report.' });
      return;
    }
    const sessionId = Number(req.params.id);
    const openingCash = Number(req.body?.openingCashPaisas);
    const actualCash = Number(req.body?.actualCashPaisas);
    const reason = String(req.body?.reason || '').trim();
    if (!Number.isSafeInteger(sessionId) || sessionId <= 0 ||
        !Number.isSafeInteger(openingCash) || openingCash < 0 ||
        !Number.isSafeInteger(actualCash) || actualCash < 0 || reason.length < 5) {
      res.status(400).json({ error: 'Enter valid opening cash, counted cash, and a correction reason (at least 5 characters).' });
      return;
    }
    try {
      const result = runInTransaction((tx) => {
        const row = tx.prepare('SELECT * FROM daily_sessions WHERE id = ?').get(sessionId) as Record<string, unknown> | undefined;
        if (!row || row.status !== 'CLOSED') throw new Error('Only an existing closed day can be corrected.');
        const movements = tx.prepare(
          `SELECT COALESCE(SUM(CASE WHEN direction='IN' THEN amount_paisas ELSE -amount_paisas END),0) as net
           FROM cashbook WHERE payment_method='CASH' AND created_at >= ?`
        ).get(String(row.opened_at)) as { net: number };
        const expected = openingCash + Number(movements.net || 0);
        const difference = actualCash - expected;
        const now = new Date().toISOString();
        const previousNotes = String(row.closing_notes || '');
        const auditNote = `ADMIN CORRECTION ${now}: opening Rs. ${(openingCash / 100).toFixed(2)}, counted Rs. ${(actualCash / 100).toFixed(2)}. Reason: ${reason}`;
        const updated = tx.prepare(
          `UPDATE daily_sessions
           SET opening_cash_paisas=?, closing_expected_paisas=?, closing_actual_paisas=?,
               closing_difference_paisas=?, closing_notes=?
           WHERE id=? AND status='CLOSED'`
        ).run(openingCash, expected, actualCash, difference, [previousNotes, auditNote].filter(Boolean).join('\n'), sessionId);
        if (Number(updated.changes) !== 1) throw new Error('The closed report changed before correction. Refresh and try again.');
        writeAuditLog(tx, req.user!.id, req.user!.username, 'CORRECT_CLOSED_DAILY_SESSION', 'daily_session', sessionId,
          `Corrected ${String(row.business_date)}; opening Rs. ${(openingCash / 100).toFixed(2)}, expected Rs. ${(expected / 100).toFixed(2)}, counted Rs. ${(actualCash / 100).toFixed(2)}, difference Rs. ${(difference / 100).toFixed(2)}. Reason: ${reason}`);
        return { expected, difference };
      });
      res.json({ ok: true, expectedCashPaisas: result.expected, actualCashPaisas: actualCash, differencePaisas: result.difference });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- POS SALE COMPLETION ---
  router.post('/sales', requirePerm('pos'), (req: AuthedRequest, res: Response) => {
    const body = req.body as {
      customerId: number;
      discountPercent: number;
      paidPaisas: number;
      paymentMethod: PaymentMethod;
      paymentSplit?: { cashPaisas: number; cardPaisas: number; bankPaisas: number };
      notes?: string;
      items: Array<{
        medicineId: number;
        unit: SellingUnit;
        qty: number;
        lineDiscountPaisas?: number;
        unitPricePaisas?: number;
      }>;
    };

    if (!Array.isArray(body.items) || body.items.length === 0) {
      res.status(400).json({ error: 'Cart is empty.' });
      return;
    }
    if (body.items.length > 100 || !Number.isSafeInteger(body.customerId) || body.customerId <= 0) {
      res.status(400).json({ error: 'The sale must contain a valid customer and no more than 100 items.' });
      return;
    }
    if (!['CASH', 'CARD', 'BANK', 'CREDIT', 'SPLIT'].includes(String(body.paymentMethod))) {
      res.status(400).json({ error: 'Invalid sale payment method.' });
      return;
    }
    for (const item of body.items) {
      if (!Number.isSafeInteger(item.medicineId) || item.medicineId <= 0 ||
          !['TABLET', 'STRIP', 'BOX'].includes(String(item.unit)) ||
          !Number.isSafeInteger(item.qty) || item.qty <= 0 ||
          !Number.isSafeInteger(item.lineDiscountPaisas ?? 0) || Number(item.lineDiscountPaisas ?? 0) < 0) {
        res.status(400).json({ error: 'Each sale item requires a valid medicine, selling unit, whole-number quantity, and non-negative whole-number discount.' });
        return;
      }
    }
    const paidInput = Number(body.paidPaisas ?? 0);
    if (!Number.isSafeInteger(paidInput) || paidInput < 0) {
      res.status(400).json({ error: 'Paid amount must be a non-negative whole-number amount in paisas.' });
      return;
    }
    if (body.paymentMethod === 'SPLIT') {
      const split = body.paymentSplit;
      if (!split || ![split.cashPaisas, split.cardPaisas, split.bankPaisas].every((value) => Number.isSafeInteger(value) && value >= 0) ||
          split.cashPaisas + split.cardPaisas + split.bankPaisas !== paidInput) {
        res.status(400).json({ error: 'Split payment amounts must be valid and add up exactly to the paid amount.' });
        return;
      }
    }

    const activeSession = getDb().prepare("SELECT id FROM daily_sessions WHERE business_date = ? AND status = 'OPEN'").get(getBusinessDate());
    if (!activeSession) {
      res.status(409).json({ error: 'Daily opening is required. Open today and enter the opening cash before making any sale.' });
      return;
    }

    const settings = getSettingsMap();
    const discountPercent = Number(body.discountPercent ?? 0);
    if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > settings.maxDiscountPercent) {
      res.status(400).json({ error: `Discount must be between 0% and the configured maximum of ${settings.maxDiscountPercent}%.` });
      return;
    }

    try {
      const createdSale = runInTransaction((tx) => {
        const todayStr = getBusinessDate();
        const nowIso = new Date().toISOString();

        const customer = tx.prepare('SELECT * FROM customers WHERE id = ?').get(body.customerId) as
          | { id: number; name: string; is_walk_in: number; opening_balance_paisas: number; credit_limit_paisas: number }
          | undefined;
        if (!customer) throw new Error('Selected customer not found.');

        let subtotalPaisas = 0;
        let totalTaxPaisas = 0;
        let totalCogsPaisas = 0;

        const preparedItems: Array<{
          medicineId: number;
          name: string;
          unit: SellingUnit;
          qty: number;
          qtyBase: number;
          unitPricePaisas: number;
          lineDiscountPaisas: number;
          lineTotalPaisas: number;
          lineTaxPaisas: number;
          cogsPaisas: number;
          allocations: Array<{ batchId: number; batchNumber: string; qtyBase: number; costPerBaseX100: number }>;
        }> = [];

        for (const item of body.items) {
          if (!Number.isSafeInteger(item.qty) || item.qty <= 0) throw new Error('Item quantity must be a whole number greater than zero.');
          const med = tx.prepare('SELECT * FROM medicines WHERE id = ?').get(item.medicineId) as
            | {
                id: number;
                name: string;
                tablet_price_paisas: number;
                strip_price_paisas: number;
                box_price_paisas: number;
                box_to_strip: number;
                strip_to_tablet: number;
                unit2_enabled: number;
                unit3_enabled: number;
                tax_percent: number;
                status: string;
              }
            | undefined;
          if (!med || med.status !== 'ACTIVE') throw new Error(`Medicine #${item.medicineId} is unavailable.`);
          ensureSellingUnitEnabled(item.unit, med.unit2_enabled, med.unit3_enabled);

          const factor = getUnitFactor(item.unit, med.box_to_strip, med.strip_to_tablet);
          const qtyBaseNeeded = Math.round(item.qty * factor);
          const savedUnitPricePaisas = item.unit === 'BOX' ? med.box_price_paisas : item.unit === 'STRIP' ? med.strip_price_paisas : med.tablet_price_paisas;
          const unitPricePaisas = item.unitPricePaisas === undefined ? savedUnitPricePaisas : Number(item.unitPricePaisas);
          if (!Number.isSafeInteger(unitPricePaisas) || unitPricePaisas < 0) throw new Error(`Invalid retail price for ${med.name}.`);

          const rawLineTotal = item.qty * unitPricePaisas;
          const lineDiscountPaisas = Number(item.lineDiscountPaisas ?? 0);
          if (!Number.isSafeInteger(rawLineTotal) || rawLineTotal < 0 || lineDiscountPaisas > rawLineTotal) {
            throw new Error(`Invalid price or discount for ${med.name}.`);
          }
          const lineTotalPaisas = rawLineTotal - lineDiscountPaisas;
          const lineTaxPaisas = Math.round((lineTotalPaisas * med.tax_percent) / 100);

          subtotalPaisas += lineTotalPaisas;
          totalTaxPaisas += lineTaxPaisas;
          if (!Number.isSafeInteger(subtotalPaisas) || !Number.isSafeInteger(totalTaxPaisas)) {
            throw new Error('Sale total is too large to process safely.');
          }

          // FEFO Batch Allocation
          const batchQuery = settings.allowExpiredSaleOverride
            ? `SELECT id, batch_number, qty_base, cost_per_base_x100, expiry_date FROM medicine_batches
               WHERE medicine_id = ? AND status IN ('ACTIVE', 'EXPIRED') AND qty_base > 0 ORDER BY expiry_date ASC, id ASC`
            : `SELECT id, batch_number, qty_base, cost_per_base_x100, expiry_date FROM medicine_batches
               WHERE medicine_id = ? AND status = 'ACTIVE' AND expiry_date >= ? AND qty_base > 0 ORDER BY expiry_date ASC, id ASC`;

          const batches = (settings.allowExpiredSaleOverride
            ? tx.prepare(batchQuery).all(med.id)
            : tx.prepare(batchQuery).all(med.id, todayStr)) as Array<{
            id: number;
            batch_number: string;
            qty_base: number;
            cost_per_base_x100: number;
            expiry_date: string;
          }>;

          let remainingToAllocate = qtyBaseNeeded;
          const allocations: Array<{ batchId: number; batchNumber: string; qtyBase: number; costPerBaseX100: number }> = [];
          let itemCogsPaisas = 0;

          for (const b of batches) {
            if (remainingToAllocate <= 0) break;
            const take = Math.min(b.qty_base, remainingToAllocate);
            allocations.push({
              batchId: b.id,
              batchNumber: b.batch_number,
              qtyBase: take,
              costPerBaseX100: b.cost_per_base_x100,
            });
            itemCogsPaisas += Math.round((take * b.cost_per_base_x100) / 100);
            if (!Number.isSafeInteger(itemCogsPaisas)) throw new Error(`Cost calculation is too large for ${med.name}.`);
            remainingToAllocate -= take;
          }

          if (remainingToAllocate > 0) {
            if (!settings.allowNegativeStock) {
              const available = qtyBaseNeeded - remainingToAllocate;
              throw new Error(`Insufficient unexpired stock for ${med.name}. Requested: ${qtyBaseNeeded} tabs, Available: ${available} tabs.`);
            }
            const fallbackBatch = tx
              .prepare('SELECT id, batch_number, cost_per_base_x100 FROM medicine_batches WHERE medicine_id = ? ORDER BY id DESC LIMIT 1')
              .get(med.id) as { id: number; batch_number: string; cost_per_base_x100: number } | undefined;
            if (!fallbackBatch) throw new Error(`No batch exists for ${med.name} to record negative stock.`);
            allocations.push({
              batchId: fallbackBatch.id,
              batchNumber: fallbackBatch.batch_number,
              qtyBase: remainingToAllocate,
              costPerBaseX100: fallbackBatch.cost_per_base_x100,
            });
            itemCogsPaisas += Math.round((remainingToAllocate * fallbackBatch.cost_per_base_x100) / 100);
            if (!Number.isSafeInteger(itemCogsPaisas)) throw new Error(`Cost calculation is too large for ${med.name}.`);
          }

          if (item.unitPricePaisas !== undefined && unitPricePaisas * item.qty < itemCogsPaisas) {
            throw new Error(`Retail price for ${med.name} cannot be below actual purchase cost of selected stock.`);
          }
          if (settings.profitProtectionEnabled && lineTotalPaisas < itemCogsPaisas) {
            throw new Error(`Discount on ${med.name} is too high. Item total cannot be below actual purchase cost Rs. ${(itemCogsPaisas / 100).toFixed(2)}.`);
          }
          totalCogsPaisas += itemCogsPaisas;
          if (!Number.isSafeInteger(totalCogsPaisas)) throw new Error('Sale cost total is too large to process safely.');
          preparedItems.push({
            medicineId: med.id,
            name: med.name,
            unit: item.unit,
            qty: item.qty,
            qtyBase: qtyBaseNeeded,
            unitPricePaisas,
            lineDiscountPaisas,
            lineTotalPaisas,
            lineTaxPaisas,
            cogsPaisas: itemCogsPaisas,
            allocations,
          });
        }

        const invoiceDiscountPaisas = Math.round((subtotalPaisas * discountPercent) / 100);
        const grandTotalPaisas = Math.max(0, subtotalPaisas - invoiceDiscountPaisas + totalTaxPaisas);
        if (!Number.isSafeInteger(grandTotalPaisas)) throw new Error('Sale grand total is too large to process safely.');
        if (settings.profitProtectionEnabled && subtotalPaisas - invoiceDiscountPaisas < totalCogsPaisas) {
          throw new Error(`Bill discount is too high. Maximum safe bill discount is Rs. ${(Math.max(0, subtotalPaisas - totalCogsPaisas) / 100).toFixed(2)} before tax.`);
        }

        const paidInputPaisas = paidInput;
        const requestedCashDiscountPaisas = body.paymentMethod === 'CASH' ? Math.max(0, grandTotalPaisas - paidInputPaisas) : 0;
        const safeCashDiscountPaisas = Math.min(
          settings.profitProtectionEnabled ? Math.max(0, subtotalPaisas - invoiceDiscountPaisas - totalCogsPaisas) : grandTotalPaisas,
          Math.max(0, Math.round(subtotalPaisas * settings.maxDiscountPercent / 100) - invoiceDiscountPaisas)
        );
        if (requestedCashDiscountPaisas > safeCashDiscountPaisas) throw new Error(`Cash shortfall discount exceeds configured/profit-safe limit. Maximum additional discount is Rs. ${(safeCashDiscountPaisas / 100).toFixed(2)}.`);
        const totalDiscountPaisas = invoiceDiscountPaisas + requestedCashDiscountPaisas;
        const finalGrandTotalPaisas = Math.max(0, grandTotalPaisas - requestedCashDiscountPaisas);
        const finalDiscountPercent = subtotalPaisas > 0 ? (totalDiscountPaisas / subtotalPaisas) * 100 : 0;
        const appliedPaidPaisas = Math.min(finalGrandTotalPaisas, paidInputPaisas);
        const changePaisas = Math.max(0, paidInputPaisas - finalGrandTotalPaisas);
        const creditPaisas = Math.max(0, finalGrandTotalPaisas - appliedPaidPaisas);

        if (creditPaisas > 0) {
          if (customer.is_walk_in === 1) {
            throw new Error('Credit or partial unpaid sales cannot be assigned to Walk-in Customer. Please select a named customer.');
          }
          if (customer.credit_limit_paisas > 0) {
            const curRow = tx
              .prepare(
                `SELECT COALESCE(SUM(debit_paisas - credit_paisas), 0) as delta
                 FROM customer_transactions WHERE customer_id = ? AND tx_type != 'OPENING'`
              )
              .get(customer.id) as { delta: number };
            const projectedBalance = customer.opening_balance_paisas + curRow.delta + creditPaisas;
            if (projectedBalance > customer.credit_limit_paisas) {
              throw new Error(
                `Credit limit exceeded for ${customer.name}. Limit: Rs. ${(customer.credit_limit_paisas / 100).toFixed(2)}, Projected balance: Rs. ${(projectedBalance / 100).toFixed(2)}.`
              );
            }
          }
        }

        const nextSeq = ((tx.prepare('SELECT COALESCE(MAX(id), 0) as m FROM sales').get() as { m: number }).m || 0) + 1;
        const invoiceNo = `INV-${todayStr.slice(0, 4)}-${String(nextSeq).padStart(4, '0')}`;
        const status = creditPaisas === 0 ? 'PAID' : appliedPaidPaisas > 0 ? 'PARTIAL' : 'CREDIT';

        const saleRes = tx
          .prepare(
            `INSERT INTO sales (
              invoice_no, customer_id, sale_date, subtotal_paisas, discount_percent, discount_paisas,
              tax_paisas, grand_total_paisas, paid_paisas, change_paisas, credit_paisas, payment_method,
              payment_split_json, total_cogs_paisas, status, notes, user_id, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            invoiceNo,
            customer.id,
            todayStr,
            subtotalPaisas,
            finalDiscountPercent,
            totalDiscountPaisas,
            totalTaxPaisas,
            finalGrandTotalPaisas,
            appliedPaidPaisas,
            changePaisas,
            creditPaisas,
            body.paymentMethod,
            body.paymentSplit ? JSON.stringify(body.paymentSplit) : null,
            totalCogsPaisas,
            status,
            body.notes || '',
            req.user!.id,
            nowIso
          );
        const saleId = Number(saleRes.lastInsertRowid);

        for (const pi of preparedItems) {
          const siRes = tx
            .prepare(
              `INSERT INTO sale_items (
                sale_id, medicine_id, unit, qty, qty_base, unit_price_paisas,
                line_discount_paisas, line_total_paisas, tax_paisas, cogs_paisas, returned_qty_base
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
            )
            .run(saleId, pi.medicineId, pi.unit, pi.qty, pi.qtyBase, pi.unitPricePaisas, pi.lineDiscountPaisas, pi.lineTotalPaisas, pi.lineTaxPaisas, pi.cogsPaisas);
          const saleItemId = Number(siRes.lastInsertRowid);

          for (const alloc of pi.allocations) {
            tx.prepare(
              `INSERT INTO sale_item_allocations (sale_item_id, batch_id, qty_base, cost_per_base_x100, returned_qty_base)
               VALUES (?, ?, ?, ?, 0)`
            ).run(saleItemId, alloc.batchId, alloc.qtyBase, alloc.costPerBaseX100);

            tx.prepare('UPDATE medicine_batches SET qty_base = qty_base - ? WHERE id = ?').run(alloc.qtyBase, alloc.batchId);
            const medBalance = (
              tx.prepare('SELECT COALESCE(SUM(qty_base), 0) as t FROM medicine_batches WHERE medicine_id = ?').get(pi.medicineId) as { t: number }
            ).t;

            tx.prepare(
              `INSERT INTO stock_movements (
                medicine_id, batch_id, movement_type, qty_delta_base, balance_after_base,
                reference_type, reference_id, notes, user_id, created_at
              ) VALUES (?, ?, 'SALE', ?, ?, 'SALE', ?, ?, ?, ?)`
            ).run(pi.medicineId, alloc.batchId, -alloc.qtyBase, medBalance, invoiceNo, `Sold ${pi.qty} ${pi.unit} (${alloc.batchNumber})`, req.user!.id, nowIso);
          }
        }

        // Record payments & cashbook
        if (appliedPaidPaisas > 0) {
          if (body.paymentMethod === 'SPLIT' && body.paymentSplit) {
            const parts: Array<{ method: string; amt: number }> = [
              { method: 'CASH', amt: Math.round(body.paymentSplit.cashPaisas || 0) },
              { method: 'CARD', amt: Math.round(body.paymentSplit.cardPaisas || 0) },
              { method: 'BANK', amt: Math.round(body.paymentSplit.bankPaisas || 0) },
            ].filter((p) => p.amt > 0);
            let remainingToCap = appliedPaidPaisas;
            for (let idx = 0; idx < parts.length; idx++) {
              const partAmt = Math.min(remainingToCap, parts[idx].amt);
              if (partAmt <= 0) continue;
              remainingToCap -= partAmt;
              tx.prepare(
                `INSERT INTO sale_payments (payment_ref, sale_id, customer_id, amount_paisas, payment_method, notes, user_id, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
              ).run(`PAY-${invoiceNo}-${idx + 1}`, saleId, customer.id, partAmt, parts[idx].method, `Split payment on ${invoiceNo}`, req.user!.id, nowIso);
              tx.prepare(
                `INSERT INTO cashbook (tx_ref, tx_date, tx_type, direction, amount_paisas, payment_method, reference_type, reference_id, description, user_id, created_at)
                 VALUES (?, ?, 'SALE', 'IN', ?, ?, 'SALE', ?, ?, ?, ?)`
              ).run(`CB-${invoiceNo}-${idx + 1}`, todayStr, partAmt, parts[idx].method, invoiceNo, `POS Sale ${invoiceNo} (${parts[idx].method})`, req.user!.id, nowIso);
            }
          } else {
            tx.prepare(
              `INSERT INTO sale_payments (payment_ref, sale_id, customer_id, amount_paisas, payment_method, notes, user_id, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(`PAY-${invoiceNo}`, saleId, customer.id, appliedPaidPaisas, body.paymentMethod === 'CREDIT' ? 'CASH' : body.paymentMethod, `POS payment for ${invoiceNo}`, req.user!.id, nowIso);

            tx.prepare(
              `INSERT INTO cashbook (tx_ref, tx_date, tx_type, direction, amount_paisas, payment_method, reference_type, reference_id, description, user_id, created_at)
               VALUES (?, ?, 'SALE', 'IN', ?, ?, 'SALE', ?, ?, ?, ?)`
            ).run(`CB-${invoiceNo}`, todayStr, appliedPaidPaisas, body.paymentMethod === 'CREDIT' ? 'CASH' : body.paymentMethod, invoiceNo, `POS Sale ${invoiceNo}`, req.user!.id, nowIso);
          }
        }

        if (creditPaisas > 0) {
          tx.prepare(
            `INSERT INTO customer_transactions (tx_ref, customer_id, tx_type, debit_paisas, credit_paisas, reference_type, reference_id, notes, user_id, created_at)
             VALUES (?, ?, 'SALE_CREDIT', ?, 0, 'SALE', ?, ?, ?, ?)`
          ).run(`CT-${invoiceNo}`, customer.id, creditPaisas, invoiceNo, `Credit receivable on ${invoiceNo}`, req.user!.id, nowIso);
        }

        writeAuditLog(tx, req.user!.id, req.user!.username, 'COMPLETE_SALE', 'sale', invoiceNo, `Grand Total Rs. ${(finalGrandTotalPaisas / 100).toFixed(2)}; Discount Rs. ${(totalDiscountPaisas / 100).toFixed(2)}`);

        return { id: saleId, invoiceNo };
      });

      // Auto-backup policy after completed sale. Keep the sale committed even
      // if a removable backup destination is unavailable, but return a warning
      // so the cashier is not left believing the USB snapshot succeeded.
      let backupWarning: string | undefined;
      if (settings.autoBackupAfterSale) {
        try {
          createDatabaseBackup('AUTO_SALE', req.user!.username, settings.backupDirectory);
        } catch (backupError) {
          // A removable drive may be absent. Keep the completed sale intact,
          // but make the missed backup visible in logs and the audit trail.
          const message = backupError instanceof Error ? backupError.message : String(backupError);
          backupWarning = message;
          console.error(`Automatic post-sale backup FAILED for invoice ${createdSale.invoiceNo}: ${message}`);
          try {
            writeAuditLog(getDb(), req.user!.id, req.user!.username, 'BACKUP_FAILED', 'backup', createdSale.invoiceNo, message);
          } catch (auditError) {
            console.error('Could not record the failed backup in the audit log:', auditError);
          }
        }
      }

      const fullSale = fetchSaleWithItems(createdSale.id);
      res.status(201).json(fullSale ? { ...fullSale, backupWarning } : fullSale);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- SALES HISTORY & DETAILS ---
  router.get('/sales', (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const q = String(req.query.q || '').trim();
    let where = '1=1';
    const params: string[] = [];
    if (q) {
      where = '(lower(s.invoice_no) LIKE lower(?) OR lower(c.name) LIKE lower(?))';
      params.push(`%${q}%`, `%${q}%`);
    }
    const rows = db
      .prepare(
        `SELECT s.*, c.name as customer_name, c.phone as customer_phone, u.full_name as cashier_name
         FROM sales s
         JOIN customers c ON s.customer_id = c.id
         JOIN users u ON s.user_id = u.id
         WHERE ${where}
         ORDER BY s.id DESC LIMIT 200`
      )
      .all(...params) as Array<Record<string, unknown>>;

    res.json(rows.map(mapSaleRow));
  });

  router.get('/sales/:id', (req: AuthedRequest, res: Response) => {
    const sale = fetchSaleWithItems(Number(req.params.id));
    if (!sale) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    res.json(sale);
  });

  // --- SALES RETURNS ---
  router.get('/sales-returns', (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT sr.*, s.invoice_no, c.name as customer_name, u.full_name as created_by
         FROM sales_returns sr
         JOIN sales s ON sr.sale_id = s.id
         JOIN customers c ON sr.customer_id = c.id
         JOIN users u ON sr.user_id = u.id
         ORDER BY sr.id DESC`
      )
      .all() as Array<Record<string, unknown>>;
    res.json(
      rows.map((r) => ({
        id: Number(r.id),
        returnNo: String(r.return_no),
        saleId: Number(r.sale_id),
        invoiceNo: String(r.invoice_no),
        customerId: Number(r.customer_id),
        customerName: String(r.customer_name),
        returnDate: String(r.return_date),
        totalPaisas: Number(r.total_paisas),
        refundPaidPaisas: Number(r.refund_paid_paisas),
        paymentMethod: String(r.payment_method),
        reason: String(r.reason),
        createdBy: String(r.created_by),
        createdAt: String(r.created_at),
      }))
    );
  });

  router.post('/sales/:id/return', requirePerm('returns'), (req: AuthedRequest, res: Response) => {
    const saleId = Number(req.params.id);
    const { items, reason, paymentMethod } = req.body as {
      items?: Array<{ saleItemId: number; returnQtyBase: number }>;
      reason?: string;
      paymentMethod?: 'CASH' | 'BANK' | 'CUSTOMER_CREDIT';
    };
    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Select at least one item quantity to return.' });
      return;
    }
    if (!['CASH', 'BANK', 'CUSTOMER_CREDIT'].includes(String(paymentMethod || 'CASH'))) {
      res.status(400).json({ error: 'Invalid sales-return refund method.' });
      return;
    }

    try {
      const returnNo = runInTransaction((tx) => {
        const sale = tx.prepare('SELECT * FROM sales WHERE id = ?').get(saleId) as
          | { id: number; invoice_no: string; customer_id: number; grand_total_paisas: number; discount_percent: number; paid_paisas: number; credit_paisas: number }
          | undefined;
        if (!sale) throw new Error('Original sale invoice not found.');

        const todayStr = getBusinessDate();
        const nowIso = new Date().toISOString();
        const nextSeq = ((tx.prepare('SELECT COALESCE(MAX(id), 0) as m FROM sales_returns').get() as { m: number }).m || 0) + 1;
        const retNo = `SRET-${todayStr.slice(0, 4)}-${String(nextSeq).padStart(4, '0')}`;

        let totalReturnValuePaisas = 0;
        const retItemsToInsert: Array<{
          saleItemId: number;
          medicineId: number;
          batchId: number | null;
          unit: string;
          qty: number;
          qtyBase: number;
          unitPricePaisas: number;
          lineTotalPaisas: number;
          taxPaisas: number;
          cogsReversedPaisas: number;
        }> = [];

        for (const reqItem of items) {
          if (!Number.isSafeInteger(reqItem.saleItemId) || reqItem.saleItemId <= 0 ||
              !Number.isSafeInteger(reqItem.returnQtyBase) || reqItem.returnQtyBase <= 0) {
            throw new Error('Every return line must have a valid sale item and whole-number positive base-unit quantity.');
          }
          const qtyToReturn = reqItem.returnQtyBase;

          const si = tx
            .prepare(
              `SELECT si.*, m.box_to_strip, m.strip_to_tablet, m.name as med_name
               FROM sale_items si JOIN medicines m ON si.medicine_id = m.id
               WHERE si.id = ? AND si.sale_id = ?`
            )
            .get(reqItem.saleItemId, saleId) as
            | {
                id: number;
                medicine_id: number;
                med_name: string;
                unit: SellingUnit;
                qty: number;
                qty_base: number;
                unit_price_paisas: number;
                line_total_paisas: number;
                returned_qty_base: number;
                tax_paisas: number;
                box_to_strip: number;
                strip_to_tablet: number;
              }
            | undefined;
          if (!si) throw new Error(`Sale item #${reqItem.saleItemId} not found.`);

          const returnable = si.qty_base - si.returned_qty_base;
          if (qtyToReturn > returnable) {
            throw new Error(`Cannot return ${qtyToReturn} base units for ${si.med_name}; only ${returnable} remain returnable.`);
          }

          // Proportional net value after invoice discount
          const effectiveLineTotal = Math.round((si.line_total_paisas * (100 - sale.discount_percent)) / 100);
          const returnLinePaisas = Math.round((effectiveLineTotal * qtyToReturn) / si.qty_base);
          // Refund stored tax for the returned portion. Cumulative rounding ensures
          // multiple partial returns refund exactly the original item tax.
          const itemTaxPaisas = Number(si.tax_paisas || 0);
          const taxBeforeReturn = Math.round((itemTaxPaisas * si.returned_qty_base) / si.qty_base);
          const taxAfterReturn = Math.round((itemTaxPaisas * (si.returned_qty_base + qtyToReturn)) / si.qty_base);
          const returnTaxPaisas = taxAfterReturn - taxBeforeReturn;
          totalReturnValuePaisas += returnLinePaisas + returnTaxPaisas;
          if (!Number.isSafeInteger(totalReturnValuePaisas)) throw new Error('Return total is too large to process safely.');

          // Restore exact batches in reverse allocation order
          const allocations = tx
            .prepare('SELECT * FROM sale_item_allocations WHERE sale_item_id = ? ORDER BY id DESC')
            .all(si.id) as Array<{ id: number; batch_id: number; qty_base: number; cost_per_base_x100: number; returned_qty_base: number }>;

          let remToRestore = qtyToReturn;
          let reversedCogs = 0;
          let primaryBatchId: number | null = null;

          for (const alloc of allocations) {
            if (remToRestore <= 0) break;
            const availFromAlloc = alloc.qty_base - alloc.returned_qty_base;
            if (availFromAlloc <= 0) continue;
            const restore = Math.min(availFromAlloc, remToRestore);
            if (!primaryBatchId) primaryBatchId = alloc.batch_id;

            tx.prepare('UPDATE sale_item_allocations SET returned_qty_base = returned_qty_base + ? WHERE id = ?').run(restore, alloc.id);
            tx.prepare('UPDATE medicine_batches SET qty_base = qty_base + ? WHERE id = ?').run(restore, alloc.batch_id);
            const medBalance = (
              tx.prepare('SELECT COALESCE(SUM(qty_base), 0) as t FROM medicine_batches WHERE medicine_id = ?').get(si.medicine_id) as { t: number }
            ).t;

            tx.prepare(
              `INSERT INTO stock_movements (medicine_id, batch_id, movement_type, qty_delta_base, balance_after_base, reference_type, reference_id, notes, user_id, created_at)
               VALUES (?, ?, 'SALE_RETURN', ?, ?, 'SALE_RETURN', ?, ?, ?, ?)`
            ).run(si.medicine_id, alloc.batch_id, restore, medBalance, retNo, `Return from ${sale.invoice_no}: ${reason || ''}`, req.user!.id, nowIso);

            reversedCogs += Math.round((restore * alloc.cost_per_base_x100) / 100);
            remToRestore -= restore;
          }

          if (remToRestore !== 0) {
            throw new Error(`Cannot safely complete this return for ${si.med_name}: the original sale is missing complete batch-allocation history. No return or refund was recorded.`);
          }
          tx.prepare('UPDATE sale_items SET returned_qty_base = returned_qty_base + ? WHERE id = ?').run(qtyToReturn, si.id);
          retItemsToInsert.push({
            saleItemId: si.id,
            medicineId: si.medicine_id,
            batchId: primaryBatchId,
            unit: 'TABLET',
            qty: qtyToReturn,
            qtyBase: qtyToReturn,
            unitPricePaisas: Math.round(returnLinePaisas / qtyToReturn),
            lineTotalPaisas: returnLinePaisas,
            taxPaisas: returnTaxPaisas,
            cogsReversedPaisas: reversedCogs,
          });
        }

        if (retItemsToInsert.length === 0) throw new Error('No valid return items provided.');

        const refundMode = paymentMethod || 'CASH';
        const refundCashPaisas = refundMode === 'CUSTOMER_CREDIT' ? 0 : totalReturnValuePaisas;

        const srRes = tx
          .prepare(
            `INSERT INTO sales_returns (return_no, sale_id, customer_id, return_date, total_paisas, refund_paid_paisas, payment_method, reason, user_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(retNo, saleId, sale.customer_id, todayStr, totalReturnValuePaisas, refundCashPaisas, refundMode, reason || 'Customer return', req.user!.id, nowIso);
        const srId = Number(srRes.lastInsertRowid);

        for (const ri of retItemsToInsert) {
          tx.prepare(
            `INSERT INTO sales_return_items (sales_return_id, sale_item_id, medicine_id, batch_id, unit, qty, qty_base, unit_price_paisas, line_total_paisas, tax_paisas, cogs_reversed_paisas)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(srId, ri.saleItemId, ri.medicineId, ri.batchId, ri.unit, ri.qty, ri.qtyBase, ri.unitPricePaisas, ri.lineTotalPaisas, ri.taxPaisas, ri.cogsReversedPaisas);
        }

        // Update sale status without deleting original sale
        const itemTotals = tx
          .prepare('SELECT COALESCE(SUM(qty_base), 0) as sold, COALESCE(SUM(returned_qty_base), 0) as ret FROM sale_items WHERE sale_id = ?')
          .get(saleId) as { sold: number; ret: number };
        const newStatus = itemTotals.ret >= itemTotals.sold ? 'RETURNED' : 'PARTIAL_RETURN';
        tx.prepare('UPDATE sales SET status = ? WHERE id = ?').run(newStatus, saleId);

        if (refundMode === 'CUSTOMER_CREDIT') {
          tx.prepare(
            `INSERT INTO customer_transactions (tx_ref, customer_id, tx_type, debit_paisas, credit_paisas, reference_type, reference_id, notes, user_id, created_at)
             VALUES (?, ?, 'RETURN_CREDIT', 0, ?, 'SALE_RETURN', ?, ?, ?, ?)`
          ).run(`CT-${retNo}`, sale.customer_id, totalReturnValuePaisas, retNo, `Credit note for ${sale.invoice_no}`, req.user!.id, nowIso);
        } else {
          tx.prepare(
            `INSERT INTO cashbook (tx_ref, tx_date, tx_type, direction, amount_paisas, payment_method, reference_type, reference_id, description, user_id, created_at)
             VALUES (?, ?, 'SALE_REFUND', 'OUT', ?, ?, 'SALE_RETURN', ?, ?, ?, ?)`
          ).run(`CB-${retNo}`, todayStr, totalReturnValuePaisas, refundMode, retNo, `Refund for ${sale.invoice_no} (${retNo})`, req.user!.id, nowIso);
        }

        writeAuditLog(tx, req.user!.id, req.user!.username, 'SALE_RETURN', 'sales_return', retNo, `Returned Rs. ${(totalReturnValuePaisas / 100).toFixed(2)} on ${sale.invoice_no}`);
        return retNo;
      });
      res.status(201).json({ returnNo });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- PURCHASES & PURCHASE RETURNS ---
  // Return the latest effective stock cost for a medicine, after line discounts and bonus units.
  router.get('/purchases/last-cost/:medicineId', requirePerm('purchases'), (req: AuthedRequest, res: Response) => {
    const medicineId = Number(req.params.medicineId);
    if (!Number.isSafeInteger(medicineId) || medicineId <= 0) {
      res.status(400).json({ error: 'A valid medicine is required.' });
      return;
    }
    const row = getDb().prepare(`
      SELECT pi.qty, pi.qty_base, pi.unit, pi.unit_cost_paisas, pi.discount_paisas,
             m.box_to_strip, m.strip_to_tablet, p.purchase_date, s.name AS supplier_name
      FROM purchase_items pi
      JOIN medicines m ON m.id = pi.medicine_id
      JOIN purchases p ON p.id = pi.purchase_id
      JOIN suppliers s ON s.id = p.supplier_id
      WHERE pi.medicine_id = ?
      ORDER BY p.purchase_date DESC, p.id DESC, pi.id DESC
      LIMIT 1
    `).get(medicineId) as {
      qty: number; qty_base: number; unit: string; unit_cost_paisas: number; discount_paisas: number;
      box_to_strip: number; strip_to_tablet: number; purchase_date: string; supplier_name: string;
    } | undefined;
    if (!row || Number(row.qty_base) <= 0) {
      res.json(null);
      return;
    }
    const netLineCostPaisas = Math.max(0, Number(row.qty) * Number(row.unit_cost_paisas) - Number(row.discount_paisas));
    const previousUnitFactor = row.unit === 'BOX'
      ? Number(row.box_to_strip) * Number(row.strip_to_tablet)
      : row.unit === 'STRIP' ? Number(row.strip_to_tablet) : 1;
    const netPaidCostPerBaseX100 = Math.round((netLineCostPaisas * 100) / (Number(row.qty) * previousUnitFactor));
    const effectiveStockCostPerBaseX100 = Math.round((netLineCostPaisas * 100) / Number(row.qty_base));
    res.json({
      netPaidCostPerBaseX100,
      effectiveStockCostPerBaseX100,
      purchaseDate: String(row.purchase_date),
      supplierName: String(row.supplier_name),
    });
  });

  router.get('/purchases', (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT p.*, s.name as supplier_name, u.full_name as created_by
         FROM purchases p
         JOIN suppliers s ON p.supplier_id = s.id
         JOIN users u ON p.user_id = u.id
         ORDER BY p.id DESC LIMIT 200`
      )
      .all() as Array<Record<string, unknown>>;

    const itemStmt = db.prepare(
      `SELECT pi.*, m.name as medicine_name FROM purchase_items pi JOIN medicines m ON pi.medicine_id = m.id WHERE pi.purchase_id = ?`
    );

    res.json(
      rows.map((r) => {
        const items = itemStmt.all(Number(r.id)) as Array<Record<string, unknown>>;
        return {
          id: Number(r.id),
          purchaseNo: String(r.purchase_no),
          supplierId: Number(r.supplier_id),
          supplierName: String(r.supplier_name),
          supplierInvoiceNo: String(r.supplier_invoice_no),
          purchaseDate: String(r.purchase_date),
          subtotalPaisas: Number(r.subtotal_paisas),
          discountPaisas: Number(r.discount_paisas),
          taxPaisas: Number(r.tax_paisas),
        gstPaisas: Number(r.gst_paisas || 0),
        addGstPaisas: Number(r.add_gst_paisas || 0),
        advanceTax236HPaisas: Number(r.advance_tax_236h_paisas || 0),
          totalPaisas: Number(r.total_paisas),
          paidPaisas: Number(r.paid_paisas),
          outstandingPaisas: Math.max(0, Number(r.total_paisas) - Number(r.paid_paisas)),
          paymentMethod: String(r.payment_method),
          notes: String(r.notes),
          userId: Number(r.user_id),
          createdBy: String(r.created_by),
          createdAt: String(r.created_at),
          items: items.map((i) => ({
            id: Number(i.id),
            purchaseId: Number(i.purchase_id),
            medicineId: Number(i.medicine_id),
            medicineName: String(i.medicine_name),
            batchId: i.batch_id ? Number(i.batch_id) : null,
            batchNumber: String(i.batch_number),
            mfgDate: String(i.mfg_date),
            expiryDate: String(i.expiry_date),
            unit: String(i.unit),
            qty: Number(i.qty),
            bonusQty: Number(i.bonus_qty || 0),
            qtyBase: Number(i.qty_base),
            unitCostPaisas: Number(i.unit_cost_paisas),
            discountPaisas: Number(i.discount_paisas),
            taxPaisas: Number(i.tax_paisas),
            gstPaisas: Number(i.gst_paisas || 0),
            addGstPaisas: Number(i.add_gst_paisas || 0),
            lineTotalPaisas: Number(i.line_total_paisas),
          })),
        };
      })
    );
  });

  router.post('/purchases', requirePerm('purchases'), (req: AuthedRequest, res: Response) => {
    const body = req.body as {
      supplierId: number;
      supplierInvoiceNo?: string;
      purchaseDate?: string;
      discountPaisas?: number;
      taxPaisas?: number;
      advanceTax236HPaisas?: number;
      paidPaisas?: number;
      paymentMethod?: 'CASH' | 'BANK' | 'CREDIT';
      notes?: string;
      items: Array<{
        medicineId: number;
        batchNumber: string;
        mfgDate?: string;
        expiryDate: string;
        unit: SellingUnit;
        qty: number;
        unitCostPaisas: number;
        pricingMode?: 'AUTO' | 'MANUAL';
        discountPercent?: number;
        extraDiscountPercent?: number;
        bonusQty?: number;
        discountPaisas?: number;
        taxPaisas?: number;
        gstPaisas?: number;
        addGstPaisas?: number;
      }>;
    };

    if (!body.supplierId || !Array.isArray(body.items) || body.items.length === 0) {
      res.status(400).json({ error: 'Supplier and at least one medicine batch item are required.' });
      return;
    }

    try {
      const purchaseNo = runInTransaction((tx) => {
        const purchaseDate = body.purchaseDate || getBusinessDate();
        const isValidDateOnly = (value: string) => {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
          const timestamp = Date.parse(`${value}T00:00:00Z`);
          return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
        };
        const nowIso = new Date().toISOString();
        const nextSeq = ((tx.prepare('SELECT COALESCE(MAX(id), 0) as m FROM purchases').get() as { m: number }).m || 0) + 1;
        const pNo = `PUR-${purchaseDate.slice(0, 4)}-${String(nextSeq).padStart(4, '0')}`;

        if (!isValidDateOnly(purchaseDate)) {
          throw new Error('Purchase date must be a valid YYYY-MM-DD date.');
        }
        let subtotalPaisas = 0;
        let itemGstPaisas = 0;
        let itemAddGstPaisas = 0;
        for (const it of body.items) {
          const qty = Number(it.qty);
          const bonusQty = Number(it.bonusQty ?? 0);
          const unitCost = Number(it.unitCostPaisas);
          const pricingMode = it.pricingMode || 'MANUAL';
          const discountPercent = Number(it.discountPercent ?? 0);
          const extraDiscountPercent = Number(it.extraDiscountPercent ?? 0);
          const lineTax = Number(it.taxPaisas || 0);
          const gstPaisas = Number(it.gstPaisas || 0);
          const addGstPaisas = Number(it.addGstPaisas || 0);
          const expiry = String(it.expiryDate || '');
          if (!Number.isSafeInteger(Number(it.medicineId)) || Number(it.medicineId) <= 0 ||
              !it.batchNumber?.trim() || it.batchNumber.trim().length > 80 ||
              !isValidDateOnly(expiry) ||
              !Number.isSafeInteger(qty) || qty <= 0 ||
              !Number.isSafeInteger(bonusQty) || bonusQty < 0 || !Number.isSafeInteger(qty + bonusQty) ||
              !Number.isSafeInteger(unitCost) || unitCost < 0 ||
              !['AUTO', 'MANUAL'].includes(pricingMode) ||
              !Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100 ||
              !Number.isFinite(extraDiscountPercent) || extraDiscountPercent < 0 || extraDiscountPercent > 100 ||
              !Number.isSafeInteger(lineTax) || lineTax < 0 || !Number.isSafeInteger(gstPaisas) || gstPaisas < 0 ||
              !Number.isSafeInteger(addGstPaisas) || addGstPaisas < 0) {
            throw new Error('Every purchase item requires a valid medicine, batch, expiry date, whole-number paid/bonus quantities, and valid prices and discounts.');
          }
          const amounts = calculatePurchaseLineAmounts({
            qty,
            bonusQty,
            unitCostPaisas: unitCost,
            pricingMode,
            discountPercent,
            extraDiscountPercent,
            manualDiscountPaisas: Number(it.discountPaisas || 0),
            taxPaisas: lineTax,
            gstPaisas,
            addGstPaisas,
          });
          subtotalPaisas += amounts.stockCostPaisas;
          itemGstPaisas += gstPaisas;
          itemAddGstPaisas += addGstPaisas;
          if (!Number.isSafeInteger(subtotalPaisas)) throw new Error('Purchase total is too large.');
        }

        const headerDiscount = Number(body.discountPaisas || 0);
        if (!Number.isSafeInteger(headerDiscount) || headerDiscount < 0 || headerDiscount > subtotalPaisas) {
          throw new Error('Purchase invoice discount must be a valid amount not exceeding the subtotal.');
        }
        // Section 236H is recorded as a separate invoice-level advance-tax charge.
        // It is not added to medicine batch cost; only the supplier invoice total includes it.
        const advanceTax236HPaisas = Number(body.advanceTax236HPaisas ?? body.taxPaisas ?? 0);
        if (!Number.isSafeInteger(advanceTax236HPaisas) || advanceTax236HPaisas < 0) throw new Error('Section 236H must be a valid non-negative amount.');
        const headerTax = itemGstPaisas + itemAddGstPaisas + advanceTax236HPaisas;
        if (!Number.isSafeInteger(headerTax)) throw new Error('Purchase taxes are too large.');
        const totalPaisas = subtotalPaisas - headerDiscount + headerTax;
        if (!Number.isSafeInteger(totalPaisas) || totalPaisas < 0) throw new Error('Purchase invoice total is invalid.');
        const payMethod = body.paymentMethod || 'CASH';
        if (!['CASH', 'BANK', 'CREDIT'].includes(payMethod)) throw new Error('Invalid purchase payment method.');
        const requestedPaid = Number(body.paidPaisas || 0);
        if (!Number.isSafeInteger(requestedPaid) || requestedPaid < 0) throw new Error('Paid amount must be a valid non-negative amount.');
        const paidPaisas = payMethod === 'CREDIT' ? 0 : Math.min(totalPaisas, requestedPaid);

        const pRes = tx
          .prepare(
            `INSERT INTO purchases (
              purchase_no, supplier_id, supplier_invoice_no, purchase_date, subtotal_paisas,
              discount_paisas, tax_paisas, gst_paisas, add_gst_paisas, advance_tax_236h_paisas,
              total_paisas, paid_paisas, payment_method, notes, user_id, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            pNo,
            body.supplierId,
            body.supplierInvoiceNo || '',
            purchaseDate,
            subtotalPaisas,
            headerDiscount,
            headerTax,
            itemGstPaisas,
            itemAddGstPaisas,
            advanceTax236HPaisas,
            totalPaisas,
            paidPaisas,
            payMethod,
            body.notes || '',
            req.user!.id,
            nowIso
          );
        const purchaseId = Number(pRes.lastInsertRowid);

        for (const it of body.items) {
          const med = tx.prepare('SELECT box_to_strip, strip_to_tablet, unit2_enabled, unit3_enabled FROM medicines WHERE id = ?').get(it.medicineId) as
            | { box_to_strip: number; strip_to_tablet: number; unit2_enabled: number; unit3_enabled: number }
            | undefined;
          if (!med) throw new Error(`Medicine #${it.medicineId} not found.`);
          ensureSellingUnitEnabled(it.unit, med.unit2_enabled, med.unit3_enabled);

          if (!['TABLET', 'STRIP', 'BOX'].includes(String(it.unit))) {
            throw new Error(`Invalid selling unit for medicine #${it.medicineId}.`);
          }
          const factor = getUnitFactor(it.unit, med.box_to_strip, med.strip_to_tablet);
          const bonusQty = Number(it.bonusQty ?? 0);
          const receivedQty = Number(it.qty) + bonusQty;
          const qtyBase = Math.round(receivedQty * factor);
          if (!Number.isSafeInteger(qtyBase) || qtyBase <= 0) throw new Error('Purchase received base quantity is invalid.');
          const pricingMode = it.pricingMode || 'MANUAL';
          const amounts = calculatePurchaseLineAmounts({
            qty: Number(it.qty),
            bonusQty,
            unitCostPaisas: Number(it.unitCostPaisas),
            pricingMode,
            discountPercent: Number(it.discountPercent ?? 0),
            extraDiscountPercent: Number(it.extraDiscountPercent ?? 0),
            manualDiscountPaisas: Number(it.discountPaisas || 0),
            taxPaisas: Number(it.taxPaisas || 0),
            gstPaisas: Number(it.gstPaisas || 0),
            addGstPaisas: Number(it.addGstPaisas || 0),
          });
          const totalDiscount = amounts.discountPaisas;
          const lineNetCost = amounts.stockCostPaisas;
          const itemTaxPaisas = amounts.taxPaisas + amounts.gstPaisas + amounts.addGstPaisas;
          const costPerBaseX100 = Math.round((lineNetCost / qtyBase) * 100);
          const purchaseCostPerBoxPaisas = Math.round((lineNetCost / qtyBase) * med.box_to_strip * med.strip_to_tablet);
          if (!Number.isSafeInteger(costPerBaseX100) || !Number.isSafeInteger(purchaseCostPerBoxPaisas)) {
            throw new Error('Calculated stock purchase cost is too large.');
          }

          // Create or add to batch (never overwrite historical unrelated batches)
          const existingBatch = tx
            .prepare('SELECT id, qty_base, expiry_date, cost_per_base_x100 FROM medicine_batches WHERE medicine_id = ? AND batch_number = ?')
            .get(it.medicineId, it.batchNumber.trim()) as
              | { id: number; qty_base: number; expiry_date: string; cost_per_base_x100: number }
              | undefined;

          let batchId: number;
          if (existingBatch) {
            // A batch's historical cost and expiry must never be overwritten by
            // a later invoice. Refuse mismatched entries instead of corrupting COGS.
            if (existingBatch.expiry_date !== it.expiryDate ||
                Number(existingBatch.cost_per_base_x100) !== costPerBaseX100) {
              throw new Error(
                `Batch ${it.batchNumber.trim()} already exists for this medicine with a different expiry or unit cost. Use the original values or correct the batch separately; no stock was changed.`
              );
            }
            batchId = existingBatch.id;
            tx.prepare(
              `UPDATE medicine_batches SET qty_base = qty_base + ?, initial_qty_base = initial_qty_base + ?, status = 'ACTIVE' WHERE id = ?`
            ).run(qtyBase, qtyBase, batchId);
          } else {
            const bRes = tx
              .prepare(
                `INSERT INTO medicine_batches (
                  medicine_id, batch_number, mfg_date, expiry_date, purchase_cost_paisas,
                  cost_per_base_x100, initial_qty_base, qty_base, supplier_id, purchase_id, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`
              )
              .run(
                it.medicineId,
                it.batchNumber.trim(),
                it.mfgDate || '',
                it.expiryDate,
                purchaseCostPerBoxPaisas,
                costPerBaseX100,
                qtyBase,
                qtyBase,
                body.supplierId,
                purchaseId,
                nowIso
              );
            batchId = Number(bRes.lastInsertRowid);
          }

          tx.prepare(
            `INSERT INTO purchase_items (
              purchase_id, medicine_id, batch_id, batch_number, mfg_date, expiry_date,
              unit, qty, bonus_qty, qty_base, unit_cost_paisas, discount_paisas, tax_paisas,
              gst_paisas, add_gst_paisas, line_total_paisas
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            purchaseId,
            it.medicineId,
            batchId,
            it.batchNumber.trim(),
            it.mfgDate || '',
            it.expiryDate,
            it.unit,
            it.qty,
            bonusQty,
            qtyBase,
            Math.round(it.unitCostPaisas),
            totalDiscount,
            itemTaxPaisas,
            amounts.gstPaisas,
            amounts.addGstPaisas,
            amounts.lineTotalPaisas
          );

          const medBalance = (
            tx.prepare('SELECT COALESCE(SUM(qty_base), 0) as t FROM medicine_batches WHERE medicine_id = ?').get(it.medicineId) as { t: number }
          ).t;

          tx.prepare(
            `INSERT INTO stock_movements (medicine_id, batch_id, movement_type, qty_delta_base, balance_after_base, reference_type, reference_id, notes, user_id, created_at)
             VALUES (?, ?, 'PURCHASE', ?, ?, 'PURCHASE', ?, ?, ?, ?)`
          ).run(it.medicineId, batchId, qtyBase, medBalance, pNo, `Purchased ${it.qty} ${it.unit} + ${bonusQty} bonus (${it.batchNumber})`, req.user!.id, nowIso);
        }

        // Supplier ledger credit (payable accrued)
        tx.prepare(
          `INSERT INTO supplier_transactions (tx_ref, supplier_id, tx_type, debit_paisas, credit_paisas, reference_type, reference_id, notes, user_id, created_at)
           VALUES (?, ?, 'PURCHASE_CREDIT', 0, ?, 'PURCHASE', ?, ?, ?, ?)`
        ).run(`SUP-PUR-${pNo}`, body.supplierId, totalPaisas, pNo, `Purchase ${pNo}`, req.user!.id, nowIso);

        if (paidPaisas > 0) {
          tx.prepare(
            `INSERT INTO purchase_payments (payment_ref, purchase_id, supplier_id, amount_paisas, payment_method, notes, user_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(`PPAY-${pNo}`, purchaseId, body.supplierId, paidPaisas, payMethod, `Initial payment for ${pNo}`, req.user!.id, nowIso);

          tx.prepare(
            `INSERT INTO supplier_transactions (tx_ref, supplier_id, tx_type, debit_paisas, credit_paisas, reference_type, reference_id, notes, user_id, created_at)
             VALUES (?, ?, 'PAYMENT', ?, 0, 'PURCHASE', ?, ?, ?, ?)`
          ).run(`SUP-PAY-${pNo}`, body.supplierId, paidPaisas, pNo, `Paid on ${pNo}`, req.user!.id, nowIso);

          tx.prepare(
            `INSERT INTO cashbook (tx_ref, tx_date, tx_type, direction, amount_paisas, payment_method, reference_type, reference_id, description, user_id, created_at)
             VALUES (?, ?, 'PURCHASE', 'OUT', ?, ?, 'PURCHASE', ?, ?, ?, ?)`
          ).run(`CB-${pNo}`, purchaseDate, paidPaisas, payMethod, pNo, `Supplier purchase ${pNo}`, req.user!.id, nowIso);
        }

        writeAuditLog(tx, req.user!.id, req.user!.username, 'CREATE_PURCHASE', 'purchase', pNo, `Total Rs. ${(totalPaisas / 100).toFixed(2)}, Paid Rs. ${(paidPaisas / 100).toFixed(2)}`);
        return pNo;
      });
      res.status(201).json({ purchaseNo });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/purchases/:id/edit-prices', requirePerm('purchases'), (req: AuthedRequest, res: Response) => {
    const purchaseId = Number(req.params.id);
    const body = req.body as { itemCosts?: Array<{ itemId: number; unitCostPaisas: number }> };
    const itemCosts = Array.isArray(body.itemCosts) ? body.itemCosts : [];
    if (!Number.isInteger(purchaseId) || purchaseId <= 0 || itemCosts.length === 0) {
      res.status(400).json({ error: 'A valid purchase and updated item prices are required.' });
      return;
    }
    try {
      const result = runInTransaction((tx) => {
        const purchase = tx.prepare('SELECT id, purchase_no, supplier_id, paid_paisas, discount_paisas, tax_paisas FROM purchases WHERE id = ?').get(purchaseId) as
          | { id: number; purchase_no: string; supplier_id: number; paid_paisas: number; discount_paisas: number; tax_paisas: number }
          | undefined;
        if (!purchase) throw new Error('Purchase bill not found.');
        const items = tx.prepare('SELECT id, medicine_id, batch_id, qty, qty_base, unit_cost_paisas, discount_paisas, tax_paisas, gst_paisas, add_gst_paisas, batch_number FROM purchase_items WHERE purchase_id = ?').all(purchaseId) as Array<Record<string, unknown>>;
        if (items.length !== itemCosts.length) throw new Error('Purchase items changed. Refresh the purchase bill and try again.');
        const submitted = new Map<number, number>();
        for (const entry of itemCosts) {
          if (!Number.isSafeInteger(entry.itemId) || entry.itemId <= 0 || !Number.isSafeInteger(entry.unitCostPaisas) || entry.unitCostPaisas < 0) {
            throw new Error('Every purchase price must be a valid non-negative amount.');
          }
          submitted.set(entry.itemId, Math.round(entry.unitCostPaisas));
        }
        if (submitted.size !== items.length || items.some((item) => !submitted.has(Number(item.id)))) {
          throw new Error('The submitted prices do not match this purchase bill.');
        }

        let subtotalPaisas = 0;
        for (const item of items) {
          const itemId = Number(item.id);
          const newUnitCost = submitted.get(itemId)!;
          const batchId = item.batch_id == null ? null : Number(item.batch_id);
          if (!batchId) throw new Error('This purchase line has no linked stock batch and cannot be safely edited.');
          const batch = tx.prepare('SELECT id, medicine_id, qty_base FROM medicine_batches WHERE id = ?').get(batchId) as
            | { id: number; medicine_id: number; qty_base: number }
            | undefined;
          if (!batch) throw new Error('The linked stock batch no longer exists.');
          // A medicine batch may legitimately be supplied on multiple purchase bills.
          // Keep each purchase line's cost independent, then recalculate the shared
          // batch's weighted-average cost from all linked purchase lines.
          const otherMovements = Number((tx.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE batch_id = ? AND movement_type <> 'PURCHASE'").get(batchId) as { n: number }).n);
          if (otherMovements > 0) {
            throw new Error(`Batch ${String(item.batch_number)} already has sales, returns, or stock adjustments. For safety, its purchase price cannot be edited after stock activity.`);
          }
          const qtyBase = Number(item.qty_base);
          if (qtyBase <= 0) throw new Error('Invalid stock quantity on this purchase line.');
          const lineTotal = Math.round(Number(item.qty) * newUnitCost) - Number(item.discount_paisas) + Number(item.tax_paisas);
          if (!Number.isSafeInteger(lineTotal) || lineTotal < 0) throw new Error('The updated line total is invalid or too large.');
          tx.prepare('UPDATE purchase_items SET unit_cost_paisas = ?, line_total_paisas = ? WHERE id = ?').run(newUnitCost, lineTotal, itemId);

          const batchCost = tx.prepare(
            `SELECT COALESCE(SUM(line_total_paisas - gst_paisas - add_gst_paisas), 0) AS total_cost,
                    COALESCE(SUM(qty_base), 0) AS total_qty
             FROM purchase_items WHERE batch_id = ?`
          ).get(batchId) as { total_cost: number; total_qty: number };
          if (batchCost.total_qty <= 0) throw new Error('Cannot calculate the shared batch cost because its purchase quantity is zero.');
          const avgCostPerBaseX100 = Math.round((batchCost.total_cost * 100) / batchCost.total_qty);
          const medUnits = tx.prepare('SELECT box_to_strip, strip_to_tablet FROM medicines WHERE id = ?').get(Number(item.medicine_id)) as
            | { box_to_strip: number; strip_to_tablet: number }
            | undefined;
          if (!medUnits) throw new Error('Medicine linked to this batch no longer exists.');
          const avgBoxCost = Math.round((avgCostPerBaseX100 * medUnits.box_to_strip * medUnits.strip_to_tablet) / 100);
          tx.prepare('UPDATE medicine_batches SET purchase_cost_paisas = ?, cost_per_base_x100 = ? WHERE id = ?')
            .run(avgBoxCost, avgCostPerBaseX100, batchId);
          subtotalPaisas += lineTotal - Number(item.gst_paisas || 0) - Number(item.add_gst_paisas || 0);
          if (!Number.isSafeInteger(subtotalPaisas)) throw new Error('The corrected purchase subtotal is too large.');
        }
        const totalPaisas = Math.max(0, subtotalPaisas - purchase.discount_paisas + purchase.tax_paisas);
        if (!Number.isSafeInteger(totalPaisas)) throw new Error('The corrected purchase total is too large.');
        if (totalPaisas < purchase.paid_paisas) {
          throw new Error('The corrected bill total is below the amount already paid. Record or correct the supplier payment first.');
        }
        tx.prepare('UPDATE purchases SET subtotal_paisas = ?, total_paisas = ? WHERE id = ?').run(subtotalPaisas, totalPaisas, purchaseId);
        tx.prepare("UPDATE supplier_transactions SET credit_paisas = ? WHERE tx_ref = ? AND tx_type = 'PURCHASE_CREDIT'").run(totalPaisas, `SUP-PUR-${purchase.purchase_no}`);
        writeAuditLog(tx, req.user!.id, req.user!.username, 'EDIT_PURCHASE_PRICES', 'purchase', purchase.purchase_no,
          `Updated item purchase prices. New total Rs. ${(totalPaisas / 100).toFixed(2)}`);
        return { purchaseNo: purchase.purchase_no, totalPaisas, outstandingPaisas: totalPaisas - purchase.paid_paisas };
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.get('/purchase-returns', (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT pr.*, COALESCE(p.purchase_no, '-') as purchase_no, s.name as supplier_name, u.full_name as created_by
         FROM purchase_returns pr
         LEFT JOIN purchases p ON pr.purchase_id = p.id
         JOIN suppliers s ON pr.supplier_id = s.id
         JOIN users u ON pr.user_id = u.id
         ORDER BY pr.id DESC`
      )
      .all() as Array<Record<string, unknown>>;
    res.json(
      rows.map((r) => ({
        id: Number(r.id),
        returnNo: String(r.return_no),
        purchaseId: r.purchase_id ? Number(r.purchase_id) : null,
        purchaseNo: String(r.purchase_no),
        supplierId: Number(r.supplier_id),
        supplierName: String(r.supplier_name),
        returnDate: String(r.return_date),
        totalPaisas: Number(r.total_paisas),
        refundReceivedPaisas: Number(r.refund_received_paisas),
        reason: String(r.reason),
        createdBy: String(r.created_by),
        createdAt: String(r.created_at),
      }))
    );
  });

  router.post('/purchase-returns', requirePerm('returns'), (req: AuthedRequest, res: Response) => {
    const { supplierId, batchId, unit, qty, refundReceivedPaisas, reason } = req.body as {
      supplierId?: number;
      batchId?: number;
      unit?: SellingUnit;
      qty?: number;
      refundReceivedPaisas?: number;
      reason?: string;
    };
    if (!Number.isSafeInteger(supplierId) || Number(supplierId) <= 0 ||
        !Number.isSafeInteger(batchId) || Number(batchId) <= 0 ||
        !['TABLET', 'STRIP', 'BOX'].includes(String(unit)) ||
        !Number.isSafeInteger(qty) || Number(qty) <= 0 ||
        !Number.isSafeInteger(refundReceivedPaisas ?? 0) || Number(refundReceivedPaisas ?? 0) < 0) {
      res.status(400).json({ error: 'Supplier, batch, selling unit, whole-number positive quantity, and valid refund amount are required.' });
      return;
    }

    const validSupplierId = Number(supplierId);
    const validBatchId = Number(batchId);
    const validUnit = unit as SellingUnit;
    const validQty = Number(qty);
    const validRefundReceivedPaisas = Number(refundReceivedPaisas ?? 0);

    try {
      const returnNo = runInTransaction((tx) => {
        const batch = tx
          .prepare(
            `SELECT b.*, m.box_to_strip, m.strip_to_tablet, m.name as med_name
             FROM medicine_batches b JOIN medicines m ON b.medicine_id = m.id WHERE b.id = ?`
          )
          .get(validBatchId) as
          | {
              id: number;
              medicine_id: number;
              batch_number: string;
              qty_base: number;
              cost_per_base_x100: number;
              purchase_id: number | null;
              supplier_id: number | null;
              box_to_strip: number;
              strip_to_tablet: number;
              unit2_enabled: number;
              unit3_enabled: number;
              med_name: string;
            }
          | undefined;
        if (!batch) throw new Error('Batch not found.');
        ensureSellingUnitEnabled(validUnit, batch.unit2_enabled, batch.unit3_enabled);

        // The current return form identifies a batch, not an individual purchase line.
        // If the same batch was sourced from multiple suppliers, block the return
        // rather than crediting the wrong supplier's account.
        const batchSuppliers = tx.prepare(
          'SELECT DISTINCT p.supplier_id FROM purchase_items pi JOIN purchases p ON p.id = pi.purchase_id WHERE pi.batch_id = ?'
        ).all(validBatchId) as Array<{ supplier_id: number }>;
        if (batchSuppliers.length > 1) {
          throw new Error(`Batch ${batch.batch_number} was purchased from multiple suppliers. Select a batch with a single supplier; no stock or supplier balance was changed.`);
        }
        const originalSupplierId = batchSuppliers[0]?.supplier_id ?? batch.supplier_id;
        if (originalSupplierId == null) {
          throw new Error(`The supplier for batch ${batch.batch_number} cannot be verified. No purchase return was recorded.`);
        }
        if (Number(originalSupplierId) !== validSupplierId) {
          throw new Error(`Batch ${batch.batch_number} belongs to a different supplier. Select the supplier recorded on the original purchase.`);
        }

        const factor = getUnitFactor(validUnit, batch.box_to_strip, batch.strip_to_tablet);
        const qtyBase = validQty * factor;
        if (!Number.isSafeInteger(qtyBase) || qtyBase <= 0) throw new Error('Purchase return base quantity is invalid.');
        if (qtyBase > batch.qty_base) {
          throw new Error(`Cannot return ${qtyBase} base units; batch ${batch.batch_number} only has ${batch.qty_base}.`);
        }

        const todayStr = getBusinessDate();
        const nowIso = new Date().toISOString();
        const nextSeq = ((tx.prepare('SELECT COALESCE(MAX(id), 0) as m FROM purchase_returns').get() as { m: number }).m || 0) + 1;
        const rNo = `PRET-${todayStr.slice(0, 4)}-${String(nextSeq).padStart(4, '0')}`;

        const totalPaisas = Math.round((qtyBase * batch.cost_per_base_x100) / 100);
        const cashRefund = Math.min(totalPaisas, Math.max(0, validRefundReceivedPaisas));

        const prRes = tx
          .prepare(
            `INSERT INTO purchase_returns (return_no, purchase_id, supplier_id, return_date, total_paisas, refund_received_paisas, reason, user_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(rNo, batch.purchase_id, validSupplierId, todayStr, totalPaisas, cashRefund, reason || 'Return to supplier', req.user!.id, nowIso);
        const prId = Number(prRes.lastInsertRowid);

        tx.prepare(
          `INSERT INTO purchase_return_items (purchase_return_id, medicine_id, batch_id, unit, qty, qty_base, unit_cost_paisas, line_total_paisas)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(prId, batch.medicine_id, validBatchId, validUnit, validQty, qtyBase, Math.round(totalPaisas / validQty), totalPaisas);

        tx.prepare('UPDATE medicine_batches SET qty_base = qty_base - ? WHERE id = ?').run(qtyBase, validBatchId);
        const medBal = (tx.prepare('SELECT COALESCE(SUM(qty_base), 0) as t FROM medicine_batches WHERE medicine_id = ?').get(batch.medicine_id) as { t: number }).t;

        tx.prepare(
          `INSERT INTO stock_movements (medicine_id, batch_id, movement_type, qty_delta_base, balance_after_base, reference_type, reference_id, notes, user_id, created_at)
           VALUES (?, ?, 'PURCHASE_RETURN', ?, ?, 'PURCHASE_RETURN', ?, ?, ?, ?)`
        ).run(batch.medicine_id, batchId, -qtyBase, medBal, rNo, `Returned ${validQty} ${validUnit} (${batch.batch_number}) to supplier`, req.user!.id, nowIso);

        // Debit supplier payable (reduces what we owe)
        tx.prepare(
          `INSERT INTO supplier_transactions (tx_ref, supplier_id, tx_type, debit_paisas, credit_paisas, reference_type, reference_id, notes, user_id, created_at)
           VALUES (?, ?, 'RETURN_DEBIT', ?, 0, 'PURCHASE_RETURN', ?, ?, ?, ?)`
        ).run(`SUP-${rNo}`, validSupplierId, totalPaisas, rNo, `Purchase return ${rNo} (${batch.med_name})`, req.user!.id, nowIso);

        if (cashRefund > 0) {
          tx.prepare(
            `INSERT INTO cashbook (tx_ref, tx_date, tx_type, direction, amount_paisas, payment_method, reference_type, reference_id, description, user_id, created_at)
             VALUES (?, ?, 'PURCHASE_REFUND', 'IN', ?, 'CASH', 'PURCHASE_RETURN', ?, ?, ?, ?)`
          ).run(`CB-${rNo}`, todayStr, cashRefund, rNo, `Supplier refund for ${rNo}`, req.user!.id, nowIso);
        }

        writeAuditLog(tx, req.user!.id, req.user!.username, 'PURCHASE_RETURN', 'purchase_return', rNo, `Returned ${batch.med_name} Rs. ${(totalPaisas / 100).toFixed(2)}`);
        return rNo;
      });
      res.status(201).json({ returnNo });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- CUSTOMERS, LEDGER & PAYMENTS ---
  router.get('/customers', (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT c.*,
                COALESCE(ct.tx_delta, 0) as tx_delta,
                COALESCE(st.total_purchases, 0) as total_purchases,
                COALESCE(ct.payment_credits, 0) + COALESCE(st.total_paid, 0) as total_payments
         FROM customers c
         LEFT JOIN (
           SELECT customer_id,
                  SUM(CASE WHEN tx_type != 'OPENING' THEN debit_paisas - credit_paisas ELSE 0 END) as tx_delta,
                  SUM(CASE WHEN tx_type = 'PAYMENT' THEN credit_paisas ELSE 0 END) as payment_credits
           FROM customer_transactions
           GROUP BY customer_id
         ) ct ON ct.customer_id = c.id
         LEFT JOIN (
           SELECT customer_id, SUM(grand_total_paisas) as total_purchases,
                  SUM(paid_paisas) as total_paid
           FROM sales
           GROUP BY customer_id
         ) st ON st.customer_id = c.id
         ORDER BY c.is_walk_in DESC, c.name ASC`
      )
      .all() as Array<Record<string, unknown>>;

    res.json(
      rows.map((r) => ({
        id: Number(r.id),
        name: String(r.name),
        phone: String(r.phone),
        address: String(r.address),
        openingBalancePaisas: Number(r.opening_balance_paisas),
        creditLimitPaisas: Number(r.credit_limit_paisas),
        notes: String(r.notes),
        isWalkIn: Number(r.is_walk_in) === 1,
        currentBalancePaisas: Number(r.opening_balance_paisas) + Number(r.tx_delta),
        totalPurchasesPaisas: Number(r.total_purchases),
        totalPaymentsPaisas: Number(r.total_payments),
        createdAt: String(r.created_at),
      }))
    );
  });

  router.post('/customers', requirePerm('customers'), (req: AuthedRequest, res: Response) => {
    const { name, phone, address, openingBalancePaisas, creditLimitPaisas, notes } = req.body as Record<string, unknown>;
    if (!String(name || '').trim()) {
      res.status(400).json({ error: 'Customer name is required.' });
      return;
    }

    const id = runInTransaction((tx) => {
      const nowIso = new Date().toISOString();
      const opening = Math.max(0, Math.round(Number(openingBalancePaisas || 0)));
      const r = tx
        .prepare(
          `INSERT INTO customers (name, phone, address, opening_balance_paisas, credit_limit_paisas, notes, is_walk_in, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
        )
        .run(String(name).trim(), String(phone || '').trim(), String(address || '').trim(), opening, Math.max(0, Math.round(Number(creditLimitPaisas || 0))), String(notes || ''), nowIso);
      const cid = Number(r.lastInsertRowid);
      if (opening > 0) {
        tx.prepare(
          `INSERT INTO customer_transactions (tx_ref, customer_id, tx_type, debit_paisas, credit_paisas, reference_type, reference_id, notes, user_id, created_at)
           VALUES (?, ?, 'OPENING', ?, 0, 'OPENING', ?, 'Opening balance', ?, ?)`
        ).run(`CUST-OPEN-${cid}`, cid, opening, String(cid), req.user!.id, nowIso);
      }
      writeAuditLog(tx, req.user!.id, req.user!.username, 'CREATE_CUSTOMER', 'customer', cid, `Added customer ${String(name).trim()}`);
      return cid;
    });
    res.status(201).json({ id });
  });

  router.put('/customers/:id', requirePerm('customers'), (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const { name, phone, address, creditLimitPaisas, notes } = req.body as Record<string, unknown>;
    runInTransaction((tx) => {
      tx.prepare('UPDATE customers SET name = ?, phone = ?, address = ?, credit_limit_paisas = ?, notes = ? WHERE id = ?').run(
        String(name || '').trim(), String(phone || '').trim(), String(address || '').trim(),
        Math.max(0, Math.round(Number(creditLimitPaisas || 0))), String(notes || ''), id
      );
      writeAuditLog(tx, req.user!.id, req.user!.username, 'UPDATE_CUSTOMER', 'customer', id, `Updated customer ${String(name || '').trim()}`);
    });
    res.json({ ok: true });
  });

  router.get('/customers/:id/ledger', (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT ct.*, COALESCE(u.full_name, 'System') as created_by
         FROM customer_transactions ct
         LEFT JOIN users u ON ct.user_id = u.id
         WHERE ct.customer_id = ?
         ORDER BY ct.id ASC`
      )
      .all(id) as Array<Record<string, unknown>>;

    let running = 0;
    const ledger = rows.map((r) => {
      const debit = Number(r.debit_paisas);
      const credit = Number(r.credit_paisas);
      running += debit - credit;
      return {
        id: Number(r.id),
        txRef: String(r.tx_ref),
        txType: String(r.tx_type),
        debitPaisas: debit,
        creditPaisas: credit,
        referenceType: String(r.reference_type),
        referenceId: String(r.reference_id),
        notes: String(r.notes),
        createdBy: String(r.created_by),
        createdAt: String(r.created_at),
        runningBalancePaisas: running,
      };
    });
    res.json(ledger);
  });

  router.post('/customers/:id/payments', requirePerm('customers'), (req: AuthedRequest, res: Response) => {
    const customerId = Number(req.params.id);
    const { amountPaisas, paymentMethod, notes } = req.body as {
      amountPaisas?: number;
      paymentMethod?: 'CASH' | 'CARD' | 'BANK';
      notes?: string;
    };
    const amt = Math.round(Number(amountPaisas || 0));
    if (amt <= 0) {
      res.status(400).json({ error: 'Payment amount must be greater than zero.' });
      return;
    }

    const payRef = runInTransaction((tx) => {
      const cust = tx.prepare('SELECT id, name, is_walk_in FROM customers WHERE id = ?').get(customerId) as
        | { id: number; name: string; is_walk_in: number }
        | undefined;
      if (!cust || cust.is_walk_in === 1) throw new Error('Select a named customer account for payment collection.');

      const todayStr = getBusinessDate();
      const nowIso = new Date().toISOString();
      const ref = genSeqRef('CPAY');
      const method = paymentMethod || 'CASH';

      tx.prepare(
        `INSERT INTO sale_payments (payment_ref, sale_id, customer_id, amount_paisas, payment_method, notes, user_id, created_at)
         VALUES (?, NULL, ?, ?, ?, ?, ?, ?)`
      ).run(ref, customerId, amt, method, notes || 'Customer account payment', req.user!.id, nowIso);

      tx.prepare(
        `INSERT INTO customer_transactions (tx_ref, customer_id, tx_type, debit_paisas, credit_paisas, reference_type, reference_id, notes, user_id, created_at)
         VALUES (?, ?, 'PAYMENT', 0, ?, 'PAYMENT', ?, ?, ?, ?)`
      ).run(`CT-${ref}`, customerId, amt, ref, notes || `Payment received (${method})`, req.user!.id, nowIso);

      tx.prepare(
        `INSERT INTO cashbook (tx_ref, tx_date, tx_type, direction, amount_paisas, payment_method, reference_type, reference_id, description, user_id, created_at)
         VALUES (?, ?, 'CUSTOMER_PAYMENT', 'IN', ?, ?, 'CUSTOMER_PAYMENT', ?, ?, ?, ?)`
      ).run(`CB-${ref}`, todayStr, amt, method, ref, `Payment from ${cust.name}`, req.user!.id, nowIso);

      writeAuditLog(tx, req.user!.id, req.user!.username, 'CUSTOMER_PAYMENT', 'customer', customerId, `Collected Rs. ${(amt / 100).toFixed(2)} (${ref})`);
      return ref;
    });

    res.status(201).json({ paymentRef: payRef });
  });

  // --- SUPPLIERS, LEDGER & PAYMENTS ---
  router.get('/suppliers', (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT s.*,
                COALESCE((SELECT SUM(credit_paisas - debit_paisas) FROM supplier_transactions st WHERE st.supplier_id = s.id AND st.tx_type != 'OPENING'), 0) as tx_delta,
                COALESCE((SELECT SUM(total_paisas) FROM purchases p WHERE p.supplier_id = s.id), 0) as total_purchases,
                COALESCE((SELECT SUM(debit_paisas) FROM supplier_transactions st WHERE st.supplier_id = s.id AND st.tx_type = 'PAYMENT'), 0) as total_payments
         FROM suppliers s ORDER BY s.name ASC`
      )
      .all() as Array<Record<string, unknown>>;

    res.json(
      rows.map((r) => ({
        id: Number(r.id),
        name: String(r.name),
        company: String(r.company),
        contactPerson: String(r.contact_person),
        phone: String(r.phone),
        address: String(r.address),
        openingPayablePaisas: Number(r.opening_payable_paisas),
        notes: String(r.notes),
        currentPayablePaisas: Number(r.opening_payable_paisas) + Number(r.tx_delta),
        totalPurchasesPaisas: Number(r.total_purchases),
        totalPaymentsPaisas: Number(r.total_payments),
        createdAt: String(r.created_at),
      }))
    );
  });

  router.post('/suppliers', requirePerm('suppliers'), (req: AuthedRequest, res: Response) => {
    const { name, company, contactPerson, phone, address, openingPayablePaisas, notes } = req.body as Record<string, unknown>;
    if (!String(name || '').trim()) {
      res.status(400).json({ error: 'Supplier name is required.' });
      return;
    }

    const id = runInTransaction((tx) => {
      const nowIso = new Date().toISOString();
      const opening = Math.max(0, Math.round(Number(openingPayablePaisas || 0)));
      const r = tx
        .prepare(
          `INSERT INTO suppliers (name, company, contact_person, phone, address, opening_payable_paisas, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          String(name).trim(),
          String(company || '').trim(),
          String(contactPerson || '').trim(),
          String(phone || '').trim(),
          String(address || '').trim(),
          opening,
          String(notes || ''),
          nowIso
        );
      const sid = Number(r.lastInsertRowid);
      if (opening > 0) {
        tx.prepare(
          `INSERT INTO supplier_transactions (tx_ref, supplier_id, tx_type, debit_paisas, credit_paisas, reference_type, reference_id, notes, user_id, created_at)
           VALUES (?, ?, 'OPENING', 0, ?, 'OPENING', ?, 'Opening payable balance', ?, ?)`
        ).run(`SUP-OPEN-${sid}`, sid, opening, String(sid), req.user!.id, nowIso);
      }
      writeAuditLog(tx, req.user!.id, req.user!.username, 'CREATE_SUPPLIER', 'supplier', sid, `Added supplier ${String(name).trim()}`);
      return sid;
    });
    res.status(201).json({ id });
  });

  router.put('/suppliers/:id', requirePerm('suppliers'), (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const { name, company, contactPerson, phone, address, notes } = req.body as Record<string, unknown>;
    runInTransaction((tx) => {
      tx.prepare('UPDATE suppliers SET name = ?, company = ?, contact_person = ?, phone = ?, address = ?, notes = ? WHERE id = ?').run(
        String(name || '').trim(), String(company || '').trim(), String(contactPerson || '').trim(),
        String(phone || '').trim(), String(address || '').trim(), String(notes || ''), id
      );
      writeAuditLog(tx, req.user!.id, req.user!.username, 'UPDATE_SUPPLIER', 'supplier', id, `Updated supplier ${String(name || '').trim()}`);
    });
    res.json({ ok: true });
  });

  router.get('/suppliers/:id/ledger', (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT st.*, COALESCE(u.full_name, 'System') as created_by
         FROM supplier_transactions st
         LEFT JOIN users u ON st.user_id = u.id
         WHERE st.supplier_id = ?
         ORDER BY st.id ASC`
      )
      .all(id) as Array<Record<string, unknown>>;

    let running = 0;
    const ledger = rows.map((r) => {
      const debit = Number(r.debit_paisas);
      const credit = Number(r.credit_paisas);
      running += credit - debit; // Payables increase on credit, decrease on debit/payment
      return {
        id: Number(r.id),
        txRef: String(r.tx_ref),
        txType: String(r.tx_type),
        debitPaisas: debit,
        creditPaisas: credit,
        referenceType: String(r.reference_type),
        referenceId: String(r.reference_id),
        notes: String(r.notes),
        createdBy: String(r.created_by),
        createdAt: String(r.created_at),
        runningBalancePaisas: running,
      };
    });
    res.json(ledger);
  });

  router.get('/suppliers/:id/payments', (req: AuthedRequest, res: Response) => {
    const supplierId = Number(req.params.id);
    const rows = getDb().prepare(
      `SELECT pp.payment_ref, pp.amount_paisas, pp.payment_method, pp.notes, pp.created_at
       FROM purchase_payments pp
       WHERE pp.supplier_id = ? AND pp.purchase_id IS NULL
       ORDER BY pp.id DESC LIMIT 100`
    ).all(supplierId) as Array<Record<string, unknown>>;
    res.json(rows.map((row) => ({
      paymentRef: String(row.payment_ref), amountPaisas: Number(row.amount_paisas),
      paymentMethod: String(row.payment_method), notes: String(row.notes || ''), createdAt: String(row.created_at),
    })));
  });

  router.put('/suppliers/:id/payments/:paymentRef', requirePerm('suppliers'), (req: AuthedRequest, res: Response) => {
    const supplierId = Number(req.params.id);
    const paymentRef = String(req.params.paymentRef || '');
    const amountPaisas = Math.round(Number(req.body.amountPaisas || 0));
    const paymentMethod = String(req.body.paymentMethod || 'CASH');
    const notes = String(req.body.notes || '');
    if (!Number.isSafeInteger(amountPaisas) || amountPaisas <= 0) { res.status(400).json({ error: 'Payment amount must be greater than zero.' }); return; }
    if (paymentMethod !== 'CASH' && paymentMethod !== 'BANK') { res.status(400).json({ error: 'Payment method must be Cash or Bank Transfer.' }); return; }
    runInTransaction((tx) => {
      const payment = tx.prepare('SELECT payment_ref FROM purchase_payments WHERE payment_ref = ? AND supplier_id = ? AND purchase_id IS NULL').get(paymentRef, supplierId) as { payment_ref: string } | undefined;
      if (!payment) throw new Error('Standalone supplier payment not found. Purchase bill payments cannot be edited here.');
      const supplier = tx.prepare('SELECT name FROM suppliers WHERE id = ?').get(supplierId) as { name: string } | undefined;
      if (!supplier) throw new Error('Supplier not found.');
      tx.prepare('UPDATE purchase_payments SET amount_paisas = ?, payment_method = ?, notes = ? WHERE payment_ref = ? AND supplier_id = ? AND purchase_id IS NULL').run(amountPaisas, paymentMethod, notes, paymentRef, supplierId);
      tx.prepare("UPDATE supplier_transactions SET debit_paisas = ?, notes = ? WHERE supplier_id = ? AND reference_type = 'PAYMENT' AND reference_id = ? AND tx_type = 'PAYMENT'").run(amountPaisas, notes || `Paid supplier (${paymentMethod})`, supplierId, paymentRef);
      tx.prepare("UPDATE cashbook SET amount_paisas = ?, payment_method = ?, description = ? WHERE reference_type = 'SUPPLIER_PAYMENT' AND reference_id = ? AND tx_type = 'SUPPLIER_PAYMENT' AND direction = 'OUT'").run(amountPaisas, paymentMethod, `Payment to ${supplier.name}`, paymentRef);
      writeAuditLog(tx, req.user!.id, req.user!.username, 'EDIT_SUPPLIER_PAYMENT', 'supplier', supplierId, `Edited standalone payment ${paymentRef} to Rs. ${(amountPaisas / 100).toFixed(2)} (${paymentMethod})`);
    });
    res.json({ ok: true });
  });
  router.post('/suppliers/:id/payments', requirePerm('suppliers'), (req: AuthedRequest, res: Response) => {
    const supplierId = Number(req.params.id);
    const { amountPaisas, paymentMethod, notes } = req.body as {
      amountPaisas?: number;
      paymentMethod?: 'CASH' | 'BANK';
      notes?: string;
    };
    const amt = Math.round(Number(amountPaisas || 0));
    if (amt <= 0) {
      res.status(400).json({ error: 'Payment amount must be greater than zero.' });
      return;
    }

    const payRef = runInTransaction((tx) => {
      const supp = tx.prepare('SELECT id, name FROM suppliers WHERE id = ?').get(supplierId) as { id: number; name: string } | undefined;
      if (!supp) throw new Error('Supplier not found.');

      const todayStr = getBusinessDate();
      const nowIso = new Date().toISOString();
      const ref = genSeqRef('SPAY');
      const method = paymentMethod || 'CASH';

      tx.prepare(
        `INSERT INTO purchase_payments (payment_ref, purchase_id, supplier_id, amount_paisas, payment_method, notes, user_id, created_at)
         VALUES (?, NULL, ?, ?, ?, ?, ?, ?)`
      ).run(ref, supplierId, amt, method, notes || 'Supplier account payment', req.user!.id, nowIso);

      tx.prepare(
        `INSERT INTO supplier_transactions (tx_ref, supplier_id, tx_type, debit_paisas, credit_paisas, reference_type, reference_id, notes, user_id, created_at)
         VALUES (?, ?, 'PAYMENT', ?, 0, 'PAYMENT', ?, ?, ?, ?)`
      ).run(`ST-${ref}`, supplierId, amt, ref, notes || `Paid supplier (${method})`, req.user!.id, nowIso);

      tx.prepare(
        `INSERT INTO cashbook (tx_ref, tx_date, tx_type, direction, amount_paisas, payment_method, reference_type, reference_id, description, user_id, created_at)
         VALUES (?, ?, 'SUPPLIER_PAYMENT', 'OUT', ?, ?, 'SUPPLIER_PAYMENT', ?, ?, ?, ?)`
      ).run(`CB-${ref}`, todayStr, amt, method, ref, `Payment to ${supp.name}`, req.user!.id, nowIso);

      writeAuditLog(tx, req.user!.id, req.user!.username, 'SUPPLIER_PAYMENT', 'supplier', supplierId, `Paid Rs. ${(amt / 100).toFixed(2)} (${ref})`);
      return ref;
    });
    res.status(201).json({ paymentRef: payRef });
  });

  // --- EXPENSES & CASHBOOK ---
  router.get('/expenses', (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const from = String(req.query.from || '');
    const to = String(req.query.to || '');
    let where = '1=1';
    const params: string[] = [];
    if (from && to) {
      where = 'e.expense_date BETWEEN ? AND ?';
      params.push(from, to);
    }
    const rows = db
      .prepare(
        `SELECT e.*, u.full_name as created_by
         FROM expenses e JOIN users u ON e.user_id = u.id
         WHERE ${where} ORDER BY e.expense_date DESC, e.id DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    res.json(
      rows.map((r) => ({
        id: Number(r.id),
        expenseRef: String(r.expense_ref),
        category: String(r.category),
        title: String(r.title),
        amountPaisas: Number(r.amount_paisas),
        paymentMethod: String(r.payment_method),
        expenseDate: String(r.expense_date),
        notes: String(r.notes),
        userId: Number(r.user_id),
        createdBy: String(r.created_by),
        createdAt: String(r.created_at),
      }))
    );
  });

  router.post('/expenses', requirePerm('expenses'), (req: AuthedRequest, res: Response) => {
    const { category, title, amountPaisas, paymentMethod, expenseDate, notes } = req.body as Record<string, unknown>;
    const amt = Math.round(Number(amountPaisas || 0));
    if (!String(title || '').trim() || amt <= 0) {
      res.status(400).json({ error: 'Expense title and positive amount are required.' });
      return;
    }

    const expRef = runInTransaction((tx) => {
      const eDate = String(expenseDate || getBusinessDate());
      const nowIso = new Date().toISOString();
      const ref = genSeqRef('EXP');
      const method = String(paymentMethod || 'CASH');
      const cat = String(category || 'Miscellaneous');

      tx.prepare(
        `INSERT INTO expenses (expense_ref, category, title, amount_paisas, payment_method, expense_date, notes, user_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(ref, cat, String(title).trim(), amt, method, eDate, String(notes || ''), req.user!.id, nowIso);

      tx.prepare(
        `INSERT INTO cashbook (tx_ref, tx_date, tx_type, direction, amount_paisas, payment_method, reference_type, reference_id, description, user_id, created_at)
         VALUES (?, ?, 'EXPENSE', 'OUT', ?, ?, 'EXPENSE', ?, ?, ?, ?)`
      ).run(`CB-${ref}`, eDate, amt, method, ref, `${cat}: ${String(title).trim()}`, req.user!.id, nowIso);

      writeAuditLog(tx, req.user!.id, req.user!.username, 'CREATE_EXPENSE', 'expense', ref, `${cat} - Rs. ${(amt / 100).toFixed(2)}`);
      return ref;
    });
    res.status(201).json({ expenseRef: expRef });
  });

  router.put('/expenses/:id', requirePerm('expenses'), (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const { category, title, amountPaisas, paymentMethod, expenseDate, notes } = req.body as Record<string, unknown>;
    const amt = Math.round(Number(amountPaisas || 0));
    if (!String(title || '').trim() || amt <= 0) {
      res.status(400).json({ error: 'Expense title and positive amount are required.' });
      return;
    }

    runInTransaction((tx) => {
      const oldExp = tx.prepare('SELECT * FROM expenses WHERE id = ?').get(id) as
        | { expense_ref: string; amount_paisas: number; title: string }
        | undefined;
      if (!oldExp) throw new Error('Expense record not found.');

      const eDate = String(expenseDate || getBusinessDate());
      const method = String(paymentMethod || 'CASH');
      const cat = String(category || 'Miscellaneous');

      tx.prepare(
        'UPDATE expenses SET category = ?, title = ?, amount_paisas = ?, payment_method = ?, expense_date = ?, notes = ? WHERE id = ?'
      ).run(cat, String(title).trim(), amt, method, eDate, String(notes || ''), id);

      tx.prepare('UPDATE cashbook SET tx_date = ?, amount_paisas = ?, payment_method = ?, description = ? WHERE reference_id = ? AND reference_type = ?').run(
        eDate,
        amt,
        method,
        `${cat}: ${String(title).trim()}`,
        oldExp.expense_ref,
        'EXPENSE'
      );

      writeAuditLog(
        tx,
        req.user!.id,
        req.user!.username,
        'EDIT_EXPENSE',
        'expense',
        oldExp.expense_ref,
        `Updated expense from Rs. ${(oldExp.amount_paisas / 100).toFixed(2)} to Rs. ${(amt / 100).toFixed(2)}`
      );
    });
    res.json({ ok: true });
  });

  router.get('/cashbook/balance-control', (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const control = db.prepare('SELECT * FROM cash_balance_control WHERE id = 1').get() as Record<string, unknown> | undefined;
    const effectiveFrom = String(control?.effective_from || '1970-01-01T00:00:00.000Z');
    const movements = db.prepare(
      `SELECT COALESCE(SUM(CASE WHEN direction='IN' THEN amount_paisas ELSE -amount_paisas END),0) AS net
       FROM cashbook WHERE payment_method='CASH' AND created_at >= ?`
    ).get(effectiveFrom) as { net: number };
    res.json({
      currentCashPaisas: Number(movements.net || 0),
      resetAt: control?.reset_at == null ? null : String(control.reset_at),
      openingBalanceSetAt: control?.opening_balance_set_at == null ? null : String(control.opening_balance_set_at),
    });
  });

  router.post('/cashbook/balance-reset', (req: AuthedRequest, res: Response) => {
    if (req.user?.roleName !== 'Administrator') {
      res.status(403).json({ error: 'Only an Administrator can reset Cash in Hand.' });
      return;
    }
    try {
      runInTransaction((tx) => {
        const control = tx.prepare('SELECT reset_at FROM cash_balance_control WHERE id = 1').get() as { reset_at: string | null } | undefined;
        if (!control) throw new Error('Cash balance control is not initialized. Restart the app and try again.');
        if (control.reset_at) throw new Error('The one-time CIH reset has already been used.');
        const openSession = tx.prepare("SELECT id FROM daily_sessions WHERE status = 'OPEN' LIMIT 1").get();
        if (openSession) throw new Error('Close the currently open business day before resetting CIH.');
        const now = new Date().toISOString();
        tx.prepare(
          'UPDATE cash_balance_control SET effective_from = ?, reset_at = ?, reset_by = ? WHERE id = 1 AND reset_at IS NULL'
        ).run(now, now, req.user!.id);
        writeAuditLog(tx, req.user!.id, req.user!.username, 'RESET_CASH_IN_HAND_BASELINE', 'cash_balance', '1',
          'Administrator reset Cash in Hand baseline to Rs. 0.00. Previous cashbook entries were retained as historical records.');
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post('/cashbook/opening-balance', (req: AuthedRequest, res: Response) => {
    if (req.user?.roleName !== 'Administrator') {
      res.status(403).json({ error: 'Only an Administrator can enter the one-time opening cash balance.' });
      return;
    }
    const amount = Number(req.body?.amountPaisas);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      res.status(400).json({ error: 'Enter an opening cash amount greater than zero.' });
      return;
    }
    try {
      runInTransaction((tx) => {
        const control = tx.prepare('SELECT reset_at, opening_balance_set_at FROM cash_balance_control WHERE id = 1').get() as
          { reset_at: string | null; opening_balance_set_at: string | null } | undefined;
        if (!control?.reset_at) throw new Error('Reset CIH to zero first.');
        if (control.opening_balance_set_at) throw new Error('The one-time opening cash balance has already been entered.');
        const openSession = tx.prepare("SELECT id FROM daily_sessions WHERE status = 'OPEN' LIMIT 1").get();
        if (openSession) throw new Error('Enter the opening cash balance before opening the business day.');
        const now = new Date().toISOString();
        const date = getBusinessDate();
        const ref = genSeqRef('OPEN-CASH');
        tx.prepare(
          `INSERT INTO cashbook
            (tx_ref, tx_date, tx_type, direction, amount_paisas, payment_method, reference_type, reference_id, description, user_id, created_at)
           VALUES (?, ?, 'OPENING_BALANCE', 'IN', ?, 'CASH', 'OPENING_BALANCE', ?, 'One-time existing pharmacy opening cash balance', ?, ?)`
        ).run(ref, date, amount, ref, req.user!.id, now);
        tx.prepare('UPDATE cash_balance_control SET opening_balance_set_at = ?, opening_balance_set_by = ? WHERE id = 1 AND opening_balance_set_at IS NULL')
          .run(now, req.user!.id);
        writeAuditLog(tx, req.user!.id, req.user!.username, 'SET_ONE_TIME_OPENING_CASH_BALANCE', 'cash_balance', '1',
          `Entered one-time opening cash balance Rs. ${(amount / 100).toFixed(2)} (${ref}).`);
      });
      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.get('/cashbook', (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const method = String(req.query.method || '');
    const control = db.prepare('SELECT effective_from FROM cash_balance_control WHERE id = 1').get() as { effective_from: string } | undefined;
    const effectiveFrom = String(control?.effective_from || '1970-01-01T00:00:00.000Z');
    const rows = db
      .prepare(
        `SELECT cb.*, COALESCE(u.full_name, 'System') as created_by
         FROM cashbook cb LEFT JOIN users u ON cb.user_id = u.id
         ${method ? 'WHERE cb.payment_method = ?' : ''}
         ORDER BY cb.id ASC`
      )
      .all(...(method ? [method] : [])) as Array<Record<string, unknown>>;

    let running = 0;
    const entries = rows.map((r) => {
      const amt = Number(r.amount_paisas);
      if (String(r.payment_method) !== 'CASH' || String(r.created_at) >= effectiveFrom) {
        running += r.direction === 'IN' ? amt : -amt;
      }
      return {
        id: Number(r.id),
        txRef: String(r.tx_ref),
        txDate: String(r.tx_date),
        txType: String(r.tx_type),
        direction: String(r.direction),
        amountPaisas: amt,
        paymentMethod: String(r.payment_method),
        referenceType: String(r.reference_type),
        referenceId: String(r.reference_id),
        description: String(r.description),
        userId: Number(r.user_id),
        createdBy: String(r.created_by),
        createdAt: String(r.created_at),
        runningBalancePaisas: running,
      };
    });
    res.json(entries.reverse());
  });

  // --- REPORTS & ANALYTICS ---
  router.get('/reports', requirePerm('reports'), (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const from = String(req.query.from || '2020-01-01');
    const to = String(req.query.to || '2099-12-31');

    const salesByMed = db
      .prepare(
        `SELECT m.name, m.generic_name, SUM(si.qty_base) as qty_base,
                SUM(si.line_total_paisas) as revenue_paisas, SUM(si.cogs_paisas) as cogs_paisas
         FROM sale_items si
         JOIN sales s ON si.sale_id = s.id
         JOIN medicines m ON si.medicine_id = m.id
         WHERE s.sale_date BETWEEN ? AND ?
         GROUP BY m.id ORDER BY revenue_paisas DESC`
      )
      .all(from, to);

    const salesByCashier = db
      .prepare(
        `SELECT u.full_name as cashier_name, COUNT(s.id) as invoice_count,
                SUM(s.grand_total_paisas) as total_paisas
         FROM sales s JOIN users u ON s.user_id = u.id
         WHERE s.sale_date BETWEEN ? AND ?
         GROUP BY u.id ORDER BY total_paisas DESC`
      )
      .all(from, to);

    const salesSummary = db
      .prepare(
        `SELECT COALESCE(SUM(subtotal_paisas), 0) as gross_sales,
                COALESCE(SUM(discount_paisas), 0) as discounts,
                COALESCE(SUM(tax_paisas), 0) as taxes,
                COALESCE(SUM(grand_total_paisas), 0) as net_billed,
                COALESCE(SUM(total_cogs_paisas), 0) as cogs
         FROM sales WHERE sale_date BETWEEN ? AND ?`
      )
      .get(from, to) as Record<string, number>;

    const returnsSummary = db
      .prepare(
        `SELECT COALESCE(SUM(sri.line_total_paisas), 0) as returns_net_sales,
                COALESCE(SUM(sri.cogs_reversed_paisas), 0) as reversed_cogs
         FROM sales_returns sr
         LEFT JOIN sales_return_items sri ON sri.sales_return_id = sr.id
         WHERE sr.return_date BETWEEN ? AND ?`
      )
      .get(from, to) as Record<string, number>;

    const expensesByCategory = db
      .prepare(
        `SELECT category, SUM(amount_paisas) as total_paisas, COUNT(*) as count
         FROM expenses WHERE expense_date BETWEEN ? AND ?
         GROUP BY category ORDER BY total_paisas DESC`
      )
      .all(from, to);

    const categorySales = db
      .prepare(
        `SELECT COALESCE(c.name, 'General') as category, SUM(si.line_total_paisas) as revenue_paisas
         FROM sale_items si
         JOIN sales s ON si.sale_id = s.id
         JOIN medicines m ON si.medicine_id = m.id
         LEFT JOIN medicine_categories c ON m.category_id = c.id
         WHERE s.sale_date BETWEEN ? AND ?
         GROUP BY c.id ORDER BY revenue_paisas DESC`
      )
      .all(from, to);

    const paymentMethodBreakdown = db
      .prepare(
        `SELECT payment_method, COUNT(*) as count, COALESCE(SUM(grand_total_paisas), 0) as total_paisas
         FROM sales WHERE sale_date BETWEEN ? AND ?
         GROUP BY payment_method ORDER BY total_paisas DESC`
      )
      .all(from, to);

    const productMovement = db
      .prepare(
        `SELECT m.id, m.name, m.generic_name, m.strength,
                COALESCE(SUM(CASE WHEN s.sale_date BETWEEN ? AND ? THEN si.qty_base ELSE 0 END), 0) as sold_base,
                COALESCE(SUM(CASE WHEN s.sale_date BETWEEN ? AND ? THEN si.line_total_paisas ELSE 0 END), 0) as revenue_paisas,
                COALESCE((SELECT SUM(b.qty_base) FROM medicine_batches b WHERE b.medicine_id = m.id AND b.status = 'ACTIVE'), 0) as stock_base
         FROM medicines m
         LEFT JOIN sale_items si ON si.medicine_id = m.id
         LEFT JOIN sales s ON si.sale_id = s.id
         WHERE m.status = 'ACTIVE'
         GROUP BY m.id
         ORDER BY sold_base DESC, stock_base DESC`
      )
      .all(from, to, from, to) as Array<Record<string, unknown>>;

    const purchasesSummary = db
      .prepare(
        `SELECT COUNT(*) as invoice_count, COALESCE(SUM(total_paisas), 0) as total_paisas, COALESCE(SUM(paid_paisas), 0) as paid_paisas
         FROM purchases WHERE purchase_date BETWEEN ? AND ?`
      )
      .get(from, to) as Record<string, number>;

    const today = getBusinessDate();
    const financialPosition = db.prepare(`
      SELECT
        (SELECT COALESCE(SUM(CASE WHEN cb.direction='IN' THEN cb.amount_paisas ELSE -cb.amount_paisas END),0)
           FROM cashbook cb
           WHERE cb.payment_method='CASH'
             AND cb.created_at >= COALESCE((SELECT effective_from FROM cash_balance_control WHERE id=1), '1970-01-01T00:00:00.000Z')) AS cash_in_hand,
        (SELECT COALESCE(SUM(c.opening_balance_paisas + COALESCE(tx.net_delta,0)),0)
         FROM customers c LEFT JOIN (
           SELECT customer_id, SUM(debit_paisas-credit_paisas) AS net_delta
           FROM customer_transactions WHERE tx_type != 'OPENING' GROUP BY customer_id
         ) tx ON tx.customer_id=c.id) AS receivables,
        (SELECT COALESCE(SUM(s.opening_payable_paisas + COALESCE(tx.net_delta,0)),0)
         FROM suppliers s LEFT JOIN (
           SELECT supplier_id, SUM(credit_paisas-debit_paisas) AS net_delta
           FROM supplier_transactions WHERE tx_type != 'OPENING' GROUP BY supplier_id
         ) tx ON tx.supplier_id=s.id) AS payables,
        (SELECT COALESCE(SUM(ROUND(b.qty_base*b.cost_per_base_x100/100.0)),0)
         FROM medicine_batches b WHERE b.status='ACTIVE' AND b.qty_base>0 AND b.expiry_date>=?) AS stock_value
    `).get(today) as Record<string, number>;

    const stockHealth = db.prepare(`
      SELECT
        SUM(CASE WHEN stock_qty<=0 THEN 1 ELSE 0 END) AS out_of_stock,
        SUM(CASE WHEN stock_qty>0 AND stock_qty<=min_stock_base THEN 1 ELSE 0 END) AS low_stock,
        SUM(CASE WHEN stock_qty>min_stock_base THEN 1 ELSE 0 END) AS healthy_stock
      FROM (
        SELECT m.id, m.min_stock_base,
          COALESCE(SUM(CASE WHEN b.status='ACTIVE' AND b.expiry_date>=? THEN b.qty_base ELSE 0 END),0) AS stock_qty
        FROM medicines m LEFT JOIN medicine_batches b ON b.medicine_id=m.id
        WHERE m.status='ACTIVE' GROUP BY m.id
      )
    `).get(today) as Record<string, number>;

    const expirySummary = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN qty_base>0 AND expiry_date<? THEN 1 ELSE 0 END),0) AS expired_batches,
        COALESCE(SUM(CASE WHEN qty_base>0 AND expiry_date>=? AND expiry_date<=? THEN 1 ELSE 0 END),0) AS expiring_batches
      FROM medicine_batches WHERE status IN ('ACTIVE','EXPIRED')
    `).get(today, today, shiftBusinessDate(today, 60)) as Record<string, number>;

    const expiryBatches = db.prepare(`
      SELECT m.name AS medicine_name, b.batch_number, b.expiry_date, b.qty_base,
        ROUND(b.qty_base*b.cost_per_base_x100/100.0) AS value_paisas
      FROM medicine_batches b JOIN medicines m ON m.id=b.medicine_id
      WHERE b.qty_base>0 AND b.status IN ('ACTIVE','EXPIRED') AND b.expiry_date<=?
      ORDER BY b.expiry_date ASC LIMIT 20
    `).all(shiftBusinessDate(today, 60));

    const customerBalances = db.prepare(`
      SELECT c.id, c.name, c.phone,
        c.opening_balance_paisas + COALESCE(tx.net_delta,0) AS balance_paisas
      FROM customers c LEFT JOIN (
        SELECT customer_id, SUM(debit_paisas-credit_paisas) AS net_delta
        FROM customer_transactions WHERE tx_type!='OPENING' GROUP BY customer_id
      ) tx ON tx.customer_id=c.id
      WHERE c.opening_balance_paisas + COALESCE(tx.net_delta,0)>0
      ORDER BY balance_paisas DESC LIMIT 15
    `).all();

    const supplierBalances = db.prepare(`
      SELECT s.id, s.name, s.phone,
        s.opening_payable_paisas + COALESCE(tx.net_delta,0) AS balance_paisas
      FROM suppliers s LEFT JOIN (
        SELECT supplier_id, SUM(credit_paisas-debit_paisas) AS net_delta
        FROM supplier_transactions WHERE tx_type!='OPENING' GROUP BY supplier_id
      ) tx ON tx.supplier_id=s.id
      WHERE s.opening_payable_paisas + COALESCE(tx.net_delta,0)>0
      ORDER BY balance_paisas DESC LIMIT 15
    `).all();

    const salesTrend = db.prepare(`
      SELECT substr(sale_date,1,CASE WHEN julianday(?) - julianday(?) > 45 THEN 7 ELSE 10 END) AS period,
        COUNT(*) AS bills, COALESCE(SUM(subtotal_paisas-discount_paisas),0) AS net_sales_paisas,
        COALESCE(SUM(tax_paisas),0) AS tax_paisas, COALESCE(SUM(total_cogs_paisas),0) AS cogs_paisas
      FROM sales WHERE sale_date BETWEEN ? AND ? GROUP BY period ORDER BY period
    `).all(to, from, from, to);

    const cashFlow = db.prepare(`
      SELECT direction, payment_method, COUNT(*) AS entries, COALESCE(SUM(amount_paisas),0) AS total_paisas
      FROM cashbook WHERE tx_date BETWEEN ? AND ?
      GROUP BY direction, payment_method ORDER BY direction, total_paisas DESC
    `).all(from, to);

    const taxSummary = {
      sales_tax_paisas: Number(salesSummary.taxes || 0),
      purchase_tax_paisas: Number((db.prepare('SELECT COALESCE(SUM(tax_paisas),0) AS total FROM purchases WHERE purchase_date BETWEEN ? AND ?').get(from, to) as { total: number }).total || 0),
    };

    res.json({
      salesByMed,
      salesByCashier,
      salesSummary,
      returnsSummary: {
        returns_net_sales: Number(returnsSummary.returns_net_sales || 0),
        reversed_cogs: Number(returnsSummary.reversed_cogs || 0),
      },
      expensesByCategory,
      categorySales,
      paymentMethodBreakdown,
      fastMoving: productMovement.filter((p) => Number(p.sold_base) > 0).slice(0, 10),
      slowMoving: [...productMovement].sort((a, b) => Number(a.sold_base) - Number(b.sold_base)).slice(0, 10),
      purchasesSummary,
      financialPosition,
      stockHealth,
      expirySummary,
      expiryBatches,
      customerBalances,
      supplierBalances,
      salesTrend,
      cashFlow,
      taxSummary,
    });
  });

  // --- USERS & ROLES ---
  router.get('/roles', (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM roles ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    res.json(
      rows.map((r) => ({
        id: Number(r.id),
        name: String(r.name),
        description: String(r.description),
        permissions: JSON.parse(String(r.permissions_json)),
      }))
    );
  });

  router.post('/roles', requirePerm('users'), (req: AuthedRequest, res: Response) => {
    const { name, description, permissions } = req.body as { name?: string; description?: string; permissions?: PermissionKey[] };
    if (!name?.trim()) { res.status(400).json({ error: 'Role name is required.' }); return; }
    const cleanName = name.trim();
    const existing = getDb().prepare('SELECT id FROM roles WHERE lower(name) = lower(?)').get(cleanName);
    if (existing) { res.status(409).json({ error: 'A role with this name already exists. Please choose a different name.' }); return; }
    try {
      const id = runInTransaction((tx) => {
        const r = tx.prepare('INSERT INTO roles (name, description, permissions_json) VALUES (?, ?, ?)').run(cleanName, description || '', JSON.stringify(permissions || []));
        const roleId = Number(r.lastInsertRowid);
        writeAuditLog(tx, req.user!.id, req.user!.username, 'CREATE_ROLE', 'role', roleId, `Created role ${cleanName}`);
        return roleId;
      });
      res.status(201).json({ id });
    } catch (err) {
      console.error('Create custom role failed:', err);
      res.status(500).json({ error: 'Could not create custom role: ' + (err as Error).message });
    }
  });

  router.put('/roles/:id', requirePerm('users'), (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const { permissions, description } = req.body as { permissions?: PermissionKey[]; description?: string };
    runInTransaction((tx) => {
      tx.prepare('UPDATE roles SET permissions_json = ?, description = COALESCE(?, description) WHERE id = ?').run(
        JSON.stringify(permissions || []), description ?? null, id
      );
      writeAuditLog(tx, req.user!.id, req.user!.username, 'UPDATE_ROLE', 'role', id, `Updated role #${id} permissions`);
    });
    res.json({ ok: true });
  });

  router.delete('/roles/:id', requirePerm('users'), (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: 'Invalid role ID.' }); return; }
    const db = getDb();
    const role = db.prepare('SELECT id, name FROM roles WHERE id = ?').get(id) as { id: number; name: string } | undefined;
    if (!role) { res.status(404).json({ error: 'Role not found.' }); return; }
    if (role.name.toLowerCase() === 'administrator') { res.status(400).json({ error: 'The Administrator role is protected.' }); return; }
    const assigned = db.prepare(`SELECT COUNT(*) AS c FROM users WHERE role_id = ? AND substr(username, 1, 13) <> 'deleted_user_'`).get(id) as { c: number };
    if (assigned.c > 0) {
      res.status(409).json({ error: 'This role is assigned to one or more users. Change those users to another role before deleting it.' });
      return;
    }
    const adminRole = db.prepare("SELECT id FROM roles WHERE lower(name) = 'administrator'").get() as { id: number } | undefined;
    if (!adminRole) { res.status(409).json({ error: 'Cannot delete this role because the protected Administrator role is missing.' }); return; }
    runInTransaction((tx) => {
      tx.prepare("UPDATE users SET role_id = ? WHERE role_id = ? AND substr(username, 1, 13) = 'deleted_user_'").run(adminRole.id, id);
      tx.prepare('DELETE FROM roles WHERE id = ?').run(id);
      writeAuditLog(tx, req.user!.id, req.user!.username, 'DELETE_ROLE', 'role', id, `Deleted custom role ${role.name}`);
    });
    res.json({ ok: true });
  });

  router.get('/users', requirePerm('users'), (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const includeInactive = req.query.includeInactive === 'true';
    const rows = db
      .prepare(
        `SELECT u.id, u.username, u.full_name, u.role_id, u.active, u.last_login, u.created_at,
                r.name as role_name, r.permissions_json
         FROM users u JOIN roles r ON u.role_id = r.id
         WHERE substr(u.username, 1, 13) <> 'deleted_user_'
           AND (? = 1 OR u.active = 1)
         ORDER BY u.id ASC`
      )
      .all(includeInactive ? 1 : 0) as Array<Record<string, unknown>>;

    res.json(
      rows.map((r) => ({
        id: Number(r.id),
        username: String(r.username),
        fullName: String(r.full_name),
        roleId: Number(r.role_id),
        roleName: String(r.role_name),
        permissions: JSON.parse(String(r.permissions_json)),
        active: Number(r.active) === 1,
        lastLogin: r.last_login ? String(r.last_login) : null,
        createdAt: String(r.created_at),
      }))
    );
  });

  router.post('/users', requirePerm('users'), (req: AuthedRequest, res: Response) => {
    const { username, fullName, password, roleId } = req.body as { username?: string; fullName?: string; password?: string; roleId?: number };
    if (!username?.trim() || !fullName?.trim() || !password || password.length < 4 || !roleId) {
      res.status(400).json({ error: 'Username, full name, password (min 4 chars), and role are required.' }); return;
    }
    const db = getDb();
    const dup = db.prepare('SELECT id FROM users WHERE lower(username) = lower(?)').get(username.trim());
    if (dup) { res.status(400).json({ error: 'Username already exists.' }); return; }
    const id = runInTransaction((tx) => {
      const r = tx.prepare('INSERT INTO users (username, full_name, password_hash, role_id, active, created_at) VALUES (?, ?, ?, ?, 1, ?)').run(
        username.trim(), fullName.trim(), hashPassword(password), roleId, new Date().toISOString()
      );
      const userId = Number(r.lastInsertRowid);
      writeAuditLog(tx, req.user!.id, req.user!.username, 'CREATE_USER', 'user', userId, `Created user ${username.trim()}`);
      return userId;
    });
    res.status(201).json({ id });
  });

  router.put('/users/:id', requirePerm('users'), (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const { fullName, roleId, active, newPassword } = req.body as { fullName?: string; roleId?: number; active?: boolean; newPassword?: string };
    const db = getDb();
    const target = db.prepare('SELECT username, role_id FROM users WHERE id = ?').get(id) as { username: string; role_id: number } | undefined;
    if (!target) { res.status(404).json({ error: 'User not found.' }); return; }
    const safeRoleId = target.username === 'admin' ? target.role_id : Number(roleId);
    const safeActive = target.username === 'admin' ? 1 : (active ? 1 : 0);
    runInTransaction((tx) => {
      if (newPassword && newPassword.length >= 4) {
        tx.prepare('UPDATE users SET full_name = ?, role_id = ?, active = ?, password_hash = ? WHERE id = ?').run(String(fullName || '').trim(), safeRoleId, safeActive, hashPassword(newPassword), id);
      } else {
        tx.prepare('UPDATE users SET full_name = ?, role_id = ?, active = ? WHERE id = ?').run(String(fullName || '').trim(), safeRoleId, safeActive, id);
      }
      writeAuditLog(tx, req.user!.id, req.user!.username, 'UPDATE_USER', 'user', id, `Updated user #${id}`);
    });
    res.json({ ok: true });
  });

  router.delete('/users/:id', requirePerm('users'), (req: AuthedRequest, res: Response) => {
    const id = Number(req.params.id);
    const db = getDb();
    const target = db.prepare('SELECT id, username, role_id FROM users WHERE id = ?').get(id) as { id: number; username: string; role_id: number } | undefined;
    if (!target) { res.status(404).json({ error: 'User not found.' }); return; }
    if (id === req.user!.id) { res.status(400).json({ error: 'You cannot delete your own signed-in account.' }); return; }
    if (target.username === 'admin') { res.status(400).json({ error: 'The primary admin account is protected.' }); return; }
    const role = db.prepare('SELECT name FROM roles WHERE id = ?').get(target.role_id) as { name: string } | undefined;
    if (role?.name === 'Administrator') {
      const count = db.prepare("SELECT COUNT(*) AS c FROM users u JOIN roles r ON r.id=u.role_id WHERE r.name='Administrator' AND u.active=1").get() as { c: number };
      if (count.c <= 1) { res.status(400).json({ error: 'At least one active Administrator must remain.' }); return; }
    }
    runInTransaction((tx) => {
      tx.prepare('UPDATE users SET username = ?, full_name = ?, active = 0, password_hash = ? WHERE id = ?')
        .run('deleted_user_' + id, 'Deleted User', hashPassword(genSeqRef('DISABLED')), id);
      writeAuditLog(tx, req.user!.id, req.user!.username, 'DELETE_USER', 'user', id, `Revoked and anonymized user ${target.username}`);
    });
    res.json({ ok: true });
  });

  router.post('/admin/reset-test-data', (req: AuthedRequest, res: Response) => {
    if (req.user!.roleName !== 'Administrator') { res.status(403).json({ error: 'Only an Administrator can reset business data.' }); return; }
    try {
      // A verified full snapshot is written before the destructive transaction.
      const backup = createDatabaseBackup('MANUAL', req.user!.username);
      runInTransaction((tx) => {
        clearBusinessDataPreservingMedicineCatalogue(tx);
        tx.prepare('DELETE FROM audit_logs').run();
        writeAuditLog(
          tx,
          req.user!.id,
          req.user!.username,
          'RESET_BUSINESS_DATA',
          'database',
          'operational-data',
          'Operational records cleared after pre-reset backup; medicine catalogue, catalogue lookups, supplier records, users, roles, and settings preserved.'
        );
      });
      res.json({
        ok: true,
        backupName: backup.backupName,
        message: 'Business data cleared. Medicine catalogue, catalogue lookups, supplier records, users, roles, and pharmacy settings were preserved.'
      });
    } catch (err) {
      res.status(500).json({ error: 'Reset failed. No data should be considered cleared: ' + (err as Error).message });
    }
  });

  // --- AUDIT LOGS ---
  router.get('/audit-logs', (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 300').all() as Array<Record<string, unknown>>;
    res.json(
      rows.map((r) => ({
        id: Number(r.id),
        userId: Number(r.user_id),
        username: String(r.username),
        action: String(r.action),
        entityType: String(r.entity_type),
        entityId: String(r.entity_id),
        details: String(r.details),
        createdAt: String(r.created_at),
      }))
    );
  });

  // --- BACKUP & RESTORE ---
  router.get('/backups', requirePerm('backup'), (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM backup_history ORDER BY id DESC LIMIT 100').all() as Array<Record<string, unknown>>;
    res.json(
      rows.map((r) => ({
        id: Number(r.id),
        backupName: String(r.backup_name),
        filePath: String(r.file_path),
        sizeBytes: Number(r.size_bytes),
        integrityStatus: String(r.integrity_status),
        triggerType: String(r.trigger_type),
        createdBy: String(r.created_by),
        createdAt: String(r.created_at),
      }))
    );
  });

  router.post('/backups/create', requirePerm('backup'), (req: AuthedRequest, res: Response) => {
    const settings = getSettingsMap();
    const { customDirectory } = req.body as { customDirectory?: string };
    try {
      const result = createDatabaseBackup('MANUAL', req.user!.username, customDirectory || settings.backupDirectory);
      writeAuditLog(getDb(), req.user!.id, req.user!.username, 'CREATE_BACKUP', 'backup', result.backupName, `Manual SQLite snapshot (${result.sizeBytes} bytes)`);
      res.status(201).json(result);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/backups/integrity-check', requirePerm('backup'), (_req: AuthedRequest, res: Response) => {
    const db = getDb();
    const integrity = db.prepare('PRAGMA integrity_check;').get() as { integrity_check: string };
    const fk = db.prepare('PRAGMA foreign_key_check;').all();
    res.json({
      sqliteIntegrity: integrity.integrity_check,
      foreignKeyViolations: fk.length,
      checkedAt: new Date().toISOString(),
    });
  });

  router.post('/backups/restore', requirePerm('backup'), (req: AuthedRequest, res: Response) => {
    const { backupId } = req.body as { backupId?: number };
    const db = getDb();
    const row = db.prepare('SELECT * FROM backup_history WHERE id = ?').get(Number(backupId)) as { file_path: string } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Backup record not found.' });
      return;
    }
    try {
      restoreDatabaseFromFile(row.file_path, req.user!.username);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Restore an exported SQLite backup selected from a USB drive or another PC.
  // The current database is snapshotted by restoreDatabaseFromFile before replacement.
  router.post('/backups/restore-upload', requirePerm('backup'), (req: AuthedRequest, res: Response) => {
    const { fileName, fileBase64 } = req.body as { fileName?: string; fileBase64?: string };
    const safeName = String(fileName || 'backup.db').slice(0, 180);
    const encoded = String(fileBase64 || '');
    const maxBytes = 25 * 1024 * 1024;
    if (!/\.(db|sqlite|sqlite3)$/i.test(safeName)) {
      res.status(400).json({ error: 'Choose an SQLite backup file (.db, .sqlite or .sqlite3).' });
      return;
    }
    if (!encoded || encoded.length > Math.ceil(maxBytes / 3) * 4 + 8 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) {
      res.status(400).json({ error: 'The backup file is empty, invalid or larger than 25 MB.' });
      return;
    }

    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length === 0 || bytes.length > maxBytes) {
      res.status(400).json({ error: 'The backup file must be between 1 byte and 25 MB.' });
      return;
    }
    if (bytes.subarray(0, 16).toString('binary') !== 'SQLite format 3\0') {
      res.status(400).json({ error: 'The selected file is not a valid SQLite database backup.' });
      return;
    }

    const tempPath = path.join(os.tmpdir(), `al-dawa-restore-${process.pid}-${Date.now()}.db`);
    try {
      fs.writeFileSync(tempPath, bytes, { flag: 'wx' });
      restoreDatabaseFromFile(tempPath, req.user!.username);
      res.json({ ok: true, restoredFileName: safeName });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    } finally {
      try { if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath); } catch { /* preserve restore result */ }
    }
  });

  router.get('/backups/download/:id', requirePerm('backup'), (req: AuthedRequest, res: Response) => {
    const db = getDb();
    const row = db.prepare('SELECT backup_name, file_path FROM backup_history WHERE id = ?').get(Number(req.params.id)) as
      | { backup_name: string; file_path: string }
      | undefined;
    if (!row || !fs.existsSync(row.file_path)) {
      res.status(404).json({ error: 'Backup file not found on disk.' });
      return;
    }
    res.download(row.file_path, row.backup_name);
  });

  return router;
}

function mapSaleRow(r: Record<string, unknown>) {
  return {
    id: Number(r.id),
    invoiceNo: String(r.invoice_no),
    customerId: Number(r.customer_id),
    customerName: String(r.customer_name || 'Walk-in Customer'),
    customerPhone: String(r.customer_phone || '-'),
    saleDate: String(r.sale_date),
    subtotalPaisas: Number(r.subtotal_paisas),
    discountPercent: Number(r.discount_percent),
    discountPaisas: Number(r.discount_paisas),
    taxPaisas: Number(r.tax_paisas),
    grandTotalPaisas: Number(r.grand_total_paisas),
    paidPaisas: Number(r.paid_paisas),
    changePaisas: Number(r.change_paisas),
    creditPaisas: Number(r.credit_paisas),
    paymentMethod: String(r.payment_method),
    paymentSplit: r.payment_split_json ? JSON.parse(String(r.payment_split_json)) : null,
    totalCogsPaisas: Number(r.total_cogs_paisas),
    status: String(r.status),
    notes: String(r.notes || ''),
    userId: Number(r.user_id),
    cashierName: String(r.cashier_name || ''),
    createdAt: String(r.created_at),
  };
}

function fetchSaleWithItems(saleId: number) {
  const db = getDb();
  const s = db
    .prepare(
      `SELECT s.*, c.name as customer_name, c.phone as customer_phone, u.full_name as cashier_name
       FROM sales s
       JOIN customers c ON s.customer_id = c.id
       JOIN users u ON s.user_id = u.id
       WHERE s.id = ?`
    )
    .get(saleId) as Record<string, unknown> | undefined;
  if (!s) return null;

  const items = db
    .prepare(
      `SELECT si.*, m.name as medicine_name, m.generic_name, m.box_to_strip, m.strip_to_tablet
       FROM sale_items si JOIN medicines m ON si.medicine_id = m.id WHERE si.sale_id = ?`
    )
    .all(saleId) as Array<Record<string, unknown>>;

  return {
    ...mapSaleRow(s),
    items: items.map((i) => ({
      id: Number(i.id),
      saleId: Number(i.sale_id),
      medicineId: Number(i.medicine_id),
      medicineName: String(i.medicine_name),
      genericName: String(i.generic_name),
      unit: String(i.unit),
      qty: Number(i.qty),
      qtyBase: Number(i.qty_base),
      boxToStrip: Number(i.box_to_strip),
      stripToTablet: Number(i.strip_to_tablet),
      unitPricePaisas: Number(i.unit_price_paisas),
      lineDiscountPaisas: Number(i.line_discount_paisas),
      lineTotalPaisas: Number(i.line_total_paisas),
      cogsPaisas: Number(i.cogs_paisas),
      returnedQtyBase: Number(i.returned_qty_base),
    })),
  };
}
