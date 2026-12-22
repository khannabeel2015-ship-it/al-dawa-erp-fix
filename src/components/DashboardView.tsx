import { useEffect, useRef, useState } from 'react';
import { Calendar, ArrowUpRight } from 'lucide-react';
import { apiFetch, formatPkr, getBusinessDateString } from '../lib/api';
import type { DashboardSummary, NavSectionId } from '../types';

interface DashboardViewProps {
  onNavigate: (tab: NavSectionId, subTab?: string) => void;
  onInspectSale: (saleId: number) => void;
}

export function DashboardView({ onNavigate, onInspectSale }: DashboardViewProps) {
  const [preset, setPreset] = useState<'today' | 'yesterday' | 'week' | 'month' | 'custom'>('today');
  const [customFrom, setCustomFrom] = useState(getBusinessDateString());
  const [customTo, setCustomTo] = useState(getBusinessDateString());
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const loadRequestId = useRef(0);

  const loadDashboard = async (signal: AbortSignal) => {
    const requestId = ++loadRequestId.current;
    setLoading(true);
    setLoadError('');
    try {
      const qs =
        preset === 'custom'
          ? `preset=custom&from=${encodeURIComponent(customFrom)}&to=${encodeURIComponent(customTo)}`
          : `preset=${preset}`;
      const res = await apiFetch<DashboardSummary>(`/api/dashboard?${qs}`, { signal });
      if (requestId === loadRequestId.current) setData(res);
    } catch (error) {
      if (!signal.aborted && requestId === loadRequestId.current) setLoadError((error as Error).message || 'Dashboard data could not be loaded.');
    } finally {
      if (requestId === loadRequestId.current) setLoading(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    void loadDashboard(controller.signal);
    return () => { loadRequestId.current += 1; controller.abort(); };
  }, [preset, customFrom, customTo]);

  const kpis = data
    ? [
        { label: 'Net Sales', value: formatPkr(data.salesTotalPaisas), sub: 'After returns', tone: 'text-[#172B4D]' },
        { label: 'Gross Profit', value: formatPkr(data.grossProfitPaisas), sub: 'Sales minus purchase cost', tone: 'text-[#16A34A]' },
        { label: 'Net Profit', value: formatPkr(data.netProfitPaisas), sub: 'Gross profit less expenses', tone: data.netProfitPaisas >= 0 ? 'text-[#16A34A]' : 'text-[#DC2626]' },
        { label: 'Total Purchases', value: formatPkr(data.purchasesTotalPaisas), sub: 'Supplier bills', tone: 'text-[#172B4D]' },
        { label: 'Cash in Hand', value: formatPkr(data.cashInHandPaisas), sub: 'Cash drawer balance', tone: 'text-[#3978D5]' },
        { label: 'Customer Due', value: formatPkr(data.customerReceivablesPaisas), sub: 'To collect from customers', tone: 'text-[#D97706]' },
        { label: 'Supplier Due', value: formatPkr(data.supplierPayablesPaisas), sub: 'Owed to suppliers', tone: 'text-[#172B4D]' },
        { label: 'Total Stock Value', value: formatPkr(data.inventoryOverview.totalValuationPaisas), sub: `Expenses: ${formatPkr(data.expensesTotalPaisas, false)}`, tone: 'text-[#3978D5]' },
      ]
    : [];

  const maxSalesChart = Math.max(1, ...(data?.salesSeries.map((s) => s.salesPaisas) || [1]));
  const maxMonthlyChart = Math.max(
    1,
    ...(data?.monthlySeries.flatMap((m) => [m.salesPaisas, m.purchasesPaisas]) || [1])
  );

  return (
    <div className="space-y-5">
      {/* Filter Toolbar */}
      <div className="bg-white border border-[#E2E8F0] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#172B4D]">Pharmacy Business Summary</h2>
          <p className="text-xs text-[#64748B]">Live sales, profit, dues, and stock health from your local database</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[#F3F5F9] rounded border border-[#E2E8F0]">
            {(['today', 'yesterday', 'week', 'month', 'custom'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPreset(p)}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  preset === p ? 'bg-white text-[#172B4D] shadow-sm border border-[#E2E8F0]' : 'text-[#64748B] hover:text-[#172B4D]'
                }`}
              >
                {p === 'today' ? 'Today' : p === 'yesterday' ? 'Yesterday' : p === 'week' ? 'This Week' : p === 'month' ? 'This Month' : 'Custom'}
              </button>
            ))}
          </div>

          {preset === 'custom' && (
            <div className="flex items-center gap-1.5 text-xs">
              <Calendar className="w-3.5 h-3.5 text-[#64748B]" />
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="px-2 py-1 border border-[#E2E8F0] rounded bg-white text-[#172B4D]"
              />
              <span className="text-[#64748B]">to</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="px-2 py-1 border border-[#E2E8F0] rounded bg-white text-[#172B4D]"
              />
            </div>
          )}

          <button
            type="button"
            onClick={() => onNavigate('pos')}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#3978D5] hover:bg-[#2D63B5] rounded transition-colors cursor-pointer whitespace-nowrap"
          >
            New Sale (F2)
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {loadError && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {loadError} {data ? 'Showing the last successfully loaded figures.' : 'Please retry by changing the date filter.'}
        </div>
      )}

      {/* 8 Financial KPIs */}
      {loading && !data ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="bg-white border border-[#E2E8F0] rounded-lg p-4 h-24 animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {kpis.map((k) => (
            <div key={k.label} className="bg-white border border-[#E2E8F0] rounded-lg p-4">
              <div className="text-xs font-medium text-[#64748B]">{k.label}</div>
              <div className={`text-xl font-bold mt-1.5 tabular-nums ${k.tone}`}>{k.value}</div>
              <div className="text-[11px] text-[#64748B] mt-1">{k.sub}</div>
            </div>
          ))}
        </div>
      )}

      {/* Inventory Health Strip (4 alerts) */}
      {data && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <button
            type="button"
            onClick={() => onNavigate('medicines')}
            className="bg-white border border-[#E2E8F0] hover:border-[#3978D5] rounded-lg p-4 text-left transition-colors cursor-pointer"
          >
            <div className="text-xs text-[#64748B]">Total Medicines</div>
            <div className="text-lg font-bold text-[#172B4D] mt-1 tabular-nums">{data.totalMedicines}</div>
            <div className="text-[11px] text-[#64748B] mt-0.5">
              Expenses: {formatPkr(data.expensesTotalPaisas)}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('stock', 'STOCK')}
            className="bg-white border border-[#E2E8F0] hover:border-[#D97706] rounded-lg p-4 text-left transition-colors cursor-pointer"
          >
            <div className="text-xs text-[#64748B]">Low-Stock Medicines</div>
            <div className="text-lg font-bold text-[#D97706] mt-1 tabular-nums">{data.lowStockCount}</div>
            <div className="text-[11px] text-[#64748B] mt-0.5">Below minimum stock level</div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('stock', 'EXPIRY')}
            className="bg-white border border-[#E2E8F0] hover:border-[#D97706] rounded-lg p-4 text-left transition-colors cursor-pointer"
          >
            <div className="text-xs text-[#64748B]">Expiring / Expired Batches</div>
            <div className="text-lg font-bold text-[#DC2626] mt-1 tabular-nums">
              {data.expiringSoonCount} soon · {data.expiredCount} expired
            </div>
            <div className="text-[11px] text-[#64748B] mt-0.5">Open Expiry Watchlist</div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('stock', 'STOCK')}
            className="bg-white border border-[#E2E8F0] hover:border-[#DC2626] rounded-lg p-4 text-left transition-colors cursor-pointer"
          >
            <div className="text-xs text-[#64748B]">Out-of-Stock Medicines</div>
            <div className="text-lg font-bold text-[#DC2626] mt-1 tabular-nums">{data.outOfStockCount}</div>
            <div className="text-[11px] text-[#64748B] mt-0.5">Zero sellable tablets</div>
          </button>
        </div>
      )}

      {/* Charts Row */}
      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 bg-white border border-[#E2E8F0] rounded-lg p-4">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-semibold text-[#172B4D]">Sales Performance (Last 7 Days)</h3>
                <p className="text-[11px] text-[#64748B]">Daily billed sales vs gross profit (PKR)</p>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-[#64748B]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-[#3978D5] rounded-xs inline-block" /> Sales
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-[#172B4D] rounded-xs inline-block" /> Gross Profit
                </span>
              </div>
            </div>

            <div className="h-44 flex items-end gap-2 pt-2 border-b border-[#E2E8F0]">
              {data.salesSeries.map((day) => {
                const sHeight = Math.max(4, Math.round((day.salesPaisas / maxSalesChart) * 140));
                const pHeight = Math.max(2, Math.round((Math.max(0, day.profitPaisas) / maxSalesChart) * 140));
                return (
                  <div key={day.label} className="flex-1 flex flex-col items-center justify-end gap-1 group">
                    <div className="w-full flex items-end justify-center gap-1">
                      <div
                        style={{ height: `${sHeight}px` }}
                        title={`Sales: ${formatPkr(day.salesPaisas)}`}
                        className="w-3.5 bg-[#3978D5] rounded-t-xs transition-opacity group-hover:opacity-85"
                      />
                      <div
                        style={{ height: `${pHeight}px` }}
                        title={`Profit: ${formatPkr(day.profitPaisas)}`}
                        className="w-3.5 bg-[#172B4D] rounded-t-xs transition-opacity group-hover:opacity-85"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="flex items-center gap-2 pt-1.5">
              {data.salesSeries.map((day) => (
                <div key={day.label} className="flex-1 text-center text-[10px] font-mono text-[#64748B]">
                  {day.label}
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-6 bg-white border border-[#E2E8F0] rounded-lg p-4">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-semibold text-[#172B4D]">Monthly Performance (6 Months)</h3>
                <p className="text-[11px] text-[#64748B]">Sales revenue vs stock purchases</p>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-[#64748B]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-[#3978D5] rounded-xs inline-block" /> Sales
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-slate-400 rounded-xs inline-block" /> Purchases
                </span>
              </div>
            </div>

            <div className="h-44 flex items-end gap-2 pt-2 border-b border-[#E2E8F0]">
              {data.monthlySeries.map((m) => {
                const sH = Math.max(4, Math.round((m.salesPaisas / maxMonthlyChart) * 140));
                const pH = Math.max(4, Math.round((m.purchasesPaisas / maxMonthlyChart) * 140));
                return (
                  <div key={m.month} className="flex-1 flex flex-col items-center justify-end gap-1">
                    <div className="w-full flex items-end justify-center gap-1">
                      <div
                        style={{ height: `${sH}px` }}
                        title={`Sales: ${formatPkr(m.salesPaisas)}`}
                        className="w-4 bg-[#3978D5] rounded-t-xs"
                      />
                      <div
                        style={{ height: `${pH}px` }}
                        title={`Purchases: ${formatPkr(m.purchasesPaisas)}`}
                        className="w-4 bg-slate-400 rounded-t-xs"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="flex items-center gap-2 pt-1.5">
              {data.monthlySeries.map((m) => (
                <div key={m.month} className="flex-1 text-center text-[10px] font-mono text-[#64748B]">
                  {m.month}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Recent Sales & Recent Purchases */}
      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-6 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#172B4D]">Recent Sales</h3>
              <button
                type="button"
                onClick={() => onNavigate('sales-history')}
                className="text-xs font-medium text-[#3978D5] hover:underline cursor-pointer"
              >
                All Invoices
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="text-left font-semibold px-3 py-2">Invoice</th>
                    <th className="text-left font-semibold px-3 py-2">Customer</th>
                    <th className="text-left font-semibold px-3 py-2">Date</th>
                    <th className="text-right font-semibold px-3 py-2">Total</th>
                    <th className="text-left font-semibold px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {data.recentSales.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-[#64748B]">No sales recorded yet.</td>
                    </tr>
                  ) : (
                    data.recentSales.map((s) => (
                      <tr
                        key={s.id}
                        tabIndex={0}
                        onClick={() => onInspectSale(s.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') onInspectSale(s.id);
                        }}
                        className="hover:bg-[#F3F5F9]/70 cursor-pointer transition-colors"
                      >
                        <td className="px-3 py-2.5 font-mono font-medium text-[#3978D5]">{s.invoiceNo}</td>
                        <td className="px-3 py-2.5 text-[#172B4D]">{s.customerName}</td>
                        <td className="px-3 py-2.5 font-mono text-[#64748B]">{s.saleDate}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-[#172B4D]">
                          {formatPkr(s.grandTotalPaisas)}
                        </td>
                        <td className="px-3 py-2.5 font-medium text-[#172B4D]">{s.status}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="lg:col-span-6 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#172B4D]">Recent Purchases</h3>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('stock', 'ADJUSTMENT')}
                  className="text-xs font-medium text-[#64748B] hover:text-[#172B4D] cursor-pointer"
                >
                  Adjust Stock
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('purchases', 'NEW')}
                  className="text-xs font-medium text-[#3978D5] hover:underline cursor-pointer"
                >
                  New Purchase
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F3F5F9] text-[#64748B] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="text-left font-semibold px-3 py-2">Bill #</th>
                    <th className="text-left font-semibold px-3 py-2">Supplier</th>
                    <th className="text-left font-semibold px-3 py-2">Date</th>
                    <th className="text-right font-semibold px-3 py-2">Total</th>
                    <th className="text-right font-semibold px-3 py-2">Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {data.recentPurchases.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-[#64748B]">No purchases recorded yet.</td>
                    </tr>
                  ) : (
                    data.recentPurchases.map((p) => (
                      <tr
                        key={p.id}
                        tabIndex={0}
                        onClick={() => onNavigate('purchases', 'LIST')}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') onNavigate('purchases', 'LIST');
                        }}
                        className="hover:bg-[#F3F5F9]/70 cursor-pointer transition-colors"
                      >
                        <td className="px-3 py-2.5 font-mono font-medium text-[#3978D5]">{p.purchaseNo}</td>
                        <td className="px-3 py-2.5 text-[#172B4D]">{p.supplierName}</td>
                        <td className="px-3 py-2.5 font-mono text-[#64748B]">{p.purchaseDate}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-[#172B4D]">
                          {formatPkr(p.totalPaisas)}
                        </td>
                        <td className={`px-3 py-2.5 text-right font-mono tabular-nums font-semibold ${p.outstandingPaisas > 0 ? 'text-[#D97706]' : 'text-[#16A34A]'}`}>
                          {formatPkr(p.outstandingPaisas)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
