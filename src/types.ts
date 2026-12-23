export type SellingUnit = 'TABLET' | 'STRIP' | 'BOX';

export type PaymentMethod = 'CASH' | 'CARD' | 'BANK' | 'CREDIT' | 'SPLIT';

export type PermissionKey =
  | 'pos'
  | 'sales'
  | 'purchases'
  | 'medicines'
  | 'stock_adjustment'
  | 'discounts'
  | 'returns'
  | 'customers'
  | 'suppliers'
  | 'expenses'
  | 'reports'
  | 'settings'
  | 'backup'
  | 'users';

export interface Role {
  id: number;
  name: string;
  description: string;
  permissions: PermissionKey[];
}

export interface User {
  id: number;
  username: string;
  fullName: string;
  roleId: number;
  roleName: string;
  permissions: PermissionKey[];
  active: boolean;
  lastLogin: string | null;
  createdAt: string;
}

export interface MedicineCategory {
  id: number;
  name: string;
}

export interface Manufacturer {
  id: number;
  name: string;
}

export interface MedicineBatch {
  id: number;
  medicineId: number;
  medicineName?: string;
  genericName?: string;
  batchNumber: string;
  mfgDate: string;
  expiryDate: string;
  purchaseCostPaisas: number;
  costPerBaseX100: number;
  initialQtyBase: number;
  qtyBase: number;
  supplierId: number | null;
  supplierName?: string;
  purchaseId: number | null;
  status: 'ACTIVE' | 'EXPIRED' | 'QUARANTINE' | 'DEPLETED';
  createdAt: string;
}

export interface Medicine {
  id: number;
  name: string;
  genericName: string;
  strength: string;
  dosageForm: string;
  brand: string;
  manufacturerId: number | null;
  manufacturerName: string;
  categoryId: number | null;
  categoryName: string;
  barcode: string;
  description: string;
  purchasePricePaisas: number; // Default box purchase price
  tabletPricePaisas: number;
  stripPricePaisas: number;
  boxPricePaisas: number;
  boxToStrip: number;
  stripToTablet: number;
  baseUnitName?: string;
  unit2Enabled?: boolean;
  unit2Name?: string;
  unit2Factor?: number;
  unit3Enabled?: boolean;
  unit3Name?: string;
  unit3Factor?: number;
  defaultSupplierId: number | null;
  defaultSupplierName: string;
  minStockBase: number;
  rackLocation: string;
  taxPercent: number;
  status: 'ACTIVE' | 'INACTIVE';
  totalStockBase: number;
  nearestExpiry: string | null;
  batches?: MedicineBatch[];
}

export interface Customer {
  id: number;
  name: string;
  phone: string;
  address: string;
  openingBalancePaisas: number;
  creditLimitPaisas: number;
  notes: string;
  isWalkIn: boolean;
  currentBalancePaisas: number;
  totalPurchasesPaisas: number;
  totalPaymentsPaisas: number;
  createdAt: string;
}

export interface Supplier {
  id: number;
  name: string;
  company: string;
  contactPerson: string;
  phone: string;
  address: string;
  openingPayablePaisas: number;
  notes: string;
  currentPayablePaisas: number;
  totalPurchasesPaisas: number;
  totalPaymentsPaisas: number;
  createdAt: string;
}

export interface SaleItem {
  id: number;
  saleId: number;
  medicineId: number;
  medicineName: string;
  genericName: string;
  unit: SellingUnit;
  qty: number;
  qtyBase: number;
  boxToStrip: number;
  stripToTablet: number;
  unitPricePaisas: number;
  lineDiscountPaisas: number;
  lineTotalPaisas: number;
  cogsPaisas: number;
  returnedQtyBase: number;
}

export interface Sale {
  id: number;
  invoiceNo: string;
  customerId: number;
  customerName: string;
  customerPhone: string;
  saleDate: string;
  subtotalPaisas: number;
  discountPercent: number;
  discountPaisas: number;
  taxPaisas: number;
  grandTotalPaisas: number;
  paidPaisas: number;
  changePaisas: number;
  creditPaisas: number;
  paymentMethod: PaymentMethod;
  paymentSplit: { cashPaisas: number; cardPaisas: number; bankPaisas: number } | null;
  totalCogsPaisas: number;
  status: 'PAID' | 'PARTIAL' | 'CREDIT' | 'RETURNED' | 'PARTIAL_RETURN';
  notes: string;
  userId: number;
  cashierName: string;
  createdAt: string;
  backupWarning?: string;
  items?: SaleItem[];
}

export interface PurchaseItem {
  id: number;
  purchaseId: number;
  medicineId: number;
  medicineName: string;
  batchId: number | null;
  batchNumber: string;
  mfgDate: string;
  expiryDate: string;
  unit: SellingUnit;
  qty: number;
  bonusQty: number;
  qtyBase: number;
  unitCostPaisas: number;
  discountPaisas: number;
  taxPaisas: number;
  gstPaisas: number;
  addGstPaisas: number;
  lineTotalPaisas: number;
}

export interface Purchase {
  id: number;
  purchaseNo: string;
  supplierId: number;
  supplierName: string;
  supplierInvoiceNo: string;
  purchaseDate: string;
  subtotalPaisas: number;
  discountPaisas: number;
  taxPaisas: number;
  gstPaisas: number;
  addGstPaisas: number;
  advanceTax236HPaisas: number;
  totalPaisas: number;
  paidPaisas: number;
  outstandingPaisas: number;
  paymentMethod: PaymentMethod;
  notes: string;
  userId: number;
  createdBy: string;
  createdAt: string;
  items?: PurchaseItem[];
}

export interface Expense {
  id: number;
  expenseRef: string;
  category: string;
  title: string;
  amountPaisas: number;
  paymentMethod: 'CASH' | 'CARD' | 'BANK';
  expenseDate: string;
  notes: string;
  userId: number;
  createdBy: string;
  createdAt: string;
}

export interface CashbookEntry {
  id: number;
  txRef: string;
  txDate: string;
  txType: string;
  direction: 'IN' | 'OUT';
  amountPaisas: number;
  paymentMethod: string;
  referenceType: string;
  referenceId: string;
  description: string;
  userId: number;
  createdBy: string;
  createdAt: string;
  runningBalancePaisas?: number;
}

export interface LedgerTransaction {
  id: number;
  txRef: string;
  txType: string;
  debitPaisas: number;
  creditPaisas: number;
  referenceType: string;
  referenceId: string;
  notes: string;
  createdBy: string;
  createdAt: string;
  runningBalancePaisas: number;
}

export interface StockMovement {
  id: number;
  medicineId: number;
  medicineName: string;
  batchId: number | null;
  batchNumber: string;
  movementType: string;
  qtyDeltaBase: number;
  balanceAfterBase: number;
  referenceType: string;
  referenceId: string;
  notes: string;
  createdBy: string;
  createdAt: string;
}

export interface SalesReturn {
  id: number;
  returnNo: string;
  saleId: number;
  invoiceNo: string;
  customerId: number;
  customerName: string;
  returnDate: string;
  totalPaisas: number;
  refundPaidPaisas: number;
  paymentMethod: string;
  reason: string;
  createdBy: string;
  createdAt: string;
}

export interface PurchaseReturn {
  id: number;
  returnNo: string;
  purchaseId: number | null;
  purchaseNo: string;
  supplierId: number;
  supplierName: string;
  returnDate: string;
  totalPaisas: number;
  refundReceivedPaisas: number;
  reason: string;
  createdBy: string;
  createdAt: string;
}

export interface AuditLog {
  id: number;
  userId: number;
  username: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  createdAt: string;
}

export interface BackupRecord {
  id: number;
  backupName: string;
  filePath: string;
  sizeBytes: number;
  integrityStatus: string;
  triggerType: string;
  createdBy: string;
  createdAt: string;
}

export interface AppSettings {
  pharmacyName: string;
  pharmacyAddress: string;
  pharmacyPhone: string;
  pharmacyLogoUrl: string;
  receiptSize: '58mm' | '80mm';
  printerName: string;
  backupDirectory: string;
  autoBackupAfterSale: boolean;
  autoBackupDaily: boolean;
  currencyCode: string;
  dateFormat: string;
  maxDiscountPercent: number;
  profitProtectionEnabled: boolean;
  allowNegativeStock: boolean;
  allowExpiredSaleOverride: boolean;
  lowStockDefaultThreshold: number;
  expiryAlertDays: number;
  defaultTaxPercent: number;
  theme: 'light';
  setupCompleted: boolean;
}

export interface HeldSale {
  id: number;
  holdRef: string;
  customerId: number;
  customerName: string;
  discountPercent: number;
  notes: string;
  items: Array<{
    medicineId: number;
    medicineName: string;
    unit: SellingUnit;
    qty: number;
    lineDiscountPaisas: number;
  }>;
  createdAt: string;
}

export interface DashboardSummary {
  salesTotalPaisas: number;
  grossProfitPaisas: number;
  netProfitPaisas: number;
  purchasesTotalPaisas: number;
  cashInHandPaisas: number;
  customerReceivablesPaisas: number;
  supplierPayablesPaisas: number;
  expensesTotalPaisas: number;
  totalMedicines: number;
  lowStockCount: number;
  expiringSoonCount: number;
  expiredCount: number;
  outOfStockCount: number;
  recentSales: Sale[];
  recentPurchases: Purchase[];
  salesSeries: Array<{ label: string; salesPaisas: number; profitPaisas: number }>;
  monthlySeries: Array<{ month: string; salesPaisas: number; purchasesPaisas: number; expensesPaisas: number }>;
  inventoryOverview: {
    healthyCount: number;
    lowStockCount: number;
    outOfStockCount: number;
    totalValuationPaisas: number;
  };
}

export type NavSectionId =
  | 'dashboard'
  | 'pos'
  | 'medicines'
  | 'stock'
  | 'purchases'
  | 'sales-history'
  | 'customers'
  | 'suppliers'
  | 'expenses'
  | 'cashbook'
  | 'daily-closing'
  | 'reports'
  | 'backup'
  | 'settings'
  | 'users';

