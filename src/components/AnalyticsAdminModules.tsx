import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Download, Printer, ShieldCheck, DatabaseBackup, RefreshCw } from 'lucide-react';
import { apiFetch, downloadCsv, formatPkr, getBusinessDateString, addDaysToDateString } from '../lib/api';
import type { AppSettings, AuditLog, BackupRecord, PermissionKey, Role, User } from '../types';

interface AnalyticsAdminModulesProps {
  mode: 'reports' | 'backup' | 'settings' | 'users';
  initialSubTab?: string;
  settings: AppSettings;
  onSettingsUpdated: (s: AppSettings) => void;
}

const ALL_PERMS: PermissionKey[] = [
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

interface ReportPayload {
  salesByMed: Array<{ name: string; generic_name: string; qty_base: number; revenue_paisas: number; cogs_paisas: number }>;
  salesByCashier: Array<{ cashier_name: string; invoice_count: number; total_paisas: number }>;
  salesSummary: { gross_sales: number; discounts: number; taxes: number; net_billed: number; cogs: number };
  returnsSummary: { returns_net_sales: number; reversed_cogs: number };
  expensesByCategory: Array<{ category: string; total_paisas: number; count: number }>;
  categorySales: Array<{ category: string; revenue_paisas: number }>;
  paymentMethodBreakdown: Array<{ payment_method: string; count: number; total_paisas: number }>;
  fastMoving: Array<{ id: number; name: string; strength: string; sold_base: number; revenue_paisas: number; stock_base: number }>;
  slowMoving: Array<{ id: number; name: string; strength: string; sold_base: number; revenue_paisas: number; stock_base: number }>;
  purchasesSummary: { invoice_count: number; total_paisas: number; paid_paisas: number };
  financialPosition: { cash_in_hand: number; receivables: number; payables: number; stock_value: number };
  stockHealth: { out_of_stock: number; low_stock: number; healthy_stock: number };
  expirySummary: { expired_batches: number; expiring_batches: number };
  expiryBatches: Array<{ medicine_name: string; batch_number: string; expiry_date: string; qty_base: number; value_paisas: number }>;
  customerBalances: Array<{ id: number; name: string; phone: string; balance_paisas: number }>;
  supplierBalances: Array<{ id: number; name: string; phone: string; balance_paisas: number }>;
  salesTrend: Array<{ period: string; bills: number; net_sales_paisas: number; tax_paisas: number; cogs_paisas: number }>;
  cashFlow: Array<{ direction: string; payment_method: string; entries: number; total_paisas: number }>;
  taxSummary: { sales_tax_paisas: number; purchase_tax_paisas: number };
}

export function AnalyticsAdminModules({ mode, initialSubTab, settings, onSettingsUpdated }: AnalyticsAdminModulesProps) {
  const [reportTab, setReportTab] = useState<'SUMMARY' | 'VELOCITY' | 'TRENDS' | 'INVENTORY' | 'ACCOUNTS' | 'TAX' | 'CATEGORY'>('SUMMARY');
  const [userTab, setUserTab] = useState<'USERS' | 'AUDIT'>('USERS');

  const [periodPreset, setPeriodPreset] = useState<'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom'>('monthly');
  const [fromDate, setFromDate] = useState(addDaysToDateString(getBusinessDateString(), -30));
  const [toDate, setToDate] = useState(getBusinessDateString());
  const [report, setReport] = useState<ReportPayload | null>(null);

  const [users, setUsers] = useState<User[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [showDisabledUsers, setShowDisabledUsers] = useState(false);
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [integrityResult, setIntegrityResult] = useState<{ sqliteIntegrity: string; foreignKeyViolations: number; checkedAt: string } | null>(null);
  const [pendingRestore, setPendingRestore] = useState<{ id: number; name: string } | null>(null);
  const [pendingFileRestore, setPendingFileRestore] = useState<File | null>(null);
  const restoreFileInputRef = useRef<HTMLInputElement>(null);

  const [newUser, setNewUser] = useState({ username: '', fullName: '', password: '', roleId: '' });
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [editUserForm, setEditUserForm] = useState({ fullName: '', roleId: '', newPassword: '' });
  const [newRoleName, setNewRoleName] = useState('');
  const [newRolePerms, setNewRolePerms] = useState<PermissionKey[]>(['pos', 'sales']);

  const [settingsForm, setSettingsForm] = useState<AppSettings>(settings);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const settingsFormRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    setSettingsForm(settings);
  }, [settings]);

  useEffect(() => {
    if (mode === 'reports') {
      setReportTab((['VELOCITY', 'TRENDS', 'INVENTORY', 'ACCOUNTS', 'TAX', 'CATEGORY'].includes(initialSubTab || '') ? initialSubTab : 'SUMMARY') as typeof reportTab);
    } else if (mode === 'users') {
      setUserTab(initialSubTab === 'AUDIT' ? 'AUDIT' : 'USERS');
    }
  }, [mode, initialSubTab]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === 's' && mode === 'settings') {
        e.preventDefault();
        settingsFormRef.current?.requestSubmit();
      } else if (e.key === 'Escape' && (pendingRestore || pendingFileRestore)) {
        setPendingRestore(null);
        setPendingFileRestore(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, pendingRestore, pendingFileRestore]);

  const applyPeriodPreset = (p: 'daily' | 'weekly' | 'monthly' | 'yearly') => {
    setPeriodPreset(p);
    const todayStr = getBusinessDateString();
    setToDate(todayStr);
    if (p === 'daily') {
      setFromDate(todayStr);
    } else if (p === 'weekly') {
      setFromDate(addDaysToDateString(todayStr, -6));
    } else if (p === 'monthly') {
      setFromDate(`${todayStr.slice(0, 7)}-01`);
    } else if (p === 'yearly') {
      setFromDate(`${todayStr.slice(0, 4)}-01-01`);
    }
  };

  const loadModeData = async () => {
    setErr('');
    try {
      if (mode === 'reports') {
        const rep = await apiFetch<ReportPayload>(`/api/reports?from=${fromDate}&to=${toDate}`);
        setReport(rep);
      } else if (mode === 'users') {
        const [u, r, a] = await Promise.all([
          apiFetch<User[]>(`/api/users${showDisabledUsers ? '?includeInactive=true' : ''}`),
          apiFetch<Role[]>('/api/roles'),
          apiFetch<AuditLog[]>('/api/audit-logs'),
        ]);
        setUsers(u);
        setRoles(r);
        setAuditLogs(a);
        if (!newUser.roleId && r.length > 0) setNewUser((p) => ({ ...p, roleId: String(r[0].id) }));
      } else if (mode === 'backup') {
        const b = await apiFetch<BackupRecord[]>('/api/backups');
        setBackups(b);
      }
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  useEffect(() => {
    void loadModeData();
  }, [mode, fromDate, toDate, showDisabledUsers]);

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({ ...newUser, roleId: Number(newUser.roleId) }),
      });
      setMsg(`Created user ${newUser.username}`);
      setNewUser({ username: '', fullName: '', password: '', roleId: newUser.roleId });
      await loadModeData();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const handleToggleUserActive = async (u: User) => {
    await apiFetch(`/api/users/${u.id}`, {
      method: 'PUT',
      body: JSON.stringify({ fullName: u.fullName, roleId: u.roleId, active: !u.active }),
    });
    await loadModeData();
  };

  const handleEditUser = (u: User) => {
    setErr('');
    setMsg('');
    setEditingUser(u);
    setEditUserForm({ fullName: u.fullName, roleId: String(u.roleId), newPassword: '' });
  };

  const handleSaveEditedUser = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    const roleId = Number(editUserForm.roleId);
    if (!editUserForm.fullName.trim()) { setErr('Full name cannot be empty.'); return; }
    if (!roles.some((r) => r.id === roleId)) { setErr('Please select a valid role.'); return; }
    if (editUserForm.newPassword && editUserForm.newPassword.length < 4) {
      setErr('Password must be at least 4 characters.');
      return;
    }
    try {
      setErr('');
      await apiFetch(`/api/users/${editingUser.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          fullName: editUserForm.fullName.trim(),
          roleId,
          active: editingUser.active,
          ...(editUserForm.newPassword ? { newPassword: editUserForm.newPassword } : {}),
        }),
      });
      setMsg(`Updated user ${editingUser.username}`);
      setEditingUser(null);
      await loadModeData();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const handleDeleteUser = async (u: User) => {
    if (!window.confirm(`Delete access for ${u.fullName} (@${u.username})? Historical sales will remain attributed to a disabled user.`)) return;
    try {
      await apiFetch(`/api/users/${u.id}`, { method: 'DELETE' });
      setMsg(`Deleted access for ${u.username}`);
      await loadModeData();
    } catch (e) { setErr((e as Error).message); }
  };

  const handleResetTestData = async () => {
    const confirmed = window.confirm(
      'RESET BUSINESS DATA? A full verified backup will be created first. This permanently clears purchase and sales history, returns, stock batches and quantities, stock movements, customer accounts/balances, supplier balances, expenses, cashbook, held bills, and daily opening/closing sessions. Your entire Medicines Catalogue will remain unchanged, including medicine names, barcodes, prices, units, categories and manufacturers. Supplier contact records, users, roles and pharmacy settings will also remain. Continue?'
    );
    if (!confirmed) return;
    try {
      setErr('');
      const result = await apiFetch<{ backupName: string; message: string }>('/api/admin/reset-test-data', { method: 'POST', body: JSON.stringify({}) });
      setMsg(`Business data cleared. Medicines catalogue preserved. Safety backup: ${result.backupName}`);
      await loadModeData();
    } catch (e) { setErr((e as Error).message); }
  };

  const handleCreateRole = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch('/api/roles', {
        method: 'POST',
        body: JSON.stringify({ name: newRoleName, description: 'Custom pharmacy role', permissions: newRolePerms }),
      });
      setMsg(`Created custom role ${newRoleName}`);
      setNewRoleName('');
      await loadModeData();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const handleDeleteRole = async (role: Role) => {
    if (role.name.toLowerCase() === 'administrator') {
      setErr('The Administrator role is protected.');
      return;
    }
    if (!window.confirm(`Delete custom role "${role.name}"? This cannot be undone.`)) return;
    try {
      setErr('');
      await apiFetch(`/api/roles/${role.id}`, { method: 'DELETE' });
      setMsg(`Deleted role ${role.name}`);
      await loadModeData();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const handleCreateBackup = async () => {
    setErr('');
    try {
      const res = await apiFetch<{ backupName: string; integrityStatus: string }>('/api/backups/create', {
        method: 'POST',
        body: JSON.stringify({ customDirectory: settings.backupDirectory }),
      });
      setMsg(`Created verified SQLite backup: ${res.backupName} (${res.integrityStatus})`);
      await loadModeData();
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const handleCheckIntegrity = async () => {
    const res = await apiFetch<{ sqliteIntegrity: string; foreignKeyViolations: number; checkedAt: string }>(
      '/api/backups/integrity-check',
      { method: 'POST' }
    );
    setIntegrityResult(res);
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore) return;
    setErr('');
    try {
      await apiFetch('/api/backups/restore', {
        method: 'POST',
        body: JSON.stringify({ backupId: pendingRestore.id }),
      });
      setMsg(`Database restored from ${pendingRestore.name}. A pre-restore safety snapshot was created first.`);
      setPendingRestore(null);
      window.setTimeout(() => window.location.reload(), 700);
    } catch (e2) {
      setErr((e2 as Error).message);
      setPendingRestore(null);
    }
  };

  const handleSelectRestoreFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] || null;
    event.target.value = '';
    if (!file) return;
    if (!/\.(db|sqlite|sqlite3)$/i.test(file.name)) {
      setErr('Choose an Al-Dawa SQLite backup file (.db, .sqlite or .sqlite3).');
      return;
    }
    if (file.size <= 0 || file.size > 25 * 1024 * 1024) {
      setErr('The backup file must be between 1 byte and 25 MB.');
      return;
    }
    setErr('');
    setPendingRestore(null);
    setPendingFileRestore(file);
  };

  const handleConfirmFileRestore = async () => {
    if (!pendingFileRestore) return;
    setErr('');
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Could not read the selected backup file.'));
        reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read the selected backup file.'));
        reader.readAsDataURL(pendingFileRestore);
      });
      const fileBase64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      await apiFetch('/api/backups/restore-upload', {
        method: 'POST',
        body: JSON.stringify({ fileName: pendingFileRestore.name, fileBase64 }),
      });
      setMsg(`Database restored from ${pendingFileRestore.name}. A pre-restore safety snapshot was created first.`);
      setPendingFileRestore(null);
      window.setTimeout(() => window.location.reload(), 700);
    } catch (e2) {
      setErr((e2 as Error).message);
      setPendingFileRestore(null);
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const updated = await apiFetch<AppSettings>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(settingsForm),
      });
      onSettingsUpdated(updated);
      setMsg('Pharmacy settings saved.');
    } catch (e2) {
      setErr((e2 as Error).message);
    }
  };

  const totalExpensesPaisas = report?.expensesByCategory.reduce((a, e) => a + e.total_paisas, 0) || 0;
  const netSalesPaisas = (report?.salesSummary.gross_sales || 0) - (report?.salesSummary.discounts || 0) - (report?.returnsSummary.returns_net_sales || 0);
  const netCogsPaisas = (report?.salesSummary.cogs || 0) - (report?.returnsSummary.reversed_cogs || 0);
  const grossProfitPaisas = netSalesPaisas - netCogsPaisas;
  const netProfitPaisas = grossProfitPaisas - totalExpensesPaisas;
  const totalBills = report?.salesTrend.reduce((sum, row) => sum + row.bills, 0) || 0;
  const averageBillPaisas = totalBills > 0 ? Math.round((report?.salesSummary.net_billed || 0) / totalBills) : 0;
  const grossMarginPercent = netSalesPaisas > 0 ? (grossProfitPaisas / netSalesPaisas) * 100 : 0;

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

      {/* REPORTS & ANALYTICS */}
      {mode === 'reports' && (
        <div className="space-y-5">
          <section className="relative overflow-hidden rounded-2xl bg-[#10233F] text-white p-5 md:p-6 shadow-sm no-print">
            <div className="absolute -right-10 -top-16 h-52 w-52 rounded-full border border-white/10" />
            <div className="absolute -right-2 -top-8 h-36 w-36 rounded-full border border-white/10" />
            <div className="relative flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.18em] text-[#9DBCE5]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#55D6A5]" />
                  Al-Dawa Medicos · Business Intelligence
                </div>
                <h2 className="mt-2 text-2xl font-bold tracking-tight">Reports &amp; Analytics</h2>
                <p className="mt-1 max-w-xl text-xs text-[#C3D2E5]">Understand sales performance, profitability, stock movement and outstanding balances from your pharmacy records.</p>
              </div>
              <div className="rounded-xl border border-white/15 bg-white/10 px-4 py-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[#B9CBE2]">Selected reporting period</div>
                <div className="mt-1 text-sm font-semibold tabular-nums">{fromDate} <span className="px-1 text-[#8EA7C6]">to</span> {toDate}</div>
                <div className="mt-1 text-[10px] text-[#B9CBE2]">{report ? 'Report data loaded' : 'Loading report data…'}</div>
              </div>
            </div>
            <div className="relative mt-5 grid grid-cols-2 gap-2 border-t border-white/10 pt-4 md:grid-cols-4">
              <div><div className="text-[10px] uppercase tracking-wide text-[#9DBCE5]">Net sales</div><div className="mt-1 text-lg font-bold tabular-nums">{report ? formatPkr(netSalesPaisas) : '—'}</div></div>
              <div><div className="text-[10px] uppercase tracking-wide text-[#9DBCE5]">Net profit</div><div className="mt-1 text-lg font-bold tabular-nums">{report ? formatPkr(netProfitPaisas) : '—'}</div></div>
              <div><div className="text-[10px] uppercase tracking-wide text-[#9DBCE5]">Bills completed</div><div className="mt-1 text-lg font-bold tabular-nums">{report ? totalBills.toLocaleString() : '—'}</div></div>
              <div><div className="text-[10px] uppercase tracking-wide text-[#9DBCE5]">Gross margin</div><div className="mt-1 text-lg font-bold tabular-nums">{report ? `${grossMarginPercent.toFixed(1)}%` : '—'}</div></div>
            </div>
          </section>

          <section className="rounded-xl border border-[#DCE5F0] bg-white p-3 shadow-sm no-print">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div><h3 className="text-xs font-bold text-[#172B4D]">Report workspace</h3><p className="text-[10px] text-[#7B8BA1]">Choose a report and set the date range</p></div>
              <div className="flex flex-wrap items-center gap-2">
                {report && <><button type="button" onClick={() => downloadCsv('al_dawa_sales_report.csv',['Medicine','Generic','QtyBase','RevenuePKR','COGSPKR','GrossProfitPKR'],report.salesByMed.map((m)=>[m.name,m.generic_name,m.qty_base,(m.revenue_paisas/100).toFixed(2),(m.cogs_paisas/100).toFixed(2),((m.revenue_paisas-m.cogs_paisas)/100).toFixed(2)]))} className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8E1EC] px-3 py-2 text-[11px] font-semibold text-[#334155] hover:bg-[#F6F8FB]"><Download className="h-3.5 w-3.5" /> Export CSV</button><button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563B8] px-3 py-2 text-[11px] font-semibold text-white hover:bg-[#1D4F96]"><Printer className="h-3.5 w-3.5" /> Print report</button></>}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#F1F5F9] p-1">
                {(['daily','weekly','monthly','yearly'] as const).map((p)=><button key={p} type="button" onClick={()=>applyPeriodPreset(p)} className={`rounded-md px-3 py-1.5 text-[11px] font-semibold capitalize transition-colors ${periodPreset===p?'bg-white text-[#17365D] shadow-sm':'text-[#64748B] hover:text-[#172B4D]'}`}>{p}</button>)}
              </div>
              <label className="flex items-center gap-1.5 rounded-lg border border-[#DCE5F0] px-2 py-1.5 text-[10px] font-semibold text-[#64748B]">FROM<input aria-label="Report start date" type="date" value={fromDate} onChange={(e)=>{setPeriodPreset('custom');setFromDate(e.target.value);}} className="ml-1 bg-transparent text-[11px] font-medium text-[#172B4D] outline-none" /></label>
              <label className="flex items-center gap-1.5 rounded-lg border border-[#DCE5F0] px-2 py-1.5 text-[10px] font-semibold text-[#64748B]">TO<input aria-label="Report end date" type="date" value={toDate} onChange={(e)=>{setPeriodPreset('custom');setToDate(e.target.value);}} className="ml-1 bg-transparent text-[11px] font-medium text-[#172B4D] outline-none" /></label>
            </div>
            <div className="mt-3 flex gap-1 overflow-x-auto border-t border-[#EDF1F6] pt-3">
              {([
                ['SUMMARY','Overview'],['TRENDS','Sales trends'],['INVENTORY','Inventory & expiry'],['ACCOUNTS','Receivables & payables'],['TAX','Tax & cash flow'],['CATEGORY','Categories & expenses'],['VELOCITY','Medicine movement'],
              ] as const).map(([key,label])=><button key={key} type="button" onClick={()=>setReportTab(key)} aria-pressed={reportTab===key} className={`shrink-0 rounded-lg px-3 py-2 text-[11px] font-semibold transition-colors ${reportTab===key?'bg-[#EAF2FC] text-[#174B86] ring-1 ring-inset ring-[#C9DDF5]':'text-[#64748B] hover:bg-[#F5F7FA] hover:text-[#172B4D]'}`}>{label}</button>)}
            </div>
          </section>
          {!report && <div className="rounded-xl border border-[#DCE5F0] bg-white px-4 py-10 text-center text-xs text-[#64748B]">Loading report data for the selected date range…</div>}
          {report && reportTab === 'SUMMARY' && (
            <>
              <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                {[['Cash in hand', report.financialPosition.cash_in_hand], ['Customer receivables', report.financialPosition.receivables], ['Supplier payables', report.financialPosition.payables], ['Stock value at cost', report.financialPosition.stock_value]].map(([label, value]) => (
                  <div key={String(label)} className="bg-white border border-[#E2E8F0] rounded-lg p-4">
                    <div className="text-xs text-[#64748B]">{label}</div>
                    <div className="text-lg font-bold font-mono tabular-nums mt-1">{formatPkr(Number(value))}</div>
                    <div className="text-[10px] text-[#94A3B8] mt-1">{String(label).includes('Cash') || String(label).includes('receivables') || String(label).includes('payables') ? 'Current outstanding position' : 'Unexpired on-hand stock at recorded batch cost'}</div>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {[
                  ['Bills completed', totalBills.toLocaleString()],
                  ['Average bill value', formatPkr(averageBillPaisas)],
                  ['Gross margin', `${grossMarginPercent.toFixed(1)}%`],
                  ['Purchases paid', formatPkr(report.purchasesSummary.paid_paisas)],
                ].map(([label, value]) => (
                  <div key={label} className="bg-white border border-[#E2E8F0] rounded-lg p-3">
                    <div className="text-[11px] text-[#64748B]">{label}</div>
                    <div className="text-lg font-bold text-[#172B4D] mt-1 tabular-nums">{value}</div>
                  </div>
                ))}
              </div>
              <div className="bg-white border border-[#E2E8F0] rounded-lg p-5">
                <h3 className="text-sm font-bold text-[#172B4D] mb-3">Profit &amp; Loss Statement ({fromDate} to {toDate})</h3>
                <div className="grid grid-cols-2 md:grid-cols-6 gap-4 text-xs">
                  <div>
                    <div className="text-[#64748B]">Gross Sales</div>
                    <div className="font-mono font-bold text-[#172B4D] mt-1">{formatPkr(report.salesSummary.gross_sales)}</div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">Discounts &amp; Returns</div>
                    <div className="font-mono font-bold text-[#D97706] mt-1">
                      -{formatPkr(report.salesSummary.discounts + report.returnsSummary.returns_net_sales)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">Purchase Cost (Net)</div>
                    <div className="font-mono font-bold text-[#172B4D] mt-1">{formatPkr(netCogsPaisas)}</div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">Gross Profit</div>
                    <div className="font-mono font-bold text-[#16A34A] mt-1">{formatPkr(grossProfitPaisas)}</div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">Expenses</div>
                    <div className="font-mono font-bold text-[#DC2626] mt-1">-{formatPkr(totalExpensesPaisas)}</div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">Net Profit</div>
                    <div className={`font-mono font-bold mt-1 ${netProfitPaisas >= 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}>
                      {formatPkr(netProfitPaisas)}
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <div className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
                  <div className="px-4 py-3 border-b border-[#E2E8F0]">
                    <h3 className="text-sm font-bold text-[#172B4D]">Sales &amp; Profit by Medicine</h3>
                  </div>
                  <table className="w-full text-xs">
                    <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                      <tr>
                        <th className="text-left px-4 py-2">Medicine</th>
                        <th className="text-right px-3 py-2">Sold Tabs</th>
                        <th className="text-right px-3 py-2">Sales</th>
                        <th className="text-right px-3 py-2">Cost</th>
                        <th className="text-right px-4 py-2">Profit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {report.salesByMed.map((m) => (
                        <tr key={m.name}>
                          <td className="px-4 py-2 font-semibold text-[#172B4D]">{m.name}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{m.qty_base}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{formatPkr(m.revenue_paisas)}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-[#64748B]">{formatPkr(m.cogs_paisas)}</td>
                          <td className="px-4 py-2 text-right font-mono tabular-nums font-bold text-[#16A34A]">
                            {formatPkr(m.revenue_paisas - m.cogs_paisas)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="lg:col-span-5 space-y-4">
                  <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
                    <div className="px-4 py-3 border-b border-[#E2E8F0]">
                      <h3 className="text-sm font-bold text-[#172B4D]">Payment Method Breakdown</h3>
                    </div>
                    <table className="w-full text-xs">
                      <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                        <tr>
                          <th className="text-left px-4 py-2">Method</th>
                          <th className="text-right px-3 py-2">Bills</th>
                          <th className="text-right px-4 py-2">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0]">
                        {report.paymentMethodBreakdown.map((pm) => (
                          <tr key={pm.payment_method}>
                            <td className="px-4 py-2 font-semibold">{pm.payment_method}</td>
                            <td className="px-3 py-2 text-right font-mono">{pm.count}</td>
                            <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold">{formatPkr(pm.total_paisas)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
                    <div className="px-4 py-3 border-b border-[#E2E8F0]">
                      <h3 className="text-sm font-bold text-[#172B4D]">Sales by Cashier</h3>
                    </div>
                    <table className="w-full text-xs">
                      <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                        <tr>
                          <th className="text-left px-4 py-2">Cashier</th>
                          <th className="text-right px-3 py-2">Bills</th>
                          <th className="text-right px-4 py-2">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0]">
                        {report.salesByCashier.map((c) => (
                          <tr key={c.cashier_name}>
                            <td className="px-4 py-2 font-semibold">{c.cashier_name}</td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">{c.invoice_count}</td>
                            <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold">{formatPkr(c.total_paisas)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </>
          )}

          {report && reportTab === 'TRENDS' && (
            <div className="space-y-4">
              <section className="bg-white border border-[#E2E8F0] rounded-lg p-4">
                <div className="flex items-center justify-between gap-3 mb-4"><div><h3 className="text-sm font-bold text-[#172B4D]">Sales trend</h3><p className="text-xs text-[#64748B]">Net sales exclude recorded sales tax. Returns are shown in the P&amp;L separately.</p></div><span className="text-[11px] text-[#64748B]">{report.salesTrend.length} periods</span></div>
                {report.salesTrend.length === 0 ? <p className="text-xs text-[#64748B] py-8 text-center">No sales in this date range.</p> : <div className="space-y-3">
                  {report.salesTrend.map((row) => { const max = Math.max(1, ...report.salesTrend.map(x => x.net_sales_paisas)); return <div key={row.period} className="grid grid-cols-[90px_1fr_120px] gap-3 items-center text-xs"><span className="font-mono text-[#64748B]">{row.period}</span><div className="h-3 bg-[#F1F5F9] rounded overflow-hidden"><div className="h-full bg-[#3978D5] rounded" style={{width:`${Math.max(1, row.net_sales_paisas/max*100)}%`}} /></div><span className="text-right font-mono font-semibold">{formatPkr(row.net_sales_paisas)}</span></div>; })}
                </div>}
              </section>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="bg-white border border-[#E2E8F0] rounded-lg p-4"><div className="text-xs text-[#64748B]">Bills in period</div><div className="text-xl font-bold mt-1">{report.salesTrend.reduce((n,r)=>n+r.bills,0).toLocaleString()}</div></div>
                <div className="bg-white border border-[#E2E8F0] rounded-lg p-4"><div className="text-xs text-[#64748B]">Purchases in period</div><div className="text-xl font-bold mt-1">{report.purchasesSummary.invoice_count.toLocaleString()}</div><div className="text-xs text-[#64748B] mt-1">{formatPkr(report.purchasesSummary.total_paisas)}</div></div>
                <div className="bg-white border border-[#E2E8F0] rounded-lg p-4"><div className="text-xs text-[#64748B]">Expenses in period</div><div className="text-xl font-bold mt-1">{formatPkr(totalExpensesPaisas)}</div></div>
              </div>
            </div>
          )}

          {report && reportTab === 'INVENTORY' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                {[['Stock at cost', formatPkr(report.financialPosition.stock_value)], ['Healthy medicines', report.stockHealth.healthy_stock], ['Low stock', report.stockHealth.low_stock], ['Out of stock', report.stockHealth.out_of_stock], ['Expiring batches (60d)', report.expirySummary.expiring_batches]].map(([label,value]) => <div key={String(label)} className="bg-white border border-[#E2E8F0] rounded-lg p-4"><div className="text-xs text-[#64748B]">{label}</div><div className="text-lg font-bold mt-1 tabular-nums">{value}</div></div>)}
              </div>
              <section className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden"><div className="px-4 py-3 border-b border-[#E2E8F0]"><h3 className="text-sm font-bold">Expiry watchlist</h3><p className="text-xs text-[#64748B]">Expired and upcoming batches, earliest expiry first.</p></div>
                <div className="overflow-x-auto"><table className="w-full text-xs"><thead className="bg-[#F3F5F9] text-[#64748B]"><tr><th className="text-left px-4 py-2">Medicine</th><th className="text-left px-3 py-2">Batch</th><th className="text-left px-3 py-2">Expiry</th><th className="text-right px-3 py-2">Qty (base)</th><th className="text-right px-4 py-2">Cost value</th></tr></thead><tbody className="divide-y divide-[#E2E8F0]">{report.expiryBatches.map((b,i)=><tr key={b.batch_number+'-'+i}><td className="px-4 py-2 font-semibold">{b.medicine_name}</td><td className="px-3 py-2 font-mono">{b.batch_number}</td><td className={`px-3 py-2 font-mono ${b.expiry_date < getBusinessDateString() ? 'text-red-600 font-bold' : 'text-amber-700'}`}>{b.expiry_date}</td><td className="px-3 py-2 text-right font-mono">{b.qty_base}</td><td className="px-4 py-2 text-right font-mono">{formatPkr(b.value_paisas)}</td></tr>)}{report.expiryBatches.length===0 && <tr><td colSpan={5} className="px-4 py-6 text-center text-[#64748B]">No expired or near-expiry stock.</td></tr>}</tbody></table></div>
              </section>
            </div>
          )}

          {report && reportTab === 'ACCOUNTS' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="bg-white border border-[#E2E8F0] rounded-lg p-4"><div className="text-xs text-[#64748B]">Customer receivables · all outstanding</div><div className="text-2xl font-bold mt-1">{formatPkr(report.financialPosition.receivables)}</div></div>
                <div className="bg-white border border-[#E2E8F0] rounded-lg p-4"><div className="text-xs text-[#64748B]">Supplier payables · all outstanding</div><div className="text-2xl font-bold mt-1">{formatPkr(report.financialPosition.payables)}</div></div>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {[{title:'Customers who owe the most',rows:report.customerBalances},{title:'Suppliers with highest balances',rows:report.supplierBalances}].map(group=><section key={group.title} className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden"><div className="px-4 py-3 border-b border-[#E2E8F0]"><h3 className="text-sm font-bold">{group.title}</h3><p className="text-xs text-[#64748B]">Current balances, not limited to selected report dates.</p></div><table className="w-full text-xs"><thead className="bg-[#F3F5F9] text-[#64748B]"><tr><th className="text-left px-4 py-2">Name</th><th className="text-left px-3 py-2">Phone</th><th className="text-right px-4 py-2">Balance</th></tr></thead><tbody className="divide-y divide-[#E2E8F0]">{group.rows.map(row=><tr key={row.id}><td className="px-4 py-2 font-semibold">{row.name}</td><td className="px-3 py-2">{row.phone||'—'}</td><td className="px-4 py-2 text-right font-mono font-semibold">{formatPkr(row.balance_paisas)}</td></tr>)}{group.rows.length===0&&<tr><td colSpan={3} className="px-4 py-5 text-center text-[#64748B]">No outstanding balances.</td></tr>}</tbody></table></section>)}
              </div>
            </div>
          )}

          {report && reportTab === 'TAX' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="bg-white border border-[#E2E8F0] rounded-lg p-4"><div className="text-xs text-[#64748B]">Sales tax recorded</div><div className="text-xl font-bold mt-1">{formatPkr(report.taxSummary.sales_tax_paisas)}</div></div>
                <div className="bg-white border border-[#E2E8F0] rounded-lg p-4"><div className="text-xs text-[#64748B]">Purchase tax recorded</div><div className="text-xl font-bold mt-1">{formatPkr(report.taxSummary.purchase_tax_paisas)}</div></div>
                <div className="bg-white border border-[#E2E8F0] rounded-lg p-4"><div className="text-xs text-[#64748B]">Cash in hand · current</div><div className="text-xl font-bold mt-1">{formatPkr(report.financialPosition.cash_in_hand)}</div></div>
              </div>
              <section className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden"><div className="px-4 py-3 border-b border-[#E2E8F0]"><h3 className="text-sm font-bold">Cashbook movement in selected period</h3><p className="text-xs text-[#64748B]">Cashbook entries grouped by direction and payment method.</p></div><table className="w-full text-xs"><thead className="bg-[#F3F5F9] text-[#64748B]"><tr><th className="text-left px-4 py-2">Direction</th><th className="text-left px-3 py-2">Method</th><th className="text-right px-3 py-2">Entries</th><th className="text-right px-4 py-2">Amount</th></tr></thead><tbody className="divide-y divide-[#E2E8F0]">{report.cashFlow.map((row,i)=><tr key={row.direction+'-'+row.payment_method+'-'+i}><td className="px-4 py-2 font-semibold">{row.direction==='IN'?'Money in':'Money out'}</td><td className="px-3 py-2">{row.payment_method}</td><td className="px-3 py-2 text-right">{row.entries}</td><td className="px-4 py-2 text-right font-mono">{formatPkr(row.total_paisas)}</td></tr>)}</tbody></table></section>
            </div>
          )}

          {report && reportTab === 'CATEGORY' && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              <section className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-[#172B4D]">Sales by medicine category</h3>
                  <p className="text-xs text-[#64748B]">Net line revenue recorded during the selected date range.</p>
                </div>
                {report.categorySales.length === 0 ? <p className="text-xs text-[#64748B] py-6 text-center">No category sales in this period.</p> : report.categorySales.map((row) => {
                  const max = Math.max(1, ...report.categorySales.map((item) => item.revenue_paisas));
                  return (
                    <div key={row.category} className="space-y-1">
                      <div className="flex justify-between gap-3 text-xs"><span className="font-semibold text-[#334155]">{row.category}</span><strong className="font-mono">{formatPkr(row.revenue_paisas)}</strong></div>
                      <div className="h-2.5 rounded bg-[#F1F5F9] overflow-hidden"><div className="h-full rounded bg-[#3978D5]" style={{ width: `${Math.max(1, row.revenue_paisas / max * 100)}%` }} /></div>
                    </div>
                  );
                })}
              </section>
              <section className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-[#172B4D]">Expenses by category</h3>
                  <p className="text-xs text-[#64748B]">Operating expenses recorded during the selected date range.</p>
                </div>
                {report.expensesByCategory.length === 0 ? <p className="text-xs text-[#64748B] py-6 text-center">No expenses in this period.</p> : report.expensesByCategory.map((row) => {
                  const max = Math.max(1, ...report.expensesByCategory.map((item) => item.total_paisas));
                  return (
                    <div key={row.category} className="space-y-1">
                      <div className="flex justify-between gap-3 text-xs"><span className="font-semibold text-[#334155]">{row.category}</span><strong className="font-mono">{formatPkr(row.total_paisas)} · {row.count} entries</strong></div>
                      <div className="h-2.5 rounded bg-[#F1F5F9] overflow-hidden"><div className="h-full rounded bg-[#D97706]" style={{ width: `${Math.max(1, row.total_paisas / max * 100)}%` }} /></div>
                    </div>
                  );
                })}
                <div className="border-t border-[#E2E8F0] pt-3 flex justify-between text-sm"><strong>Total expenses</strong><strong className="font-mono">{formatPkr(totalExpensesPaisas)}</strong></div>
              </section>
              <section className="xl:col-span-2 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-[#E2E8F0]"><h3 className="text-sm font-bold text-[#172B4D]">Category revenue detail</h3></div>
                <table className="w-full text-xs">
                  <thead className="bg-[#F3F5F9] text-[#64748B]"><tr><th className="text-left px-4 py-2">Category</th><th className="text-right px-4 py-2">Revenue</th><th className="text-right px-4 py-2">Share of category sales</th></tr></thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {report.categorySales.map((row) => <tr key={row.category}><td className="px-4 py-2 font-semibold">{row.category}</td><td className="px-4 py-2 text-right font-mono">{formatPkr(row.revenue_paisas)}</td><td className="px-4 py-2 text-right font-mono">{report.categorySales.reduce((sum, item) => sum + item.revenue_paisas, 0) > 0 ? `${(row.revenue_paisas / report.categorySales.reduce((sum, item) => sum + item.revenue_paisas, 0) * 100).toFixed(1)}%` : '0.0%'}</td></tr>)}
                    {report.categorySales.length === 0 && <tr><td colSpan={3} className="px-4 py-5 text-center text-[#64748B]">No category data.</td></tr>}
                  </tbody>
                </table>
              </section>
            </div>
          )}

          {report && reportTab === 'VELOCITY' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-6 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-[#E2E8F0]">
                  <h3 className="text-sm font-bold text-[#172B4D]">Fast-Moving Medicines</h3>
                  <p className="text-xs text-[#64748B]">Highest quantity sold in selected period</p>
                </div>
                <table className="w-full text-xs">
                  <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="text-left px-4 py-2">Medicine</th>
                      <th className="text-right px-3 py-2">Sold Tabs</th>
                      <th className="text-right px-3 py-2">Stock Left</th>
                      <th className="text-right px-4 py-2">Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {report.fastMoving.length === 0 ? (
                      <tr><td colSpan={4} className="px-4 py-6 text-center text-[#64748B]">No sales in this period.</td></tr>
                    ) : (
                      report.fastMoving.map((m) => (
                        <tr key={m.id}>
                          <td className="px-4 py-2 font-semibold text-[#172B4D]">{m.name}</td>
                          <td className="px-3 py-2 text-right font-mono font-bold text-[#16A34A]">{m.sold_base}</td>
                          <td className="px-3 py-2 text-right font-mono">{m.stock_base}</td>
                          <td className="px-4 py-2 text-right font-mono">{formatPkr(m.revenue_paisas)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="lg:col-span-6 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-[#E2E8F0]">
                  <h3 className="text-sm font-bold text-[#172B4D]">Slow-Moving Medicines</h3>
                  <p className="text-xs text-[#64748B]">Lowest unit movement while holding shelf stock</p>
                </div>
                <table className="w-full text-xs">
                  <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="text-left px-4 py-2">Medicine</th>
                      <th className="text-right px-3 py-2">Sold Tabs</th>
                      <th className="text-right px-4 py-2">Stock Held</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {report.slowMoving.map((m) => (
                      <tr key={m.id}>
                        <td className="px-4 py-2 font-semibold text-[#172B4D]">{m.name}</td>
                        <td className="px-3 py-2 text-right font-mono text-[#D97706]">{m.sold_base}</td>
                        <td className="px-4 py-2 text-right font-mono">{m.stock_base} tabs</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="lg:col-span-12 bg-white border border-[#E2E8F0] rounded-lg p-5">
                <h3 className="text-sm font-bold text-[#172B4D] mb-3">Sales by Category</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {(() => {
                    const maxCat = Math.max(1, ...report.categorySales.map((c) => c.revenue_paisas));
                    return report.categorySales.map((c) => (
                      <div key={c.category} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-medium text-[#172B4D]">{c.category}</span>
                          <span className="font-mono tabular-nums text-[#172B4D]">{formatPkr(c.revenue_paisas)}</span>
                        </div>
                        <div className="h-2 bg-[#F3F5F9] rounded overflow-hidden">
                          <div
                            style={{ width: `${Math.max(4, Math.round((c.revenue_paisas / maxCat) * 100))}%` }}
                            className="h-full bg-[#3978D5] rounded"
                          />
                        </div>
                      </div>
                    ));
                  })()}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* USER MANAGEMENT & AUDIT LOGS SUB-TABS */}
      {mode === 'users' && (
        <div className="space-y-4">
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-1.5 flex gap-1">
            <button
              type="button"
              onClick={() => setUserTab('USERS')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded cursor-pointer ${
                userTab === 'USERS' ? 'bg-[#172B4D] text-white' : 'text-[#64748B] hover:text-[#172B4D] hover:bg-[#F3F5F9]'
              }`}
            >
              Users &amp; Roles
            </button>
            <button
              type="button"
              onClick={() => setUserTab('AUDIT')}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded cursor-pointer ${
                userTab === 'AUDIT' ? 'bg-[#172B4D] text-white' : 'text-[#64748B] hover:text-[#172B4D] hover:bg-[#F3F5F9]'
              }`}
            >
              Audit Logs
            </button>
          </div>

          {userTab === 'USERS' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-[#172B4D]">Pharmacy Users &amp; Access Control</h2>
                    <p className="text-xs text-[#64748B]">Passwords stored with salted scrypt hashes</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => setShowDisabledUsers((v) => !v)} className="px-3 py-2 text-[11px] font-semibold border border-[#CBD5E1] text-[#334155] rounded cursor-pointer whitespace-nowrap">
                      {showDisabledUsers ? 'Hide Disabled' : 'Show Disabled'}
                    </button>
                    <button type="button" onClick={() => void handleResetTestData()} className="px-3 py-2 text-[11px] font-semibold text-white bg-[#B91C1C] rounded cursor-pointer whitespace-nowrap">
                      Reset Business Data
                    </button>
                  </div>
                </div>
                <table className="w-full text-xs">
                  <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                    <tr>
                      <th className="text-left px-4 py-2">User</th>
                      <th className="text-left px-3 py-2">Role</th>
                      <th className="text-left px-3 py-2">Last Login</th>
                      <th className="text-left px-3 py-2">Status</th>
                      <th className="text-right px-4 py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-[#172B4D]">{u.fullName}</div>
                          <div className="font-mono text-[11px] text-[#64748B]">@{u.username}</div>
                        </td>
                        <td className="px-3 py-2.5 font-medium">{u.roleName}</td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-[#64748B]">
                          {u.lastLogin ? u.lastLogin.slice(0, 16).replace('T', ' ') : 'Never'}
                        </td>
                        <td className={`px-3 py-2.5 font-semibold ${u.active ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}>
                          {u.active ? 'Active' : 'Disabled'}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-2">
                            {u.active && (
                              <button type="button" onClick={() => void handleEditUser(u)} className="inline-flex items-center px-2.5 py-1 rounded border border-[#3978D5] bg-[#EFF6FF] text-[#1D4ED8] font-semibold hover:bg-[#DBEAFE] cursor-pointer">Edit User</button>
                            )}
                            {u.username !== 'admin' && (
                              <button type="button" onClick={() => void handleToggleUserActive(u)} className="px-2 py-1 text-[#64748B] hover:underline cursor-pointer">
                                {u.active ? 'Disable' : 'Enable'}
                              </button>
                            )}
                            {u.username !== 'admin' && u.active && (
                              <button type="button" onClick={() => void handleDeleteUser(u)} className="px-2 py-1 text-[#DC2626] hover:underline cursor-pointer">Delete</button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="lg:col-span-5 space-y-4">
                <form onSubmit={handleCreateUser} className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3 text-xs">
                  <h3 className="text-sm font-bold text-[#172B4D]">Create User Account</h3>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      required
                      placeholder="Username"
                      value={newUser.username}
                      onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
                      className="px-2.5 py-1.5 border border-[#E2E8F0] rounded"
                    />
                    <input
                      required
                      placeholder="Full Name"
                      value={newUser.fullName}
                      onChange={(e) => setNewUser({ ...newUser, fullName: e.target.value })}
                      className="px-2.5 py-1.5 border border-[#E2E8F0] rounded"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      required
                      type="password"
                      placeholder="Password (min 4)"
                      value={newUser.password}
                      onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                      className="px-2.5 py-1.5 border border-[#E2E8F0] rounded"
                    />
                    <select
                      value={newUser.roleId}
                      onChange={(e) => setNewUser({ ...newUser, roleId: e.target.value })}
                      className="px-2.5 py-1.5 border border-[#E2E8F0] rounded bg-white"
                    >
                      {roles.map((r) => (
                        <option key={r.id} value={r.id}>{r.name}</option>
                      ))}
                    </select>
                  </div>
                  <button type="submit" className="w-full py-2 text-xs font-semibold text-white bg-[#3978D5] rounded cursor-pointer">
                    Add User
                  </button>
                </form>

                <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
                  <div className="px-4 py-3 border-b border-[#E2E8F0]">
                    <h3 className="text-sm font-bold text-[#172B4D]">Existing Roles</h3>
                  </div>
                  <div className="divide-y divide-[#E2E8F0]">
                    {roles.map((role) => (
                      <div key={role.id} className="px-4 py-3 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="font-semibold text-[#172B4D]">{role.name}</div>
                          <div className="text-[11px] text-[#64748B] mt-1">{role.permissions.length} permissions</div>
                        </div>
                        {role.name.toLowerCase() === 'administrator' ? (
                          <span className="text-[10px] text-[#64748B] whitespace-nowrap">Protected</span>
                        ) : (
                          <button type="button" onClick={() => void handleDeleteRole(role)} className="px-2 py-1 text-[#DC2626] hover:underline cursor-pointer whitespace-nowrap">Delete Role</button>
                        )}
                      </div>
                    ))}
                    {roles.length === 0 && <div className="px-4 py-4 text-xs text-[#64748B]">No roles found.</div>}
                  </div>
                </div>

                <form onSubmit={handleCreateRole} className="bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3 text-xs">
                  <h3 className="text-sm font-bold text-[#172B4D]">Create Custom Role</h3>
                  <input
                    required
                    placeholder="Role Name (e.g., Inventory Manager)"
                    value={newRoleName}
                    onChange={(e) => setNewRoleName(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded"
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    {ALL_PERMS.map((perm) => (
                      <label key={perm} className="flex items-center gap-1.5 text-[11px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newRolePerms.includes(perm)}
                          onChange={(e) => {
                            if (e.target.checked) setNewRolePerms([...newRolePerms, perm]);
                            else setNewRolePerms(newRolePerms.filter((p) => p !== perm));
                          }}
                        />
                        <span>{perm}</span>
                      </label>
                    ))}
                  </div>
                  <button type="submit" className="w-full py-2 text-xs font-semibold text-white bg-[#172B4D] rounded cursor-pointer">
                    Save Custom Role
                  </button>
                </form>
              </div>
            </div>
          )}

          {editingUser && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B4D]/50 p-4" role="dialog" aria-modal="true" aria-labelledby="edit-user-title">
              <form onSubmit={handleSaveEditedUser} className="w-full max-w-md rounded-lg border border-[#E2E8F0] bg-white p-5 shadow-xl space-y-4 text-xs">
                <div>
                  <h3 id="edit-user-title" className="text-base font-bold text-[#172B4D]">Edit User Account</h3>
                  <p className="mt-1 text-[#64748B]">Username: <span className="font-mono font-semibold">@{editingUser.username}</span></p>
                </div>
                <label className="block space-y-1">
                  <span className="font-semibold text-[#334155]">Full Name</span>
                  <input required autoFocus value={editUserForm.fullName} onChange={(e) => setEditUserForm({ ...editUserForm, fullName: e.target.value })} className="w-full rounded border border-[#CBD5E1] px-3 py-2" />
                </label>
                <label className="block space-y-1">
                  <span className="font-semibold text-[#334155]">Role{editingUser.username === 'admin' ? ' (protected)' : ''}</span>
                  <select disabled={editingUser.username === 'admin'} value={editUserForm.roleId} onChange={(e) => setEditUserForm({ ...editUserForm, roleId: e.target.value })} className="w-full rounded border border-[#CBD5E1] bg-white px-3 py-2 disabled:bg-[#F1F5F9] disabled:text-[#64748B]">
                    {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="font-semibold text-[#334155]">New Password <span className="font-normal text-[#64748B]">(leave blank to keep current)</span></span>
                  <input type="password" minLength={4} value={editUserForm.newPassword} onChange={(e) => setEditUserForm({ ...editUserForm, newPassword: e.target.value })} placeholder="Enter new password (optional)" className="w-full rounded border border-[#CBD5E1] px-3 py-2" />
                </label>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setEditingUser(null)} className="rounded border border-[#CBD5E1] px-4 py-2 text-[#475569] hover:bg-[#F8FAFC]">Cancel</button>
                  <button type="submit" className="rounded bg-[#3978D5] px-4 py-2 font-semibold text-white hover:bg-[#2D63B5]">Save Changes</button>
                </div>
              </form>
            </div>
          )}

          {userTab === 'AUDIT' && (
            <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-[#E2E8F0]">
                <h2 className="text-sm font-bold text-[#172B4D]">Activity Audit Logs</h2>
                <p className="text-xs text-[#64748B]">Chronological trail of logins, sales, returns, stock edits, and backups</p>
              </div>
              <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0] sticky top-0">
                    <tr>
                      <th className="text-left px-4 py-2">Timestamp</th>
                      <th className="text-left px-3 py-2">User</th>
                      <th className="text-left px-3 py-2">Action</th>
                      <th className="text-left px-3 py-2">Entity</th>
                      <th className="text-left px-4 py-2">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {auditLogs.map((a) => (
                      <tr key={a.id}>
                        <td className="px-4 py-2 font-mono text-[11px] text-[#64748B]">{a.createdAt.slice(0, 19).replace('T', ' ')}</td>
                        <td className="px-3 py-2 font-semibold text-[#172B4D]">{a.username}</td>
                        <td className="px-3 py-2 font-mono text-[11px] text-[#3978D5]">{a.action}</td>
                        <td className="px-3 py-2 font-mono text-[11px]">{a.entityType} #{a.entityId}</td>
                        <td className="px-4 py-2 text-[#64748B]">{a.details}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {mode === 'backup' && (
        <div className="space-y-4">
          <input
            ref={restoreFileInputRef}
            type="file"
            accept=".db,.sqlite,.sqlite3,application/x-sqlite3"
            className="hidden"
            onChange={handleSelectRestoreFile}
          />
          <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#172B4D]">Backup &amp; Restore</h2>
              <p className="text-xs text-[#64748B]">
                Verified SQLite snapshots · Keeps the latest 30 days · Folder: <span className="font-mono">{settings.backupDirectory}</span>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCheckIntegrity()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#E2E8F0] rounded hover:bg-[#F3F5F9] cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-[#16A34A]" />
                Check Database Health
              </button>
              <button
                type="button"
                onClick={() => restoreFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-[#CBD5E1] text-[#172B4D] hover:bg-[#F3F5F9] rounded cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Restore from USB / File
              </button>
              <button
                type="button"
                onClick={() => void handleCreateBackup()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#3978D5] hover:bg-[#2D63B5] rounded cursor-pointer"
              >
                <DatabaseBackup className="w-3.5 h-3.5" />
                Create Backup Now
              </button>
            </div>
          </div>

          {integrityResult && (
            <div className="bg-white border border-[#E2E8F0] rounded-lg p-3.5 text-xs flex items-center justify-between">
              <span>
                SQLite Integrity: <strong className="text-[#16A34A]">{integrityResult.sqliteIntegrity}</strong> · Foreign Key Violations:{' '}
                <strong>{integrityResult.foreignKeyViolations}</strong>
              </span>
              <span className="font-mono text-[#64748B]">{integrityResult.checkedAt}</span>
            </div>
          )}

          <div className="bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
            <table className="w-full text-xs">
              <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                <tr>
                  <th className="text-left px-4 py-2.5">Backup File</th>
                  <th className="text-left px-3 py-2.5">Type</th>
                  <th className="text-left px-3 py-2.5">Integrity</th>
                  <th className="text-right px-3 py-2.5">Size</th>
                  <th className="text-left px-3 py-2.5">Created At</th>
                  <th className="text-right px-4 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {backups.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-[#64748B]">
                      No backups yet. Click "Create Backup Now" to save a snapshot.
                    </td>
                  </tr>
                ) : (
                  backups.map((b) => (
                    <tr key={b.id}>
                      <td className="px-4 py-2.5 font-mono text-[#172B4D]">{b.backupName}</td>
                      <td className="px-3 py-2.5 font-mono text-[11px]">{b.triggerType}</td>
                      <td className="px-3 py-2.5 font-semibold text-[#16A34A]">{b.integrityStatus}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">{(b.sizeBytes / 1024).toFixed(1)} KB</td>
                      <td className="px-3 py-2.5 font-mono text-[#64748B]">{b.createdAt.slice(0, 19).replace('T', ' ')}</td>
                      <td className="px-4 py-2.5 text-right space-x-3">
                        <a href={`/api/backups/download/${b.id}`} className="text-[#3978D5] hover:underline">
                          Download
                        </a>
                        <button
                          type="button"
                          onClick={() => setPendingRestore({ id: b.id, name: b.backupName })}
                          className="inline-flex items-center gap-1 text-[#D97706] hover:underline cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Restore
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {pendingFileRestore && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B4D]/50 p-4" role="dialog" aria-modal="true" aria-labelledby="restore-file-title">
          <div className="bg-white border border-[#E2E8F0] rounded-lg shadow-xl w-full max-w-lg p-5 space-y-3 text-xs">
            <h3 id="restore-file-title" className="text-sm font-bold text-[#172B4D]">Restore Database from USB / File</h3>
            <p className="text-[#64748B]">Selected file: <strong className="font-mono text-[#172B4D] break-all">{pendingFileRestore.name}</strong></p>
            <p className="text-[#B45309] bg-amber-50 border border-amber-200 rounded p-3">
              This replaces the current pharmacy database with the selected backup. A safety backup of the current database will be created on this PC first. Do not close the application during restore.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPendingFileRestore(null)} className="px-3.5 py-1.5 border border-[#E2E8F0] rounded text-[#64748B] cursor-pointer">Cancel (Esc)</button>
              <button type="button" onClick={() => void handleConfirmFileRestore()} className="px-4 py-1.5 font-semibold text-white bg-[#D97706] rounded cursor-pointer">Restore This File</button>
            </div>
          </div>
        </div>
      )}

      {/* Restore Confirmation Modal */}
      {pendingRestore && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#172B4D]/50 p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-[#E2E8F0] rounded-lg shadow-xl w-full max-w-md p-5 space-y-3 text-xs">
            <h3 className="text-sm font-bold text-[#172B4D]">Confirm Database Restore</h3>
            <p className="text-[#64748B]">
              You are restoring from <strong className="font-mono text-[#172B4D]">{pendingRestore.name}</strong>.
              A safety backup of your current database will be saved automatically first.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingRestore(null)}
                className="px-3.5 py-1.5 border border-[#E2E8F0] rounded text-[#64748B] cursor-pointer"
              >
                Cancel (Esc)
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmRestore()}
                className="px-4 py-1.5 font-semibold text-white bg-[#D97706] rounded cursor-pointer"
              >
                Confirm Restore
              </button>
            </div>
          </div>
        </div>
      )}

      {mode === 'settings' && (
        <form ref={settingsFormRef} onSubmit={handleSaveSettings} className="bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-5">
          <div>
            <h2 className="text-base font-bold text-[#172B4D]">Pharmacy &amp; System Settings</h2>
            <p className="text-xs text-[#64748B]">Receipt branding, thermal printer size, POS rules, and backup folder (Ctrl+S to save)</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block font-semibold mb-1">Pharmacy Name</label>
              <input
                value={settingsForm.pharmacyName}
                onChange={(e) => setSettingsForm({ ...settingsForm, pharmacyName: e.target.value })}
                className="w-full px-3 py-2 border border-[#E2E8F0] rounded"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Pharmacy Address</label>
              <input
                value={settingsForm.pharmacyAddress}
                onChange={(e) => setSettingsForm({ ...settingsForm, pharmacyAddress: e.target.value })}
                className="w-full px-3 py-2 border border-[#E2E8F0] rounded"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Phone Number</label>
              <input
                value={settingsForm.pharmacyPhone}
                onChange={(e) => setSettingsForm({ ...settingsForm, pharmacyPhone: e.target.value })}
                className="w-full px-3 py-2 border border-[#E2E8F0] rounded"
              />
            </div>

            <div>
              <label className="block font-semibold mb-1">Receipt Size</label>
              <select
                value={settingsForm.receiptSize}
                onChange={(e) => setSettingsForm({ ...settingsForm, receiptSize: e.target.value as '58mm' | '80mm' })}
                className="w-full px-3 py-2 border border-[#E2E8F0] rounded bg-white"
              >
                <option value="80mm">80mm Thermal Roll</option>
                <option value="58mm">58mm Thermal Roll</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Printer Name</label>
              <input
                value={settingsForm.printerName}
                onChange={(e) => setSettingsForm({ ...settingsForm, printerName: e.target.value })}
                className="w-full px-3 py-2 border border-[#E2E8F0] rounded"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Backup Directory</label>
              <input
                value={settingsForm.backupDirectory}
                onChange={(e) => setSettingsForm({ ...settingsForm, backupDirectory: e.target.value })}
                className="w-full px-3 py-2 font-mono border border-[#E2E8F0] rounded"
              />
            </div>

            <div>
              <label className="block font-semibold mb-1">Max Discount Limit (%)</label>
              <input
                type="number"
                value={settingsForm.maxDiscountPercent}
                onChange={(e) => setSettingsForm({ ...settingsForm, maxDiscountPercent: Number(e.target.value) })}
                className="w-full px-3 py-2 font-mono border border-[#E2E8F0] rounded"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Expiry Alert Horizon (Days)</label>
              <input
                type="number"
                value={settingsForm.expiryAlertDays}
                onChange={(e) => setSettingsForm({ ...settingsForm, expiryAlertDays: Number(e.target.value) })}
                className="w-full px-3 py-2 font-mono border border-[#E2E8F0] rounded"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Default Low Stock Base Tabs</label>
              <input
                type="number"
                value={settingsForm.lowStockDefaultThreshold}
                onChange={(e) => setSettingsForm({ ...settingsForm, lowStockDefaultThreshold: Number(e.target.value) })}
                className="w-full px-3 py-2 font-mono border border-[#E2E8F0] rounded"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t border-[#E2E8F0] text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settingsForm.autoBackupAfterSale}
                onChange={(e) => setSettingsForm({ ...settingsForm, autoBackupAfterSale: e.target.checked })}
              />
              <span>Automatic SQLite snapshot backup after every completed sale</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settingsForm.profitProtectionEnabled}
                onChange={(e) => setSettingsForm({ ...settingsForm, profitProtectionEnabled: e.target.checked })}
              />
              <span>Warn before selling below purchase cost</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settingsForm.allowNegativeStock}
                onChange={(e) => setSettingsForm({ ...settingsForm, allowNegativeStock: e.target.checked })}
              />
              <span>Allow negative stock override (disabled by default)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settingsForm.allowExpiredSaleOverride}
                onChange={(e) => setSettingsForm({ ...settingsForm, allowExpiredSaleOverride: e.target.checked })}
              />
              <span>Allow authorized expired batch sale override (disabled by default)</span>
            </label>
          </div>

          <div className="pt-3 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
            <div className="text-[11px] text-[#64748B]">
              Database file: <span className="font-mono">data/al_dawa_medicos.db</span>
            </div>
            <button type="submit" className="px-5 py-2 text-xs font-semibold text-white bg-[#3978D5] hover:bg-[#2D63B5] rounded cursor-pointer">
              Save All Settings (Ctrl+S)
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
