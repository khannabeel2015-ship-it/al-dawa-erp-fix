import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Download, Plus, Edit2, Search } from 'lucide-react';
import { apiFetch, downloadCsv, formatPkr, toPaisas, getBusinessDateString } from '../lib/api';
import type { CashbookEntry, Customer, Expense, LedgerTransaction, Supplier } from '../types';

interface AccountsModulesProps {
  mode: 'customers' | 'suppliers' | 'expenses' | 'cashbook';
  initialSubTab?: string;
  isAdmin?: boolean;
}

const EXPENSE_CATEGORIES = ['Rent', 'Electricity', 'Salaries', 'Internet', 'Maintenance', 'Transportation', 'Miscellaneous'];

export function AccountsModules({ mode, initialSubTab, isAdmin = false }: AccountsModulesProps) {
  const [custTab, setCustTab] = useState<'LIST' | 'LEDGER' | 'PAYMENT'>('LIST');
  const [suppTab, setSuppTab] = useState<'LIST' | 'LEDGER' | 'PAYMENT'>('LIST');

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [cashbook, setCashbook] = useState<CashbookEntry[]>([]);
  const [cashControl, setCashControl] = useState<{ currentCashPaisas: number; resetAt: string | null; openingBalanceSetAt: string | null } | null>(null);
  const [openingCashAmount, setOpeningCashAmount] = useState('');
  const [cashControlBusy, setCashControlBusy] = useState(false);
  const [custLedger, setCustLedger] = useState<LedgerTransaction[]>([]);
  const [suppLedger, setSuppLedger] = useState<LedgerTransaction[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCustId, setSelectedCustId] = useState('');
  const [selectedSuppId, setSelectedSuppId] = useState('');
  const [cbMethodFilter, setCbMethodFilter] = useState('');

  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const [showCustModal, setShowCustModal] = useState(false);
  const [editingCust, setEditingCust] = useState<Customer | null>(null);
  const [custForm, setCustForm] = useState({ name: '', phone: '', address: '', opening: '0', limit: '0', notes: '' });

  const [cpCustId, setCpCustId] = useState('');
  const [cpAmount, setCpAmount] = useState('');
  const [cpMethod, setCpMethod] = useState<'CASH' | 'CARD' | 'BANK'>('CASH');
  const [cpNotes, setCpNotes] = useState('');

  const [showSuppModal, setShowSuppModal] = useState(false);
  const [editingSupp, setEditingSupp] = useState<Supplier | null>(null);
  const [suppForm, setSuppForm] = useState({ name: '', company: '', contactPerson: '', phone: '', address: '', opening: '0', notes: '' });

  const [spSuppId, setSpSuppId] = useState('');
  const [spAmount, setSpAmount] = useState('');
  const [spMethod, setSpMethod] = useState<'CASH' | 'BANK'>('CASH');
  const [spNotes, setSpNotes] = useState('');
  const [supplierPayments, setSupplierPayments] = useState<Array<{ paymentRef: string; amountPaisas: number; paymentMethod: 'CASH' | 'BANK'; notes: string; paymentDate: string }>>([]);
  const [editingSupplierPaymentRef, setEditingSupplierPaymentRef] = useState('');
  const [spDate, setSpDate] = useState(getBusinessDateString());

  const [editingExp, setEditingExp] = useState<Expense | null>(null);
  const [expForm, setExpForm] = useState({
    category: 'Electricity',
    title: '',
    amount: '',
    paymentMethod: 'CASH',
    expenseDate: getBusinessDateString(),
    notes: '',
  });

  const resetCashInHand = async () => {
    if (!window.confirm('Reset Cash in Hand to Rs. 0.00? Existing cashbook entries will be kept as historical records. This can be done only once.')) return;
    setCashControlBusy(true); setErr(''); setMsg('');
    try {
      await apiFetch('/api/cashbook/balance-reset', { method: 'POST', body: JSON.stringify({}) });
      setMsg('Cash in Hand baseline has been reset to Rs. 0.00. Your old records are preserved.');
      await loadAll();
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not reset Cash in Hand.'); }
    finally { setCashControlBusy(false); }
  };

  const saveOpeningCash = async () => {
    const amount = Number(openingCashAmount);
    if (!Number.isFinite(amount) || amount <= 0) { setErr('Enter the actual cash counted in the drawer.'); return; }
    if (!window.confirm(`Save Rs. ${amount.toFixed(2)} as the one-time existing pharmacy opening cash balance?`)) return;
    setCashControlBusy(true); setErr(''); setMsg('');
    try {
      await apiFetch('/api/cashbook/opening-balance', { method: 'POST', body: JSON.stringify({ amountPaisas: toPaisas(amount) }) });
      setOpeningCashAmount('');
      setMsg('One-time opening cash balance saved. Cash in Hand has been updated.');
      await loadAll();
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not save opening cash balance.'); }
    finally { setCashControlBusy(false); }
  };

  const searchRef = useRef<HTMLInputElement>(null);

  const loadAll = async () => {
    const [custs, supps, exps, cb] = await Promise.all([
      apiFetch<Customer[]>('/api/customers'),
      apiFetch<Supplier[]>('/api/suppliers'),
      apiFetch<Expense[]>('/api/expenses'),
      apiFetch<CashbookEntry[]>(`/api/cashbook${cbMethodFilter ? `?method=${cbMethodFilter}` : ''}`),
    ]);
    setCustomers(custs);
    setSuppliers(supps);
    setExpenses(exps);
    setCashbook(cb);
    if (mode === 'cashbook') {
      const control = await apiFetch<{ currentCashPaisas: number; resetAt: string | null; openingBalanceSetAt: string | null }>('/api/cashbook/balance-control');
      setCashControl(control);
    }

    const namedCusts = custs.filter((c) => !c.isWalkIn);
    const activeCustId = selectedCustId || (namedCusts[0] ? String(namedCusts[0].id) : '');
    if (!selectedCustId && activeCustId) setSelectedCustId(activeCustId);
    if (!cpCustId && activeCustId) setCpCustId(activeCustId);
    if (activeCustId) {
      const l = await apiFetch<LedgerTransaction[]>(`/api/customers/${activeCustId}/ledger`);
      setCustLedger(l);
    }

    const activeSuppId = selectedSuppId || (supps[0] ? String(supps[0].id) : '');
    if (!selectedSuppId && activeSuppId) setSelectedSuppId(activeSuppId);
    if (!spSuppId && activeSuppId) setSpSuppId(activeSuppId);
    if (activeSuppId) {
      const sl = await apiFetch<LedgerTransaction[]>(`/api/suppliers/${activeSuppId}/ledger`);
      setSuppLedger(sl);
    }
    if (activeSuppId) {
      const payments = await apiFetch<Array<{ paymentRef: string; amountPaisas: number; paymentMethod: 'CASH' | 'BANK'; notes: string; paymentDate: string }>>(`/api/suppliers/${activeSuppId}/payments`);
      setSupplierPayments(payments);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [mode, cbMethodFilter]);

  useEffect(() => {
    if (mode === 'customers') {
      if (initialSubTab === 'LEDGER' || initialSubTab === 'PAYMENT' || initialSubTab === 'LIST') {
        setCustTab(initialSubTab);
      } else {
        setCustTab('LIST');
      }
    } else if (mode === 'suppliers') {
      if (initialSubTab === 'LEDGER' || initialSubTab === 'PAYMENT' || initialSubTab === 'LIST') {
        setSuppTab(initialSubTab);
      } else {
        setSuppTab('LIST');
      }
    }
  }, [mode, initialSubTab]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (e.ctrlKey && e.key.toLowerCase() === 'n') {
        if (mode === 'customers') {
          e.preventDefault();
          setEditingCust(null);
          setCustForm({ name: '', phone: '', address: '', opening: '0', limit: '10000', notes: '' });
          setShowCustModal(true);
        } else if (mode === 'suppliers') {
          e.preventDefault();
          setEditingSupp(null);
          setSuppForm({ name: '', company: '', contactPerson: '', phone: '', address: '', opening: '0', notes: '' });
          setShowSuppModal(true);
        }
      } else if (e.key === 'Escape') {
        setShowCustModal(false);
        setShowSuppModal(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode]);

  useEffect(() => {
    if (selectedCustId) {
      void apiFetch<LedgerTransaction[]>(`/api/customers/${selectedCustId}/ledger`).then(setCustLedger);
    }
  }, [selectedCustId]);

  useEffect(() => {
    if (selectedSuppId) {
      void apiFetch<LedgerTransaction[]>(`/api/suppliers/${selectedSuppId}/ledger`).then(setSuppLedger);
    }
  }, [selectedSuppId]);
  useEffect(() => {
    if (selectedSuppId) void apiFetch<Array<{ paymentRef: string; amountPaisas: number; paymentMethod: 'CASH' | 'BANK'; notes: string; paymentDate: string }>>(`/api/suppliers/${selectedSuppId}/payments`).then(setSupplierPayments);
    else setSupplierPayments([]);
  }, [selectedSuppId]);

  const handleSaveCustomer = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const payload = {
        name: custForm.name,
        phone: custForm.phone,
        address: custForm.address,
        openingBalancePaisas: toPaisas(custForm.opening),
        creditLimitPaisas: toPaisas(custForm.limit),
        notes: custForm.notes,
      };
      if (editingCust) {
        await apiFetch(`/api/customers/${editingCust.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        setMsg(`Updated customer ${custForm.name}`);
      } else {
        await apiFetch('/api/customers', { method: 'POST', body: JSON.stringify(payload) });
        setMsg(`Added customer ${custForm.name}`);
      }
      setShowCustModal(false);
      await loadAll();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const handleCollectCustomerPayment = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const res = await apiFetch<{ paymentRef: string }>(`/api/customers/${cpCustId}/payments`, {
        method: 'POST',
        body: JSON.stringify({ amountPaisas: toPaisas(cpAmount), paymentMethod: cpMethod, notes: cpNotes }),
      });
      setMsg(`Received customer payment (${res.paymentRef}) and updated cashbook & ledger.`);
      setCpAmount('');
      setCpNotes('');
      await loadAll();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const handleSaveSupplier = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const payload = {
        name: suppForm.name,
        company: suppForm.company,
        contactPerson: suppForm.contactPerson,
        phone: suppForm.phone,
        address: suppForm.address,
        openingPayablePaisas: toPaisas(suppForm.opening),
        notes: suppForm.notes,
      };
      if (editingSupp) {
        await apiFetch(`/api/suppliers/${editingSupp.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        setMsg(`Updated supplier ${suppForm.name}`);
      } else {
        await apiFetch('/api/suppliers', { method: 'POST', body: JSON.stringify(payload) });
        setMsg(`Added supplier ${suppForm.name}`);
      }
      setShowSuppModal(false);
      await loadAll();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const handlePaySupplier = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const res = await apiFetch<{ paymentRef: string }>(`/api/suppliers/${spSuppId}/payments`, {
        method: 'POST',
        body: JSON.stringify({ amountPaisas: toPaisas(spAmount), paymentMethod: spMethod, notes: spNotes }),
      });
      setMsg(`Paid supplier (${res.paymentRef}) and updated cashbook & ledger.`);
      setSpAmount('');
      setSpNotes('');
      await loadAll();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const handleEditSupplierPayment = async (e: FormEvent) => {
    e.preventDefault(); setErr('');
    try {
      await apiFetch(`/api/suppliers/${spSuppId}/payments/${editingSupplierPaymentRef}`, { method: 'PUT', body: JSON.stringify({ amountPaisas: toPaisas(spAmount), paymentMethod: spMethod, notes: spNotes, paymentDate: spDate }) });
      setMsg(`Updated supplier payment ${editingSupplierPaymentRef}; supplier due and cashbook were updated.`);
      setEditingSupplierPaymentRef(''); setSpAmount(''); setSpNotes(''); setSpDate(getBusinessDateString());
      await loadAll();
    } catch (e2) { setErr((e2 as Error).message); }
  };

  const handleSaveExpense = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const payload = {
        category: expForm.category,
        title: expForm.title,
        amountPaisas: toPaisas(expForm.amount),
        paymentMethod: expForm.paymentMethod,
        expenseDate: expForm.expenseDate,
        notes: expForm.notes,
      };
      if (editingExp) {
        await apiFetch(`/api/expenses/${editingExp.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        setMsg(`Updated expense ${expForm.title}.`);
      } else {
        await apiFetch('/api/expenses', { method: 'POST', body: JSON.stringify(payload) });
        setMsg(`Added expense ${expForm.title} and updated cashbook.`);
      }
      setEditingExp(null);
      setExpForm({
        category: 'Electricity',
        title: '',
        amount: '',
        paymentMethod: 'CASH',
        expenseDate: getBusinessDateString(),
        notes: '',
      });
      await loadAll();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) => c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q));
  }, [customers, searchQuery]);

  const filteredSuppliers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return suppliers;
    return suppliers.filter((s) => s.name.toLowerCase().includes(q) || s.phone.toLowerCase().includes(q));
  }, [suppliers, searchQuery]);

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

      {/* CUSTOMERS SUB-TABS */}
      {mode === 'customers' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-1.5 flex flex-wrap gap-1">
          {([
            { id: 'LIST', label: 'Customers List' },
            { id: 'PAYMENT', label: 'Receive Payment' },
            { id: 'LEDGER', label: 'Customer Ledger' },
          ] as const).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setCustTab(t.id)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded cursor-pointer ${
                custTab === t.id ? 'bg-[#172B4D] text-white' : 'text-[#64748B] hover:text-[#172B4D] hover:bg-[#F3F5F9]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {/* SUPPLIERS SUB-TABS */}
      {mode === 'suppliers' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-1.5 flex flex-wrap gap-1">
          {([
            { id: 'LIST', label: 'Suppliers List' },
            { id: 'PAYMENT', label: 'Pay Supplier' },
            { id: 'LEDGER', label: 'Supplier Ledger' },
          ] as const).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSuppTab(t.id)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded cursor-pointer ${
                suppTab === t.id ? 'bg-[#172B4D] text-white' : 'text-[#64748B] hover:text-[#172B4D] hover:bg-[#F3F5F9]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {mode === 'customers' && custTab === 'LIST' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#172B4D]">Customers &amp; Customer Due</h2>
              <p className="text-xs text-[#64748B]">Track credit accounts, limits, and balances due (Ctrl+N to add)</p>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  ref={searchRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search customer (Ctrl+F)..."
                  className="pl-8 pr-3 py-1.5 text-xs border border-[#E2E8F0] rounded w-52"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingCust(null);
                  setCustForm({ name: '', phone: '', address: '', opening: '0', limit: '10000', notes: '' });
                  setShowCustModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#3978D5] rounded cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Customer (Ctrl+N)
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="text-left px-4 py-2.5">Customer</th>
                  <th className="text-left px-3 py-2.5">Phone / Address</th>
                  <th className="text-right px-3 py-2.5">Total Billed</th>
                  <th className="text-right px-3 py-2.5">Total Paid</th>
                  <th className="text-right px-3 py-2.5">Credit Limit</th>
                  <th className="text-right px-3 py-2.5">Customer Due</th>
                  <th className="text-right px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredCustomers.map((c) => (
                  <tr key={c.id} className="hover:bg-[#F3F5F9]/60">
                    <td className="px-4 py-2.5 font-semibold text-[#172B4D]">{c.name}</td>
                    <td className="px-3 py-2.5 text-[#64748B]">
                      <div>{c.phone}</div>
                      <div className="text-[11px]">{c.address}</div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatPkr(c.totalPurchasesPaisas)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#16A34A]">{formatPkr(c.totalPaymentsPaisas)}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {c.creditLimitPaisas > 0 ? formatPkr(c.creditLimitPaisas) : '-'}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-mono tabular-nums font-bold ${
                        c.currentBalancePaisas > 0 ? 'text-[#D97706]' : 'text-[#172B4D]'
                      }`}
                    >
                      {formatPkr(c.currentBalancePaisas)}
                    </td>
                    <td className="px-4 py-2.5 text-right space-x-2">
                      {!c.isWalkIn && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setCpCustId(String(c.id));
                              setCustTab('PAYMENT');
                            }}
                            className="text-[#16A34A] font-medium hover:underline cursor-pointer"
                          >
                            Receive Pay
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCust(c);
                              setCustForm({
                                name: c.name,
                                phone: c.phone,
                                address: c.address,
                                opening: (c.openingBalancePaisas / 100).toString(),
                                limit: (c.creditLimitPaisas / 100).toString(),
                                notes: c.notes,
                              });
                              setShowCustModal(true);
                            }}
                            className="inline-flex items-center gap-1 text-[#3978D5] hover:underline cursor-pointer"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                            Edit
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {mode === 'customers' && custTab === 'LEDGER' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#172B4D]">Customer Ledger</h2>
              <p className="text-xs text-[#64748B]">Credit sales, returns, and received payments</p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={selectedCustId}
                onChange={(e) => setSelectedCustId(e.target.value)}
                className="px-3 py-1.5 text-xs border border-[#E2E8F0] rounded bg-white"
              >
                {customers
                  .filter((c) => !c.isWalkIn)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} — Due: {formatPkr(c.currentBalancePaisas)}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                onClick={() =>
                  downloadCsv(
                    'customer_ledger.csv',
                    ['Date', 'Reference', 'Type', 'DebitPKR', 'CreditPKR', 'BalancePKR', 'Notes'],
                    custLedger.map((l) => [
                      l.createdAt.slice(0, 10),
                      l.txRef,
                      l.txType,
                      (l.debitPaisas / 100).toFixed(2),
                      (l.creditPaisas / 100).toFixed(2),
                      (l.runningBalancePaisas / 100).toFixed(2),
                      l.notes,
                    ])
                  )
                }
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs border border-[#E2E8F0] rounded hover:bg-[#F3F5F9] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            </div>
          </div>
          <table className="w-full text-xs">
            <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
              <tr>
                <th className="text-left px-4 py-2.5">Date</th>
                <th className="text-left px-3 py-2.5">Ref</th>
                <th className="text-left px-3 py-2.5">Type</th>
                <th className="text-left px-3 py-2.5">Notes</th>
                <th className="text-right px-3 py-2.5">Billed (+)</th>
                <th className="text-right px-3 py-2.5">Paid (-)</th>
                <th className="text-right px-4 py-2.5">Customer Due</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {custLedger.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-[#64748B]">No entries for this customer yet.</td>
                </tr>
              ) : (
                custLedger.map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-2 font-mono text-[#64748B]">{l.createdAt.slice(0, 10)}</td>
                    <td className="px-3 py-2 font-mono text-[#172B4D]">{l.txRef}</td>
                    <td className="px-3 py-2 font-mono text-[11px]">{l.txType}</td>
                    <td className="px-3 py-2 text-[#64748B]">{l.notes}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{l.debitPaisas ? formatPkr(l.debitPaisas) : '-'}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[#16A34A]">
                      {l.creditPaisas ? formatPkr(l.creditPaisas) : '-'}
                    </td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums font-bold">{formatPkr(l.runningBalancePaisas)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {mode === 'customers' && custTab === 'PAYMENT' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form onSubmit={handleCollectCustomerPayment} className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3 h-fit">
            <div>
              <h2 className="text-sm font-bold text-[#172B4D]">Receive Payment</h2>
              <p className="text-xs text-[#64748B]">Collect money against Customer Due</p>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Customer Account</label>
              <select
                autoFocus
                value={cpCustId}
                onChange={(e) => setCpCustId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-[#E2E8F0] rounded bg-white"
              >
                {customers
                  .filter((c) => !c.isWalkIn)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} (Due: {formatPkr(c.currentBalancePaisas)})
                    </option>
                  ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Amount (PKR)</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={cpAmount}
                  onChange={(e) => setCpAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Method</label>
                <select
                  value={cpMethod}
                  onChange={(e) => setCpMethod(e.target.value as 'CASH' | 'CARD' | 'BANK')}
                  className="w-full px-3 py-2 text-xs border border-[#E2E8F0] rounded bg-white"
                >
                  <option value="CASH">Cash</option>
                  <option value="CARD">Card</option>
                  <option value="BANK">Bank Transfer</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Notes</label>
              <input
                value={cpNotes}
                onChange={(e) => setCpNotes(e.target.value)}
                placeholder="Receipt reference or remarks"
                className="w-full px-3 py-2 text-xs border border-[#E2E8F0] rounded"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-[#3978D5] hover:bg-[#2D63B5] rounded cursor-pointer"
            >
              Save Payment Receipt
            </button>
          </form>

          <div className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E2E8F0]">
              <h3 className="text-sm font-bold text-[#172B4D]">Customer Due Summary</h3>
            </div>
            <table className="w-full text-xs">
              <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="text-left px-4 py-2">Customer</th>
                  <th className="text-left px-3 py-2">Phone</th>
                  <th className="text-right px-4 py-2">Customer Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {customers
                  .filter((c) => !c.isWalkIn)
                  .map((c) => (
                    <tr key={c.id}>
                      <td className="px-4 py-2.5 font-semibold text-[#172B4D]">{c.name}</td>
                      <td className="px-3 py-2.5 font-mono text-[#64748B]">{c.phone}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold text-[#D97706]">
                        {formatPkr(c.currentBalancePaisas)}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {mode === 'suppliers' && suppTab === 'LIST' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#172B4D]">Suppliers &amp; Supplier Due</h2>
              <p className="text-xs text-[#64748B]">Pharmaceutical distributors and balances owed (Ctrl+N to add)</p>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  ref={searchRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search supplier (Ctrl+F)..."
                  className="pl-8 pr-3 py-1.5 text-xs border border-[#E2E8F0] rounded w-52"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingSupp(null);
                  setSuppForm({ name: '', company: '', contactPerson: '', phone: '', address: '', opening: '0', notes: '' });
                  setShowSuppModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#3978D5] rounded cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Supplier (Ctrl+N)
              </button>
            </div>
          </div>
          <table className="w-full text-xs">
            <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
              <tr>
                <th className="text-left px-4 py-2.5">Supplier</th>
                <th className="text-left px-3 py-2.5">Contact / Phone</th>
                <th className="text-right px-3 py-2.5">Total Purchases</th>
                <th className="text-right px-3 py-2.5">Total Paid</th>
                <th className="text-right px-3 py-2.5">Supplier Due</th>
                <th className="text-right px-4 py-2.5">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {filteredSuppliers.map((s) => (
                <tr key={s.id} className="hover:bg-[#F3F5F9]/60">
                  <td className="px-4 py-2.5">
                    <div className="font-semibold text-[#172B4D]">{s.name}</div>
                    <div className="text-[11px] text-[#64748B]">{s.company}</div>
                  </td>
                  <td className="px-3 py-2.5 text-[#64748B]">
                    <div>{s.contactPerson}</div>
                    <div className="font-mono text-[11px]">{s.phone}</div>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatPkr(s.totalPurchasesPaisas)}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#16A34A]">{formatPkr(s.totalPaymentsPaisas)}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-[#DC2626]">
                    {formatPkr(s.currentPayablePaisas)}
                  </td>
                  <td className="px-4 py-2.5 text-right space-x-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSpSuppId(String(s.id));
                        setSuppTab('PAYMENT');
                      }}
                      className="text-[#16A34A] font-medium hover:underline cursor-pointer"
                    >
                      Pay
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingSupp(s);
                        setSuppForm({
                          name: s.name,
                          company: s.company,
                          contactPerson: s.contactPerson,
                          phone: s.phone,
                          address: s.address,
                          opening: (s.openingPayablePaisas / 100).toString(),
                          notes: s.notes,
                        });
                        setShowSuppModal(true);
                      }}
                      className="inline-flex items-center gap-1 text-[#3978D5] hover:underline cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {mode === 'suppliers' && suppTab === 'LEDGER' && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#172B4D]">Supplier Ledger</h2>
            <select
              value={selectedSuppId}
              onChange={(e) => setSelectedSuppId(e.target.value)}
              className="px-3 py-1.5 text-xs border border-[#E2E8F0] rounded bg-white"
            >
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} — Due: {formatPkr(s.currentPayablePaisas)}
                </option>
              ))}
            </select>
          </div>
          <table className="w-full text-xs">
            <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
              <tr>
                <th className="text-left px-4 py-2.5">Date</th>
                <th className="text-left px-3 py-2.5">Ref</th>
                <th className="text-left px-3 py-2.5">Type</th>
                <th className="text-left px-3 py-2.5">Notes</th>
                <th className="text-right px-3 py-2.5">Paid (-)</th>
                <th className="text-right px-3 py-2.5">Billed (+)</th>
                <th className="text-right px-4 py-2.5">Supplier Due</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {suppLedger.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-2 font-mono text-[#64748B]">{l.createdAt.slice(0, 10)}</td>
                  <td className="px-3 py-2 font-mono">{l.txRef}</td>
                  <td className="px-3 py-2 font-mono text-[11px]">{l.txType}</td>
                  <td className="px-3 py-2 text-[#64748B]">{l.notes}</td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-[#16A34A]">
                    {l.debitPaisas ? formatPkr(l.debitPaisas) : '-'}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                    {l.creditPaisas ? formatPkr(l.creditPaisas) : '-'}
                  </td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums font-bold">{formatPkr(l.runningBalancePaisas)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {mode === 'suppliers' && suppTab === 'PAYMENT' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form onSubmit={editingSupplierPaymentRef ? handleEditSupplierPayment : handlePaySupplier} className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3 h-fit">
            <div>
              <h2 className="text-sm font-bold text-[#172B4D]">{editingSupplierPaymentRef ? "Edit Supplier Payment" : "Pay Supplier"}</h2>
              <p className="text-xs text-[#64748B]">Pay off distributor balances owed</p>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Supplier</label>
              <select
                autoFocus
                value={spSuppId}
                onChange={(e) => setSpSuppId(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-[#E2E8F0] rounded bg-white"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} (Due: {formatPkr(s.currentPayablePaisas)})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Amount (PKR)</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={spAmount}
                  onChange={(e) => setSpAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-[#E2E8F0] rounded"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Method</label>
                <select
                  value={spMethod}
                  onChange={(e) => setSpMethod(e.target.value as 'CASH' | 'BANK')}
                  className="w-full px-3 py-2 text-xs border border-[#E2E8F0] rounded bg-white"
                >
                  <option value="CASH">Cash</option>
                  <option value="BANK">Bank Transfer</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Notes</label>
              <input
                value={spNotes}
                onChange={(e) => setSpNotes(e.target.value)}
                placeholder="Cheque / voucher reference"
                className="w-full px-3 py-2 text-xs border border-[#E2E8F0] rounded"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Payment Date</label>
              <input type="date" required value={spDate} onChange={(e) => setSpDate(e.target.value)} className="w-full px-3 py-2 text-xs border border-[#E2E8F0] rounded" />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-[#3978D5] hover:bg-[#2D63B5] rounded cursor-pointer"
            >
              {editingSupplierPaymentRef ? "Update Supplier Payment" : "Save Supplier Payment"}
            </button>
          </form>

          <div className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E2E8F0]">
              <h3 className="text-sm font-bold text-[#172B4D]">Supplier Due Summary</h3><p className="text-[11px] text-[#64748B] mt-1">Select a payment below to edit it.</p>
            </div>
            <table className="w-full text-xs">
              <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="text-left px-4 py-2">Supplier</th>
                  <th className="text-left px-3 py-2">Phone</th>
                  <th className="text-right px-4 py-2">Supplier Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {suppliers.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-2.5 font-semibold text-[#172B4D]">{s.name}</td>
                    <td className="px-3 py-2.5 font-mono text-[#64748B]">{s.phone}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold text-[#DC2626]">
                      {formatPkr(s.currentPayablePaisas)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="px-4 py-3 border-t border-[#E2E8F0]">
              <h4 className="text-xs font-bold text-[#172B4D] mb-2">Supplier Payment History</h4>
              <div className="overflow-x-auto"><table className="w-full text-xs">
                <thead className="bg-[#F3F5F9] text-[#64748B]"><tr><th className="text-left px-2 py-2">Date</th><th className="text-left px-2 py-2">Reference</th><th className="text-right px-2 py-2">Amount</th><th className="text-left px-2 py-2">Method</th><th className="text-left px-2 py-2">Notes</th><th className="text-right px-2 py-2">Action</th></tr></thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {supplierPayments.map((p) => <tr key={p.paymentRef}>
                    <td className="px-2 py-2">{p.paymentDate}</td><td className="px-2 py-2 font-mono">{p.paymentRef}</td><td className="px-2 py-2 text-right font-mono">{formatPkr(p.amountPaisas)}</td><td className="px-2 py-2">{p.paymentMethod}</td><td className="px-2 py-2">{p.notes || '-'}</td>
                    <td className="px-2 py-2 text-right"><button type="button" onClick={() => { setSpSuppId(selectedSuppId); setEditingSupplierPaymentRef(p.paymentRef); setSpAmount((p.amountPaisas / 100).toFixed(2)); setSpMethod(p.paymentMethod); setSpNotes(p.notes); setSpDate(p.paymentDate); }} className="text-[#3978D5] font-semibold hover:underline">Edit</button></td>
                  </tr>)}
                  {supplierPayments.length === 0 && <tr><td colSpan={6} className="px-2 py-4 text-center text-[#94A3B8]">No standalone payments for this supplier.</td></tr>}
                </tbody>
              </table></div>
            </div>
          </div>
        </div>
      )}

      {mode === 'expenses' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form onSubmit={handleSaveExpense} className="lg:col-span-4 bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3 h-fit">
            <h2 className="text-sm font-bold text-[#172B4D]">{editingExp ? 'Edit Expense' : 'Record Pharmacy Expense'}</h2>
            <div>
              <label className="block text-xs font-semibold mb-1">Category</label>
              <select
                value={expForm.category}
                onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}
                className="w-full px-2.5 py-2 text-xs border border-[#E2E8F0] rounded bg-white"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Title / Description</label>
              <input
                required
                value={expForm.title}
                onChange={(e) => setExpForm({ ...expForm, title: e.target.value })}
                placeholder="e.g., Shop Rent March"
                className="w-full px-2.5 py-2 text-xs border border-[#E2E8F0] rounded"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold mb-1">Amount (PKR)</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={expForm.amount}
                  onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })}
                  className="w-full px-2.5 py-2 text-xs font-mono border border-[#E2E8F0] rounded"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Method</label>
                <select
                  value={expForm.paymentMethod}
                  onChange={(e) => setExpForm({ ...expForm, paymentMethod: e.target.value })}
                  className="w-full px-2.5 py-2 text-xs border border-[#E2E8F0] rounded bg-white"
                >
                  <option value="CASH">Cash</option>
                  <option value="BANK">Bank</option>
                  <option value="CARD">Card</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Date</label>
              <input
                type="date"
                value={expForm.expenseDate}
                onChange={(e) => setExpForm({ ...expForm, expenseDate: e.target.value })}
                className="w-full px-2.5 py-2 text-xs font-mono border border-[#E2E8F0] rounded"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                className="flex-1 py-2 px-4 text-xs font-semibold text-white bg-[#3978D5] hover:bg-[#2D63B5] rounded cursor-pointer"
              >
                {editingExp ? 'Save Update' : 'Add Expense'}
              </button>
              {editingExp && (
                <button
                  type="button"
                  onClick={() => setEditingExp(null)}
                  className="px-3 py-2 text-xs border border-[#E2E8F0] rounded cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>
          </form>

          <div className="lg:col-span-8 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E2E8F0]">
              <h3 className="text-sm font-bold text-[#172B4D]">Expense History</h3>
            </div>
            <table className="w-full text-xs">
              <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="text-left px-3 py-2">Ref</th>
                  <th className="text-left px-3 py-2">Date</th>
                  <th className="text-left px-3 py-2">Category</th>
                  <th className="text-left px-3 py-2">Title</th>
                  <th className="text-left px-3 py-2">Method</th>
                  <th className="text-right px-3 py-2">Amount</th>
                  <th className="text-right px-3 py-2">Edit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {expenses.map((ex) => (
                  <tr key={ex.id}>
                    <td className="px-3 py-2 font-mono">{ex.expenseRef}</td>
                    <td className="px-3 py-2 font-mono text-[#64748B]">{ex.expenseDate}</td>
                    <td className="px-3 py-2">{ex.category}</td>
                    <td className="px-3 py-2 font-medium text-[#172B4D]">{ex.title}</td>
                    <td className="px-3 py-2">{ex.paymentMethod}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-[#DC2626]">
                      {formatPkr(ex.amountPaisas)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingExp(ex);
                          setExpForm({
                            category: ex.category,
                            title: ex.title,
                            amount: (ex.amountPaisas / 100).toString(),
                            paymentMethod: ex.paymentMethod,
                            expenseDate: ex.expenseDate,
                            notes: ex.notes,
                          });
                        }}
                        className="text-[#3978D5] hover:underline cursor-pointer"
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {mode === 'cashbook' && (
        <>
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 mb-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#172B4D]">Cash in Hand Setup</h2>
              <p className="text-xs text-[#64748B] mt-1">Current CIH: <strong>{cashControl ? formatPkr(cashControl.currentCashPaisas) : 'Loading…'}</strong></p>
              <p className="text-xs text-[#64748B] mt-1">This setup keeps old cashbook transactions; it does not delete sales, purchases, or accounts.</p>
            </div>
            {isAdmin && !cashControl?.resetAt && (
              <button type="button" disabled={cashControlBusy || !cashControl} onClick={() => void resetCashInHand()} className="px-3 py-2 rounded bg-[#B45309] text-white text-xs font-semibold disabled:opacity-50">
                {cashControlBusy ? 'Please wait…' : 'Reset CIH to Rs. 0'}
              </button>
            )}
          </div>
          {isAdmin && cashControl?.resetAt && !cashControl.openingBalanceSetAt && (
            <div className="mt-4 border-t border-[#E2E8F0] pt-3">
              <h3 className="text-xs font-bold text-[#172B4D]">One-time Opening Cash Balance</h3>
              <p className="text-xs text-[#64748B] mt-1">After counting the real cash in your drawer, enter it here once. Do this before opening the next business day.</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input type="number" min="0.01" step="0.01" value={openingCashAmount} onChange={(e) => setOpeningCashAmount(e.target.value)} placeholder="Actual cash in drawer (PKR)" className="w-64 px-3 py-2 border border-[#E2E8F0] rounded text-sm font-mono" />
                <button type="button" disabled={cashControlBusy || !openingCashAmount} onClick={() => void saveOpeningCash()} className="px-4 py-2 rounded bg-[#3978D5] text-white text-xs font-semibold disabled:opacity-50">
                  {cashControlBusy ? 'Saving…' : 'Save Opening Cash'}
                </button>
              </div>
            </div>
          )}
          {cashControl?.openingBalanceSetAt && (
            <p className="mt-3 text-xs text-emerald-700 font-semibold">One-time opening cash balance has already been entered. It cannot be entered again.</p>
          )}
          {msg && <p className="mt-3 text-xs text-emerald-700">{msg}</p>}
          {err && <p className="mt-3 text-xs text-red-700">{err}</p>}
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#172B4D]">Cashbook</h2>
              <p className="text-xs text-[#64748B]">Daily cash, card, and bank movements with running balance</p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={cbMethodFilter}
                onChange={(e) => setCbMethodFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded bg-white"
              >
                <option value="">All Payment Methods</option>
                <option value="CASH">Cash Only</option>
                <option value="CARD">Card Only</option>
                <option value="BANK">Bank Only</option>
              </select>
              <button
                type="button"
                onClick={() =>
                  downloadCsv(
                    'cashbook.csv',
                    ['Ref', 'Date', 'Type', 'Direction', 'Method', 'AmountPKR', 'RunningBalancePKR', 'Description'],
                    cashbook.map((c) => [
                      c.txRef,
                      c.txDate,
                      c.txType,
                      c.direction,
                      c.paymentMethod,
                      (c.amountPaisas / 100).toFixed(2),
                      ((c.runningBalancePaisas || 0) / 100).toFixed(2),
                      c.description,
                    ])
                  )
                }
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs border border-[#E2E8F0] rounded hover:bg-[#F3F5F9] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="text-left px-4 py-2.5">Ref</th>
                  <th className="text-left px-3 py-2.5">Date</th>
                  <th className="text-left px-3 py-2.5">Type / Method</th>
                  <th className="text-left px-3 py-2.5">Description</th>
                  <th className="text-right px-3 py-2.5">Cash In (+)</th>
                  <th className="text-right px-3 py-2.5">Cash Out (-)</th>
                  <th className="text-right px-4 py-2.5">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {cashbook.map((c) => (
                  <tr key={c.id} className="hover:bg-[#F3F5F9]/50">
                    <td className="px-4 py-2 font-mono text-[#172B4D]">{c.txRef}</td>
                    <td className="px-3 py-2 font-mono text-[#64748B]">{c.txDate}</td>
                    <td className="px-3 py-2 font-mono text-[11px]">{c.txType} · {c.paymentMethod}</td>
                    <td className="px-3 py-2 text-[#64748B]">{c.description}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[#16A34A]">
                      {c.direction === 'IN' ? formatPkr(c.amountPaisas) : '-'}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[#DC2626]">
                      {c.direction === 'OUT' ? formatPkr(c.amountPaisas) : '-'}
                    </td>
                    <td className="px-4 py-2 text-right font-mono tabular-nums font-bold">
                      {formatPkr(c.runningBalancePaisas || 0)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        </>
      )}

      {showCustModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#172B4D]/45 p-4">
          <form onSubmit={handleSaveCustomer} className="bg-white border border-[#E2E8F0] rounded-lg shadow-xl w-full max-w-md p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-[#172B4D]">{editingCust ? 'Edit Customer' : 'Add Customer'}</h3>
            <div>
              <label className="block font-semibold mb-1">Full Name *</label>
              <input
                autoFocus
                required
                value={custForm.name}
                onChange={(e) => setCustForm({ ...custForm, name: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Phone</label>
              <input
                value={custForm.phone}
                onChange={(e) => setCustForm({ ...custForm, phone: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Address</label>
              <input
                value={custForm.address}
                onChange={(e) => setCustForm({ ...custForm, address: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              {!editingCust && (
                <div>
                  <label className="block font-semibold mb-1">Opening Due (PKR)</label>
                  <input
                    type="number"
                    value={custForm.opening}
                    onChange={(e) => setCustForm({ ...custForm, opening: e.target.value })}
                    className="w-full px-2.5 py-1.5 font-mono border border-[#E2E8F0] rounded"
                  />
                </div>
              )}
              <div>
                <label className="block font-semibold mb-1">Credit Limit (PKR)</label>
                <input
                  type="number"
                  value={custForm.limit}
                  onChange={(e) => setCustForm({ ...custForm, limit: e.target.value })}
                  className="w-full px-2.5 py-1.5 font-mono border border-[#E2E8F0] rounded"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowCustModal(false)} className="px-3 py-1.5 border border-[#E2E8F0] rounded cursor-pointer">
                Cancel (Esc)
              </button>
              <button type="submit" className="px-4 py-1.5 font-semibold text-white bg-[#3978D5] rounded cursor-pointer">
                Save Customer
              </button>
            </div>
          </form>
        </div>
      )}

      {showSuppModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#172B4D]/45 p-4">
          <form onSubmit={handleSaveSupplier} className="bg-white border border-[#E2E8F0] rounded-lg shadow-xl w-full max-w-md p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-[#172B4D]">{editingSupp ? 'Edit Supplier' : 'Add Supplier'}</h3>
            <div>
              <label className="block font-semibold mb-1">Supplier Name *</label>
              <input
                autoFocus
                required
                value={suppForm.name}
                onChange={(e) => setSuppForm({ ...suppForm, name: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold mb-1">Company</label>
                <input
                  value={suppForm.company}
                  onChange={(e) => setSuppForm({ ...suppForm, company: e.target.value })}
                  className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Contact Person</label>
                <input
                  value={suppForm.contactPerson}
                  onChange={(e) => setSuppForm({ ...suppForm, contactPerson: e.target.value })}
                  className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-semibold mb-1">Phone</label>
                <input
                  value={suppForm.phone}
                  onChange={(e) => setSuppForm({ ...suppForm, phone: e.target.value })}
                  className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded"
                />
              </div>
              {!editingSupp && (
                <div>
                  <label className="block font-semibold mb-1">Opening Supplier Due (PKR)</label>
                  <input
                    type="number"
                    value={suppForm.opening}
                    onChange={(e) => setSuppForm({ ...suppForm, opening: e.target.value })}
                    className="w-full px-2.5 py-1.5 font-mono border border-[#E2E8F0] rounded"
                  />
                </div>
              )}
            </div>
            <div>
              <label className="block font-semibold mb-1">Address</label>
              <input
                value={suppForm.address}
                onChange={(e) => setSuppForm({ ...suppForm, address: e.target.value })}
                className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowSuppModal(false)} className="px-3 py-1.5 border border-[#E2E8F0] rounded cursor-pointer">
                Cancel (Esc)
              </button>
              <button type="submit" className="px-4 py-1.5 font-semibold text-white bg-[#3978D5] rounded cursor-pointer">
                Save Supplier
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
