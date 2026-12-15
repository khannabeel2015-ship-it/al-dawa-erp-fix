import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Download, Plus, Search, Upload, Edit2, Trash2, ChevronDown } from 'lucide-react';
import { apiFetch, downloadCsv, formatPkr, formatMedicineStock, getEnabledUnits, getUnitLabel, toPaisas } from '../lib/api';
import type {
  AppSettings,
  Manufacturer,
  Medicine,
  MedicineBatch,
  MedicineCategory,
  SellingUnit,
  StockMovement,
  Supplier,
} from '../types';

type StockSubTab = 'STOCK' | 'BATCHES' | 'EXPIRY' | 'ADJUSTMENT';

interface InventoryModulesProps {
  mode: 'medicines' | 'stock';
  initialSubTab?: string;
  settings: AppSettings;
}

export function InventoryModules({ mode, initialSubTab, settings }: InventoryModulesProps) {
  const [stockTab, setStockTab] = useState<StockSubTab>('STOCK');
  const [expiryWindow, setExpiryWindow] = useState<'ALL' | 'EXPIRED' | '30' | '60' | '90'>('ALL');

  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [batches, setBatches] = useState<MedicineBatch[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [categories, setCategories] = useState<MedicineCategory[]>([]);
  const [manufacturers, setManufacturers] = useState<Manufacturer[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [query, setQuery] = useState('');
  const [stockFilter, setStockFilter] = useState<'ALL' | 'LOW' | 'OUT'>('ALL');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // Add/Edit Medicine modal with 3-level progressive disclosure
  const [editingMed, setEditingMed] = useState<Medicine | null>(null);
  const [showMedForm, setShowMedForm] = useState(false);
  const [showMoreOptions, setShowMoreOptions] = useState(false);
  const [showAdvancedOptions, setShowAdvancedOptions] = useState(false);
  const [autoUnitPrices, setAutoUnitPrices] = useState(true);

  // CSV Preview state
  const [csvPreviewRows, setCsvPreviewRows] = useState<Array<Record<string, string>> | null>(null);

  const [medForm, setMedForm] = useState({
    name: '',
    genericName: '',
    strength: '',
    dosageForm: 'Tablet',
    brand: '',
    manufacturerId: '',
    categoryId: '',
    barcode: '',
    description: '',
    purchasePrice: '',
    tabletPrice: '',
    stripPrice: '',
    boxPrice: '',
    boxToStrip: '10',
    stripToTablet: '10',
    baseUnitName: 'Tablet',
    unit2Enabled: true,
    unit2Name: 'Strip',
    unit2Factor: '10',
    unit3Enabled: true,
    unit3Name: 'Box',
    unit3Factor: '10',
    defaultSupplierId: '',
    minStockBase: '100',
    rackLocation: '',
    taxPercent: '0',
    status: 'ACTIVE',
    openingBoxes: '',
    openingBatchNumber: '',
    openingExpiryDate: '',
  });

  // Stock adjustment form
  const [adjBatchId, setAdjBatchId] = useState('');
  const [adjType, setAdjType] = useState<'ADD' | 'DEDUCT'>('ADD');
  const [adjUnit, setAdjUnit] = useState<SellingUnit>('STRIP');
  const [adjQty, setAdjQty] = useState('1');
  const [adjReason, setAdjReason] = useState('');

  const searchInputRef = useRef<HTMLInputElement>(null);
  const medNameInputRef = useRef<HTMLInputElement>(null);
  const medFormRef = useRef<HTMLFormElement>(null);

  const loadData = async () => {
    const [meds, bat, mov, meta, supp] = await Promise.all([
      apiFetch<Medicine[]>('/api/medicines'),
      apiFetch<MedicineBatch[]>('/api/batches'),
      apiFetch<StockMovement[]>('/api/stock-movements'),
      apiFetch<{ categories: MedicineCategory[]; manufacturers: Manufacturer[] }>('/api/medicines/meta'),
      apiFetch<Supplier[]>('/api/suppliers'),
    ]);
    setMedicines(meds);
    setBatches(bat);
    setMovements(mov);
    setCategories(meta.categories);
    setManufacturers(meta.manufacturers);
    setSuppliers(supp);
    if (!adjBatchId && bat.length > 0) setAdjBatchId(String(bat[0].id));
  };

  useEffect(() => {
    void loadData();
  }, [mode]);

  useEffect(() => {
    const batch = batches.find((b) => String(b.id) === adjBatchId);
    const med = medicines.find((m) => m.id === batch?.medicineId);
    const enabled = getEnabledUnits(med);
    if (!enabled.includes(adjUnit)) setAdjUnit(enabled[0]);
  }, [adjBatchId, batches, medicines, adjUnit]);

  useEffect(() => {
    if (mode === 'stock') {
      if (initialSubTab === 'BATCHES' || initialSubTab === 'EXPIRY' || initialSubTab === 'ADJUSTMENT' || initialSubTab === 'STOCK') {
        setStockTab(initialSubTab);
      } else {
        setStockTab('STOCK');
      }
    }
  }, [mode, initialSubTab]);

  const openNewMed = () => {
    setAutoUnitPrices(true);
    setEditingMed(null);
    setShowMoreOptions(false);
    setShowAdvancedOptions(false);
    setMedForm({
      name: '',
      genericName: '',
      strength: '',
      dosageForm: 'Tablet',
      brand: '',
      manufacturerId: manufacturers[0] ? String(manufacturers[0].id) : '',
      categoryId: categories[0] ? String(categories[0].id) : '',
      barcode: `896400${Math.floor(1000000 + Math.random() * 8999999)}`,
      description: '',
      purchasePrice: '',
      tabletPrice: '',
      stripPrice: '',
      boxPrice: '',
      boxToStrip: '10',
      stripToTablet: '10',
      baseUnitName: 'Tablet',
      unit2Enabled: true,
      unit2Name: 'Strip',
      unit2Factor: '10',
      unit3Enabled: true,
      unit3Name: 'Box',
      unit3Factor: '10',
      defaultSupplierId: suppliers[0] ? String(suppliers[0].id) : '',
      minStockBase: String(settings.lowStockDefaultThreshold),
      rackLocation: '',
      taxPercent: String(settings.defaultTaxPercent),
      status: 'ACTIVE',
      openingBoxes: '',
      openingBatchNumber: '',
      openingExpiryDate: '',
    });
    setShowMedForm(true);
    setErr('');
    setTimeout(() => medNameInputRef.current?.focus(), 30);
  };

  useEffect(() => {
    if (mode === 'medicines' && initialSubTab === 'NEW') {
      openNewMed();
    }
  }, [mode, initialSubTab]);

  // Screen shortcuts: Ctrl+F search, Ctrl+N new medicine, Ctrl+S save open modal, Esc close modal
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.ctrlKey && e.key.toLowerCase() === 'n' && mode === 'medicines') {
        e.preventDefault();
        openNewMed();
      } else if (e.ctrlKey && e.key.toLowerCase() === 's' && showMedForm) {
        e.preventDefault();
        medFormRef.current?.requestSubmit();
      } else if (e.key === 'Escape') {
        if (showMedForm) {
          setShowMedForm(false);
          setTimeout(() => searchInputRef.current?.focus(), 20);
        } else if (csvPreviewRows) {
          setCsvPreviewRows(null);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const openEditMed = (m: Medicine) => {
    setAutoUnitPrices(true);
    setEditingMed(m);
    setShowMoreOptions(true);
    setShowAdvancedOptions(false);
    setMedForm({
      name: m.name,
      genericName: m.genericName,
      strength: m.strength || '',
      dosageForm: m.dosageForm || 'Tablet',
      brand: m.brand,
      manufacturerId: m.manufacturerId ? String(m.manufacturerId) : '',
      categoryId: m.categoryId ? String(m.categoryId) : '',
      barcode: m.barcode,
      description: m.description,
      purchasePrice: (m.purchasePricePaisas / 100).toString(),
      tabletPrice: (m.tabletPricePaisas / 100).toString(),
      stripPrice: (m.stripPricePaisas / 100).toString(),
      boxPrice: (m.boxPricePaisas / 100).toString(),
      boxToStrip: String(m.boxToStrip),
      stripToTablet: String(m.stripToTablet),
      baseUnitName: m.baseUnitName || 'Tablet',
      unit2Enabled: m.unit2Enabled !== false,
      unit2Name: m.unit2Name || 'Strip',
      unit2Factor: String(m.unit2Factor || m.stripToTablet),
      unit3Enabled: m.unit3Enabled !== false,
      unit3Name: m.unit3Name || 'Box',
      unit3Factor: String(m.unit3Factor || m.boxToStrip),
      defaultSupplierId: m.defaultSupplierId ? String(m.defaultSupplierId) : '',
      minStockBase: String(m.minStockBase),
      rackLocation: m.rackLocation,
      taxPercent: String(m.taxPercent),
      status: m.status,
      openingBoxes: '',
      openingBatchNumber: '',
      openingExpiryDate: '',
    });
    setShowMedForm(true);
    setErr('');
    setTimeout(() => medNameInputRef.current?.focus(), 30);
  };

  const handleSaveMedicine = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const payload = {
        name: medForm.name,
        genericName: medForm.genericName,
        strength: medForm.strength,
        dosageForm: medForm.dosageForm,
        brand: medForm.brand,
        manufacturerId: medForm.manufacturerId ? Number(medForm.manufacturerId) : null,
        categoryId: medForm.categoryId ? Number(medForm.categoryId) : null,
        barcode: medForm.barcode,
        description: medForm.description,
        purchasePricePaisas: toPaisas(medForm.purchasePrice),
        tabletPricePaisas: toPaisas(medForm.tabletPrice),
        stripPricePaisas: toPaisas(medForm.stripPrice),
        boxPricePaisas: toPaisas(medForm.boxPrice),
        boxToStrip: Math.max(1, Number(medForm.boxToStrip)),
        stripToTablet: Math.max(1, Number(medForm.unit2Factor || medForm.stripToTablet)),
        baseUnitName: medForm.baseUnitName.trim() || 'Unit',
        unit2Enabled: medForm.unit2Enabled,
        unit2Name: medForm.unit2Name.trim() || 'Unit 2',
        unit2Factor: Math.max(1, Number(medForm.unit2Factor || medForm.stripToTablet)),
        unit3Enabled: medForm.unit3Enabled,
        unit3Name: medForm.unit3Name.trim() || 'Unit 3',
        unit3Factor: Math.max(1, Number(medForm.unit3Factor || medForm.boxToStrip)),
        defaultSupplierId: medForm.defaultSupplierId ? Number(medForm.defaultSupplierId) : null,
        minStockBase: Number(medForm.minStockBase),
        rackLocation: medForm.rackLocation,
        taxPercent: Number(medForm.taxPercent),
        status: medForm.status,
        openingBoxes: Number(medForm.openingBoxes || 0),
        openingBatchNumber: medForm.openingBatchNumber,
        openingExpiryDate: medForm.openingExpiryDate,
      };
      if (editingMed) {
        await apiFetch(`/api/medicines/${editingMed.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        setMsg(`Updated ${medForm.name}`);
      } else {
        await apiFetch('/api/medicines', { method: 'POST', body: JSON.stringify(payload) });
        setMsg(`Added ${medForm.name}`);
      }
      setShowMedForm(false);
      await loadData();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const handleDeleteMed = async (m: Medicine) => {
    setErr('');
    try {
      await apiFetch(`/api/medicines/${m.id}`, { method: 'DELETE' });
      setMsg(`Deleted ${m.name}`);
      await loadData();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const handleCsvExport = () => {
    downloadCsv(
      'al_dawa_medicines.csv',
      ['Name', 'Generic', 'Strength', 'DosageForm', 'Brand', 'Barcode', 'BoxToStrip', 'StripToTab', 'BuyBoxPKR', 'TabPKR', 'StripPKR', 'BoxPKR', 'StockBase', 'Rack'],
      medicines.map((m) => [
        m.name,
        m.genericName,
        m.strength,
        m.dosageForm,
        m.brand,
        m.barcode,
        m.boxToStrip,
        m.stripToTablet,
        (m.purchasePricePaisas / 100).toFixed(2),
        (m.tabletPricePaisas / 100).toFixed(2),
        (m.stripPricePaisas / 100).toFixed(2),
        (m.boxPricePaisas / 100).toFixed(2),
        m.totalStockBase,
        m.rackLocation,
      ])
    );
  };

  const handleCsvFileSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) {
      setErr('CSV file must include a header row and at least one medicine row.');
      return;
    }
    const headers = lines[0].split(',').map((h) => h.trim());
    const rows = lines.slice(1).map((line) => {
      const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => {
        obj[h] = cols[i] || '';
      });
      return obj;
    });
    setCsvPreviewRows(rows);
    e.target.value = '';
  };

  const handleConfirmCsvImport = async () => {
    if (!csvPreviewRows) return;
    const res = await apiFetch<{ imported: number; skipped: number }>('/api/medicines/import-csv', {
      method: 'POST',
      body: JSON.stringify({ rows: csvPreviewRows }),
    });
    setCsvPreviewRows(null);
    setMsg(`CSV Import completed: ${res.imported} imported, ${res.skipped} skipped.`);
    await loadData();
  };

  const handleExpiryAction = async (batchId: number, action: 'QUARANTINE' | 'WRITEOFF') => {
    setErr('');
    try {
      await apiFetch('/api/batches/expiry-action', {
        method: 'POST',
        body: JSON.stringify({ batchId, action, notes: `Expiry management ${action.toLowerCase()}` }),
      });
      setMsg(`Batch #${batchId} updated (${action}).`);
      await loadData();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const handleStockAdjustment = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch('/api/stock-adjustments', {
        method: 'POST',
        body: JSON.stringify({
          batchId: Number(adjBatchId),
          adjustmentType: adjType,
          unit: adjUnit,
          qty: Number(adjQty),
          reason: adjReason,
        }),
      });
      setMsg('Stock adjustment posted and logged.');
      setAdjReason('');
      await loadData();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const filteredMeds = useMemo(() => {
    const q = query.trim().toLowerCase();
    return medicines.filter((m) => {
      const matchesQ =
        !q ||
        m.name.toLowerCase().includes(q) ||
        m.genericName.toLowerCase().includes(q) ||
        m.strength.toLowerCase().includes(q) ||
        m.brand.toLowerCase().includes(q) ||
        m.barcode.includes(q);
      if (!matchesQ) return false;
      if (mode === 'stock' && stockTab === 'STOCK') {
        if (stockFilter === 'OUT') return m.totalStockBase <= 0;
        if (stockFilter === 'LOW') return m.totalStockBase > 0 && m.totalStockBase <= m.minStockBase;
      }
      return true;
    });
  }, [medicines, query, mode, stockTab, stockFilter]);

  const todayStr = new Date().toISOString().slice(0, 10);
  const horizon30 = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const horizon60 = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
  const horizon90 = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);

  const expiryBatches = useMemo(() => {
    return batches.filter((b) => {
      if (b.qtyBase <= 0) return false;
      const isExp = b.expiryDate < todayStr || b.status === 'EXPIRED';
      if (expiryWindow === 'EXPIRED') return isExp || b.status === 'QUARANTINE';
      if (expiryWindow === '30') return b.expiryDate >= todayStr && b.expiryDate <= horizon30;
      if (expiryWindow === '60') return b.expiryDate >= todayStr && b.expiryDate <= horizon60;
      if (expiryWindow === '90') return b.expiryDate >= todayStr && b.expiryDate <= horizon90;
      return isExp || b.expiryDate <= horizon90 || b.status === 'QUARANTINE';
    });
  }, [batches, expiryWindow, todayStr, horizon30, horizon60, horizon90]);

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

      {/* Sub-Navigation Tabs inside Stock Management */}
      {mode === 'stock' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-1.5 flex flex-wrap gap-1">
          {([
            { id: 'STOCK', label: 'Stock Available' },
            { id: 'BATCHES', label: 'Batch List (FEFO)' },
            { id: 'EXPIRY', label: 'Expiry Watchlist' },
            { id: 'ADJUSTMENT', label: 'Stock Adjustments' },
          ] as const).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setStockTab(t.id)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer ${
                stockTab === t.id ? 'bg-[#172B4D] text-white' : 'text-[#64748B] hover:text-[#172B4D] hover:bg-[#F3F5F9]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {/* MEDICINE CATALOG OR CURRENT STOCK */}
      {(mode === 'medicines' || (mode === 'stock' && stockTab === 'STOCK')) && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#172B4D]">
                {mode === 'medicines' ? 'Medicines Catalog' : 'Stock Available (3-Unit View)'}
              </h2>
              <p className="text-xs text-[#64748B]">
                {mode === 'medicines'
                  ? 'Manage medicine names, strengths, dosage forms, barcodes, and prices (Ctrl+N to add)'
                  : 'Live stock across Boxes, Strips, and Base Tablets'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search medicine or barcode (Ctrl+F)..."
                  className="pl-8 pr-3 py-1.5 text-xs border border-[#E2E8F0] rounded w-60"
                />
              </div>

              {mode === 'stock' && (
                <div className="flex items-center gap-1 p-1 bg-[#F3F5F9] rounded border border-[#E2E8F0]">
                  {(['ALL', 'LOW', 'OUT'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setStockFilter(f)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                        stockFilter === f ? 'bg-white text-[#172B4D] shadow-xs' : 'text-[#64748B]'
                      }`}
                    >
                      {f === 'ALL' ? 'All Items' : f === 'LOW' ? 'Low Stock' : 'Out of Stock'}
                    </button>
                  ))}
                </div>
              )}

              {mode === 'medicines' && (
                <>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#E2E8F0] rounded bg-white hover:bg-[#F3F5F9] cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    Import CSV
                    <input type="file" accept=".csv" onChange={handleCsvFileSelect} className="hidden" />
                  </label>
                  <button
                    type="button"
                    onClick={handleCsvExport}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#E2E8F0] rounded bg-white hover:bg-[#F3F5F9] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export CSV
                  </button>
                  <button
                    type="button"
                    onClick={openNewMed}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#3978D5] hover:bg-[#2D63B5] rounded cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Medicine (Ctrl+N)
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="text-left font-semibold px-4 py-2.5">Medicine &amp; Strength</th>
                  <th className="text-left font-semibold px-3 py-2.5">Barcode / Rack</th>
                  <th className="text-left font-semibold px-3 py-2.5">Pack Size</th>
                  <th className="text-right font-semibold px-3 py-2.5">Tab / Strip / Box</th>
                  <th className="text-right font-semibold px-3 py-2.5">Stock Available</th>
                  <th className="text-right font-semibold px-3 py-2.5">Base Tabs</th>
                  {mode === 'medicines' && <th className="text-right font-semibold px-4 py-2.5">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredMeds.map((m) => {
                  const isLow = m.totalStockBase <= m.minStockBase;
                  return (
                    <tr key={m.id} className="hover:bg-[#F3F5F9]/60">
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-[#172B4D]">
                          {m.name} {m.strength && !m.name.includes(m.strength) ? `(${m.strength})` : ''}
                        </div>
                        <div className="text-[11px] text-[#64748B]">
                          {m.genericName} · {m.dosageForm || 'Tablet'} · {m.categoryName}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-[#64748B]">
                        <div>{m.barcode}</div>
                        <div>Rack {m.rackLocation || '-'}</div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-[#172B4D]">
                        1 Box = {m.boxToStrip}×{m.stripToTablet}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[11px]">
                        {(m.tabletPricePaisas / 100).toFixed(0)} / {(m.stripPricePaisas / 100).toFixed(0)} /{' '}
                        {(m.boxPricePaisas / 100).toFixed(0)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono tabular-nums font-semibold ${
                          m.totalStockBase <= 0 ? 'text-[#DC2626]' : isLow ? 'text-[#D97706]' : 'text-[#16A34A]'
                        }`}
                      >
                        {formatMedicineStock(m)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#172B4D]">
                        {m.totalStockBase}
                      </td>
                      {mode === 'medicines' && (
                        <td className="px-4 py-2.5 text-right space-x-2">
                          <button
                            type="button"
                            onClick={() => openEditMed(m)}
                            className="inline-flex items-center gap-1 text-[#3978D5] hover:underline cursor-pointer"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteMed(m)}
                            className="inline-flex items-center gap-1 text-[#DC2626] hover:underline cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* BATCH MANAGEMENT */}
      {mode === 'stock' && stockTab === 'BATCHES' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E2E8F0]">
            <h2 className="text-sm font-bold text-[#172B4D]">Batch List (Earliest Expiry First)</h2>
            <p className="text-xs text-[#64748B]">Batches sold automatically in FEFO order at the POS counter</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="text-left font-semibold px-4 py-2.5">Medicine</th>
                  <th className="text-left font-semibold px-3 py-2.5">Batch #</th>
                  <th className="text-left font-semibold px-3 py-2.5">Expiry Date</th>
                  <th className="text-left font-semibold px-3 py-2.5">Supplier</th>
                  <th className="text-right font-semibold px-3 py-2.5">Batch Cost</th>
                  <th className="text-right font-semibold px-3 py-2.5">Stock Available</th>
                  <th className="text-left font-semibold px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {batches.map((b) => (
                  <tr key={b.id} className="hover:bg-[#F3F5F9]/60">
                    <td className="px-4 py-2.5 font-semibold text-[#172B4D]">{b.medicineName}</td>
                    <td className="px-3 py-2.5 font-mono text-[#172B4D]">{b.batchNumber}</td>
                    <td className="px-3 py-2.5 font-mono text-[#172B4D]">{b.expiryDate}</td>
                    <td className="px-3 py-2.5 text-[#64748B]">{b.supplierName}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatPkr(b.purchaseCostPaisas)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold">{b.qtyBase} tabs</td>
                    <td className="px-4 py-2.5 font-medium text-[#172B4D]">{b.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* EXPIRY WATCHLIST WITH 30/60/90 DAY TABS */}
      {mode === 'stock' && stockTab === 'EXPIRY' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#172B4D]">Expiry Watchlist</h2>
              <p className="text-xs text-[#64748B]">Filter expired batches or batches expiring in 30, 60, or 90 days</p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-[#F3F5F9] rounded border border-[#E2E8F0]">
              {([
                { id: 'ALL', label: 'All Alerts' },
                { id: 'EXPIRED', label: 'Expired / Quarantined' },
                { id: '30', label: 'Within 30 Days' },
                { id: '60', label: 'Within 60 Days' },
                { id: '90', label: 'Within 90 Days' },
              ] as const).map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => setExpiryWindow(w.id)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                    expiryWindow === w.id ? 'bg-white text-[#172B4D] shadow-xs' : 'text-[#64748B]'
                  }`}
                >
                  {w.label}
                </button>
              ))}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="text-left font-semibold px-4 py-2.5">Medicine</th>
                  <th className="text-left font-semibold px-3 py-2.5">Batch #</th>
                  <th className="text-left font-semibold px-3 py-2.5">Expiry</th>
                  <th className="text-right font-semibold px-3 py-2.5">Stock Available</th>
                  <th className="text-left font-semibold px-3 py-2.5">Alert</th>
                  <th className="text-right font-semibold px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {expiryBatches.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-[#64748B]">
                      No batches match this expiry window.
                    </td>
                  </tr>
                ) : (
                  expiryBatches.map((b) => {
                    const isExpired = b.expiryDate < todayStr || b.status === 'EXPIRED';
                    return (
                      <tr key={b.id} className="hover:bg-[#F3F5F9]/60">
                        <td className="px-4 py-2.5 font-semibold text-[#172B4D]">{b.medicineName}</td>
                        <td className="px-3 py-2.5 font-mono">{b.batchNumber}</td>
                        <td className="px-3 py-2.5 font-mono">{b.expiryDate}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold">{b.qtyBase} tabs</td>
                        <td className={`px-3 py-2.5 font-semibold ${isExpired ? 'text-[#DC2626]' : 'text-[#D97706]'}`}>
                          {b.status === 'QUARANTINE' ? 'Quarantined' : isExpired ? 'Expired' : 'Expiring Soon'}
                        </td>
                        <td className="px-4 py-2.5 text-right space-x-2">
                          {b.status !== 'QUARANTINE' && (
                            <button
                              type="button"
                              onClick={() => void handleExpiryAction(b.id, 'QUARANTINE')}
                              className="px-2.5 py-1 text-[11px] border border-[#E2E8F0] rounded hover:bg-[#F3F5F9] cursor-pointer"
                            >
                              Quarantine
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleExpiryAction(b.id, 'WRITEOFF')}
                            className="px-2.5 py-1 text-[11px] bg-red-50 border border-red-200 text-red-700 rounded hover:bg-red-100 cursor-pointer"
                          >
                            Write Off
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* STOCK ADJUSTMENT & MOVEMENT LEDGER */}
      {mode === 'stock' && stockTab === 'ADJUSTMENT' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form onSubmit={handleStockAdjustment} className="lg:col-span-4 bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3 h-fit">
            <div>
              <h2 className="text-sm font-bold text-[#172B4D]">Adjust Stock</h2>
              <p className="text-xs text-[#64748B]">Correct stock for damaged strips, count differences, or breakage</p>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172B4D] mb-1">Medicine Batch</label>
              <select
                value={adjBatchId}
                onChange={(e) => setAdjBatchId(e.target.value)}
                className="w-full px-2.5 py-2 text-xs border border-[#E2E8F0] rounded bg-white"
              >
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.medicineName} · {b.batchNumber} ({b.qtyBase} tabs)
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-medium text-[#172B4D] mb-1">Type</label>
                <select
                  value={adjType}
                  onChange={(e) => setAdjType(e.target.value as 'ADD' | 'DEDUCT')}
                  className="w-full px-2 py-2 text-xs border border-[#E2E8F0] rounded bg-white"
                >
                  <option value="ADD">Add (+)</option>
                  <option value="DEDUCT">Deduct (-)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172B4D] mb-1">Unit</label>
                <select
                  value={adjUnit}
                  onChange={(e) => setAdjUnit(e.target.value as SellingUnit)}
                  className="w-full px-2 py-2 text-xs border border-[#E2E8F0] rounded bg-white"
                >
                  {(() => { const batch = batches.find((b) => String(b.id) === adjBatchId); const med = medicines.find((m) => m.id === batch?.medicineId); return getEnabledUnits(med).map((u) => <option key={u} value={u}>{getUnitLabel(med, u)}</option>); })()}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172B4D] mb-1">Qty</label>
                <input
                  type="number"
                  min={1}
                  value={adjQty}
                  onChange={(e) => setAdjQty(e.target.value)}
                  className="w-full px-2 py-2 text-xs font-mono border border-[#E2E8F0] rounded"
                  required
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#172B4D] mb-1">Reason / Notes</label>
              <input
                type="text"
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value)}
                placeholder="e.g., Damaged blister pack during shelving"
                className="w-full px-2.5 py-2 text-xs border border-[#E2E8F0] rounded"
                required
              />
            </div>
            <button
              type="submit"
              className="w-full py-2 px-4 text-xs font-semibold text-white bg-[#3978D5] hover:bg-[#2D63B5] rounded cursor-pointer"
            >
              Save Stock Adjustment
            </button>
          </form>

          <div className="lg:col-span-8 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E2E8F0]">
              <h3 className="text-sm font-bold text-[#172B4D]">Stock Movement History</h3>
            </div>
            <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0] sticky top-0">
                  <tr>
                    <th className="text-left font-semibold px-3 py-2">Date</th>
                    <th className="text-left font-semibold px-3 py-2">Medicine / Batch</th>
                    <th className="text-left font-semibold px-3 py-2">Type</th>
                    <th className="text-right font-semibold px-3 py-2">Change</th>
                    <th className="text-right font-semibold px-3 py-2">Balance</th>
                    <th className="text-left font-semibold px-3 py-2">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {movements.map((mv) => (
                    <tr key={mv.id} className="hover:bg-[#F3F5F9]/50">
                      <td className="px-3 py-2 font-mono text-[11px] text-[#64748B]">
                        {mv.createdAt.slice(0, 16).replace('T', ' ')}
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-[#172B4D]">{mv.medicineName}</div>
                        <div className="text-[11px] font-mono text-[#64748B]">{mv.batchNumber}</div>
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px]">{mv.movementType}</td>
                      <td
                        className={`px-3 py-2 text-right font-mono tabular-nums font-semibold ${
                          mv.qtyDeltaBase >= 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'
                        }`}
                      >
                        {mv.qtyDeltaBase >= 0 ? `+${mv.qtyDeltaBase}` : mv.qtyDeltaBase}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums">{mv.balanceAfterBase}</td>
                      <td className="px-3 py-2 text-[#64748B]">
                        <span className="font-mono text-[#172B4D]">{mv.referenceId}</span> · {mv.notes}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* CSV IMPORT PREVIEW MODAL */}
      {csvPreviewRows && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#172B4D]/45 p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-lg shadow-xl w-full max-w-2xl max-h-[85vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#172B4D]">Preview CSV Import ({csvPreviewRows.length} rows)</h3>
              <button type="button" onClick={() => setCsvPreviewRows(null)} className="text-xs text-[#64748B] cursor-pointer">
                Cancel (Esc)
              </button>
            </div>
            <div className="p-4 overflow-auto flex-1">
              <table className="w-full text-xs border border-[#E2E8F0]">
                <thead className="bg-[#F3F5F9] text-[#64748B]">
                  <tr>
                    <th className="text-left px-2.5 py-2">Name</th>
                    <th className="text-left px-2.5 py-2">Generic</th>
                    <th className="text-left px-2.5 py-2">Barcode</th>
                    <th className="text-right px-2.5 py-2">Box Price</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {csvPreviewRows.slice(0, 15).map((r, i) => (
                    <tr key={i}>
                      <td className="px-2.5 py-1.5 font-medium">{r.name || r.Name || '-'}</td>
                      <td className="px-2.5 py-1.5 text-[#64748B]">{r.genericName || r.generic_name || '-'}</td>
                      <td className="px-2.5 py-1.5 font-mono">{r.barcode || r.Barcode || '-'}</td>
                      <td className="px-2.5 py-1.5 text-right font-mono">{r.boxPrice || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="px-5 py-3 border-t border-[#E2E8F0] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCsvPreviewRows(null)}
                className="px-3.5 py-1.5 text-xs border border-[#E2E8F0] rounded text-[#64748B] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmCsvImport()}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-[#3978D5] rounded cursor-pointer"
              >
                Import {csvPreviewRows.length} Medicines
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADD / EDIT MEDICINE MODAL WITH 3-LEVEL PROGRESSIVE DISCLOSURE */}
      {showMedForm && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#172B4D]/45 p-4">
          <form
            ref={medFormRef}
            onSubmit={handleSaveMedicine}
            className="bg-white border border-[#E2E8F0] rounded-lg shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col"
          >
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#172B4D]">{editingMed ? `Edit ${editingMed.name}` : 'Add New Medicine'}</h3>
              <button type="button" onClick={() => setShowMedForm(false)} className="text-xs text-[#64748B] cursor-pointer">
                Close (Esc)
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {/* LEVEL 1: Basic Everyday Fields */}
              <div className="flex items-center justify-between gap-3 rounded border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2">
                <div>
                  <div className="font-semibold text-[#172B4D]">Automatic strip & tablet prices</div>
                  <div className="text-[10px] text-[#64748B]">Box price ÷ strips per box ÷ tablets per strip.</div>
                </div>
                <label className="inline-flex items-center gap-2 font-semibold text-[#3978D5] whitespace-nowrap">
                  <input type="checkbox" checked={autoUnitPrices} onChange={(e) => {
                    const enabled = e.target.checked;
                    setAutoUnitPrices(enabled);
                    if (enabled && medForm.boxPrice.trim() !== '') {
                      const price = Number(medForm.boxPrice);
                      const strips = Math.max(1, Number(medForm.boxToStrip) || 1);
                      const tablets = Math.max(1, Number(medForm.stripToTablet) || 1);
                      if (Number.isFinite(price) && price >= 0) setMedForm((current) => ({ ...current, stripPrice: (price / strips).toFixed(2), tabletPrice: (price / (strips * tablets)).toFixed(2) }));
                    }
                  }} />
                  Auto
                </label>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-[#172B4D] mb-1">Medicine Name *</label>
                  <input
                    ref={medNameInputRef}
                    required
                    value={medForm.name}
                    onChange={(e) => setMedForm({ ...medForm, name: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#172B4D] mb-1">Generic / Formula</label>
                  <input
                    value={medForm.genericName}
                    onChange={(e) => setMedForm({ ...medForm, genericName: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-[#172B4D] mb-1">Strength</label>
                    <input
                      placeholder="e.g. 500mg"
                      value={medForm.strength}
                      onChange={(e) => setMedForm({ ...medForm, strength: e.target.value })}
                      className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#172B4D] mb-1">Form</label>
                    <select
                      value={medForm.dosageForm}
                      onChange={(e) => { const form = e.target.value; const defaultBase = ({ Tablet: 'Tablet', Capsule: 'Capsule', Syrup: 'Bottle', Injection: 'Vial', Drops: 'Bottle', Cream: 'Tube', Ointment: 'Tube', Sachet: 'Sachet', Suspension: 'Bottle', Lotion: 'Bottle', Gel: 'Tube' } as Record<string, string>)[form] || medForm.baseUnitName; setMedForm({ ...medForm, dosageForm: form, baseUnitName: defaultBase }); }}
                      className="w-full px-2 py-1.5 border border-[#E2E8F0] rounded bg-white"
                    >
                      <option value="Tablet">Tablet</option>
                      <option value="Capsule">Capsule</option>
                      <option value="Syrup">Syrup</option>
                      <option value="Injection">Injection</option>
                      <option value="Drops">Drops</option>
                      <option value="Cream">Cream</option>
                      <option value="Sachet">Sachet</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-[#172B4D] mb-1">Barcode *</label>
                  <input
                    required
                    value={medForm.barcode}
                    onChange={(e) => setMedForm({ ...medForm, barcode: e.target.value })}
                    className="w-full px-2.5 py-1.5 font-mono border border-[#E2E8F0] rounded"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#172B4D] mb-1">Base Selling Unit</label>
                  <input value={medForm.baseUnitName} onChange={(e) => setMedForm({ ...medForm, baseUnitName: e.target.value })} placeholder="e.g. Tablet, Bottle, Tube, Vial" className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded" />
                </div>
                <div className="rounded border border-[#E2E8F0] p-2">
                  <label className="flex items-center gap-2 font-semibold text-[#172B4D] mb-2"><input type="checkbox" checked={medForm.unit2Enabled} onChange={(e) => setMedForm({ ...medForm, unit2Enabled: e.target.checked })} /> Enable second unit</label>
                  {medForm.unit2Enabled && <div className="grid grid-cols-2 gap-2">
                    <input value={medForm.unit2Name} onChange={(e) => setMedForm({ ...medForm, unit2Name: e.target.value })} placeholder="Unit 2 name (Strip)" className="w-full px-2 py-1.5 border border-[#E2E8F0] rounded" />
                    <label className="text-xs text-[#64748B]">Contains base units
                      <input type="number" min={1} value={medForm.unit2Factor} onChange={(e) => { const factor = Math.max(1, Number(e.target.value) || 1); const outer = Math.max(1, Number(medForm.unit3Factor) || 1); const source = medForm.unit3Enabled ? medForm.boxPrice : medForm.stripPrice; const price = Number(source); setMedForm((current) => ({ ...current, unit2Factor: e.target.value, stripToTablet: e.target.value, ...(autoUnitPrices && source.trim() !== '' && Number.isFinite(price) ? (current.unit3Enabled ? { stripPrice: (price / outer).toFixed(2), tabletPrice: (price / (factor * outer)).toFixed(2) } : { tabletPrice: (price / factor).toFixed(2) }) : {}) })); }} className="w-full px-2 py-1.5 border border-[#E2E8F0] rounded" />
                    </label>
                  </div>}
                </div>
                <div className="rounded border border-[#E2E8F0] p-2">
                  <label className="flex items-center gap-2 font-semibold text-[#172B4D] mb-2"><input type="checkbox" checked={medForm.unit3Enabled} onChange={(e) => setMedForm({ ...medForm, unit3Enabled: e.target.checked })} /> Enable third unit</label>
                  {medForm.unit3Enabled && <div className="grid grid-cols-2 gap-2">
                    <input value={medForm.unit3Name} onChange={(e) => setMedForm({ ...medForm, unit3Name: e.target.value })} placeholder="Unit 3 name (Box)" className="w-full px-2 py-1.5 border border-[#E2E8F0] rounded" />
                    <label className="text-xs text-[#64748B]">Contains Unit 2 units
                      <input type="number" min={1} value={medForm.unit3Factor} onChange={(e) => { const factor = Math.max(1, Number(e.target.value) || 1); const inner = Math.max(1, Number(medForm.unit2Factor) || 1); const price = Number(medForm.boxPrice); setMedForm((current) => ({ ...current, unit3Factor: e.target.value, boxToStrip: e.target.value, ...(autoUnitPrices && current.boxPrice.trim() !== '' && Number.isFinite(price) ? { stripPrice: (price / factor).toFixed(2), tabletPrice: (price / (factor * inner)).toFixed(2) } : {}) })); }} className="w-full px-2 py-1.5 border border-[#E2E8F0] rounded" />
                    </label>
                  </div>}
                </div>
                <div>
                  <label className="block font-semibold text-[#172B4D] mb-1">Purchase Price (PKR per {medForm.unit3Enabled ? medForm.unit3Name : medForm.unit2Enabled ? medForm.unit2Name : medForm.baseUnitName})</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={medForm.purchasePrice}
                    onChange={(e) => setMedForm({ ...medForm, purchasePrice: e.target.value })}
                    className="w-full px-2.5 py-1.5 font-mono border border-[#E2E8F0] rounded"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#172B4D] mb-1">{medForm.baseUnitName || 'Base Unit'} Price (PKR)</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={medForm.tabletPrice}
                    onChange={(e) => { setAutoUnitPrices(false); setMedForm({ ...medForm, tabletPrice: e.target.value }); }}
                    className="w-full px-2.5 py-1.5 font-mono border border-[#E2E8F0] rounded"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#172B4D] mb-1">Strip / Box Price (PKR)</label>
                  <div className="grid grid-cols-2 gap-2">
                    {medForm.unit2Enabled && <input
                      type="number"
                      step="0.01"
                      placeholder={medForm.unit2Name || 'Unit 2'}
                      value={medForm.stripPrice}
                      required={medForm.unit2Enabled}
                      onChange={(e) => {
                        const value = e.target.value;
                        const price = Number(value);
                        const factor = Math.max(1, Number(medForm.unit2Factor) || 1);
                        if (!medForm.unit3Enabled && autoUnitPrices && value.trim() !== '' && Number.isFinite(price)) {
                          setMedForm({ ...medForm, stripPrice: value, tabletPrice: (price / factor).toFixed(2) });
                        } else {
                          setAutoUnitPrices(false);
                          setMedForm({ ...medForm, stripPrice: value });
                        }
                      }}
                      className="w-full px-2 py-1.5 font-mono border border-[#E2E8F0] rounded"
                    />}
                    {medForm.unit3Enabled && <input
                      type="number"
                      step="0.01"
                      placeholder={medForm.unit3Name || 'Unit 3'}
                      value={medForm.boxPrice}
                      required={medForm.unit3Enabled}
                      onChange={(e) => {
                        const value = e.target.value;
                        const price = Number(value);
                        const strips = Math.max(1, Number(medForm.boxToStrip) || 1);
                        const tablets = Math.max(1, Number(medForm.stripToTablet) || 1);
                        setMedForm((current) => ({ ...current, boxPrice: value,
                          ...(autoUnitPrices && value.trim() !== '' && Number.isFinite(price) && price >= 0
                            ? { stripPrice: (price / strips).toFixed(2), tabletPrice: (price / (strips * tablets)).toFixed(2) } : {}) }));
                      }}
                      className="w-full px-2 py-1.5 font-mono border border-[#E2E8F0] rounded"
                    />}
                  </div>
                </div>
              </div>

              {/* LEVEL 2: More Options */}
              <div className="border-t border-[#E2E8F0] pt-3">
                <button
                  type="button"
                  onClick={() => setShowMoreOptions((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#3978D5] cursor-pointer"
                >
                  <ChevronDown className={`w-4 h-4 transition-transform ${showMoreOptions ? 'rotate-180' : ''}`} />
                  {showMoreOptions ? 'Hide More Options' : 'More Options (Brand, Category, Rack, Supplier)'}
                </button>
                {showMoreOptions && (
                  <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold text-[#172B4D] mb-1">Brand</label>
                      <input
                        value={medForm.brand}
                        onChange={(e) => setMedForm({ ...medForm, brand: e.target.value })}
                        className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#172B4D] mb-1">Category</label>
                      <select
                        value={medForm.categoryId}
                        onChange={(e) => setMedForm({ ...medForm, categoryId: e.target.value })}
                        className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded bg-white"
                      >
                        <option value="">General</option>
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-[#172B4D] mb-1">Manufacturer</label>
                      <select
                        value={medForm.manufacturerId}
                        onChange={(e) => setMedForm({ ...medForm, manufacturerId: e.target.value })}
                        className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded bg-white"
                      >
                        <option value="">None</option>
                        {manufacturers.map((mf) => (
                          <option key={mf.id} value={mf.id}>{mf.name}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-[#172B4D] mb-1">Default Supplier</label>
                      <select
                        value={medForm.defaultSupplierId}
                        onChange={(e) => setMedForm({ ...medForm, defaultSupplierId: e.target.value })}
                        className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded bg-white"
                      >
                        <option value="">None</option>
                        {suppliers.map((s) => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-[#172B4D] mb-1">Rack Location</label>
                      <input
                        value={medForm.rackLocation}
                        onChange={(e) => setMedForm({ ...medForm, rackLocation: e.target.value })}
                        className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#172B4D] mb-1">Low Stock Alert (Tablets)</label>
                      <input
                        type="number"
                        value={medForm.minStockBase}
                        onChange={(e) => setMedForm({ ...medForm, minStockBase: e.target.value })}
                        className="w-full px-2.5 py-1.5 font-mono border border-[#E2E8F0] rounded"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* LEVEL 3: Advanced / Opening Stock */}
              <div className="border-t border-[#E2E8F0] pt-3">
                <button
                  type="button"
                  onClick={() => setShowAdvancedOptions((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#64748B] cursor-pointer"
                >
                  <ChevronDown className={`w-4 h-4 transition-transform ${showAdvancedOptions ? 'rotate-180' : ''}`} />
                  {showAdvancedOptions ? 'Hide Advanced Settings' : 'Advanced (Tax %, Status & Opening Stock Batch)'}
                </button>
                {showAdvancedOptions && (
                  <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold text-[#172B4D] mb-1">Tax %</label>
                      <input
                        type="number"
                        step="0.1"
                        value={medForm.taxPercent}
                        onChange={(e) => setMedForm({ ...medForm, taxPercent: e.target.value })}
                        className="w-full px-2.5 py-1.5 font-mono border border-[#E2E8F0] rounded"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#172B4D] mb-1">Status</label>
                      <select
                        value={medForm.status}
                        onChange={(e) => setMedForm({ ...medForm, status: e.target.value })}
                        className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded bg-white"
                      >
                        <option value="ACTIVE">Active</option>
                        <option value="INACTIVE">Inactive</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-[#172B4D] mb-1">Description</label>
                      <input
                        value={medForm.description}
                        onChange={(e) => setMedForm({ ...medForm, description: e.target.value })}
                        className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded"
                      />
                    </div>
                    {!editingMed && (
                      <>
                        <div>
                          <label className="block font-semibold text-[#172B4D] mb-1">Opening Stock ({medForm.unit3Enabled ? medForm.unit3Name : medForm.unit2Enabled ? medForm.unit2Name : medForm.baseUnitName})</label>
                          <input
                            type="number"
                            min={0}
                            value={medForm.openingBoxes}
                            onChange={(e) => setMedForm({ ...medForm, openingBoxes: e.target.value })}
                            className="w-full px-2.5 py-1.5 font-mono border border-[#E2E8F0] rounded"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-[#172B4D] mb-1">Opening Batch #</label>
                          <input
                            value={medForm.openingBatchNumber}
                            onChange={(e) => setMedForm({ ...medForm, openingBatchNumber: e.target.value })}
                            className="w-full px-2.5 py-1.5 font-mono border border-[#E2E8F0] rounded"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-[#172B4D] mb-1">Opening Expiry</label>
                          <input
                            type="date"
                            value={medForm.openingExpiryDate}
                            onChange={(e) => setMedForm({ ...medForm, openingExpiryDate: e.target.value })}
                            className="w-full px-2.5 py-1.5 font-mono border border-[#E2E8F0] rounded"
                          />
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="px-5 py-3 border-t border-[#E2E8F0] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowMedForm(false)}
                className="px-3.5 py-1.5 text-xs border border-[#E2E8F0] rounded text-[#64748B] cursor-pointer"
              >
                Cancel (Esc)
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-semibold text-white bg-[#3978D5] rounded hover:bg-[#2D63B5] cursor-pointer"
              >
                {editingMed ? 'Save Changes (Ctrl+S)' : 'Save Medicine (Ctrl+S)'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
