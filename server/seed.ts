import { hashPassword } from './crypto.ts';
import { getDb, getDefaultBackupDir, runInTransaction } from './db.ts';
import type { PermissionKey } from '../src/types.ts';

const ALL_PERMISSIONS: PermissionKey[] = [
  'pos',
  'sales',
  'purchases',
  'medicines',
  'stock_adjustment',
  'discounts',
  'returns',
  'customers',
  'suppliers',
  'expenses',
  'reports',
  'settings',
  'backup',
  'users',
];

const CASHIER_PERMISSIONS: PermissionKey[] = [
  'pos',
  'sales',
  'medicines',
  'discounts',
  'returns',
  'customers',
];

export function seedIfEmpty(): void {
  const db = getDb();
  const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  if (userCount > 0) return;

  runInTransaction((tx) => {
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const yesterday = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
    const twoDaysAgo = new Date(now.getTime() - 2 * 86400000).toISOString().slice(0, 10);
    const threeDaysAgo = new Date(now.getTime() - 3 * 86400000).toISOString().slice(0, 10);
    const nowIso = now.toISOString();

    // 1. Roles & Users
    const adminRoleRes = tx
      .prepare('INSERT INTO roles (name, description, permissions_json) VALUES (?, ?, ?)')
      .run('Administrator', 'Full system access across POS, ERP, Financials, and Administration', JSON.stringify(ALL_PERMISSIONS));
    const cashierRoleRes = tx
      .prepare('INSERT INTO roles (name, description, permissions_json) VALUES (?, ?, ?)')
      .run('Cashier', 'Counter POS billing, returns, and customer payment collection', JSON.stringify(CASHIER_PERMISSIONS));

    const adminUserRes = tx
      .prepare('INSERT INTO users (username, full_name, password_hash, role_id, active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
      .run('admin', 'Haji Muhammad Tariq (Admin)', hashPassword('admin123'), Number(adminRoleRes.lastInsertRowid), nowIso);

    tx.prepare('INSERT INTO users (username, full_name, password_hash, role_id, active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
      .run('cashier', 'Salman Ahmed (Counter 1)', hashPassword('cashier123'), Number(cashierRoleRes.lastInsertRowid), nowIso);

    const adminId = Number(adminUserRes.lastInsertRowid);

    // 2. Settings
    const defaultSettings: Record<string, string> = {
      pharmacyName: 'AL-DAWA MEDICOS',
      pharmacyAddress: 'Aqsa Masjid, Main Mominabad Road, Karachi',
      pharmacyPhone: '021-36654120 / 0300-2418910',
      pharmacyLogoUrl: '/assets/aistudio/WhatsApp_Image_2026-12-14_at_6.13.51_PM_1ff17390.jpeg',
      receiptSize: '80mm',
      printerName: 'POS-80 Thermal Receipt Printer',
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

    const insertSetting = tx.prepare('INSERT INTO application_settings (key, value) VALUES (?, ?)');
    for (const [k, v] of Object.entries(defaultSettings)) {
      insertSetting.run(k, v);
    }

    // 3. Categories & Manufacturers
    const categories = [
      'Analgesics & Antipyretics',
      'Antibiotics',
      'Gastrointestinal',
      'Cardiovascular',
      'Diabetes Care',
      'Respiratory & Allergy',
      'Vitamins & Supplements',
      'Pediatric Syrups',
    ];
    const catMap = new Map<string, number>();
    for (const c of categories) {
      const r = tx.prepare('INSERT INTO medicine_categories (name) VALUES (?)').run(c);
      catMap.set(c, Number(r.lastInsertRowid));
    }

    const manufacturers = ['GSK Pakistan', 'Getz Pharma', 'Sami Pharmaceuticals', 'Abbott Laboratories', 'Sanofi-Aventis', 'Hilton Pharma', 'Martin Dow'];
    const mfgMap = new Map<string, number>();
    for (const m of manufacturers) {
      const r = tx.prepare('INSERT INTO manufacturers (name) VALUES (?)').run(m);
      mfgMap.set(m, Number(r.lastInsertRowid));
    }

    // 4. Suppliers
    const suppliersData = [
      { name: 'Premier Pharma Distributors', company: 'Premier Distributors Pvt Ltd', contact: 'Kamran Siddiqui', phone: '0321-2849102', address: 'Bolton Market, Karachi', opening: 0 },
      { name: 'Sindh Medical Agencies', company: 'Sindh Medical Corp', contact: 'Faisal Qureshi', phone: '0333-3910482', address: 'Medicine Market, Kachi Gali, Karachi', opening: 1250000 },
      { name: 'Mominabad Healthcare Supply', company: 'Mominabad Wholesale', contact: 'Zeeshan Raza', phone: '0301-8291045', address: 'Orangi Town Sector 11, Karachi', opening: 0 },
    ];
    const suppIds: number[] = [];
    for (let i = 0; i < suppliersData.length; i++) {
      const s = suppliersData[i];
      const r = tx
        .prepare(
          'INSERT INTO suppliers (name, company, contact_person, phone, address, opening_payable_paisas, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .run(s.name, s.company, s.contact, s.phone, s.address, s.opening, 'Verified Karachi medical distributor', nowIso);
      const sid = Number(r.lastInsertRowid);
      suppIds.push(sid);
      if (s.opening > 0) {
        tx.prepare(
          `INSERT INTO supplier_transactions (tx_ref, supplier_id, tx_type, debit_paisas, credit_paisas, reference_type, reference_id, notes, user_id, created_at)
           VALUES (?, ?, 'OPENING', 0, ?, 'OPENING', ?, 'Opening supplier payable', ?, ?)`
        ).run(`SUP-OPEN-${sid}`, sid, s.opening, String(sid), adminId, nowIso);
      }
    }

    // 5. Customers
    const walkInRes = tx
      .prepare(
        'INSERT INTO customers (name, phone, address, opening_balance_paisas, credit_limit_paisas, notes, is_walk_in, created_at) VALUES (?, ?, ?, 0, 0, ?, 1, ?)'
      )
      .run('Walk-in Customer', '-', 'Counter Retail', 'Default cash customer', nowIso);
    const walkInId = Number(walkInRes.lastInsertRowid);

    const regCustomers = [
      { name: 'Muhammad Imran Khan', phone: '0300-2918471', address: 'Block L, Mominabad, Orangi', opening: 0, limit: 1500000 },
      { name: 'Dr. Naveed Clinic', phone: '0331-2104892', address: 'Near Aqsa Masjid, Mominabad Road', opening: 450000, limit: 5000000 },
      { name: 'Mrs. Shazia Begum', phone: '0345-8120934', address: 'Sector 4F, Orangi Town, Karachi', opening: 0, limit: 1000000 },
    ];
    const custIds: number[] = [walkInId];
    for (const c of regCustomers) {
      const r = tx
        .prepare(
          'INSERT INTO customers (name, phone, address, opening_balance_paisas, credit_limit_paisas, notes, is_walk_in, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
        )
        .run(c.name, c.phone, c.address, c.opening, c.limit, 'Regular neighborhood account', nowIso);
      const cid = Number(r.lastInsertRowid);
      custIds.push(cid);
      if (c.opening > 0) {
        tx.prepare(
          `INSERT INTO customer_transactions (tx_ref, customer_id, tx_type, debit_paisas, credit_paisas, reference_type, reference_id, notes, user_id, created_at)
           VALUES (?, ?, 'OPENING', ?, 0, 'OPENING', ?, 'Opening customer receivable', ?, ?)`
        ).run(`CUST-OPEN-${cid}`, cid, c.opening, String(cid), adminId, nowIso);
      }
    }

    // 6. Cashbook Opening Balance (Rs. 45,000.00)
    tx.prepare(
      `INSERT INTO cashbook (tx_ref, tx_date, tx_type, direction, amount_paisas, payment_method, reference_type, reference_id, description, user_id, created_at)
       VALUES (?, ?, 'OPENING', 'IN', ?, 'CASH', 'SYSTEM', 'OPEN', 'Opening counter cash drawer balance', ?, ?)`
    ).run('CB-OPEN-001', threeDaysAgo, 4500000, adminId, nowIso);

    // 7. Medicines with 3-unit conversion + Batches
    const meds = [
      {
        name: 'Panadol 500mg',
        generic: 'Paracetamol',
        brand: 'Panadol',
        mfg: 'GSK Pakistan',
        cat: 'Analgesics & Antipyretics',
        barcode: '8964001000011',
        desc: 'Paracetamol 500mg film-coated tablets for fever & pain relief',
        buyBox: 41000, // Rs 410
        tabPrice: 500, // Rs 5
        stripPrice: 5000, // Rs 50
        boxPrice: 50000, // Rs 500
        b2s: 10,
        s2t: 10,
        minBase: 300,
        rack: 'A-01',
        batches: [
          { batch: 'PN2604A', mfg: '2025-05-01', exp: '2027-08-30', boxes: 12, costBox: 41000 },
          { batch: 'PN2609B', mfg: '2025-10-01', exp: '2028-02-28', boxes: 15, costBox: 42000 },
        ],
      },
      {
        name: 'Augmentin 625mg',
        generic: 'Co-Amoxiclav',
        brand: 'Augmentin',
        mfg: 'GSK Pakistan',
        cat: 'Antibiotics',
        barcode: '8964001000028',
        desc: 'Amoxicillin 500mg + Clavulanic Acid 125mg tablets',
        buyBox: 29500,
        tabPrice: 3500,
        stripPrice: 35000,
        boxPrice: 35000,
        b2s: 1,
        s2t: 10,
        minBase: 60,
        rack: 'B-02',
        batches: [
          { batch: 'AG625-11', mfg: '2025-06-15', exp: '2027-06-15', boxes: 20, costBox: 29500 },
        ],
      },
      {
        name: 'Risek 20mg',
        generic: 'Omeprazole',
        brand: 'Risek',
        mfg: 'Getz Pharma',
        cat: 'Gastrointestinal',
        barcode: '8964001000035',
        desc: 'Omeprazole 20mg delayed-release capsules',
        buyBox: 32000,
        tabPrice: 2800,
        stripPrice: 19600,
        boxPrice: 39200,
        b2s: 2,
        s2t: 7,
        minBase: 70,
        rack: 'C-04',
        batches: [
          { batch: 'RS20-88', mfg: '2025-04-10', exp: '2027-04-10', boxes: 14, costBox: 32000 },
        ],
      },
      {
        name: 'Flagyl 400mg',
        generic: 'Metronidazole',
        brand: 'Flagyl',
        mfg: 'Sanofi-Aventis',
        cat: 'Antibiotics',
        barcode: '8964001000042',
        desc: 'Metronidazole 400mg tablets',
        buyBox: 44000,
        tabPrice: 260,
        stripPrice: 2600,
        boxPrice: 52000,
        b2s: 20,
        s2t: 10,
        minBase: 400,
        rack: 'B-05',
        batches: [
          { batch: 'FL400-19', mfg: '2025-01-15', exp: '2027-01-25', boxes: 8, costBox: 44000 }, // Near expiry (< 60 days from 2026-12-15!)
        ],
      },
      {
        name: 'Brufen 400mg',
        generic: 'Ibuprofen',
        brand: 'Brufen',
        mfg: 'Abbott Laboratories',
        cat: 'Analgesics & Antipyretics',
        barcode: '8964001000059',
        desc: 'Ibuprofen 400mg anti-inflammatory analgesic tablets',
        buyBox: 65000,
        tabPrice: 350,
        stripPrice: 3500,
        boxPrice: 77000,
        b2s: 22,
        s2t: 10,
        minBase: 220,
        rack: 'A-03',
        batches: [
          { batch: 'BR400-02', mfg: '2025-08-01', exp: '2027-11-30', boxes: 10, costBox: 65000 },
        ],
      },
      {
        name: 'Glucophage 500mg',
        generic: 'Metformin HCl',
        brand: 'Glucophage',
        mfg: 'Martin Dow',
        cat: 'Diabetes Care',
        barcode: '8964001000066',
        desc: 'Metformin HCl 500mg oral antidiabetic tablets',
        buyBox: 24500,
        tabPrice: 600,
        stripPrice: 6000,
        boxPrice: 30000,
        b2s: 5,
        s2t: 10,
        minBase: 150,
        rack: 'D-01',
        batches: [
          { batch: 'GL500-71', mfg: '2025-09-01', exp: '2028-03-15', boxes: 16, costBox: 24500 },
        ],
      },
      {
        name: 'Concor 5mg',
        generic: 'Bisoprolol Fumarate',
        brand: 'Concor',
        mfg: 'Martin Dow',
        cat: 'Cardiovascular',
        barcode: '8964001000073',
        desc: 'Bisoprolol 5mg beta-blocker tablets',
        buyBox: 36000,
        tabPrice: 1500,
        stripPrice: 15000,
        boxPrice: 45000,
        b2s: 3,
        s2t: 10,
        minBase: 90,
        rack: 'D-03',
        batches: [
          { batch: 'CC5-31', mfg: '2025-07-01', exp: '2027-09-30', boxes: 11, costBox: 36000 },
        ],
      },
      {
        name: 'Azomax 500mg',
        generic: 'Azithromycin',
        brand: 'Azomax',
        mfg: 'Sami Pharmaceuticals',
        cat: 'Antibiotics',
        barcode: '8964001000080',
        desc: 'Azithromycin 500mg macrolide antibiotic capsules',
        buyBox: 21000,
        tabPrice: 4300,
        stripPrice: 25800,
        boxPrice: 25800,
        b2s: 1,
        s2t: 6,
        minBase: 30,
        rack: 'B-08',
        batches: [
          { batch: 'AZ500-07', mfg: '2025-02-01', exp: '2027-01-10', boxes: 3, costBox: 21000 }, // Low stock + near expiry!
        ],
      },
      {
        name: 'Zyrtec 10mg',
        generic: 'Cetirizine HCl',
        brand: 'Zyrtec',
        mfg: 'GSK Pakistan',
        cat: 'Respiratory & Allergy',
        barcode: '8964001000097',
        desc: 'Cetirizine 10mg antihistamine tablets',
        buyBox: 19000,
        tabPrice: 1200,
        stripPrice: 12000,
        boxPrice: 24000,
        b2s: 2,
        s2t: 10,
        minBase: 60,
        rack: 'E-02',
        batches: [
          { batch: 'ZY10-44', mfg: '2025-09-12', exp: '2027-12-31', boxes: 9, costBox: 19000 },
        ],
      },
      {
        name: 'Leflox 500mg',
        generic: 'Levofloxacin',
        brand: 'Leflox',
        mfg: 'Getz Pharma',
        cat: 'Antibiotics',
        barcode: '8964001000103',
        desc: 'Levofloxacin 500mg film-coated tablets',
        buyBox: 34000,
        tabPrice: 4200,
        stripPrice: 42000,
        boxPrice: 42000,
        b2s: 1,
        s2t: 10,
        minBase: 50,
        rack: 'B-09',
        batches: [
          { batch: 'LF500-55', mfg: '2025-10-10', exp: '2028-04-30', boxes: 8, costBox: 34000 },
        ],
      },
      {
        name: 'Arinac Forte',
        generic: 'Ibuprofen + Pseudoephedrine',
        brand: 'Arinac',
        mfg: 'Abbott Laboratories',
        cat: 'Respiratory & Allergy',
        barcode: '8964001000110',
        desc: 'Cold, sinus congestion & fever relief tablets',
        buyBox: 22500,
        tabPrice: 1400,
        stripPrice: 14000,
        boxPrice: 28000,
        b2s: 2,
        s2t: 10,
        minBase: 80,
        rack: 'E-05',
        batches: [
          { batch: 'AR-901', mfg: '2025-11-01', exp: '2028-01-31', boxes: 12, costBox: 22500 },
        ],
      },
      {
        name: 'CaC-1000 Plus Orange',
        generic: 'Calcium + Vitamin C + D3',
        brand: 'CaC-1000',
        mfg: 'GSK Pakistan',
        cat: 'Vitamins & Supplements',
        barcode: '8964001000127',
        desc: 'Effervescent calcium supplement tablets (10 tabs per tube/box)',
        buyBox: 27000,
        tabPrice: 3400,
        stripPrice: 34000,
        boxPrice: 34000,
        b2s: 1,
        s2t: 10,
        minBase: 40,
        rack: 'F-01',
        batches: [
          { batch: 'CAC-14', mfg: '2024-11-01', exp: '2026-11-30', boxes: 2, costBox: 27000 }, // Expired batch for expiry management demonstration!
          { batch: 'CAC-82', mfg: '2025-11-15', exp: '2028-05-15', boxes: 10, costBox: 27500 },
        ],
      },
    ];

    const medIds: number[] = [];
    const medInfoList: Array<{ id: number; name: string; b2s: number; s2t: number; tabPrice: number; stripPrice: number; boxPrice: number; buyBox: number }> = [];

    for (let idx = 0; idx < meds.length; idx++) {
      const m = meds[idx];
      const suppId = suppIds[idx % suppIds.length];
      const strengthMatch = m.name.match(/(\d+\s*mg|Forte|1000)/i);
      const strengthVal = strengthMatch ? (strengthMatch[1] === '1000' ? '1000mg' : strengthMatch[1]) : '';
      const dosageVal = m.desc.toLowerCase().includes('capsule')
        ? 'Capsule'
        : m.desc.toLowerCase().includes('effervescent')
          ? 'Effervescent Tablet'
          : 'Tablet';
      const r = tx
        .prepare(
          `INSERT INTO medicines (
            name, generic_name, strength, dosage_form, brand, manufacturer_id, category_id, barcode, description,
            purchase_price_paisas, tablet_price_paisas, strip_price_paisas, box_price_paisas,
            box_to_strip, strip_to_tablet, default_supplier_id, min_stock_base, rack_location, tax_percent, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'ACTIVE', ?)`
        )
        .run(
          m.name,
          m.generic,
          strengthVal,
          dosageVal,
          m.brand,
          mfgMap.get(m.mfg) ?? null,
          catMap.get(m.cat) ?? null,
          m.barcode,
          m.desc,
          m.buyBox,
          m.tabPrice,
          m.stripPrice,
          m.boxPrice,
          m.b2s,
          m.s2t,
          suppId,
          m.minBase,
          m.rack,
          nowIso
        );
      const medId = Number(r.lastInsertRowid);
      medIds.push(medId);
      medInfoList.push({
        id: medId,
        name: m.name,
        b2s: m.b2s,
        s2t: m.s2t,
        tabPrice: m.tabPrice,
        stripPrice: m.stripPrice,
        boxPrice: m.boxPrice,
        buyBox: m.buyBox,
      });

      const basePerBox = m.b2s * m.s2t;
      let runningMedStock = 0;
      for (const b of m.batches) {
        const qtyBase = b.boxes * basePerBox;
        const costPerBaseX100 = Math.round((b.costBox * 100) / basePerBox);
        const batchStatus = b.exp < todayStr ? 'EXPIRED' : 'ACTIVE';
        const br = tx
          .prepare(
            `INSERT INTO medicine_batches (
              medicine_id, batch_number, mfg_date, expiry_date, purchase_cost_paisas,
              cost_per_base_x100, initial_qty_base, qty_base, supplier_id, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(medId, b.batch, b.mfg, b.exp, b.costBox, costPerBaseX100, qtyBase, qtyBase, suppId, batchStatus, nowIso);
        runningMedStock += qtyBase;
        tx.prepare(
          `INSERT INTO stock_movements (medicine_id, batch_id, movement_type, qty_delta_base, balance_after_base, reference_type, reference_id, notes, user_id, created_at)
           VALUES (?, ?, 'OPENING', ?, ?, 'BATCH_OPEN', ?, 'Initial verified stock batch', ?, ?)`
        ).run(medId, Number(br.lastInsertRowid), qtyBase, runningMedStock, b.batch, adminId, nowIso);
      }
    }

    // 8. Seed initial Purchase invoice from 2 days ago
    const purchRes = tx
      .prepare(
        `INSERT INTO purchases (purchase_no, supplier_id, supplier_invoice_no, purchase_date, subtotal_paisas, discount_paisas, tax_paisas, total_paisas, paid_paisas, payment_method, notes, user_id, created_at)
         VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, 'CASH', ?, ?, ?)`
      )
      .run('PUR-2026-0001', suppIds[0], 'PRM-INV-9841', twoDaysAgo, 205000, 205000, 150000, 'Restock Panadol 500mg', adminId, nowIso);
    const purchId = Number(purchRes.lastInsertRowid);
    const panadolBatch = tx.prepare('SELECT id FROM medicine_batches WHERE medicine_id = ? LIMIT 1').get(medIds[0]) as { id: number };
    tx.prepare(
      `INSERT INTO purchase_items (purchase_id, medicine_id, batch_id, batch_number, mfg_date, expiry_date, unit, qty, qty_base, unit_cost_paisas, discount_paisas, tax_paisas, line_total_paisas)
       VALUES (?, ?, ?, 'PN2604A', '2025-05-01', '2027-08-30', 'BOX', 5, 500, 41000, 0, 0, 205000)`
    ).run(purchId, medIds[0], panadolBatch.id);

    tx.prepare(
      `INSERT INTO supplier_transactions (tx_ref, supplier_id, tx_type, debit_paisas, credit_paisas, reference_type, reference_id, notes, user_id, created_at)
       VALUES ('SUP-PUR-0001', ?, 'PURCHASE_CREDIT', 0, 205000, 'PURCHASE', 'PUR-2026-0001', 'Purchase invoice PUR-2026-0001', ?, ?)`
    ).run(suppIds[0], adminId, nowIso);
    tx.prepare(
      `INSERT INTO supplier_transactions (tx_ref, supplier_id, tx_type, debit_paisas, credit_paisas, reference_type, reference_id, notes, user_id, created_at)
       VALUES ('SUP-PAY-0001', ?, 'PAYMENT', 150000, 0, 'PURCHASE', 'PUR-2026-0001', 'Partial cash payment on purchase', ?, ?)`
    ).run(suppIds[0], adminId, nowIso);
    tx.prepare(
      `INSERT INTO cashbook (tx_ref, tx_date, tx_type, direction, amount_paisas, payment_method, reference_type, reference_id, description, user_id, created_at)
       VALUES ('CB-PUR-0001', ?, 'PURCHASE', 'OUT', 150000, 'CASH', 'PURCHASE', 'PUR-2026-0001', 'Supplier payment for PUR-2026-0001', ?, ?)`
    ).run(twoDaysAgo, adminId, nowIso);

    // 9. Seed realistic recent Sales (today, yesterday, 2 days ago) with FEFO batch deduction
    const sampleSales = [
      { inv: 'INV-2026-0001', date: twoDaysAgo, custId: walkInId, medIdx: 0, unit: 'STRIP', qty: 4, paid: 20000 },
      { inv: 'INV-2026-0002', date: yesterday, custId: custIds[1], medIdx: 1, unit: 'BOX', qty: 2, paid: 70000 },
      { inv: 'INV-2026-0003', date: yesterday, custId: custIds[2], medIdx: 5, unit: 'STRIP', qty: 3, paid: 10000 },
      { inv: 'INV-2026-0004', date: todayStr, custId: walkInId, medIdx: 0, unit: 'STRIP', qty: 3, paid: 15000 },
      { inv: 'INV-2026-0005', date: todayStr, custId: walkInId, medIdx: 2, unit: 'STRIP', qty: 2, paid: 39200 },
    ];

    for (let sIdx = 0; sIdx < sampleSales.length; sIdx++) {
      const s = sampleSales[sIdx];
      const med = medInfoList[s.medIdx];
      const unitFactor = s.unit === 'BOX' ? med.b2s * med.s2t : s.unit === 'STRIP' ? med.s2t : 1;
      const unitPrice = s.unit === 'BOX' ? med.boxPrice : s.unit === 'STRIP' ? med.stripPrice : med.tabPrice;
      const qtyBase = s.qty * unitFactor;
      const lineTotal = s.qty * unitPrice;

      const batch = tx
        .prepare(
          `SELECT id, qty_base, cost_per_base_x100 FROM medicine_batches
           WHERE medicine_id = ? AND status = 'ACTIVE' AND qty_base >= ?
           ORDER BY expiry_date ASC LIMIT 1`
        )
        .get(med.id, qtyBase) as { id: number; qty_base: number; cost_per_base_x100: number };

      const cogsPaisas = Math.round((qtyBase * batch.cost_per_base_x100) / 100);
      const creditPaisas = Math.max(0, lineTotal - s.paid);
      const changePaisas = Math.max(0, s.paid - lineTotal);
      const status = creditPaisas === 0 ? 'PAID' : s.paid > 0 ? 'PARTIAL' : 'CREDIT';

      const saleRes = tx
        .prepare(
          `INSERT INTO sales (
            invoice_no, customer_id, sale_date, subtotal_paisas, discount_percent, discount_paisas,
            tax_paisas, grand_total_paisas, paid_paisas, change_paisas, credit_paisas,
            payment_method, total_cogs_paisas, status, notes, user_id, created_at
          ) VALUES (?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, 'CASH', ?, ?, '', ?, ?)`
        )
        .run(s.inv, s.custId, s.date, lineTotal, lineTotal, s.paid, changePaisas, creditPaisas, cogsPaisas, status, adminId, `${s.date}T11:30:00.000Z`);

      const saleId = Number(saleRes.lastInsertRowid);
      const siRes = tx
        .prepare(
          `INSERT INTO sale_items (sale_id, medicine_id, unit, qty, qty_base, unit_price_paisas, line_discount_paisas, line_total_paisas, cogs_paisas, returned_qty_base)
           VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 0)`
        )
        .run(saleId, med.id, s.unit, s.qty, qtyBase, unitPrice, lineTotal, cogsPaisas);

      tx.prepare(
        `INSERT INTO sale_item_allocations (sale_item_id, batch_id, qty_base, cost_per_base_x100, returned_qty_base)
         VALUES (?, ?, ?, ?, 0)`
      ).run(Number(siRes.lastInsertRowid), batch.id, qtyBase, batch.cost_per_base_x100);

      tx.prepare('UPDATE medicine_batches SET qty_base = qty_base - ? WHERE id = ?').run(qtyBase, batch.id);
      const totalRemaining = (tx.prepare('SELECT COALESCE(SUM(qty_base),0) as t FROM medicine_batches WHERE medicine_id = ?').get(med.id) as { t: number }).t;

      tx.prepare(
        `INSERT INTO stock_movements (medicine_id, batch_id, movement_type, qty_delta_base, balance_after_base, reference_type, reference_id, notes, user_id, created_at)
         VALUES (?, ?, 'SALE', ?, ?, 'SALE', ?, ?, ?, ?)`
      ).run(med.id, batch.id, -qtyBase, totalRemaining, s.inv, `Sale ${s.inv}`, adminId, `${s.date}T11:30:00.000Z`);

      if (s.paid > 0) {
        tx.prepare(
          `INSERT INTO sale_payments (payment_ref, sale_id, customer_id, amount_paisas, payment_method, notes, user_id, created_at)
           VALUES (?, ?, ?, ?, 'CASH', ?, ?, ?)`
        ).run(`PAY-${s.inv}`, saleId, s.custId, Math.min(s.paid, lineTotal), `Payment for ${s.inv}`, adminId, `${s.date}T11:30:00.000Z`);

        tx.prepare(
          `INSERT INTO cashbook (tx_ref, tx_date, tx_type, direction, amount_paisas, payment_method, reference_type, reference_id, description, user_id, created_at)
           VALUES (?, ?, 'SALE', 'IN', ?, 'CASH', 'SALE', ?, ?, ?, ?)`
        ).run(`CB-${s.inv}`, s.date, Math.min(s.paid, lineTotal), s.inv, `POS Sale ${s.inv}`, adminId, `${s.date}T11:30:00.000Z`);
      }

      if (creditPaisas > 0) {
        tx.prepare(
          `INSERT INTO customer_transactions (tx_ref, customer_id, tx_type, debit_paisas, credit_paisas, reference_type, reference_id, notes, user_id, created_at)
           VALUES (?, ?, 'SALE_CREDIT', ?, 0, 'SALE', ?, ?, ?, ?)`
        ).run(`CT-${s.inv}`, s.custId, creditPaisas, s.inv, `Credit balance on ${s.inv}`, adminId, `${s.date}T11:30:00.000Z`);
      }
    }

    // 10. Seed realistic Pharmacy Expenses
    const expData = [
      { ref: 'EXP-2026-0001', cat: 'Electricity', title: 'K-Electric Commercial Bill (Partial)', amt: 850000, date: twoDaysAgo },
      { ref: 'EXP-2026-0002', cat: 'Internet', title: 'Fiber Broadband Monthly Counter Link', amt: 250000, date: yesterday },
      { ref: 'EXP-2026-0003', cat: 'Miscellaneous', title: 'Thermal Paper Rolls (80mm x 10 Pack)', amt: 180000, date: todayStr },
    ];
    for (const e of expData) {
      tx.prepare(
        `INSERT INTO expenses (expense_ref, category, title, amount_paisas, payment_method, expense_date, notes, user_id, created_at)
         VALUES (?, ?, ?, ?, 'CASH', ?, 'Operational pharmacy expense', ?, ?)`
      ).run(e.ref, e.cat, e.title, e.amt, e.date, adminId, `${e.date}T14:00:00.000Z`);

      tx.prepare(
        `INSERT INTO cashbook (tx_ref, tx_date, tx_type, direction, amount_paisas, payment_method, reference_type, reference_id, description, user_id, created_at)
         VALUES (?, ?, 'EXPENSE', 'OUT', ?, 'CASH', 'EXPENSE', ?, ?, ?, ?)`
      ).run(`CB-${e.ref}`, e.date, e.amt, e.ref, `${e.cat}: ${e.title}`, adminId, `${e.date}T14:00:00.000Z`);
    }

    tx.prepare(
      `INSERT INTO audit_logs (user_id, username, action, entity_type, entity_id, details, created_at)
       VALUES (?, 'admin', 'SYSTEM_INIT', 'database', 'v1', 'Initialized Al-Dawa Medicos SQLite ERP database', ?)`
    ).run(adminId, nowIso);
  });
}
