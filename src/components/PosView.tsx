import { useEffect, useMemo, useRef, useState } from 'react';
import { PauseCircle, PlayCircle, Printer, Search, Trash2, UserCheck, CreditCard } from 'lucide-react';
import {
  apiFetch,
  formatBusinessDateTime,
  formatPkr,
  formatMedicineStock,
  formatThreeUnitStock,
  getUnitFactor,
  getUnitPricePaisas,
  getLargestUnitFactor,
  getUnitLabel,
  getEnabledUnits,
  toPaisas,
} from '../lib/api';
import type { AppSettings, Customer, HeldSale, Medicine, PaymentMethod, Sale, SellingUnit } from '../types';
import { ReceiptModal } from './ReceiptModal';

interface CartLine {
  uid: string;
  medicine: Medicine;
  unit: SellingUnit;
  qty: number;
  lineDiscountPaisas: number;
  unitPriceOverridePaisas?: number;
}

interface PosViewProps {
  settings: AppSettings;
  onSaleCompleted: () => void;
}


interface PosMedicineEntryRowProps {
  inputRef: (element: HTMLInputElement | null) => void;
  selectedUnit: SellingUnit;
  onUnitChange: (unit: SellingUnit) => void;
  onSelected: (medicine: Medicine) => void;
  onAdd: (medicine: Medicine, unit: SellingUnit, qty: number) => boolean;
}

function PosMedicineEntryRow({ inputRef, selectedUnit, onUnitChange, onSelected, onAdd }: PosMedicineEntryRowProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Medicine[]>([]);
  const [picked, setPicked] = useState<Medicine | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [qty, setQty] = useState('1');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const q = query.trim();
    if (picked || q.length < 2) {
      setResults([]);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const found = await apiFetch<Medicine[]>(`/api/medicines?status=ACTIVE&limit=12&q=${encodeURIComponent(q)}`, { signal: controller.signal });
        if (!controller.signal.aborted) {
          setResults(found);
          setActiveIndex(0);
        }
      } catch {
        if (!controller.signal.aborted) setResults([]);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 140);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, picked]);

  const choose = (medicine: Medicine) => {
    setPicked(medicine);
    setQuery(medicine.name);
    setResults([]);
    const units = getEnabledUnits(medicine);
    if (!units.includes(selectedUnit)) onUnitChange(units[0]);
    onSelected(medicine);
  };

  const addPicked = () => {
    if (!picked) return;
    const units = getEnabledUnits(picked);
    const unit = units.includes(selectedUnit) ? selectedUnit : units[0];
    const count = Math.max(1, parseInt(qty, 10) || 1);
    if (onAdd(picked, unit, count)) {
      setQuery('');
      setPicked(null);
      setResults([]);
      setQty('1');
      requestAnimationFrame(() => document.querySelector<HTMLInputElement>('[data-pos-entry-search="true"]')?.focus());
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' && results.length > 0) {
      event.preventDefault();
      setActiveIndex((current) => (current + 1) % results.length);
    } else if (event.key === 'ArrowUp' && results.length > 0) {
      event.preventDefault();
      setActiveIndex((current) => (current - 1 + results.length) % results.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (picked) {
        addPicked();
      } else if (results.length > 0) {
        choose(results[Math.min(activeIndex, results.length - 1)]);
      }
    } else if (event.key === 'Escape' && results.length > 0) {
      event.preventDefault();
      setResults([]);
    }
  };

  return (
    <>
      <tr className="bg-[#F8FAFC] border-t-2 border-[#3978D5]/30">
        <td className="px-2 py-2 text-center font-mono text-[#64748B]">+</td>
        <td className="px-2 py-2 min-w-[230px]">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              ref={inputRef}
              data-pos-entry-search="true"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPicked(null);
              }}
              onKeyDown={handleKeyDown}
              placeholder="Search medicine or scan barcode..."
              autoComplete="off"
              className="w-full pl-8 pr-2 py-2 text-xs border border-[#CBD5E1] rounded-md bg-white text-[#172B4D] focus:border-[#3978D5]"
            />
          </div>
          {picked && (
            <div className="mt-1 text-[10px] text-[#64748B]">
              Stock: {formatMedicineStock(picked)}{picked.nearestExpiry ? ` · Nearest expiry ${picked.nearestExpiry}` : ''}
            </div>
          )}
        </td>
        <td className="px-2 py-2">
          <select
            value={picked && !getEnabledUnits(picked).includes(selectedUnit) ? getEnabledUnits(picked)[0] : selectedUnit}
            disabled={!picked}
            onChange={(event) => onUnitChange(event.target.value as SellingUnit)}
            className="w-full px-1.5 py-2 text-[11px] border border-[#E2E8F0] rounded bg-white disabled:bg-slate-100"
          >
            {(picked ? getEnabledUnits(picked) : ['TABLET', 'STRIP', 'BOX'] as SellingUnit[]).map((unit) => (
              <option key={unit} value={unit}>{picked ? getUnitLabel(picked, unit) : unit}</option>
            ))}
          </select>
        </td>
        <td className="px-2 py-2">
          <input
            type="number"
            min={1}
            value={qty}
            onChange={(event) => setQty(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter' && picked) { event.preventDefault(); addPicked(); } }}
            className="w-14 px-1.5 py-2 text-center text-xs border border-[#E2E8F0] rounded font-mono"
          />
        </td>
        <td className="px-2 py-2 text-right text-[#94A3B8]">—</td>
        <td className="px-2 py-2 text-right text-[#94A3B8]">—</td>
        <td className="px-2 py-2 text-right">
          <button
            type="button"
            disabled={!picked}
            onClick={addPicked}
            className="px-3 py-2 rounded-md bg-[#3978D5] text-white text-[11px] font-semibold disabled:opacity-40 hover:bg-[#2D63B5]"
          >
            Add · Shift+Enter
          </button>
        </td>
        <td className="px-2 py-2 text-center text-[#94A3B8]"> </td>
      </tr>
      {!picked && (loading || results.length > 0) && (
        <tr>
          <td colSpan={8} className="px-3 pb-2">
            <div className="ml-6 border border-[#D8E2F0] rounded-md bg-white shadow-sm overflow-hidden">
              <div className="px-3 py-1.5 bg-[#F3F5F9] text-[10px] font-semibold tracking-wide text-[#64748B]">
                {loading ? 'SEARCHING MEDICINES…' : `SUGGESTIONS · ${results.length} MATCHES · ↑↓ TO NAVIGATE`}
              </div>
              {results.map((medicine, index) => (
                <button
                  key={medicine.id}
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(medicine)}
                  className={`w-full px-3 py-2 flex items-center justify-between gap-3 text-left border-t border-[#EEF2F7] ${index === activeIndex ? 'bg-[#EAF2FF]' : 'hover:bg-[#F8FAFC]'}`}
                >
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold text-[#172B4D] truncate">{medicine.name}</span>
                    <span className="block text-[10px] text-[#64748B] truncate">{[medicine.genericName, medicine.strength, medicine.brand].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-[11px] font-mono font-semibold text-[#172B4D]">{formatMedicineStock(medicine)}</span>
                    <span className="block text-[10px] text-[#64748B]">Available stock</span>
                  </span>
                </button>
              ))}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

export function PosView({ settings, onSaleCompleted }: PosViewProps) {
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [heldSales, setHeldSales] = useState<HeldSale[]>([]);

  const [medQuery, setMedQuery] = useState('');
  const [selectedMed, setSelectedMed] = useState<Medicine | null>(null);
  const [selectedUnit, setSelectedUnit] = useState<SellingUnit>('STRIP');
  const [qtyInput, setQtyInput] = useState('1');

  const [cart, setCart] = useState<CartLine[]>([]);
  const [selectedCartUid, setSelectedCartUid] = useState<string | null>(null);

  const [customerId, setCustomerId] = useState<number>(1);
  const [custQuery, setCustQuery] = useState('');
  const [discountPercent, setDiscountPercent] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [paidRupees, setPaidRupees] = useState('');
  const [splitCash, setSplitCash] = useState('0');
  const [splitCard, setSplitCard] = useState('0');
  const [splitBank, setSplitBank] = useState('0');
  const [saleNotes, setSaleNotes] = useState('');

  const [errorMsg, setErrorMsg] = useState('');
  const [statusNotice, setStatusNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [lastSale, setLastSale] = useState<Sale | null>(null);
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  const [receiptPreviousBalancePaisas, setReceiptPreviousBalancePaisas] = useState(0);
  const [showHeldDrawer, setShowHeldDrawer] = useState(false);

  const [showQuickPay, setShowQuickPay] = useState(false);
  const [quickPayAmount, setQuickPayAmount] = useState('');
  const [quickPayMethod, setQuickPayMethod] = useState<'CASH' | 'CARD' | 'BANK'>('CASH');

  const medSearchRef = useRef<HTMLInputElement>(null);
  const medListRef = useRef<HTMLDivElement>(null);
  const custSearchRef = useRef<HTMLSelectElement>(null);
  const paidRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);

  const medicineSearchRequest = useRef(0);
  const posDataRequest = useRef(0);

  const loadPosData = async () => {
    const requestId = ++posDataRequest.current;
    try {
      const [custs, held] = await Promise.all([
        apiFetch<Customer[]>('/api/customers'),
        apiFetch<HeldSale[]>('/api/pos/held'),
      ]);
      if (requestId !== posDataRequest.current) return;
      setCustomers(custs);
      setHeldSales(held);
      const walkIn = custs.find((c) => c.isWalkIn);
      if (walkIn && !custs.some((c) => c.id === customerId)) setCustomerId(walkIn.id);
    } catch (error) {
      if (requestId === posDataRequest.current) setErrorMsg((error as Error).message || 'Could not load POS customers and held bills.');
    }
  };

  useEffect(() => {
    void loadPosData();
    setTimeout(() => medSearchRef.current?.focus(), 40);
  }, []);

  // Search on the server instead of downloading and filtering the entire medicine
  // catalogue on every POS opening. Ignore stale responses when the user types quickly.
  useEffect(() => {
    const requestId = ++medicineSearchRequest.current;
    const controller = new AbortController();
    const query = medQuery.trim();
    const handle = setTimeout(async () => {
      try {
        const suffix = query ? `&q=${encodeURIComponent(query)}` : '';
        const results = await apiFetch<Medicine[]>(`/api/medicines?status=ACTIVE&limit=35${suffix}`, { signal: controller.signal });
        if (requestId === medicineSearchRequest.current && !controller.signal.aborted) setMedicines(results);
      } catch (error) {
        if (!controller.signal.aborted && requestId === medicineSearchRequest.current) {
          setErrorMsg((error as Error).message || 'Medicine search failed.');
        }
      }
    }, query ? 160 : 0);
    return () => { clearTimeout(handle); controller.abort(); };
  }, [medQuery]);

  useEffect(() => {
    if (selectedMed && !getEnabledUnits(selectedMed).includes(selectedUnit)) {
      setSelectedUnit(getEnabledUnits(selectedMed)[0]);
    }
  }, [selectedMed, selectedUnit]);

  const filteredMedicines = useMemo(() => {
    const q = medQuery.trim().toLowerCase();
    if (!q) return medicines.slice(0, 35);
    return medicines
      .filter(
        (m) =>
          m.name.toLowerCase().includes(q) ||
          m.genericName.toLowerCase().includes(q) ||
          m.strength.toLowerCase().includes(q) ||
          m.brand.toLowerCase().includes(q) ||
          m.barcode.toLowerCase().includes(q)
      )
      .slice(0, 35);
  }, [medicines, medQuery]);

  // Keep selectedMed synchronized with filtered list when searching
  useEffect(() => {
    if (filteredMedicines.length === 0) return;
    if (!selectedMed || !filteredMedicines.some((m) => m.id === selectedMed.id)) {
      setSelectedMed(filteredMedicines[0]);
    }
  }, [filteredMedicines, selectedMed]);

  useEffect(() => {
    if (!selectedMed) return;
    const el = medListRef.current?.querySelector(`[data-med-id="${selectedMed.id}"]`) as HTMLElement | null;
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedMed]);

  const filteredCustomers = useMemo(() => {
    const q = custQuery.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) => c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q));
  }, [customers, custQuery]);

  const selectedCustomer = useMemo(() => customers.find((c) => c.id === customerId) || null, [customers, customerId]);

  // Financial calculations in integer paisas
  const subtotalPaisas = useMemo(
    () =>
      cart.reduce((acc, line) => {
        const unitPrice = (line.unitPriceOverridePaisas ?? getUnitPricePaisas(line.medicine, line.unit));
        return acc + Math.max(0, Math.round(line.qty * unitPrice) - line.lineDiscountPaisas);
      }, 0),
    [cart]
  );

  const totalTaxPaisas = useMemo(
    () =>
      cart.reduce((acc, line) => {
        const unitPrice = (line.unitPriceOverridePaisas ?? getUnitPricePaisas(line.medicine, line.unit));
        const lineNet = Math.max(0, Math.round(line.qty * unitPrice) - line.lineDiscountPaisas);
        return acc + Math.round((lineNet * line.medicine.taxPercent) / 100);
      }, 0),
    [cart]
  );

  const estimatedCogsPaisas = useMemo(
    () =>
      cart.reduce((acc, line) => {
        const basePerBox = getLargestUnitFactor(line.medicine);
        const unitFactor = getUnitFactor(line.medicine, line.unit);
        const approxCostPerBase = line.medicine.purchasePricePaisas / basePerBox;
        return acc + Math.round(line.qty * unitFactor * approxCostPerBase);
      }, 0),
    [cart]
  );

  const discPct = Math.max(0, parseFloat(discountPercent) || 0);
  const maxSafeInvoiceDiscountPaisas = Math.max(0, subtotalPaisas - estimatedCogsPaisas);
  const discountPaisas = Math.min(Math.round((subtotalPaisas * discPct) / 100), maxSafeInvoiceDiscountPaisas);
  const baseGrandTotalPaisas = Math.max(0, subtotalPaisas - discountPaisas + totalTaxPaisas);

  const effectivePaidPaisas = useMemo(() => {
    if (paymentMethod === 'CREDIT') return paidRupees.trim() === '' ? 0 : toPaisas(paidRupees);
    if (paymentMethod === 'SPLIT') {
      return toPaisas(splitCash) + toPaisas(splitCard) + toPaisas(splitBank);
    }
    return paidRupees.trim() === '' ? baseGrandTotalPaisas : toPaisas(paidRupees);
  }, [paymentMethod, paidRupees, splitCash, splitCard, splitBank, baseGrandTotalPaisas]);

  const safeCashDiscountPaisas = Math.min(
    settings.profitProtectionEnabled ? Math.max(0, subtotalPaisas - discountPaisas - estimatedCogsPaisas) : baseGrandTotalPaisas,
    Math.max(0, Math.round(subtotalPaisas * settings.maxDiscountPercent / 100) - discountPaisas)
  );
  const requestedCashDiscountPaisas = paymentMethod === 'CASH' ? Math.max(0, baseGrandTotalPaisas - effectivePaidPaisas) : 0;
  const cashDiscountBlocked = requestedCashDiscountPaisas > safeCashDiscountPaisas;
  const cashDiscountPaisas = Math.min(requestedCashDiscountPaisas, safeCashDiscountPaisas);
  const grandTotalPaisas = Math.max(0, baseGrandTotalPaisas - cashDiscountPaisas);
  const changePaisas = Math.max(0, effectivePaidPaisas - grandTotalPaisas);
  const remainingCreditPaisas = Math.max(0, grandTotalPaisas - effectivePaidPaisas);



  const addMedicineToCart = (med: Medicine, unit: SellingUnit, qtyNum: number): boolean => {
    setErrorMsg('');
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) return false;

    const unitFactor = getUnitFactor(med, unit);
    const neededBase = Math.round(qtyNum * unitFactor);
    const alreadyInCartBase = cart
      .filter((c) => c.medicine.id === med.id)
      .reduce((acc, c) => acc + c.qty * getUnitFactor(c.medicine, c.unit), 0);

    if (!settings.allowNegativeStock && alreadyInCartBase + neededBase > med.totalStockBase) {
      setErrorMsg(
        `Insufficient stock for ${med.name}. Stock Available: ${formatMedicineStock(med)}.`
      );
      return false;
    }

    setCart((prev) => {
      const existing = prev.find((l) => l.medicine.id === med.id && l.unit === unit);
      if (existing) {
        setSelectedCartUid(existing.uid);
        return prev.map((l) => (l.uid === existing.uid ? { ...l, qty: l.qty + qtyNum } : l));
      }
      const uid = `${med.id}-${unit}-${Date.now()}`;
      setSelectedCartUid(uid);
      return [...prev, { uid, medicine: med, unit, qty: qtyNum, lineDiscountPaisas: 0 }];
    });
    setQtyInput('1');
    return true;
  };

  const handleBarcodeOrEnter = async () => {
    const q = medQuery.trim();
    if (!q) return;
    let matches = medicines;
    let exactBarcode = matches.find((m) => m.barcode === q);
    if (!exactBarcode) {
      const requestId = ++medicineSearchRequest.current;
      matches = await apiFetch<Medicine[]>(`/api/medicines?status=ACTIVE&limit=35&q=${encodeURIComponent(q)}`);
      exactBarcode = matches.find((m) => m.barcode === q);
      if (requestId === medicineSearchRequest.current) {
        setMedicines((current) => {
          const byId = new Map(current.map((m) => [m.id, m]));
          matches.forEach((m) => byId.set(m.id, m));
          return Array.from(byId.values()).slice(0, 70);
        });
      }
    }
    if (exactBarcode) {
      const validUnits = getEnabledUnits(exactBarcode);
      const unit = validUnits.includes(selectedUnit) ? selectedUnit : validUnits[0];
      setSelectedMed(exactBarcode);
      setSelectedUnit(unit);
      addMedicineToCart(exactBarcode, unit, parseInt(qtyInput, 10) || 1);
      setMedQuery('');
      return;
    }
    const chosen = selectedMed && matches.some((m) => m.id === selectedMed.id)
      ? selectedMed
      : matches[0];
    if (chosen) {
      setSelectedMed(chosen);
      const units = getEnabledUnits(chosen);
      setSelectedUnit(units.includes(selectedUnit) ? selectedUnit : units[0]);
    }
  };

  const handleResetSale = () => {
    setCart([]);
    setSelectedCartUid(null);
    setDiscountPercent('0');
    setPaymentMethod('CASH');
    setPaidRupees('');
    setSplitCash('0');
    setSplitCard('0');
    setSplitBank('0');
    setSaleNotes('');
    setErrorMsg('');
    const walkIn = customers.find((c) => c.isWalkIn);
    if (walkIn) setCustomerId(walkIn.id);
    setTimeout(() => {
      medSearchRef.current?.focus();
      medSearchRef.current?.select();
    }, 20);
  };

  const handleCompleteSale = async (printAfter: boolean) => {
    if (cart.length === 0 || submittingRef.current) return;
    setErrorMsg('');
    setStatusNotice('');

    if (paymentMethod === 'CASH' && cashDiscountBlocked) {
      setErrorMsg(`Cash shortfall discount exceeds the configured/profit-safe limit. Maximum additional discount: ${formatPkr(safeCashDiscountPaisas)}.`);
      return;
    }

    if (discPct > settings.maxDiscountPercent) {
      setErrorMsg(`Discount ${discPct}% exceeds allowed maximum of ${settings.maxDiscountPercent}%.`);
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const payload = {
        customerId,
        discountPercent: discPct,
        paidPaisas: effectivePaidPaisas,
        paymentMethod,
        paymentSplit:
          paymentMethod === 'SPLIT'
            ? { cashPaisas: toPaisas(splitCash), cardPaisas: toPaisas(splitCard), bankPaisas: toPaisas(splitBank) }
            : undefined,
        notes: saleNotes,
        items: cart.map((l) => ({
          medicineId: l.medicine.id,
          unit: l.unit,
          qty: l.qty,
          lineDiscountPaisas: l.lineDiscountPaisas,
          unitPricePaisas: l.unitPriceOverridePaisas,
        })),
      };

      const completed = await apiFetch<Sale>('/api/sales', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setLastSale(completed);
      if (printAfter) {
        setReceiptPreviousBalancePaisas(selectedCustomer?.currentBalancePaisas ?? 0);
        setReceiptSale(completed);
      }
      setStatusNotice(`Saved ${completed.invoiceNo} · Total ${formatPkr(completed.grandTotalPaisas)}`);
      handleResetSale();
      await loadPosData();
      onSaleCompleted();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleHoldSale = async () => {
    if (cart.length === 0) return;
    try {
      await apiFetch('/api/pos/held', {
        method: 'POST',
        body: JSON.stringify({
          customerId,
          discountPercent: discPct,
          notes: saleNotes,
          items: cart.map((l) => ({
            medicineId: l.medicine.id,
            medicineName: l.medicine.name,
            unit: l.unit,
            qty: l.qty,
            lineDiscountPaisas: l.lineDiscountPaisas,
          })),
        }),
      });
      handleResetSale();
      await loadPosData();
      setStatusNotice('Current sale put on hold.');
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleResumeHeld = async (held: HeldSale) => {
    try {
      // The POS keeps only the first 35 medicines in memory. Fetch every missing
      // held item before touching the held-sale record or replacing the current cart.
      const heldIds = [...new Set(held.items.map((item) => item.medicineId))];
      const cached = new Map(medicines.map((med) => [med.id, med]));
      const missingIds = heldIds.filter((id) => !cached.has(id));
      if (missingIds.length > 0) {
        const fetched = await apiFetch<Medicine[]>(
          `/api/medicines?status=ACTIVE&ids=${missingIds.join(',')}`
        );
        fetched.forEach((med) => cached.set(med.id, med));
      }

      const restoredLines: CartLine[] = [];
      for (const item of held.items) {
        const med = cached.get(item.medicineId);
        if (!med || med.status !== 'ACTIVE') {
          throw new Error(`Cannot restore held sale: medicine #${item.medicineId} is missing or inactive. The held sale has been kept.`);
        }
        if (!getEnabledUnits(med).includes(item.unit) || !Number.isSafeInteger(item.qty) || item.qty <= 0) {
          throw new Error(`Cannot restore held sale: invalid unit or quantity for ${med.name}. The held sale has been kept.`);
        }
        restoredLines.push({
          uid: `${med.id}-${item.unit}-${Date.now()}-${restoredLines.length}`,
          medicine: med,
          unit: item.unit,
          qty: item.qty,
          lineDiscountPaisas: Math.max(0, Number(item.lineDiscountPaisas) || 0),
        });
      }
      if (restoredLines.length !== held.items.length || restoredLines.length === 0) {
        throw new Error('The held sale could not be fully restored. It has been kept unchanged.');
      }

      // Delete only after every medicine has been fetched and validated.
      await apiFetch(`/api/pos/held/${held.id}`, { method: 'DELETE' });
      setMedicines((current) => {
        const merged = new Map(current.map((med) => [med.id, med]));
        restoredLines.forEach((line) => merged.set(line.medicine.id, line.medicine));
        return [...merged.values()];
      });
      setCart(restoredLines);
      setSelectedCartUid(restoredLines[0]?.uid ?? null);
      setCustomerId(held.customerId);
      setDiscountPercent(String(held.discountPercent));
      setSaleNotes(held.notes);
      setShowHeldDrawer(false);
      await loadPosData();
      setTimeout(() => medSearchRef.current?.focus(), 30);
    } catch (err) {
      setErrorMsg((err as Error).message || 'Could not restore held sale.');
    }
  };

  const handleQuickCustomerPayment = async () => {
    const amt = toPaisas(quickPayAmount);
    if (!selectedCustomer || selectedCustomer.isWalkIn || amt <= 0) return;
    try {
      const res = await apiFetch<{ paymentRef: string }>(`/api/customers/${selectedCustomer.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({ amountPaisas: amt, paymentMethod: quickPayMethod, notes: 'POS counter payment' }),
      });
      setShowQuickPay(false);
      setQuickPayAmount('');
      setStatusNotice(`Received ${formatPkr(amt)} from ${selectedCustomer.name} (${res.paymentRef})`);
      await loadPosData();
      onSaleCompleted();
      setTimeout(() => medSearchRef.current?.focus(), 30);
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  // POS shortcuts:
  // F2 New Sale | F3 Medicine Search | F4 Customer | F5 Complete | F6 Complete & Print
  // F7 Hold | F8 Payment | F9 Print Last Bill | Ctrl+F Medicine Search
  // Shift+Enter Add Selected Medicine (when medicine search is focused)
  // Alt+1/2/3 Tablet/Strip/Box | + / - qty | Delete remove line | Esc close modals & restore focus
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        handleResetSale();
        return;
      }
      if (e.key === 'F3' || (e.ctrlKey && e.key.toLowerCase() === 'f')) {
        e.preventDefault();
        medSearchRef.current?.focus();
        medSearchRef.current?.select();
        return;
      }
      if (e.key === 'F4') {
        e.preventDefault();
        custSearchRef.current?.focus();
        return;
      }
      if (e.key === 'F5') {
        e.preventDefault();
        void handleCompleteSale(false);
        return;
      }
      if (e.key === 'F6') {
        e.preventDefault();
        void handleCompleteSale(true);
        return;
      }
      if (e.key === 'F7') {
        e.preventDefault();
        void handleHoldSale();
        return;
      }
      if (e.key === 'F8') {
        e.preventDefault();
        paidRef.current?.focus();
        paidRef.current?.select();
        return;
      }
      if (e.key === 'F9') {
        e.preventDefault();
        if (lastSale) setReceiptSale(lastSale);
        return;
      }
      if (e.altKey && (e.key === '1' || e.key === '2' || e.key === '3')) {
        e.preventDefault();
        const requestedUnit: SellingUnit = e.key === '1' ? 'TABLET' : e.key === '2' ? 'STRIP' : 'BOX';
        const nextUnit = selectedMed && getEnabledUnits(selectedMed).includes(requestedUnit) ? requestedUnit : (selectedMed ? getEnabledUnits(selectedMed)[0] : 'TABLET');
        setSelectedUnit(nextUnit);
        if (selectedCartUid) {
          setCart((prev) => prev.map((l) => (l.uid === selectedCartUid ? { ...l, unit: nextUnit, unitPriceOverridePaisas: undefined } : l)));
        }
        return;
      }
      if (e.key === 'Escape') {
        if (showHeldDrawer || showQuickPay || receiptSale) {
          e.preventDefault();
          setShowHeldDrawer(false);
          setShowQuickPay(false);
          setReceiptSale(null);
          setTimeout(() => medSearchRef.current?.focus(), 20);
        }
        return;
      }

      const tag = (e.target as HTMLElement)?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (!inInput && selectedCartUid) {
        if (e.key === 'Delete') {
          e.preventDefault();
          setCart((prev) => {
            const idx = prev.findIndex((l) => l.uid === selectedCartUid);
            const next = prev.filter((l) => l.uid !== selectedCartUid);
            setSelectedCartUid(next[Math.min(idx, next.length - 1)]?.uid ?? null);
            return next;
          });
        } else if (e.key === '+' || e.key === '=') {
          e.preventDefault();
          setCart((prev) => prev.map((l) => (l.uid === selectedCartUid ? { ...l, qty: l.qty + 1 } : l)));
        } else if (e.key === '-') {
          e.preventDefault();
          setCart((prev) =>
            prev.map((l) => (l.uid === selectedCartUid ? { ...l, qty: Math.max(1, l.qty - 1) } : l))
          );
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          if (cart.length > 0) {
            e.preventDefault();
            const cur = cart.findIndex((l) => l.uid === selectedCartUid);
            const next =
              e.key === 'ArrowDown'
                ? (cur + 1) % cart.length
                : (cur - 1 + cart.length) % cart.length;
            setSelectedCartUid(cart[next].uid);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleMedSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      if (selectedMed) {
        const units = getEnabledUnits(selectedMed);
        const unit = units.includes(selectedUnit) ? selectedUnit : units[0];
        addMedicineToCart(selectedMed, unit, parseInt(qtyInput, 10) || 1);
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filteredMedicines.length === 0) return;
      const curIdx = filteredMedicines.findIndex((m) => m.id === selectedMed?.id);
      const next = filteredMedicines[(curIdx + 1) % filteredMedicines.length];
      setSelectedMed(next);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filteredMedicines.length === 0) return;
      const curIdx = filteredMedicines.findIndex((m) => m.id === selectedMed?.id);
      const prevIdx = curIdx <= 0 ? filteredMedicines.length - 1 : curIdx - 1;
      setSelectedMed(filteredMedicines[prevIdx]);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (medQuery.trim()) {
        void handleBarcodeOrEnter();
      } else if (filteredMedicines.length > 0) {
        const chosen = selectedMed && filteredMedicines.some((m) => m.id === selectedMed.id) ? selectedMed : filteredMedicines[0];
        setSelectedMed(chosen);
        const units = getEnabledUnits(chosen);
        setSelectedUnit(units.includes(selectedUnit) ? selectedUnit : units[0]);
      }
    }
  };

  return (
    <div className="flex flex-col h-[calc(100vh-104px)] min-h-[640px] gap-2.5">
      {/* POS status and bill controls */}
      <div className="bg-white border border-[#E2E8F0] rounded-lg px-3 py-2 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="text-xs font-bold text-[#172B4D]">New Sale · Medicine Billing</div>
          <div className="text-[10px] text-[#64748B]">Search directly in the next table row. Suggestions stay attached to that row.</div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {statusNotice && <span className="text-xs font-medium text-[#16A34A] mr-1">{statusNotice}</span>}
          <button type="button" onClick={() => setShowHeldDrawer((v) => !v)} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-[#E2E8F0] rounded bg-[#F3F5F9] hover:bg-slate-200/70 text-[#172B4D] cursor-pointer">
            <PlayCircle className="w-3.5 h-3.5 text-[#3978D5]" /> Held ({heldSales.length})
          </button>
          {lastSale && <button type="button" onClick={() => setReceiptSale(lastSale)} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-[#E2E8F0] rounded bg-white hover:bg-[#F3F5F9] text-[#172B4D] cursor-pointer">
            <Printer className="w-3.5 h-3.5 text-[#64748B]" /> Print Last
          </button>}
        </div>
      </div>

      {errorMsg && (
        <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-medium px-3.5 py-2 rounded shrink-0">
          {errorMsg}
        </div>
      )}

      {/* 3-Column POS Workspace */}
      <div className="flex-1 min-h-0 grid grid-cols-12 gap-3">
        {/* CENTER AREA: Active Shopping Cart */}
        <div className="col-span-12 lg:col-span-9 bg-white border border-[#E2E8F0] rounded-lg flex flex-col min-h-0">
          <div className="px-3.5 py-2.5 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
            <div>
              <h3 className="text-sm font-semibold text-[#172B4D]">Sale Bill Items</h3>
              <p className="text-[11px] text-[#64748B]">
                {cart.length} line items · {cart.reduce((a, l) => a + l.qty * getUnitFactor(l.medicine, l.unit), 0)} tablets
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleHoldSale}
                disabled={cart.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-[#E2E8F0] rounded text-[#172B4D] hover:bg-[#F3F5F9] disabled:opacity-40 cursor-pointer"
              >
                <PauseCircle className="w-3.5 h-3.5" />
                Hold (F7)
              </button>
              <button
                type="button"
                onClick={handleResetSale}
                className="px-2.5 py-1 text-xs font-medium border border-[#E2E8F0] rounded text-[#64748B] hover:text-[#DC2626] hover:bg-red-50 cursor-pointer"
              >
                New Sale (F2)
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0] sticky top-0">
                <tr>
                  <th className="text-left font-semibold px-3 py-2">Medicine / Batch Info</th>
                  <th className="text-left font-semibold px-2 py-2">Unit</th>
                  <th className="text-center font-semibold px-2 py-2">Qty</th>
                  <th className="text-right font-semibold px-2 py-2">Rate</th>
                  <th className="text-right font-semibold px-2 py-2">Item Disc.</th>
                  <th className="text-right font-semibold px-2 py-2">Total</th>
                  <th className="w-8 px-2 py-2"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {cart.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-16 text-center text-[#64748B]">
                      Scan a barcode or use ↑↓ + Enter to select, then Shift+Enter to add.
                    </td>
                  </tr>
                ) : (
                  cart.map((line) => {
                    const rate = line.unitPriceOverridePaisas ?? getUnitPricePaisas(line.medicine, line.unit);
                    const unitCost = Math.round((line.medicine.purchasePricePaisas * getUnitFactor(line.medicine, line.unit)) / getLargestUnitFactor(line.medicine));
                    const maxLineDiscount = Math.max(0, Math.round(line.qty * (rate - unitCost)));
                    const total = Math.max(0, Math.round(line.qty * rate) - line.lineDiscountPaisas);
                    const isRowSelected = selectedCartUid === line.uid;
                    return (
                      <tr
                        key={line.uid}
                        tabIndex={0}
                        onFocus={() => setSelectedCartUid(line.uid)}
                        onClick={() => setSelectedCartUid(line.uid)}
                        className={isRowSelected ? 'bg-[#3978D5]/10' : 'hover:bg-[#F3F5F9]/60'}
                      >
                        <td className="px-3 py-2">
                          <div className="font-semibold text-[#172B4D]">{line.medicine.name}</div>
                          <div className="text-[10px] text-[#64748B] font-mono">
                            {line.qty * getUnitFactor(line.medicine, line.unit)} {line.medicine.baseUnitName || 'units'} total
                          </div>
                        </td>
                        <td className="px-2 py-2">
                          <select
                            value={line.unit}
                            onChange={(e) => {
                              const nextUnit = e.target.value as SellingUnit;
                              setCart((prev) => prev.map((c) => (c.uid === line.uid ? { ...c, unit: nextUnit, unitPriceOverridePaisas: undefined } : c)));
                            }}
                            className="px-1.5 py-1 text-[11px] border border-[#E2E8F0] rounded bg-white text-[#172B4D]"
                          >
                            {getEnabledUnits(line.medicine).map((u) => <option key={u} value={u}>{getUnitLabel(line.medicine, u)}</option>)}
                          </select>
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setCart((prev) =>
                                  prev.map((c) => (c.uid === line.uid ? { ...c, qty: Math.max(1, c.qty - 1) } : c))
                                )
                              }
                              className="w-5 h-5 border border-[#E2E8F0] rounded bg-white text-[#172B4D] hover:bg-[#F3F5F9] cursor-pointer"
                            >
                              -
                            </button>
                            <input
                              type="number"
                              min={1}
                              value={line.qty}
                              onChange={(e) => {
                                const v = Math.max(1, parseInt(e.target.value, 10) || 1);
                                setCart((prev) => prev.map((c) => (c.uid === line.uid ? { ...c, qty: v } : c)));
                              }}
                              className="w-11 text-center py-0.5 border border-[#E2E8F0] rounded font-mono text-xs"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setCart((prev) => prev.map((c) => (c.uid === line.uid ? { ...c, qty: c.qty + 1 } : c)))
                              }
                              className="w-5 h-5 border border-[#E2E8F0] rounded bg-white text-[#172B4D] hover:bg-[#F3F5F9] cursor-pointer"
                            >
                              +
                            </button>
                          </div>
                        </td>
                        <td className="px-2 py-2 text-right">
                          <input type="number" min={(unitCost / 100).toFixed(2)} step="0.01"
                            aria-label={`Retail rate for ${line.medicine.name}`}
                            title={`Minimum purchase cost Rs. ${(unitCost / 100).toFixed(2)}. Applies to this bill only.`}
                            value={(rate / 100).toFixed(2)}
                            onChange={(e) => {
                              const entered = Math.max(0, Math.round((Number(e.target.value) || 0) * 100));
                              if (entered < unitCost) {
                                setErrorMsg(`Retail price for ${line.medicine.name} cannot be below purchase cost Rs. ${(unitCost / 100).toFixed(2)}.`);
                                return;
                              }
                              setErrorMsg('');
                              setCart((prev) => prev.map((c) => c.uid === line.uid
                                ? { ...c, unitPriceOverridePaisas: entered === getUnitPricePaisas(c.medicine, c.unit) ? undefined : entered }
                                : c));
                            }}
                            className="w-20 text-right px-1 py-1 border border-[#E2E8F0] rounded font-mono text-[11px]" />
                        </td>
                        <td className="px-2 py-2 text-right">
                          <input type="number" min={0} max={maxLineDiscount / 100} step="0.01"
                            aria-label={`Discount for ${line.medicine.name}`}
                            title={`Maximum item discount Rs. ${(maxLineDiscount / 100).toFixed(2)}`}
                            value={(line.lineDiscountPaisas / 100).toFixed(2)}
                            onChange={(e) => {
                              const entered = Math.max(0, Math.round((Number(e.target.value) || 0) * 100));
                              setCart((prev) => prev.map((c) => c.uid === line.uid ? { ...c, lineDiscountPaisas: Math.min(entered, maxLineDiscount) } : c));
                            }}
                            className="w-16 text-right px-1 py-1 border border-[#E2E8F0] rounded font-mono text-[11px]" />
                        </td>
                        <td className="px-2 py-2 text-right font-mono tabular-nums font-semibold text-[#172B4D]">
                          {formatPkr(total, false)}
                        </td>
                        <td className="px-2 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => setCart((prev) => prev.filter((c) => c.uid !== line.uid))}
                            className="text-[#64748B] hover:text-[#DC2626] p-1 cursor-pointer"
                            title="Remove item (Delete)"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
                <PosMedicineEntryRow
                  inputRef={(element) => { medSearchRef.current = element; }}
                  selectedUnit={selectedUnit}
                  onUnitChange={setSelectedUnit}
                  onSelected={(medicine) => setSelectedMed(medicine)}
                  onAdd={(medicine, unit, qty) => addMedicineToCart(medicine, unit, qty)}
                />
              </tbody>
            </table>
          </div>
        </div>

        {/* RIGHT AREA: Customer, Billing Summary, Payment & Complete Actions */}
        <div className="col-span-12 lg:col-span-3 bg-white border border-[#E2E8F0] rounded-lg p-3 flex flex-col justify-between min-h-0 overflow-y-auto">
          <div className="space-y-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold text-[#172B4D] flex items-center gap-1">
                  <UserCheck className="w-3.5 h-3.5 text-[#3978D5]" />
                  Customer (F4)
                </label>
                {selectedCustomer && !selectedCustomer.isWalkIn && (
                  <button
                    type="button"
                    onClick={() => setShowQuickPay(true)}
                    className="text-[11px] font-semibold text-[#3978D5] hover:underline cursor-pointer"
                  >
                    Receive Payment
                  </button>
                )}
              </div>
              <input
                type="text"
                value={custQuery}
                onChange={(e) => setCustQuery(e.target.value)}
                placeholder="Filter customer name/phone..."
                className="w-full px-2.5 py-1 text-[11px] border border-[#E2E8F0] rounded mb-1.5"
              />
              <select
                ref={custSearchRef}
                value={customerId}
                onChange={(e) => setCustomerId(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded bg-white text-[#172B4D]"
              >
                {filteredCustomers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.phone !== '-' ? `(${c.phone})` : ''}
                  </option>
                ))}
              </select>

              {selectedCustomer && (
                <div className="mt-1.5 px-2.5 py-1.5 bg-[#F3F5F9] border border-[#E2E8F0] rounded flex items-center justify-between text-[11px]">
                  <span className="text-[#64748B]">Old Balance / Udhar:</span>
                  <span
                    className={`font-mono font-bold tabular-nums ${
                      selectedCustomer.currentBalancePaisas > 0 ? 'text-[#D97706]' : 'text-[#172B4D]'
                    }`}
                  >
                    {formatPkr(selectedCustomer.currentBalancePaisas)}
                  </span>
                </div>
              )}
            </div>

            {/* Totals & Discount */}
            <div className="pt-2 border-t border-[#E2E8F0] space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-[#64748B]">Subtotal</span>
                <span className="font-mono tabular-nums font-medium">{formatPkr(subtotalPaisas)}</span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[#64748B]">Bill Discount % (Max {settings.maxDiscountPercent}%)</span>
                <input
                  type="number"
                  min={0}
                  max={settings.maxDiscountPercent}
                  step="0.5"
                  value={discountPercent}
                  onChange={(e) => {
                    const requested = Math.round((subtotalPaisas * Math.max(0, Number(e.target.value) || 0)) / 100);
                    if (subtotalPaisas > 0 && requested > maxSafeInvoiceDiscountPaisas) {
                      setDiscountPercent(((maxSafeInvoiceDiscountPaisas / subtotalPaisas) * 100).toFixed(2));
                    } else setDiscountPercent(e.target.value);
                  }}
                  className="w-16 text-right px-2 py-1 text-xs font-mono border border-[#E2E8F0] rounded"
                />
              </div>

              {discountPaisas > 0 && (
                <div className="flex justify-between text-[#D97706]">
                  <span>Discount Amount</span>
                  <span className="font-mono tabular-nums">-{formatPkr(discountPaisas)}</span>
                </div>
              )}

              {cashDiscountPaisas > 0 && <div className="flex justify-between text-[#D97706]"><span>Cash shortfall discount</span><span className="font-mono">-{formatPkr(cashDiscountPaisas)}</span></div>}
              {totalTaxPaisas > 0 && (
                <div className="flex justify-between text-[#64748B]">
                  <span>Tax</span>
                  <span className="font-mono tabular-nums">{formatPkr(totalTaxPaisas)}</span>
                </div>
              )}

              <div className="flex justify-between items-baseline pt-2 border-t border-[#E2E8F0]">
                <span className="text-sm font-bold text-[#172B4D]">Grand Total</span>
                <span className="text-xl font-bold font-mono tabular-nums text-[#172B4D]">
                  {formatPkr(grandTotalPaisas)}
                </span>
              </div>

              {settings.profitProtectionEnabled && cart.length > 0 && grandTotalPaisas < estimatedCogsPaisas && (
                <div className="px-2 py-1.5 bg-amber-50 border border-amber-200 rounded text-[11px] text-amber-800">
                  Profit protection: Net total is below estimated cost ({formatPkr(estimatedCogsPaisas)}).
                </div>
              )}
            </div>

            {/* Payment Method & Tender */}
            <div className="pt-2 border-t border-[#E2E8F0] space-y-2">
              <div className="text-[11px] font-semibold text-[#172B4D] flex items-center gap-1">
                <CreditCard className="w-3.5 h-3.5 text-[#3978D5]" />
                Payment Method
              </div>
              <div className="grid grid-cols-5 gap-1">
                {(['CASH', 'CARD', 'BANK', 'CREDIT', 'SPLIT'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPaymentMethod(m)}
                    className={`py-1 text-[10px] font-semibold rounded border cursor-pointer ${
                      paymentMethod === m
                        ? 'bg-[#172B4D] text-white border-[#172B4D]'
                        : 'bg-[#F3F5F9] text-[#64748B] border-[#E2E8F0] hover:text-[#172B4D]'
                    }`}
                  >
                    {m === 'CREDIT' ? 'UDHAR' : m}
                  </button>
                ))}
              </div>

              {paymentMethod === 'SPLIT' ? (
                <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                  <div>
                    <label className="text-[#64748B]">Cash</label>
                    <input
                      type="number"
                      value={splitCash}
                      onChange={(e) => setSplitCash(e.target.value)}
                      className="w-full px-1.5 py-1 font-mono border border-[#E2E8F0] rounded"
                    />
                  </div>
                  <div>
                    <label className="text-[#64748B]">Card</label>
                    <input
                      type="number"
                      value={splitCard}
                      onChange={(e) => setSplitCard(e.target.value)}
                      className="w-full px-1.5 py-1 font-mono border border-[#E2E8F0] rounded"
                    />
                  </div>
                  <div>
                    <label className="text-[#64748B]">Bank</label>
                    <input
                      type="number"
                      value={splitBank}
                      onChange={(e) => setSplitBank(e.target.value)}
                      className="w-full px-1.5 py-1 font-mono border border-[#E2E8F0] rounded"
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] text-[#64748B] mb-1">{paymentMethod === 'CREDIT' ? 'Cash Received (F8 · PKR)' : 'Amount Paid (F8 · PKR)'}</label>
                  <input
                    ref={paidRef}
                    type="number"
                    min={0}
                    value={paidRupees}
                    onChange={(e) => setPaidRupees(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && cart.length > 0) {
                        e.preventDefault();
                        void handleCompleteSale(false);
                      }
                    }}
                    placeholder={paymentMethod === 'CREDIT' ? '0.00' : (grandTotalPaisas / 100).toFixed(2)}
                    className="w-full px-2.5 py-1.5 text-sm font-mono font-semibold border border-[#E2E8F0] rounded bg-white text-[#172B4D]"
                  />
                </div>
              )}

              {cashDiscountBlocked && <div className="text-[11px] text-red-700">Cash shortfall discount exceeds the allowed limit. Increase cash received or reduce the discount.</div>}
              <div className="bg-[#F3F5F9] border border-[#E2E8F0] rounded p-2 space-y-1 text-xs tabular-nums">
                <div className="flex justify-between">
                  <span className="text-[#64748B]">Change to Return:</span>
                  <span className="font-mono font-bold text-[#16A34A]">{formatPkr(changePaisas)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748B]">New Udhar on This Bill:</span>
                  <span className={`font-mono font-bold ${remainingCreditPaisas > 0 ? 'text-[#D97706]' : 'text-[#172B4D]'}`}>
                    {formatPkr(remainingCreditPaisas)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="pt-3 mt-3 border-t border-[#E2E8F0] space-y-2">
            <button
              type="button"
              disabled={cart.length === 0 || submitting}
              onClick={() => void handleCompleteSale(false)}
              className="w-full py-2.5 px-3 text-xs font-semibold text-white bg-[#172B4D] hover:bg-[#1E365F] disabled:opacity-45 rounded transition-colors cursor-pointer"
            >
              {submitting ? 'Processing...' : 'Complete Sale (F5)'}
            </button>
            <button
              type="button"
              disabled={cart.length === 0 || submitting}
              onClick={() => void handleCompleteSale(true)}
              className="w-full py-2.5 px-3 text-xs font-semibold text-white bg-[#3978D5] hover:bg-[#2D63B5] disabled:opacity-45 rounded transition-colors cursor-pointer"
            >
              Complete Sale &amp; Print (F6)
            </button>
          </div>
        </div>
      </div>

      {/* Persistent POS keyboard shortcut footer */}
      <div className="shrink-0 bg-[#172B4D] text-white rounded-lg px-3 py-2 flex items-center justify-between gap-3 no-print">
        <div className="text-[10px] font-semibold tracking-wide text-slate-300 shrink-0">KEYBOARD SHORTCUTS</div>
        <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-1 text-[10px]">
          <span><kbd className="font-mono bg-white/15 px-1.5 py-0.5 rounded">F2</kbd> New sale</span>
          <span><kbd className="font-mono bg-white/15 px-1.5 py-0.5 rounded">F3</kbd> Search</span>
          <span><kbd className="font-mono bg-white/15 px-1.5 py-0.5 rounded">F4</kbd> Customer</span>
          <span><kbd className="font-mono bg-white/15 px-1.5 py-0.5 rounded">Alt+1/2/3</kbd> Unit</span>
          <span><kbd className="font-mono bg-white/15 px-1.5 py-0.5 rounded">Shift+Enter</kbd> Add</span>
          <span><kbd className="font-mono bg-white/15 px-1.5 py-0.5 rounded">F5</kbd> Complete</span>
          <span><kbd className="font-mono bg-white/15 px-1.5 py-0.5 rounded">F6</kbd> Print</span>
          <span><kbd className="font-mono bg-white/15 px-1.5 py-0.5 rounded">F7</kbd> Hold</span>
          <span><kbd className="font-mono bg-white/15 px-1.5 py-0.5 rounded">F8</kbd> Payment</span>
          <span><kbd className="font-mono bg-white/15 px-1.5 py-0.5 rounded">F9</kbd> Last bill</span>
          <span><kbd className="font-mono bg-white/15 px-1.5 py-0.5 rounded">Esc</kbd> Close</span>
        </div>
      </div>

      {/* Held Sales Modal */}
      {showHeldDrawer && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#172B4D]/40 p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-lg shadow-lg w-full max-w-lg p-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E2E8F0]">
              <h3 className="text-sm font-bold text-[#172B4D]">Held Bills ({heldSales.length})</h3>
              <button
                type="button"
                onClick={() => {
                  setShowHeldDrawer(false);
                  setTimeout(() => medSearchRef.current?.focus(), 20);
                }}
                className="text-xs text-[#64748B] hover:text-[#172B4D] cursor-pointer"
              >
                Close (Esc)
              </button>
            </div>
            <div className="mt-3 max-h-80 overflow-y-auto divide-y divide-[#E2E8F0]">
              {heldSales.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#64748B]">No bills currently on hold.</div>
              ) : (
                heldSales.map((h) => (
                  <div key={h.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-[#172B4D]">
                        {h.holdRef} · {h.customerName}
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        {h.items.length} items · {formatBusinessDateTime(h.createdAt)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleResumeHeld(h)}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-[#3978D5] rounded hover:bg-[#2D63B5] cursor-pointer"
                    >
                      Resume
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Quick Customer Payment Modal (Empty Cart Supported) */}
      {showQuickPay && selectedCustomer && !selectedCustomer.isWalkIn && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#172B4D]/40 p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-lg shadow-lg w-full max-w-sm p-5 space-y-4">
            <div>
              <h3 className="text-sm font-bold text-[#172B4D]">Receive Customer Payment</h3>
              <p className="text-xs text-[#64748B] mt-0.5">
                {selectedCustomer.name} · Customer Due: {formatPkr(selectedCustomer.currentBalancePaisas)}
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172B4D] mb-1">Amount (PKR)</label>
              <input
                type="number"
                value={quickPayAmount}
                onChange={(e) => setQuickPayAmount(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleQuickCustomerPayment();
                  }
                }}
                className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded"
                autoFocus
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172B4D] mb-1">Payment Method</label>
              <select
                value={quickPayMethod}
                onChange={(e) => setQuickPayMethod(e.target.value as 'CASH' | 'CARD' | 'BANK')}
                className="w-full px-3 py-2 text-xs border border-[#E2E8F0] rounded bg-white"
              >
                <option value="CASH">Cash</option>
                <option value="CARD">Card</option>
                <option value="BANK">Bank Transfer</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowQuickPay(false);
                  setTimeout(() => medSearchRef.current?.focus(), 20);
                }}
                className="px-3 py-1.5 text-xs border border-[#E2E8F0] rounded text-[#64748B] cursor-pointer"
              >
                Cancel (Esc)
              </button>
              <button
                type="button"
                onClick={() => void handleQuickCustomerPayment()}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-[#3978D5] rounded cursor-pointer"
              >
                Receive Payment
              </button>
            </div>
          </div>
        </div>
      )}

      {receiptSale && (
        <ReceiptModal
          sale={receiptSale}
          previousBalancePaisas={receiptPreviousBalancePaisas}
          settings={settings}
          onClose={() => {
            setReceiptSale(null);
            setTimeout(() => medSearchRef.current?.focus(), 20);
          }}
        />
      )}
    </div>
  );
}