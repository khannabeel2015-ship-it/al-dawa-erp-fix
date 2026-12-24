import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { CalendarCheck, LockKeyhole, UnlockKeyhole, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { apiFetch, formatPkr, toPaisas } from '../lib/api';

interface DailySession {
  id: number;
  businessDate: string;
  openingCashPaisas: number;
  openedAt: string;
  status: 'OPEN' | 'CLOSED';
  closingExpectedPaisas: number | null;
  closingActualPaisas: number | null;
  closingDifferencePaisas: number | null;
}
interface DailyStatus {
  session: DailySession | null;
  businessDate: string;
  cashInPaisas: number;
  cashOutPaisas: number;
  expectedCashPaisas: number;
  salesTotalPaisas: number;
  cashSalesPaisas: number;
  creditSalesPaisas: number;
}
interface Props { mode: 'pos' | 'management'; isAdmin?: boolean; children?: ReactNode; }

export function DailyClosingView({ mode, isAdmin = false, children }: Props) {
  const [data, setData] = useState<DailyStatus | null>(null);
  const [history, setHistory] = useState<DailySession[]>([]);
  const [opening, setOpening] = useState('');
  const [counted, setCounted] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [correctionOpening, setCorrectionOpening] = useState('');
  const [correctionCounted, setCorrectionCounted] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');
  const [showCorrection, setShowCorrection] = useState(false);

  const refresh = useCallback(async () => {
    const current = await apiFetch<DailyStatus>('/api/daily-sessions/current');
    setData(current);
    if (mode === 'management') {
      const rows = await apiFetch<DailySession[]>('/api/daily-sessions/history');
      setHistory(rows);
    }
  }, [mode]);

  useEffect(() => { void refresh().catch((e) => setError(e instanceof Error ? e.message : 'Could not load daily session.')); }, [refresh]);

  const submitOpen = async () => {
    const amount = Number(opening);
    if (!Number.isFinite(amount) || amount < 0) { setError('Enter a valid opening cash amount.'); return; }
    setBusy(true); setError('');
    try {
      await apiFetch('/api/daily-sessions/open', { method: 'POST', body: JSON.stringify({ openingCashPaisas: toPaisas(amount), notes }) });
      setOpening(''); setNotes('');
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not open the day.'); }
    finally { setBusy(false); }
  };

  const submitClose = async () => {
    const amount = Number(counted);
    if (!Number.isFinite(amount) || amount < 0) { setError('Enter the actual counted cash.'); return; }
    setBusy(true); setError('');
    try {
      await apiFetch('/api/daily-sessions/close', { method: 'POST', body: JSON.stringify({ actualCashPaisas: toPaisas(amount), notes }) });
      setCounted(''); setNotes('');
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not close the day.'); }
    finally { setBusy(false); }
  };

  const submitCorrection = async () => {
    if (!data?.session || data.session.status !== 'CLOSED') return;
    const openingAmount = Number(correctionOpening);
    const countedAmount = Number(correctionCounted);
    if (!Number.isFinite(openingAmount) || openingAmount < 0 ||
        !Number.isFinite(countedAmount) || countedAmount < 0 ||
        correctionReason.trim().length < 5) {
      setError('Enter valid opening cash, counted cash, and a reason of at least 5 characters.');
      return;
    }
    setBusy(true); setError('');
    try {
      await apiFetch(`/api/daily-sessions/${data.session.id}/correction`, {
        method: 'PUT',
        body: JSON.stringify({
          openingCashPaisas: toPaisas(openingAmount),
          actualCashPaisas: toPaisas(countedAmount),
          reason: correctionReason.trim(),
        }),
      });
      setShowCorrection(false);
      setCorrectionReason('');
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not correct the closed report.'); }
    finally { setBusy(false); }
  };

  const isOpen = data?.session?.status === 'OPEN';
  if (mode === 'pos' && isOpen) return <>{children}</>;

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      <div className="bg-white border border-[#E2E8F0] rounded-xl p-5">
        <div className="flex items-center gap-3 mb-2">
          <div className="w-10 h-10 rounded-lg bg-[#EEF4FF] text-[#3978D5] flex items-center justify-center"><CalendarCheck className="w-5 h-5" /></div>
          <div><h2 className="text-base font-bold text-[#172B4D]">Daily Opening &amp; Closing</h2><p className="text-xs text-[#64748B]">{data?.businessDate || 'Loading date…'} · Cash drawer control</p></div>
        </div>
        {error && <div className="my-3 p-3 rounded bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}
        {!data ? <p className="text-sm text-[#64748B] py-6">Loading daily session…</p> : !data.session ? (
          <div className="mt-5 max-w-xl">
            <div className="flex items-center gap-2 text-amber-700 text-sm font-semibold mb-3"><LockKeyhole className="w-4 h-4" /> Day is not open — sales are locked</div>
            <label className="block text-xs font-semibold text-[#172B4D] mb-1">Opening cash in drawer (PKR)</label>
            <input autoFocus type="number" min="0" value={opening} onChange={(e) => setOpening(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void submitOpen(); }} placeholder="Enter cash counted before starting sales" className="w-full max-w-sm px-3 py-2.5 border border-[#CBD5E1] rounded-lg text-base font-mono" />
            <label className="block text-xs font-semibold text-[#172B4D] mt-3 mb-1">Notes (optional)</label>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full max-w-sm px-3 py-2 border border-[#CBD5E1] rounded-lg text-sm" placeholder="Opening note" />
            <button disabled={busy} onClick={() => void submitOpen()} className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#3978D5] text-white text-sm font-semibold disabled:opacity-50"><UnlockKeyhole className="w-4 h-4" />{busy ? 'Opening…' : 'Open Business Day (Required)'}</button>
          </div>
        ) : data.session.status === 'OPEN' ? (
          <>
            <div className="mt-4 flex items-center gap-2 text-emerald-700 text-sm font-semibold"><CheckCircle2 className="w-4 h-4" /> Business day is OPEN</div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4">
              <Metric label="Opening Cash" value={data.session.openingCashPaisas} />
              <Metric label="Cash Received" value={data.cashInPaisas} />
              <Metric label="Cash Paid Out" value={data.cashOutPaisas} />
              <Metric label="Expected Drawer Cash" value={data.expectedCashPaisas} strong />
              <Metric label="Total Sales" value={data.salesTotalPaisas} />
              <Metric label="Cash Sales" value={data.cashSalesPaisas} />
              <Metric label="Credit Sales" value={data.creditSalesPaisas} />
            </div>
            {mode === 'management' && <div className="mt-5 border-t border-[#E2E8F0] pt-4 max-w-xl">
              <h3 className="text-sm font-bold text-[#172B4D] mb-2">Close Business Day</h3>
              <p className="text-xs text-[#64748B] mb-3">Count the physical cash in the drawer. Card, bank and customer credit are not counted as cash.</p>
              <label className="block text-xs font-semibold mb-1">Actual cash counted (PKR)</label>
              <input type="number" min="0" value={counted} onChange={(e) => setCounted(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void submitClose(); }} className="w-full max-w-sm px-3 py-2.5 border border-[#CBD5E1] rounded-lg text-base font-mono" placeholder="Enter counted cash" />
              <label className="block text-xs font-semibold mt-3 mb-1">Closing notes (optional)</label>
              <input value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full max-w-sm px-3 py-2 border border-[#CBD5E1] rounded-lg text-sm" placeholder="Explain any difference" />
              <button disabled={busy} onClick={() => void submitClose()} className="mt-4 px-5 py-2.5 rounded-lg bg-[#172B4D] text-white text-sm font-semibold disabled:opacity-50">{busy ? 'Closing…' : 'Close Day & Save Report'}</button>
            </div>}
            {mode === 'pos' && <div className="mt-4 text-xs text-[#64748B]">Opening recorded. You can now continue to the POS.</div>}
          </>
        ) : (
          <div className="mt-4 p-4 rounded-lg bg-slate-50 border border-slate-200">
            <div className="flex items-center gap-2 font-semibold text-[#172B4D]"><LockKeyhole className="w-4 h-4" /> Today is CLOSED</div>
            <p className="text-sm mt-2">Expected: {formatPkr(data.session.closingExpectedPaisas || 0)} · Counted: {formatPkr(data.session.closingActualPaisas || 0)}</p>
            <p className={`text-sm font-bold mt-1 ${(data.session.closingDifferencePaisas || 0) < 0 ? 'text-red-700' : 'text-emerald-700'}`}>Difference: {formatPkr(data.session.closingDifferencePaisas || 0)} {(data.session.closingDifferencePaisas || 0) < 0 ? '(Short)' : (data.session.closingDifferencePaisas || 0) > 0 ? '(Extra)' : '(Matched)'}</p>
            <div className="mt-3 flex items-center gap-2 text-amber-700 text-xs"><AlertTriangle className="w-4 h-4" /> Sales are locked after closing. An Administrator must review any correction.</div>
            {mode === 'management' && isAdmin && (
              <div className="mt-4 border-t border-slate-200 pt-4">
                {!showCorrection ? (
                  <button type="button" onClick={() => {
                    setCorrectionOpening(String((data.session!.openingCashPaisas / 100).toFixed(2)));
                    setCorrectionCounted(String(((data.session!.closingActualPaisas ?? 0) / 100).toFixed(2)));
                    setCorrectionReason('');
                    setShowCorrection(true);
                    setError('');
                  }} className="px-4 py-2 rounded-lg border border-[#3978D5] text-[#245DAF] text-sm font-semibold">
                    Administrator: Correct Closed Report
                  </button>
                ) : (
                  <div className="max-w-xl space-y-3">
                    <h3 className="text-sm font-bold text-[#172B4D]">Review and correct this closed day</h3>
                    <p className="text-xs text-slate-600">Enter the genuine cash that was in the drawer at opening and the physically counted closing cash. This changes the report only; it does not create income or alter sales.</p>
                    <label className="block text-xs font-semibold">Correct opening cash (PKR)</label>
                    <input type="number" min="0" step="0.01" value={correctionOpening} onChange={(e) => setCorrectionOpening(e.target.value)} className="w-full max-w-sm px-3 py-2 border border-slate-300 rounded-lg font-mono" />
                    <label className="block text-xs font-semibold">Actual closing cash counted (PKR)</label>
                    <input type="number" min="0" step="0.01" value={correctionCounted} onChange={(e) => setCorrectionCounted(e.target.value)} className="w-full max-w-sm px-3 py-2 border border-slate-300 rounded-lg font-mono" />
                    <label className="block text-xs font-semibold">Reason for correction (required)</label>
                    <input value={correctionReason} onChange={(e) => setCorrectionReason(e.target.value)} placeholder="Explain why the original opening/count was incorrect" className="w-full max-w-xl px-3 py-2 border border-slate-300 rounded-lg text-sm" />
                    <div className="flex gap-2">
                      <button type="button" disabled={busy} onClick={() => void submitCorrection()} className="px-4 py-2 rounded-lg bg-[#3978D5] text-white text-sm font-semibold disabled:opacity-50">{busy ? 'Saving…' : 'Save Audited Correction'}</button>
                      <button type="button" disabled={busy} onClick={() => setShowCorrection(false)} className="px-4 py-2 rounded-lg border border-slate-300 text-sm">Cancel</button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      {mode === 'management' && history.length > 0 && <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E2E8F0] font-bold text-sm">Previous Daily Reports</div>
        <div className="overflow-x-auto"><table className="w-full text-xs"><thead className="bg-[#F3F5F9] text-[#64748B]"><tr><th className="text-left px-4 py-2">Date</th><th className="text-right px-3 py-2">Opening</th><th className="text-right px-3 py-2">Expected</th><th className="text-right px-3 py-2">Counted</th><th className="text-right px-4 py-2">Difference</th><th className="text-left px-3 py-2">Status</th></tr></thead><tbody className="divide-y divide-[#E2E8F0]">{history.map((h) => <tr key={h.id}><td className="px-4 py-2 font-mono">{h.businessDate}</td><td className="px-3 py-2 text-right font-mono">{formatPkr(h.openingCashPaisas)}</td><td className="px-3 py-2 text-right font-mono">{formatPkr(h.closingExpectedPaisas || 0)}</td><td className="px-3 py-2 text-right font-mono">{formatPkr(h.closingActualPaisas || 0)}</td><td className="px-4 py-2 text-right font-mono font-semibold">{h.closingDifferencePaisas == null ? '—' : formatPkr(h.closingDifferencePaisas)}</td><td className="px-3 py-2">{h.status}</td></tr>)}</tbody></table></div>
      </div>}
    </div>
  );
}

function Metric({ label, value, strong = false }: { label: string; value: number; strong?: boolean }) {
  return <div className={`rounded-lg border p-3 ${strong ? 'border-[#3978D5] bg-[#EEF4FF]' : 'border-[#E2E8F0] bg-white'}`}><div className="text-[11px] text-[#64748B]">{label}</div><div className="mt-1 text-base font-bold font-mono text-[#172B4D]">{formatPkr(value)}</div></div>;
}
