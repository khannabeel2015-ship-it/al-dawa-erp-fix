import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Plus, Printer, RotateCcw, Eye, Search } from 'lucide-react';
import { apiFetch, formatPkr, toPaisas, getEnabledUnits, getUnitLabel, getBusinessDateString } from '../lib/api';
import type {
  AppSettings,
  Medicine,
  MedicineBatch,
  NavSectionId,
  Purchase,
  PurchaseReturn,
  Sale,
  SalesReturn,
  SellingUnit,
  Supplier,
} from '../types';
import { ReceiptModal } from './ReceiptModal';

interface TransactionsModulesProps {
  mode: 'purchases' | 'sales-history';
  initialSubTab?: string;
  settings: AppSettings;
  selectedSaleId: number | null;
  onSelectSale: (id: number) => void;
  onNavigateMode: (mode: NavSectionId, subTab?: string) => void;
}

function getPurchaseUnitCostRupees(medicine: Medicine, unit: SellingUnit): string {
  // Purchase discount starts from the saved retail price for the selected unit.
  const retailPricePaisas = unit === 'BOX'
    ? medicine.boxPricePaisas
    : unit === 'STRIP'
      ? medicine.stripPricePaisas
      : medicine.tabletPricePaisas;
  return (Math.max(0, Number(retailPricePaisas) || 0) / 100).toFixed(2);
}

type PurchasePricingMode = 'AUTO' | 'MANUAL';
interface LastPurchaseCost {
  netPaidCostPerBaseX100: number;
  effectiveStockCostPerBaseX100: number;
  purchaseDate: string;
  supplierName: string;
}
interface PurchaseEntryItem {
  medicineId: string;
  batchNumber: string;
  expiryDate: string;
  unit: SellingUnit;
  qty: string;
  pricingMode: PurchasePricingMode;
  tpRupees: string;
  discountPercent: string;
  extraDiscountPercent: string;
  bonusQty: string;
  manualCostRupees: string;
  gstRupees: string;
  addGstRupees: string;
  lastPurchase?: LastPurchaseCost | null;
}

function createPurchaseEntryItem(medicine: Medicine, unit: SellingUnit): PurchaseEntryItem {
  const tpRupees = getPurchaseUnitCostRupees(medicine, unit);
  const defaultNetRate = (Number(tpRupees || 0) * 0.855).toFixed(2);
  return {
    medicineId: String(medicine.id),
    batchNumber: `B-${Date.now().toString().slice(-4)}`,
    expiryDate: '2028-06-30',
    unit,
    qty: '1',
    pricingMode: 'AUTO',
    tpRupees,
    discountPercent: '14.5',
    extraDiscountPercent: '0',
    bonusQty: '0',
    manualCostRupees: defaultNetRate,
    gstRupees: '0',
    addGstRupees: '0',
    lastPurchase: null,
  };
}

function calculatePurchaseEntry(item: PurchaseEntryItem) {
  const qty = Math.max(0, Number(item.qty) || 0);
  const bonusQty = Math.max(0, Number(item.bonusQty) || 0);
  const ratePaisas = toPaisas(item.pricingMode === 'AUTO' ? item.tpRupees : item.manualCostRupees);
  const grossPaisas = Math.round(qty * ratePaisas);
  const discountPercent = Math.min(100, Math.max(0, Number(item.discountPercent) || 0));
  const extraDiscountPercent = Math.min(100, Math.max(0, Number(item.extraDiscountPercent) || 0));
  const firstDiscountPaisas = item.pricingMode === 'AUTO' ? Math.round(grossPaisas * (discountPercent / 100)) : 0;
  const extraDiscountPaisas = item.pricingMode === 'AUTO' ? Math.round((grossPaisas - firstDiscountPaisas) * (extraDiscountPercent / 100)) : 0;
  const discountPaisas = firstDiscountPaisas + extraDiscountPaisas;
  const stockLinePaisas = Math.max(0, grossPaisas - discountPaisas);
  const gstPaisas = toPaisas(item.gstRupees);
  const addGstPaisas = toPaisas(item.addGstRupees);
  const invoiceLinePaisas = stockLinePaisas + gstPaisas + addGstPaisas;
  const receivedQty = qty + bonusQty;
  return { grossPaisas, discountPaisas, stockLinePaisas, gstPaisas, addGstPaisas, invoiceLinePaisas, receivedQty,
    effectiveUnitCostPaisas: receivedQty > 0 ? Math.round(stockLinePaisas / receivedQty) : 0 };
}

export function TransactionsModules({
  mode,
  initialSubTab,
  settings,
  selectedSaleId,
  onSelectSale,
  onNavigateMode,
}: TransactionsModulesProps) {
  const [purchaseTab, setPurchaseTab] = useState<'LIST' | 'RETURNS'>('LIST');
  const [salesTab, setSalesTab] = useState<'HISTORY' | 'DETAILS' | 'RETURNS'>('HISTORY');

  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [saleDetail, setSaleDetail] = useState<Sale | null>(null);
  const [salesReturns, setSalesReturns] = useState<SalesReturn[]>([]);
  const [purchaseReturns, setPurchaseReturns] = useState<PurchaseReturn[]>([]);
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [batches, setBatches] = useState<MedicineBatch[]>([]);
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // New Purchase modal state
  const [showNewPurchase, setShowNewPurchase] = useState(false);
  const [editPurchase, setEditPurchase] = useState<Purchase | null>(null);
  const [viewPurchase, setViewPurchase] = useState<Purchase | null>(null);
  const [editPurchaseCosts, setEditPurchaseCosts] = useState<Record<number, string>>({});
  const [purSupplierId, setPurSupplierId] = useState('');
  const [purSuppInv, setPurSuppInv] = useState('');
  const [purDate, setPurDate] = useState(getBusinessDateString());
  const [purPayMethod, setPurPayMethod] = useState<'CASH' | 'BANK' | 'CREDIT'>('CASH');
  const [purPaidRupees, setPurPaidRupees] = useState('');
  const [pur236HRupees, setPur236HRupees] = useState('0');
  const [purItems, setPurItems] = useState<PurchaseEntryItem[]>([]);
  const [purchaseMedicineSearch, setPurchaseMedicineSearch] = useState<Record<number, string>>({});
  const [purchaseSearchOpen, setPurchaseSearchOpen] = useState<number | null>(null);
  const [purchaseSearchActiveIndex, setPurchaseSearchActiveIndex] = useState(0);
  const updatePurchaseItem = (index: number, patch: Partial<PurchaseEntryItem>) => {
    setPurItems((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  };

  const selectPurchaseMedicine = (index: number, medicine: Medicine, currentItem: PurchaseEntryItem) => {
    const defaults = createPurchaseEntryItem(medicine, getEnabledUnits(medicine).slice(-1)[0]);
    updatePurchaseItem(index, {
      ...defaults,
      batchNumber: currentItem.batchNumber,
      expiryDate: currentItem.expiryDate,
      qty: currentItem.qty,
      bonusQty: currentItem.bonusQty,
      gstRupees: currentItem.gstRupees,
      addGstRupees: currentItem.addGstRupees,
    });
    void apiFetch<LastPurchaseCost | null>(`/api/purchases/last-cost/${medicine.id}`)
      .then((last) => {
        if (!last) return;
        setPurItems((current) => current.map((item, itemIndex) => {
          if (itemIndex !== index || item.medicineId !== String(medicine.id)) return item;
          const factor = item.unit === 'BOX'
            ? medicine.boxToStrip * medicine.stripToTablet
            : item.unit === 'STRIP' ? medicine.stripToTablet : 1;
          const unitCostPaisas = Math.round(last.netPaidCostPerBaseX100 * factor / 100);
          return {
            ...item,
            lastPurchase: last,
            pricingMode: 'MANUAL',
            manualCostRupees: (unitCostPaisas / 100).toFixed(2),
          };
        }));
      })
      .catch(() => {
        // Purchase entry remains usable with its normal retail/TP defaults if history cannot be loaded.
      });
  };

  const startNewPurchaseDraft = () => {
    setErr('');
    setMsg('');
    setPurSuppInv('');
    setPurDate(getBusinessDateString());
    setPurPayMethod('CASH');
    setPurPaidRupees('');
    setPur236HRupees('0');
    setPurchaseMedicineSearch({});
    setPurchaseSearchOpen(null);
    if (medicines.length > 0) {
      const medicine = medicines[0];
      const unit = getEnabledUnits(medicine).slice(-1)[0];
      const initialItem = { ...createPurchaseEntryItem(medicine, unit), qty: '5' };
      setPurItems([initialItem]);
      selectPurchaseMedicine(0, medicine, initialItem);
    } else {
      setPurItems([]);
    }
    setShowNewPurchase(true);
  };

  const addPurchaseLine = () => {
    const medicine = medicines[0];
    if (!medicine) return;
    const newItem = createPurchaseEntryItem(medicine, getEnabledUnits(medicine).slice(-1)[0]);
    const newIndex = purItems.length;
    setPurItems((current) => [...current, newItem]);
    selectPurchaseMedicine(newIndex, medicine, newItem);
  };

  // Sales Return state
  const [retSaleId, setRetSaleId] = useState<string>('');
  const [retInvoiceSearch, setRetInvoiceSearch] = useState('');
  const [retSaleData, setRetSaleData] = useState<Sale | null>(null);
  const [retQtys, setRetQtys] = useState<Record<number, string>>({});
  const [retReason, setRetReason] = useState('');
  const [retMethod, setRetMethod] = useState<'CASH' | 'BANK' | 'CUSTOMER_CREDIT'>('CASH');

  // Purchase Return state
  const [prSupplierId, setPrSupplierId] = useState('');
  const [prBatchId, setPrBatchId] = useState('');
  const [prUnit, setPrUnit] = useState<SellingUnit>('BOX');
  const [prQty, setPrQty] = useState('1');
  const [prRefundRupees, setPrRefundRupees] = useState('0');
  const [prReason, setPrReason] = useState('');
  const availableReturnBatches = batches.filter((b) => b.qtyBase > 0 && (!prSupplierId || String(b.supplierId) === prSupplierId));
  const selectedReturnBatch = availableReturnBatches.find((b) => String(b.id) === prBatchId) || availableReturnBatches[0];
  const selectedReturnMedicine = selectedReturnBatch ? medicines.find((m) => m.id === selectedReturnBatch.medicineId) : undefined;
  const returnUnitFactor = selectedReturnMedicine ? (prUnit === 'BOX' ? selectedReturnMedicine.boxToStrip * selectedReturnMedicine.stripToTablet : prUnit === 'STRIP' ? selectedReturnMedicine.stripToTablet : 1) : 1;
  const purchaseReturnRefundPaisas = selectedReturnBatch ? Math.round(Math.max(0, Number(prQty) || 0) * returnUnitFactor * selectedReturnBatch.costPerBaseX100 / 100) : 0;
  const filteredReturnSales = sales.filter((s) => `${s.invoiceNo} ${s.customerName} ${s.customerPhone}`.toLowerCase().includes(retInvoiceSearch.trim().toLowerCase()));

  const searchRef = useRef<HTMLInputElement>(null);
  const purchaseFormRef = useRef<HTMLFormElement>(null);
  const loadRequestId = useRef(0);
  const loadController = useRef<AbortController | null>(null);

  const loadData = async () => {
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    const requestId = ++loadRequestId.current;
    setErr('');
    try {
    if (mode === 'purchases') {
      // Purchase entry/history does not need to download the sales ledger.
      const [pList, prList, meds, supps, bats] = await Promise.all([
        apiFetch<Purchase[]>('/api/purchases', { signal: controller.signal }),
        apiFetch<PurchaseReturn[]>('/api/purchase-returns', { signal: controller.signal }),
        apiFetch<Medicine[]>('/api/medicines', { signal: controller.signal }),
        apiFetch<Supplier[]>('/api/suppliers', { signal: controller.signal }),
        apiFetch<MedicineBatch[]>('/api/batches', { signal: controller.signal }),
      ]);
      if (requestId !== loadRequestId.current) return;
      setPurchases(pList);
      setPurchaseReturns(prList);
      setMedicines(meds);
      setSuppliers(supps);
      setBatches(bats);
      setSales([]);
      setSalesReturns([]);
      setSaleDetail(null);

      if (!purSupplierId && supps.length > 0) setPurSupplierId(String(supps[0].id));
      if (!prSupplierId && supps.length > 0) setPrSupplierId(String(supps[0].id));
      if (!prBatchId && bats.length > 0) setPrBatchId(String(bats[0].id));
      if (purItems.length === 0 && meds.length > 0) {
        const unit = getEnabledUnits(meds[0]).slice(-1)[0];
        const initialItem = { ...createPurchaseEntryItem(meds[0], unit), qty: '5' };
        setPurItems([initialItem]);
        selectPurchaseMedicine(0, meds[0], initialItem);
      }
      return;
    }

    // Sales History only needs the sales ledger, returns and the selected invoice.
    const [sList, srList] = await Promise.all([
      apiFetch<Sale[]>('/api/sales', { signal: controller.signal }),
      apiFetch<SalesReturn[]>('/api/sales-returns', { signal: controller.signal }),
    ]);
    if (requestId !== loadRequestId.current) return;
    setSales(sList);
    setSalesReturns(srList);
    setPurchases([]);
    setPurchaseReturns([]);
    setMedicines([]);
    setSuppliers([]);
    setBatches([]);

    const detailId = selectedSaleId || sList[0]?.id;
    if (detailId) {
      const d = await apiFetch<Sale>(`/api/sales/${detailId}`, { signal: controller.signal });
      if (requestId !== loadRequestId.current) return;
      setSaleDetail(d);
      if (!retSaleId) {
        setRetSaleId(String(detailId));
        setRetSaleData(d);
      }
    } else {
      setSaleDetail(null);
    }
    } catch (error) {
      if (!controller.signal.aborted && requestId === loadRequestId.current) setErr((error as Error).message || 'Could not load transaction data.');
    }
  };

  useEffect(() => {
    void loadData();
    return () => { loadRequestId.current += 1; loadController.current?.abort(); };
  }, [mode, selectedSaleId]);

  useEffect(() => {
    if (mode === 'purchases') {
      if (initialSubTab === 'NEW') {
        setPurchaseTab('LIST');
        startNewPurchaseDraft();
      } else if (initialSubTab === 'RETURNS') {
        setPurchaseTab('RETURNS');
      } else {
        setPurchaseTab('LIST');
      }
    } else if (mode === 'sales-history') {
      if (initialSubTab === 'DETAILS' || initialSubTab === 'RETURNS' || initialSubTab === 'HISTORY') {
        setSalesTab(initialSubTab);
      } else {
        setSalesTab('HISTORY');
      }
    }
  }, [mode, initialSubTab]);

  // Keyboard shortcuts: Ctrl+F search, Ctrl+N new purchase, Ctrl+Enter add purchase line, Ctrl+S save purchase, Esc close modal
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (e.ctrlKey && e.key.toLowerCase() === 'n' && mode === 'purchases') {
        e.preventDefault();
        startNewPurchaseDraft();
      } else if (e.ctrlKey && e.key === 'Enter' && mode === 'purchases' && showNewPurchase) {\n        e.preventDefault();\n        addPurchaseLine();\n      } else if (e.ctrlKey && e.key.toLowerCase() === 's' && showNewPurchase) {
        e.preventDefault();
        purchaseFormRef.current?.requestSubmit();
      } else if (e.key === 'Escape') {
        if (showNewPurchase) setShowNewPurchase(false);
        if (receiptSale) setReceiptSale(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const handleLoadReturnInvoice = async (sid: string) => {
    setRetSaleId(sid);
    if (!sid) return;
    const d = await apiFetch<Sale>(`/api/sales/${sid}`);
    setRetSaleData(d);
    setRetQtys({});
  };

  const handleCreatePurchase = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const payload = {
        supplierId: Number(purSupplierId),
        supplierInvoiceNo: purSuppInv,
        purchaseDate: purDate,
        paymentMethod: purPayMethod,
        paidPaisas: purPayMethod === 'CREDIT' ? 0 : toPaisas(purPaidRupees),
        advanceTax236HPaisas: toPaisas(pur236HRupees),
        items: purItems.map((it) => ({
          medicineId: Number(it.medicineId),
          batchNumber: it.batchNumber,
          expiryDate: it.expiryDate,
          unit: it.unit,
          qty: Number(it.qty),
          pricingMode: it.pricingMode,
          unitCostPaisas: toPaisas(it.pricingMode === 'AUTO' ? it.tpRupees : it.manualCostRupees),
          discountPercent: it.pricingMode === 'AUTO' ? Number(it.discountPercent) : 0,
          extraDiscountPercent: it.pricingMode === 'AUTO' ? Number(it.extraDiscountPercent) : 0,
          bonusQty: Number(it.bonusQty || 0),
          gstPaisas: toPaisas(it.gstRupees),
          addGstPaisas: toPaisas(it.addGstRupees),
        })),
      };
      const res = await apiFetch<{ purchaseNo: string }>('/api/purchases', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setMsg(`Saved purchase ${res.purchaseNo} and updated stock & supplier balance.`);
      setPurSuppInv('');
      setPurDate(getBusinessDateString());
      setPurPayMethod('CASH');
      setPurPaidRupees('');
      setPur236HRupees('0');
      setPurItems([]);
      setPurchaseMedicineSearch({});
      setPurchaseSearchOpen(null);
      setShowNewPurchase(false);
      await loadData();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const openEditPurchase = (purchase: Purchase) => {
    setErr('');
    setMsg('');
    setEditPurchase(purchase);
    setEditPurchaseCosts(Object.fromEntries((purchase.items || []).map((item) => [item.id, (item.unitCostPaisas / 100).toFixed(2)])));
  };

  const handleSavePurchasePrices = async (e: FormEvent) => {
    e.preventDefault();
    if (!editPurchase) return;
    setErr('');
    try {
      await apiFetch<{ purchaseNo: string; totalPaisas: number }>(`/api/purchases/${editPurchase.id}/edit-prices`, {
        method: 'POST',
        body: JSON.stringify({
          itemCosts: (editPurchase.items || []).map((item) => ({
            itemId: item.id,
            unitCostPaisas: toPaisas(editPurchaseCosts[item.id] || '0'),
          })),
        }),
      });
      setMsg(`Purchase ${editPurchase.purchaseNo} prices updated. Stock and supplier due recalculated.`);
      setEditPurchase(null);
      await loadData();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const handleProcessSaleReturn = async (e: FormEvent) => {
    e.preventDefault();
    if (!retSaleData) return;
    setErr('');
    const items = Object.entries(retQtys)
      .map(([saleItemId, qtyStr]) => ({
        saleItemId: Number(saleItemId),
        returnQtyBase: parseInt(qtyStr, 10) || 0,
      }))
      .filter((x) => x.returnQtyBase > 0);
    try {
      const res = await apiFetch<{ returnNo: string }>(`/api/sales/${retSaleData.id}/return`, {
        method: 'POST',
        body: JSON.stringify({ items, reason: retReason, paymentMethod: retMethod }),
      });
      setMsg(`Saved sale return ${res.returnNo}. Returned stock restored to batch.`);
      setRetQtys({});
      setRetReason('');
      await loadData();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const handleProcessPurchaseReturn = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const res = await apiFetch<{ returnNo: string }>('/api/purchase-returns', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: Number(prSupplierId),
          batchId: Number(prBatchId),
          unit: prUnit,
          qty: Number(prQty),
          refundReceivedPaisas: purchaseReturnRefundPaisas,
          reason: prReason,
        }),
      });
      setMsg(`Saved purchase return ${res.returnNo}.`);
      setPrReason('');
      await loadData();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const filteredPurchases = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return purchases;
    return purchases.filter(
      (p) =>
        p.purchaseNo.toLowerCase().includes(q) ||
        p.supplierName.toLowerCase().includes(q) ||
        p.supplierInvoiceNo.toLowerCase().includes(q)
    );
  }, [purchases, searchQuery]);

  const filteredSales = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sales;
    return sales.filter(
      (s) =>
        s.invoiceNo.toLowerCase().includes(q) ||
        s.customerName.toLowerCase().includes(q) ||
        s.customerPhone.toLowerCase().includes(q)
    );
  }, [sales, searchQuery]);

  const purComputedTotal = purItems.reduce((acc, it) => acc + calculatePurchaseEntry(it).invoiceLinePaisas, 0);
  const pur236HPaisas = toPaisas(pur236HRupees);
  const purInvoiceTotal = purComputedTotal + pur236HPaisas;

  return (
    <div className="space-y-4">
      {(msg || err) && (
        <div
          className={`px-4 py-2.5 rounded border text-xs font-medium ${
            err ? 'bg-red-50 border-red-200 text-red-700' : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {err || msg}
        </div>
      )}

      {/* Sub-Navigation Tabs */}
      {mode === 'purchases' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-1.5 flex flex-wrap gap-1">
          <button
            type="button"
            onClick={() => setPurchaseTab('LIST')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded cursor-pointer ${
              purchaseTab === 'LIST' ? 'bg-[#172B4D] text-white' : 'text-[#64748B] hover:text-[#172B4D] hover:bg-[#F3F5F9]'
            }`}
          >
            Purchase Bills
          </button>
          <button
            type="button"
            onClick={() => setPurchaseTab('RETURNS')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded cursor-pointer ${
              purchaseTab === 'RETURNS' ? 'bg-[#172B4D] text-white' : 'text-[#64748B] hover:text-[#172B4D] hover:bg-[#F3F5F9]'
            }`}
          >
            Purchase Returns
          </button>
        </div>
      )}

      {mode === 'sales-history' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-1.5 flex flex-wrap gap-1">
          {([
            { id: 'HISTORY', label: 'All Sales Bills' },
            { id: 'DETAILS', label: 'Invoice Details' },
            { id: 'RETURNS', label: 'Sales Returns (Refunds)' },
          ] as const).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSalesTab(t.id)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded cursor-pointer ${
                salesTab === t.id ? 'bg-[#172B4D] text-white' : 'text-[#64748B] hover:text-[#172B4D] hover:bg-[#F3F5F9]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {/* PURCHASE HISTORY */}
      {mode === 'purchases' && purchaseTab === 'LIST' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#172B4D]">Purchases &amp; Stock Receiving</h2>
              <p className="text-xs text-[#64748B]">Receive boxes/strips from suppliers and create new expiry batches (Ctrl+N)</p>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  ref={searchRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search bill # or supplier (Ctrl+F)..."
                  className="pl-8 pr-3 py-1.5 text-xs border border-[#E2E8F0] rounded w-56"
                />
              </div>
              <button
                type="button"
                onClick={startNewPurchaseDraft}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#3978D5] hover:bg-[#2D63B5] rounded cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                New Purchase (Ctrl+N)
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="text-left font-semibold px-4 py-2.5">Bill #</th>
                  <th className="text-left font-semibold px-3 py-2.5">Supplier</th>
                  <th className="text-left font-semibold px-3 py-2.5">Supplier Invoice</th>
                  <th className="text-left font-semibold px-3 py-2.5">Date</th>
                  <th className="text-right font-semibold px-3 py-2.5">236H</th>
                  <th className="text-right font-semibold px-3 py-2.5">Total</th>
                  <th className="text-right font-semibold px-3 py-2.5">Paid</th>
                  <th className="text-right font-semibold px-3 py-2.5">Supplier Due</th>
                  <th className="text-right font-semibold px-4 py-2.5">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredPurchases.map((p) => (
                  <tr key={p.id} className="hover:bg-[#F3F5F9]/60">
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#172B4D]">{p.purchaseNo}</td>
                    <td className="px-3 py-2.5 text-[#172B4D]">{p.supplierName}</td>
                    <td className="px-3 py-2.5 font-mono text-[#64748B]">{p.supplierInvoiceNo || '-'}</td>
                    <td className="px-3 py-2.5 font-mono text-[#64748B]">{p.purchaseDate}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#64748B]">{formatPkr(p.taxPaisas || 0)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold">{formatPkr(p.totalPaisas)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#16A34A]">{formatPkr(p.paidPaisas)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#D97706]">
                      {formatPkr(p.outstandingPaisas)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button type="button" onClick={() => setViewPurchase(p)} className="px-2.5 py-1 text-[11px] font-semibold text-[#0F766E] border border-[#99F6E4] rounded hover:bg-[#F0FDFA] cursor-pointer">
                          <Eye className="w-3 h-3 inline mr-1" />View
                        </button>
                        <button type="button" onClick={() => openEditPurchase(p)} className="px-2.5 py-1 text-[11px] font-semibold text-[#3978D5] border border-[#BFDBFE] rounded hover:bg-[#EFF6FF] cursor-pointer">
                          Edit Prices
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* PURCHASE RETURNS */}
      {mode === 'purchases' && purchaseTab === 'RETURNS' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form onSubmit={handleProcessPurchaseReturn} className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3 h-fit">
            <h2 className="text-sm font-bold text-[#172B4D]">Return Stock to Supplier</h2>
            <div>
              <label className="block text-xs font-medium text-[#172B4D] mb-1">Supplier</label>
              <select
                value={prSupplierId}
                onChange={(e) => { const id = e.target.value; setPrSupplierId(id); const first = batches.find((b) => b.qtyBase > 0 && String(b.supplierId) === id); if (first) { setPrBatchId(String(first.id)); const med = medicines.find((m) => m.id === first.medicineId); if (med) setPrUnit(getEnabledUnits(med).slice(-1)[0]); } else setPrBatchId(''); }}
                className="w-full px-2.5 py-2 text-xs border border-[#E2E8F0] rounded bg-white"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172B4D] mb-1">Batch to Return</label>
              <select
                value={prBatchId}
                onChange={(e) => { const batchId = e.target.value; setPrBatchId(batchId); const batch = batches.find((b) => String(b.id) === batchId); const med = medicines.find((m) => m.id === batch?.medicineId); if (med) setPrUnit(getEnabledUnits(med).slice(-1)[0]); }}
                className="w-full px-2.5 py-2 text-xs border border-[#E2E8F0] rounded bg-white"
              >
                {availableReturnBatches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.medicineName} · {b.batchNumber} (Exp {b.expiryDate} · {b.qtyBase} tabs)
                    </option>
                  ))}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-medium text-[#172B4D] mb-1">Unit</label>
                <select
                  value={prUnit}
                  onChange={(e) => setPrUnit(e.target.value as SellingUnit)}
                  className="w-full px-2 py-2 text-xs border border-[#E2E8F0] rounded bg-white"
                >
                  {(() => { const batch = batches.find((b) => String(b.id) === prBatchId); const med = medicines.find((m) => m.id === batch?.medicineId); return med ? getEnabledUnits(med).map((u) => <option key={u} value={u}>{getUnitLabel(med, u)}</option>) : null; })()}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172B4D] mb-1">Qty</label>
                <input
                  type="number"
                  min={1}
                  value={prQty}
                  onChange={(e) => setPrQty(e.target.value)}
                  className="w-full px-2 py-2 text-xs font-mono border border-[#E2E8F0] rounded"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172B4D] mb-1">Estimated Refund (Rs.)</label>
                <input type="text" readOnly value={(purchaseReturnRefundPaisas / 100).toFixed(2)} className="w-full px-2 py-2 text-xs font-mono bg-[#F8FAFC] border border-[#E2E8F0] rounded" />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172B4D] mb-1">Reason</label>
              <input
                value={prReason}
                onChange={(e) => setPrReason(e.target.value)}
                placeholder="Near-expiry or damaged supplier stock"
                className="w-full px-2.5 py-2 text-xs border border-[#E2E8F0] rounded"
                required
              />
            </div>
            <button
              type="submit"
              className="w-full py-2 px-4 text-xs font-semibold text-white bg-[#3978D5] hover:bg-[#2D63B5] rounded cursor-pointer"
            >
              Save Purchase Return
            </button>
          </form>

          <div className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E2E8F0]">
              <h3 className="text-sm font-bold text-[#172B4D]">Purchase Return History</h3>
            </div>
            <table className="w-full text-xs">
              <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="text-left px-3 py-2">Return #</th>
                  <th className="text-left px-3 py-2">Supplier</th>
                  <th className="text-left px-3 py-2">Date</th>
                  <th className="text-right px-3 py-2">Total</th>
                  <th className="text-right px-3 py-2">Cash Refund</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {purchaseReturns.map((pr) => (
                  <tr key={pr.id}>
                    <td className="px-3 py-2 font-mono font-semibold">{pr.returnNo}</td>
                    <td className="px-3 py-2">{pr.supplierName}</td>
                    <td className="px-3 py-2 font-mono text-[#64748B]">{pr.returnDate}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{formatPkr(pr.totalPaisas)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[#16A34A]">
                      {formatPkr(pr.refundReceivedPaisas)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SALES HISTORY */}
      {mode === 'sales-history' && salesTab === 'HISTORY' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#172B4D]">Sales History</h2>
              <p className="text-xs text-[#64748B]">Inspect invoices, reprint thermal receipts, or process patient returns</p>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                ref={searchRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search invoice # or customer (Ctrl+F)..."
                className="pl-8 pr-3 py-1.5 text-xs border border-[#E2E8F0] rounded w-60"
              />
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="text-left font-semibold px-4 py-2.5">Invoice #</th>
                  <th className="text-left font-semibold px-3 py-2.5">Customer</th>
                  <th className="text-left font-semibold px-3 py-2.5">Date</th>
                  <th className="text-right font-semibold px-3 py-2.5">Total</th>
                  <th className="text-right font-semibold px-3 py-2.5">Paid</th>
                  <th className="text-right font-semibold px-3 py-2.5">Customer Due</th>
                  <th className="text-left font-semibold px-3 py-2.5">Status</th>
                  <th className="text-right font-semibold px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredSales.map((s) => (
                  <tr
                    key={s.id}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        onSelectSale(s.id);
                        setSalesTab('DETAILS');
                      }
                    }}
                    className="hover:bg-[#F3F5F9]/60"
                  >
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#3978D5]">{s.invoiceNo}</td>
                    <td className="px-3 py-2.5 text-[#172B4D]">{s.customerName}</td>
                    <td className="px-3 py-2.5 font-mono text-[#64748B]">{s.saleDate}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold">{formatPkr(s.grandTotalPaisas)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#16A34A]">{formatPkr(s.paidPaisas)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#D97706]">{formatPkr(s.creditPaisas)}</td>
                    <td className="px-3 py-2.5 font-medium">{s.status}</td>
                    <td className="px-4 py-2.5 text-right space-x-2">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSale(s.id);
                          setSalesTab('DETAILS');
                        }}
                        className="inline-flex items-center gap-1 text-[#3978D5] hover:underline cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Details
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const full = await apiFetch<Sale>(`/api/sales/${s.id}`);
                          setReceiptSale(full);
                        }}
                        className="inline-flex items-center gap-1 text-[#172B4D] hover:underline cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Reprint
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SALES DETAILS */}
      {mode === 'sales-history' && salesTab === 'DETAILS' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E2E8F0]">
            <div>
              <h2 className="text-base font-bold text-[#172B4D]">
                Invoice Details {saleDetail ? `· ${saleDetail.invoiceNo}` : ''}
              </h2>
              {saleDetail && (
                <p className="text-xs text-[#64748B]">
                  {saleDetail.customerName} · {saleDetail.saleDate} · Cashier: {saleDetail.cashierName} · Status: {saleDetail.status}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <select
                value={saleDetail?.id || ''}
                onChange={(e) => onSelectSale(Number(e.target.value))}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded bg-white"
              >
                {sales.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.invoiceNo} — {s.customerName}
                  </option>
                ))}
              </select>
              {saleDetail && (
                <>
                  <button
                    type="button"
                    onClick={() => setReceiptSale(saleDetail)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#3978D5] rounded cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Print Receipt
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRetSaleId(String(saleDetail.id));
                      setRetSaleData(saleDetail);
                      setSalesTab('RETURNS');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#E2E8F0] rounded text-[#172B4D] hover:bg-[#F3F5F9] cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Return Items
                  </button>
                </>
              )}
            </div>
          </div>

          {saleDetail && (
            <>
              <table className="w-full text-xs">
                <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="text-left font-semibold px-3 py-2">Medicine</th>
                    <th className="text-left font-semibold px-3 py-2">Unit</th>
                    <th className="text-right font-semibold px-3 py-2">Qty</th>
                    <th className="text-right font-semibold px-3 py-2">Tablets</th>
                    <th className="text-right font-semibold px-3 py-2">Returned Tabs</th>
                    <th className="text-right font-semibold px-3 py-2">Rate</th>
                    <th className="text-right font-semibold px-3 py-2">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {(saleDetail.items || []).map((it) => (
                    <tr key={it.id}>
                      <td className="px-3 py-2 font-semibold text-[#172B4D]">{it.medicineName}</td>
                      <td className="px-3 py-2">{it.unit}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{it.qty}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{it.qtyBase}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-[#D97706]">{it.returnedQtyBase}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{formatPkr(it.unitPricePaisas)}</td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">{formatPkr(it.lineTotalPaisas)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-3 border-t border-[#E2E8F0] text-xs">
                <div>
                  <div className="text-[#64748B]">Subtotal</div>
                  <div className="font-mono font-semibold text-[#172B4D]">{formatPkr(saleDetail.subtotalPaisas)}</div>
                </div>
                <div>
                  <div className="text-[#64748B]">Discount ({saleDetail.discountPercent}%)</div>
                  <div className="font-mono font-semibold text-[#D97706]">{formatPkr(saleDetail.discountPaisas)}</div>
                </div>
                <div>
                  <div className="text-[#64748B]">Grand Total</div>
                  <div className="font-mono font-bold text-[#172B4D]">{formatPkr(saleDetail.grandTotalPaisas)}</div>
                </div>
                <div>
                  <div className="text-[#64748B]">Paid / Customer Due</div>
                  <div className="font-mono font-semibold text-[#16A34A]">
                    {formatPkr(saleDetail.paidPaisas)} / {formatPkr(saleDetail.creditPaisas)}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* SALES RETURNS */}
      {mode === 'sales-history' && salesTab === 'RETURNS' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form onSubmit={handleProcessSaleReturn} className="lg:col-span-6 bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3">
            <h2 className="text-sm font-bold text-[#172B4D]">Process Sale Return</h2>
            <div>
              <label className="block text-xs font-medium text-[#172B4D] mb-1">Find Invoice / Customer</label>
              <input value={retInvoiceSearch} onChange={(e) => setRetInvoiceSearch(e.target.value)} placeholder="Search invoice number or customer name" className="w-full mb-2 px-2.5 py-2 text-xs border border-[#E2E8F0] rounded" />
              <label className="block text-xs font-medium text-[#172B4D] mb-1">Original Invoice</label>
              <select
                value={retSaleId}
                onChange={(e) => void handleLoadReturnInvoice(e.target.value)}
                className="w-full px-2.5 py-2 text-xs border border-[#E2E8F0] rounded bg-white"
              >
                {filteredReturnSales.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.invoiceNo} · {s.customerName} ({formatPkr(s.grandTotalPaisas)})
                  </option>
                ))}
              </select>
            </div>

            {retSaleData && (
              <div className="border border-[#E2E8F0] rounded overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="text-left px-3 py-2">Medicine</th>
                      <th className="text-right px-2 py-2">Sold Tabs</th>
                      <th className="text-right px-2 py-2">Returned</th>
                      <th className="text-right px-2 py-2">Return Qty (Tabs)</th>
                      <th className="text-right px-3 py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {(retSaleData.items || []).map((it) => {
                      const avail = it.qtyBase - it.returnedQtyBase;
                      return (
                        <tr key={it.id}>
                          <td className="px-3 py-2 font-medium">{it.medicineName}</td>
                          <td className="px-2 py-2 text-right font-mono">{it.qtyBase}</td>
                          <td className="px-2 py-2 text-right font-mono">{it.returnedQtyBase}</td>
                          <td className="px-3 py-2 text-right">
                            <input
                              type="number"
                              min={0}
                              max={avail}
                              value={retQtys[it.id] || '0'}
                              onChange={(e) => setRetQtys({ ...retQtys, [it.id]: e.target.value })}
                              className="w-20 text-right px-2 py-1 font-mono border border-[#E2E8F0] rounded"
                            />
                          </td>
                          <td className="px-3 py-2 text-right"><button type="button" disabled={avail <= 0} onClick={() => setRetQtys((current) => ({ ...current, [it.id]: String(avail) }))} className="text-[11px] font-semibold text-[#3978D5] disabled:text-[#94A3B8]">Return All</button></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#172B4D] mb-1">Refund Method</label>
                <select
                  value={retMethod}
                  onChange={(e) => setRetMethod(e.target.value as 'CASH' | 'BANK' | 'CUSTOMER_CREDIT')}
                  className="w-full px-2.5 py-2 text-xs border border-[#E2E8F0] rounded bg-white"
                >
                  <option value="CASH">Cash Refund</option>
                  <option value="BANK">Bank Refund</option>
                  <option value="CUSTOMER_CREDIT">Credit Customer Account</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172B4D] mb-1">Reason</label>
                <input
                  value={retReason}
                  onChange={(e) => setRetReason(e.target.value)}
                  placeholder="Customer return reason"
                  className="w-full px-2.5 py-2 text-xs border border-[#E2E8F0] rounded"
                  required
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <button type="button" onClick={() => setRetQtys(Object.fromEntries((retSaleData?.items || []).map((it) => [it.id, String(Math.max(0, it.qtyBase - it.returnedQtyBase))])))} className="px-3 py-2 text-xs font-semibold border border-[#BFDBFE] text-[#3978D5] rounded">Return All Available Items</button>
              <button type="submit" className="flex-1 py-2 px-4 text-xs font-semibold text-white bg-[#3978D5] hover:bg-[#2D63B5] rounded cursor-pointer">
              Confirm Partial Return
              </button>
            </div>
          </form>

          <div className="lg:col-span-6 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E2E8F0]">
              <h3 className="text-sm font-bold text-[#172B4D]">Sales Return History</h3>
            </div>
            <table className="w-full text-xs">
              <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="text-left px-3 py-2">Return #</th>
                  <th className="text-left px-3 py-2">Invoice</th>
                  <th className="text-left px-3 py-2">Customer</th>
                  <th className="text-right px-3 py-2">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {salesReturns.map((sr) => (
                  <tr key={sr.id}>
                    <td className="px-3 py-2 font-mono font-semibold text-[#172B4D]">{sr.returnNo}</td>
                    <td className="px-3 py-2 font-mono text-[#3978D5]">{sr.invoiceNo}</td>
                    <td className="px-3 py-2">{sr.customerName}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">{formatPkr(sr.totalPaisas)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* NEW PURCHASE MODAL */}
      {showNewPurchase && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#172B4D]/45 p-4">
          <form
            ref={purchaseFormRef}
            onSubmit={handleCreatePurchase}
            className="bg-white border border-[#E2E8F0] rounded-xl shadow-2xl w-full max-w-7xl max-h-[96vh] min-h-0 flex flex-col overflow-hidden"
          >
            <div className="px-5 py-3 border-b border-[#E2E8F0] flex items-center justify-between gap-3 bg-white rounded-t-xl shrink-0">
              <div><h3 className="text-sm font-bold text-[#172B4D]">New Purchase</h3><p className="text-[10px] text-[#64748B] mt-0.5">Quick medicine search · automatic retail discount · editable invoice lines</p></div>
              <button type="button" onClick={() => setShowNewPurchase(false)} className="text-xs text-[#64748B] cursor-pointer">
                Close (Esc)
              </button>
            </div>
            <div className="px-4 md:px-5 py-3 overflow-y-auto overscroll-contain min-h-0 flex-1 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3">
                <div>
                  <label className="block font-semibold mb-1">Supplier</label>
                  <select
                    autoFocus
                    value={purSupplierId}
                    onChange={(e) => setPurSupplierId(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded bg-white"
                  >
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Supplier Invoice #</label>
                  <input
                    value={purSuppInv}
                    onChange={(e) => setPurSuppInv(e.target.value)}
                    className="w-full px-2.5 py-1.5 font-mono border border-[#E2E8F0] rounded"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Purchase Date</label>
                  <input
                    type="date"
                    value={purDate}
                    onChange={(e) => setPurDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 font-mono border border-[#E2E8F0] rounded"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Payment Method</label>
                  <select
                    value={purPayMethod}
                    onChange={(e) => setPurPayMethod(e.target.value as 'CASH' | 'BANK' | 'CREDIT')}
                    className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded bg-white"
                  >
                    <option value="CASH">Cash</option>
                    <option value="BANK">Bank Transfer</option>
                    <option value="CREDIT">Credit (Supplier Due)</option>
                  </select>
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-2">
                  <div>
                    <span className="font-semibold text-[#172B4D]">Medicine Batch Items <span className="text-[10px] font-normal text-[#64748B]">({purItems.length} lines)</span></span>
                    <p className="text-[10px] text-[#64748B]">Retail price loads from Add Medicines for the selected unit. The default 14.5% discount is applied first; extra discount is applied afterwards. Bonus quantity adds stock without increasing the supplier bill.</p>
                  </div>
                  <button
                    type="button"
                    onClick={addPurchaseLine}
                    className="text-[#3978D5] font-semibold cursor-pointer"
                  >
                    + Add Line (Ctrl+Enter)
                  </button>
                </div>
                {purItems.map((it, idx) => {
                  const med = medicines.find((m) => String(m.id) === it.medicineId) || medicines[0];
                  const totals = calculatePurchaseEntry(it);
                  const manualDefault = (() => {
                    const first = Math.min(100, Math.max(0, Number(it.discountPercent) || 0));
                    const extra = Math.min(100, Math.max(0, Number(it.extraDiscountPercent) || 0));
                    return (Number(it.tpRupees || 0) * (1 - first / 100) * (1 - extra / 100)).toFixed(2);
                  })();
                  return (
                    <div key={idx} className="bg-white p-3 md:p-3.5 rounded-lg border border-[#D8E0EA] shadow-sm space-y-3">
                      <div className="grid grid-cols-2 sm:grid-cols-6 xl:grid-cols-12 gap-2 items-end">
                        <label className="col-span-2 sm:col-span-3 xl:col-span-4 block">
                          <span className="block text-[10px] font-semibold text-[#64748B] mb-1">Medicine</span>
                          <div className="relative">
                            <input
                              value={purchaseMedicineSearch[idx] ?? med?.name ?? ''}
                              placeholder="Type 2+ letters to search..."
                              autoComplete="off"
                              onFocus={(e) => {
                                setPurchaseSearchOpen(idx);
                                setPurchaseSearchActiveIndex(0);
                                // Select the displayed medicine name so typing starts a fresh search
                                // without clearing the selected medicine from the row.
                                e.currentTarget.select();
                              }}
                              onChange={(e) => {
                                setPurchaseMedicineSearch((current) => ({ ...current, [idx]: e.target.value }));
                                setPurchaseSearchOpen(idx);
                                setPurchaseSearchActiveIndex(0);
                              }}
                              onBlur={() => {
                                setPurchaseSearchOpen((current) => current === idx ? null : current);
                                setPurchaseMedicineSearch((current) => {
                                    const next = { ...current };
                                    delete next[idx];
                                    return next;
                                  });
                              }}
                              onKeyDown={(e) => {
                                const q = (purchaseMedicineSearch[idx] || '').trim().toLowerCase();
                                const matches = q.length >= 2 ? medicines.filter((m) =>
                                  [m.name, m.genericName, m.brand, m.barcode].some((value) => (value || '').toLowerCase().includes(q))
                                ).slice(0, 8) : [];
                                if (e.key === 'ArrowDown' && matches.length) {
                                  e.preventDefault();
                                  setPurchaseSearchActiveIndex((current) => Math.min(current + 1, matches.length - 1));
                                } else if (e.key === 'ArrowUp' && matches.length) {
                                  e.preventDefault();
                                  setPurchaseSearchActiveIndex((current) => Math.max(0, current - 1));
                                } else if (e.key === 'Enter' && matches.length) {
                                  e.preventDefault();
                                  const selected = matches[purchaseSearchActiveIndex] || matches[0];
                                  selectPurchaseMedicine(idx, selected, it);
                                  setPurchaseMedicineSearch((current) => {
                                    const next = { ...current };
                                    delete next[idx];
                                    return next;
                                  });
                                  setPurchaseSearchOpen(null);
                                } else if (e.key === 'Escape') {
                                  setPurchaseSearchOpen(null);
                                  setPurchaseMedicineSearch((current) => {
                                    const next = { ...current };
                                    delete next[idx];
                                    return next;
                                  });
                                }
                              }}
                              className="w-full px-2 py-1.5 border border-[#E2E8F0] rounded bg-white"
                            />
                            {purchaseSearchOpen === idx && (purchaseMedicineSearch[idx] || '').trim().length >= 2 && (
                              <div className="absolute z-50 left-0 right-0 top-full mt-1 max-h-56 overflow-y-auto rounded-md border border-[#CBD5E1] bg-white shadow-xl">
                                {medicines.filter((m) =>
                                  [m.name, m.genericName, m.brand, m.barcode].some((value) => (value || '').toLowerCase().includes((purchaseMedicineSearch[idx] || '').trim().toLowerCase()))
                                ).slice(0, 8).map((match, matchIndex) => (
                                  <button
                                    key={match.id}
                                    type="button"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => {
                                      selectPurchaseMedicine(idx, match, it);
                                      setPurchaseMedicineSearch((current) => {
                                    const next = { ...current };
                                    delete next[idx];
                                    return next;
                                  });
                                      setPurchaseSearchOpen(null);
                                    }}
                                    className={`w-full text-left px-3 py-2 border-b border-[#F1F5F9] last:border-0 hover:bg-[#EFF6FF] ${matchIndex === purchaseSearchActiveIndex ? 'bg-[#EFF6FF]' : 'bg-white'}`}
                                  >
                                    <span className="block font-semibold text-[#172B4D]">{match.name}</span>
                                    <span className="block text-[10px] text-[#64748B]">{[match.genericName, match.brand, match.barcode].filter(Boolean).join(' · ') || 'Medicine'}</span>
                                  </button>
                                ))}
                                {medicines.filter((m) =>
                                  [m.name, m.genericName, m.brand, m.barcode].some((value) => (value || '').toLowerCase().includes((purchaseMedicineSearch[idx] || '').trim().toLowerCase()))
                                ).length === 0 && <div className="px-3 py-3 text-[11px] text-[#64748B]">No matching medicine found.</div>}
                              </div>
                            )}
                          </div>
                        </label>
                        <label className="col-span-1 sm:col-span-1 xl:col-span-2 block">
                          <span className="block text-[10px] font-semibold text-[#64748B] mb-1">Batch #</span>
                          <input value={it.batchNumber} onChange={(e) => updatePurchaseItem(idx, { batchNumber: e.target.value })} className="w-full px-2 py-1.5 font-mono border border-[#E2E8F0] rounded bg-white" required />
                        </label>
                        <label className="col-span-1 sm:col-span-2 xl:col-span-2 block">
                          <span className="block text-[10px] font-semibold text-[#64748B] mb-1">Expiry</span>
                          <input type="date" value={it.expiryDate} onChange={(e) => updatePurchaseItem(idx, { expiryDate: e.target.value })} className="w-full px-2 py-1.5 font-mono border border-[#E2E8F0] rounded bg-white" required />
                        </label>
                        <label className="col-span-1 sm:col-span-2 xl:col-span-2 block">
                          <span className="block text-[10px] font-semibold text-[#64748B] mb-1">Purchase unit</span>
                          <select
                            value={it.unit}
                            onChange={(e) => {
                              const unit = e.target.value as SellingUnit;
                              if (med) {
                                const defaults = createPurchaseEntryItem(med, unit);
                                const factor = unit === 'BOX' ? med.boxToStrip * med.stripToTablet : unit === 'STRIP' ? med.stripToTablet : 1;
                                const lastCost = it.lastPurchase ? (Math.round(it.lastPurchase.netPaidCostPerBaseX100 * factor / 100) / 100).toFixed(2) : defaults.manualCostRupees;
                                updatePurchaseItem(idx, {
                                  unit,
                                  tpRupees: defaults.tpRupees,
                                  manualCostRupees: lastCost,
                                });
                              }
                            }}
                            className="w-full px-2 py-1.5 border border-[#E2E8F0] rounded bg-white"
                          >
                            {(med ? getEnabledUnits(med) : ['TABLET' as SellingUnit]).map((u) => <option key={u} value={u}>{med ? getUnitLabel(med, u) : u}</option>)}
                          </select>
                        </label>
                        <label className="col-span-1 sm:col-span-2 xl:col-span-2 block">
                          <span className="block text-[10px] font-semibold text-[#64748B] mb-1">Paid qty</span>
                          <input type="number" min={1} step={1} value={it.qty} onChange={(e) => updatePurchaseItem(idx, { qty: e.target.value })} className="w-full px-2 py-1.5 font-mono border border-[#E2E8F0] rounded bg-white" required />
                        </label>
                      </div>
                      {it.lastPurchase && (
                        <div className="rounded-md border border-blue-100 bg-blue-50/70 px-3 py-2 text-[10px] text-[#334155] flex flex-wrap items-center gap-x-4 gap-y-1">
                          <strong className="text-[#1D4ED8]">Last net paid price: {formatPkr(Math.round(it.lastPurchase.netPaidCostPerBaseX100 * (it.unit === 'BOX' ? (med?.boxToStrip || 1) * (med?.stripToTablet || 1) : it.unit === 'STRIP' ? (med?.stripToTablet || 1) : 1) / 100))} / {med ? getUnitLabel(med, it.unit) : it.unit}</strong>
                          <span>Effective stock cost after previous bonus: {formatPkr(Math.round(it.lastPurchase.effectiveStockCostPerBaseX100 * (it.unit === 'BOX' ? (med?.boxToStrip || 1) * (med?.stripToTablet || 1) : it.unit === 'STRIP' ? (med?.stripToTablet || 1) : 1) / 100))} / {med ? getUnitLabel(med, it.unit) : it.unit}</span>
                          <span>Previous date: {it.lastPurchase.purchaseDate}</span>
                          <span>Supplier: {it.lastPurchase.supplierName}</span>
                          <span className="text-[#64748B]">Loaded as an editable manual net rate; switch to Auto to use current retail/TP discounts.</span>
                        </div>
                      )}
                      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2 items-end">
                        <label className="block min-w-0">
                          <span className="block text-[10px] font-semibold text-[#64748B] mb-1">{it.pricingMode === 'AUTO' ? 'Retail / unit (Rs.)' : 'Manual net rate (Rs.)'}</span>
                          <input type="number" min={0} step="0.01" value={it.pricingMode === 'AUTO' ? it.tpRupees : it.manualCostRupees} onChange={(e) => updatePurchaseItem(idx, it.pricingMode === 'AUTO' ? { tpRupees: e.target.value } : { manualCostRupees: e.target.value })} className="w-full px-2 py-1.5 font-mono border border-[#E2E8F0] rounded bg-white" required />
                        </label>
                        <label className="block min-w-0">
                          <span className="block text-[10px] font-semibold text-[#64748B] mb-1">Retail discount %</span>
                          <input type="number" min={0} max={100} step="0.01" disabled={it.pricingMode === 'MANUAL'} value={it.discountPercent} onChange={(e) => updatePurchaseItem(idx, { discountPercent: e.target.value })} className="w-full px-2 py-1.5 font-mono border border-[#E2E8F0] rounded bg-white disabled:bg-slate-100" />
                        </label>
                        <label className="block min-w-0">
                          <span className="block text-[10px] font-semibold text-[#64748B] mb-1">Extra disc. %</span>
                          <input type="number" min={0} max={100} step="0.01" disabled={it.pricingMode === 'MANUAL'} value={it.extraDiscountPercent} onChange={(e) => updatePurchaseItem(idx, { extraDiscountPercent: e.target.value })} className="w-full px-2 py-1.5 font-mono border border-[#E2E8F0] rounded bg-white disabled:bg-slate-100" />
                        </label>
                        <label className="block min-w-0">
                          <span className="block text-[10px] font-semibold text-[#64748B] mb-1">Bonus qty</span>
                          <input type="number" min={0} step={1} value={it.bonusQty} onChange={(e) => updatePurchaseItem(idx, { bonusQty: e.target.value })} className="w-full px-2 py-1.5 font-mono border border-[#E2E8F0] rounded bg-white" />
                        </label>
                        <label className="block min-w-0">
                          <span className="block text-[10px] font-semibold text-[#64748B] mb-1">GST (Rs.)</span>
                          <input type="number" min={0} step="0.01" value={it.gstRupees} onChange={(e) => updatePurchaseItem(idx, { gstRupees: e.target.value })} className="w-full px-2 py-1.5 font-mono border border-[#E2E8F0] rounded bg-white" />
                        </label>
                        <label className="block min-w-0">
                          <span className="block text-[10px] font-semibold text-[#64748B] mb-1">ADD.GST (Rs.)</span>
                          <input type="number" min={0} step="0.01" value={it.addGstRupees} onChange={(e) => updatePurchaseItem(idx, { addGstRupees: e.target.value })} className="w-full px-2 py-1.5 font-mono border border-[#E2E8F0] rounded bg-white" />
                        </label>
                        <label className="block min-w-0">
                          <span className="block text-[10px] font-semibold text-[#64748B] mb-1">Price calculation</span>
                          <select
                            value={it.pricingMode}
                            onChange={(e) => updatePurchaseItem(idx, e.target.value === 'MANUAL' ? { pricingMode: 'MANUAL', manualCostRupees: manualDefault } : { pricingMode: 'AUTO' })}
                            className="w-full px-2 py-1.5 border border-[#E2E8F0] rounded bg-white"
                          >
                            <option value="AUTO">Auto from retail</option>
                            <option value="MANUAL">Enter manually</option>
                          </select>
                        </label>
                        <div className="flex items-end justify-end">
                          <button type="button" title="Remove item" disabled={purItems.length <= 1} onClick={() => setPurItems((current) => current.filter((_, i) => i !== idx))} className="px-2 py-1.5 text-red-600 border border-red-200 rounded disabled:opacity-30">×</button>
                        </div>
                      </div>
                      <div className="flex flex-wrap justify-between gap-x-4 gap-y-1.5 text-[10px] text-[#475569] border-t border-[#D8E0EA] pt-2">
                        <span>Discount: <strong>{formatPkr(totals.discountPaisas)}</strong></span>
                        <span>GST: <strong>{formatPkr(totals.gstPaisas)}</strong></span>
                        <span>ADD.GST: <strong>{formatPkr(totals.addGstPaisas)}</strong></span>
                        <span>Invoice line: <strong>{formatPkr(totals.invoiceLinePaisas)}</strong></span>
                        <span>Stock received: <strong>{totals.receivedQty}</strong> {med ? getUnitLabel(med, it.unit) : it.unit}</span>
                        <span>Effective stock cost/unit: <strong>{formatPkr(totals.effectiveUnitCostPaisas)}</strong></span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-end justify-between gap-3 pt-3 border-t border-[#E2E8F0] bg-[#F8FAFC] rounded-lg p-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <label className="font-semibold">Section 236H (PKR):</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={pur236HRupees}
                      onChange={(e) => setPur236HRupees(e.target.value)}
                      className="w-32 px-2.5 py-1.5 font-mono border border-[#E2E8F0] rounded"
                    />
                  </div>
                  <div className="text-[10px] text-[#64748B]">Enter the 236H amount shown on the supplier invoice. It is tracked separately from medicine stock cost.</div>
                  <div className="text-[10px] text-[#64748B]">GST and ADD.GST are entered per item and added to this bill total.</div>
                  <div className="font-mono text-sm font-bold text-[#172B4D]">
                    Bill Total: {formatPkr(purInvoiceTotal)}
                  </div>
                </div>
                {purPayMethod !== 'CREDIT' && (
                  <div className="flex items-center gap-2">
                    <label className="font-semibold">Paid Now (PKR):</label>
                    <input
                      type="number"
                      value={purPaidRupees}
                      onChange={(e) => setPurPaidRupees(e.target.value)}
                      placeholder={(purInvoiceTotal / 100).toFixed(2)}
                      className="w-32 px-2.5 py-1.5 font-mono border border-[#E2E8F0] rounded"
                    />
                  </div>
                )}
              </div>
            </div>
            <div className="px-4 md:px-5 py-3 border-t border-[#E2E8F0] flex flex-wrap justify-between items-center gap-2 bg-white rounded-b-xl shrink-0">
              <span className="text-[10px] text-[#64748B]">Enter selects a medicine · Ctrl+S saves purchase</span>
              <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowNewPurchase(false)}
                className="px-3.5 py-1.5 text-xs border border-[#E2E8F0] rounded text-[#64748B] cursor-pointer"
              >
                Cancel (Esc)
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-semibold text-white bg-[#3978D5] rounded hover:bg-[#2D63B5] cursor-pointer"
              >
                Save Purchase (Ctrl+S)
              </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {viewPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B4D]/45 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) setViewPurchase(null); }}>
          <section className="bg-white border border-[#E2E8F0] rounded-lg shadow-xl w-full max-w-5xl max-h-[90vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#172B4D]">Purchase Bill Details</h3>
                <p className="text-[11px] text-[#64748B] mt-0.5">{viewPurchase.purchaseNo} · {viewPurchase.supplierName} · {viewPurchase.purchaseDate}</p>
              </div>
              <button type="button" onClick={() => setViewPurchase(null)} className="px-3 py-1.5 text-xs border border-[#E2E8F0] rounded text-[#64748B] hover:bg-[#F8FAFC] cursor-pointer">Close</button>
            </div>
            <div className="p-5 overflow-auto space-y-4 text-xs">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="rounded border border-[#E2E8F0] p-3"><div className="text-[#64748B]">Supplier Invoice</div><div className="font-semibold text-[#172B4D] mt-1">{viewPurchase.supplierInvoiceNo || '-'}</div></div>
                <div className="rounded border border-[#E2E8F0] p-3"><div className="text-[#64748B]">Bill Date</div><div className="font-semibold text-[#172B4D] mt-1">{viewPurchase.purchaseDate}</div></div>
                <div className="rounded border border-[#E2E8F0] p-3"><div className="text-[#64748B]">Created By</div><div className="font-semibold text-[#172B4D] mt-1">{viewPurchase.createdBy || '-'}</div></div>
                <div className="rounded border border-[#E2E8F0] p-3"><div className="text-[#64748B]">Payment Method</div><div className="font-semibold text-[#172B4D] mt-1">{viewPurchase.paymentMethod}</div></div>
              </div>
              <div className="overflow-x-auto border border-[#E2E8F0] rounded">
                <table className="w-full text-xs">
                  <thead className="bg-[#F3F5F9] text-[#64748B]">
                    <tr>
                      <th className="text-left px-3 py-2.5">Medicine</th>
                      <th className="text-left px-3 py-2.5">Batch</th>
                      <th className="text-left px-3 py-2.5">Expiry</th>
                      <th className="text-right px-3 py-2.5">Paid Qty</th>
                      <th className="text-right px-3 py-2.5">Bonus</th>
                      <th className="text-left px-3 py-2.5">Unit</th>
                      <th className="text-right px-3 py-2.5">Rate</th>
                      <th className="text-right px-3 py-2.5">Discount</th>
                      <th className="text-right px-3 py-2.5">GST</th>
                      <th className="text-right px-3 py-2.5">ADD.GST</th>
                      <th className="text-right px-3 py-2.5">Line Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {(viewPurchase.items || []).map((item) => (
                      <tr key={item.id}>
                        <td className="px-3 py-2.5 font-semibold text-[#172B4D]">{item.medicineName}</td>
                        <td className="px-3 py-2.5 font-mono">{item.batchNumber || '-'}</td>
                        <td className="px-3 py-2.5 font-mono">{item.expiryDate || '-'}</td>
                        <td className="px-3 py-2.5 text-right font-mono">{item.qty}</td>
                        <td className="px-3 py-2.5 text-right font-mono text-emerald-700">{item.bonusQty || 0}</td>
                        <td className="px-3 py-2.5">{item.unit}</td>
                        <td className="px-3 py-2.5 text-right font-mono">{formatPkr(item.unitCostPaisas)}</td>
                        <td className="px-3 py-2.5 text-right font-mono">{formatPkr(item.discountPaisas)}</td>
                        <td className="px-3 py-2.5 text-right font-mono">{formatPkr(item.gstPaisas || 0)}</td>
                        <td className="px-3 py-2.5 text-right font-mono">{formatPkr(item.addGstPaisas || 0)}</td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold">{formatPkr(item.lineTotalPaisas)}</td>
                      </tr>
                    ))}
                    {(!viewPurchase.items || viewPurchase.items.length === 0) && <tr><td colSpan={11} className="px-3 py-6 text-center text-[#64748B]">No item details are available for this bill.</td></tr>}
                  </tbody>
                </table>
              </div>
              <div className="ml-auto w-full max-w-xs space-y-2 border-t border-[#E2E8F0] pt-3">
                <div className="flex justify-between"><span className="text-[#64748B]">Subtotal</span><strong>{formatPkr(viewPurchase.subtotalPaisas)}</strong></div>
                <div className="flex justify-between"><span className="text-[#64748B]">Discount</span><strong>{formatPkr(viewPurchase.discountPaisas)}</strong></div>
                <div className="flex justify-between"><span className="text-[#64748B]">GST</span><strong>{formatPkr(viewPurchase.gstPaisas || 0)}</strong></div>
                <div className="flex justify-between"><span className="text-[#64748B]">ADD.GST</span><strong>{formatPkr(viewPurchase.addGstPaisas || 0)}</strong></div>
                <div className="flex justify-between"><span className="text-[#64748B]">Section 236H</span><strong>{formatPkr(viewPurchase.advanceTax236HPaisas || 0)}</strong></div>
                <div className="flex justify-between text-sm border-t border-[#E2E8F0] pt-2"><span className="font-bold text-[#172B4D]">Grand Total</span><strong>{formatPkr(viewPurchase.totalPaisas)}</strong></div>
                <div className="flex justify-between"><span className="text-[#64748B]">Paid</span><strong className="text-emerald-700">{formatPkr(viewPurchase.paidPaisas)}</strong></div>
                <div className="flex justify-between"><span className="text-[#64748B]">Supplier Due</span><strong className="text-amber-700">{formatPkr(viewPurchase.outstandingPaisas)}</strong></div>
              </div>
              {viewPurchase.notes && <div className="rounded bg-[#F8FAFC] p-3 text-[#64748B]"><strong>Notes:</strong> {viewPurchase.notes}</div>}
            </div>
          </section>
        </div>
      )}

      {editPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B4D]/45 p-4">
          <form onSubmit={handleSavePurchasePrices} className="bg-white border border-[#E2E8F0] rounded-lg shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-[#172B4D]">Edit Purchase Prices</h3>
                <p className="text-[11px] text-[#64748B] mt-0.5">{editPurchase.purchaseNo} · {editPurchase.supplierName} · {editPurchase.purchaseDate}</p>
              </div>
              <button type="button" onClick={() => setEditPurchase(null)} className="text-xs text-[#64748B] cursor-pointer">Close</button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3 text-xs">
              <p className="text-[#64748B]">Change the purchase rate for items on this bill only. Quantity and stock are not changed.</p>
              <div className="grid grid-cols-12 gap-2 font-semibold text-[#64748B] px-2">
                <span className="col-span-5">Medicine / Batch</span>
                <span className="col-span-2">Qty</span>
                <span className="col-span-2">Unit</span>
                <span className="col-span-3">New Rate (Rs.)</span>
              </div>
              {(editPurchase.items || []).map((item) => (
                <div key={item.id} className="grid grid-cols-12 gap-2 items-center bg-[#F3F5F9] p-2 rounded border border-[#E2E8F0]">
                  <div className="col-span-5 min-w-0">
                    <div className="font-semibold text-[#172B4D] truncate">{item.medicineName}</div>
                    <div className="text-[10px] text-[#64748B]">Batch: {item.batchNumber}</div>
                  </div>
                  <span className="col-span-2 font-mono">{item.qty}</span>
                  <span className="col-span-2">{item.unit}</span>
                  <input type="number" min="0" step="0.01" required value={editPurchaseCosts[item.id] ?? ''}
                    onChange={(e) => setEditPurchaseCosts((current) => ({ ...current, [item.id]: e.target.value }))}
                    className="col-span-3 min-w-0 px-2 py-1.5 font-mono border border-[#E2E8F0] rounded bg-white" />
                </div>
              ))}
              <p className="text-[11px] text-[#B45309]">Safety: shared batches are supported. Each purchase bill keeps its own item cost, and the batch average cost is recalculated. Editing is blocked if the batch already has sales, returns, or stock adjustments.</p>
            </div>
            <div className="px-5 py-3 border-t border-[#E2E8F0] flex justify-end gap-2">
              <button type="button" onClick={() => setEditPurchase(null)} className="px-3.5 py-1.5 text-xs border border-[#E2E8F0] rounded text-[#64748B] cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-1.5 text-xs font-semibold text-white bg-[#3978D5] rounded hover:bg-[#2D63B5] cursor-pointer">Save Price Changes</button>
            </div>
          </form>
        </div>
      )}

      {receiptSale && <ReceiptModal sale={receiptSale} settings={settings} previousBalancePaisas={0} onClose={() => setReceiptSale(null)} />}
    </div>
  );
}
