import type { Medicine, SellingUnit } from '../types';

const TOKEN_KEY = 'aldawa_session_token';

// The pharmacy operates on Pakistan Standard Time (UTC+5), regardless of the PC's timezone.
export function getBusinessDateString(now: Date = new Date()): string {
  return new Date(now.getTime() + 5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// Display timestamps in the pharmacy's timezone, independent of the Windows timezone.
export function formatBusinessDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-PK', {
    timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: true,
  }).format(date);
}

// Add calendar days to a YYYY-MM-DD date without local-time or daylight-saving shifts.
export function addDaysToDateString(dateString: string, days: number): string {
  const [year, month, day] = dateString.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function formatPkr(paisas: number, showDecimals = true): string {
  const rupees = paisas / 100;
  return `Rs. ${rupees.toLocaleString('en-PK', {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  })}`;
}

export function toPaisas(rupeesInput: string | number): number {
  const n = typeof rupeesInput === 'string' ? parseFloat(rupeesInput) : rupeesInput;
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function formatThreeUnitStock(totalBase: number, boxToStrip: number, stripToTablet: number): string {
  const perBox = Math.max(1, boxToStrip * stripToTablet);
  const perStrip = Math.max(1, stripToTablet);
  const sign = totalBase < 0 ? '-' : '';
  const abs = Math.abs(totalBase);
  const boxes = Math.floor(abs / perBox);
  const remAfterBox = abs % perBox;
  const strips = Math.floor(remAfterBox / perStrip);
  const tabs = remAfterBox % perStrip;

  const parts: string[] = [];
  if (boxes > 0) parts.push(`${boxes} Box`);
  if (strips > 0) parts.push(`${strips} Strip`);
  if (tabs > 0 || parts.length === 0) parts.push(`${tabs} Tab`);
  return `${sign}${parts.join(' · ')}`;
}

export function getUnitLabel(med: Medicine | null | undefined, unit: SellingUnit): string {
  if (unit === 'BOX') return med?.unit3Name || 'Box';
  if (unit === 'STRIP') return med?.unit2Name || 'Strip';
  return med?.baseUnitName || 'Tablet';
}

export function getEnabledUnits(med: Medicine | null | undefined): SellingUnit[] {
  if (!med) return ['TABLET', 'STRIP', 'BOX'];
  return [
    'TABLET',
    ...(med.unit2Enabled === false ? [] : ['STRIP' as const]),
    ...(med.unit3Enabled === false ? [] : ['BOX' as const]),
  ];
}

export function formatMedicineStock(med: Medicine): string {
  const baseFactor = 1;
  const unit2Factor = Math.max(1, med.unit2Factor || med.stripToTablet || 1);
  const unit3Factor = unit2Factor * Math.max(1, med.unit3Factor || med.boxToStrip || 1);
  const total = Math.max(0, med.totalStockBase);
  const parts: string[] = [];
  let remaining = total;
  if (med.unit3Enabled !== false) {
    const n = Math.floor(remaining / unit3Factor);
    if (n) parts.push(`${n} ${med.unit3Name || 'Unit 3'}`);
    remaining %= unit3Factor;
  }
  if (med.unit2Enabled !== false) {
    const n = Math.floor(remaining / unit2Factor);
    if (n) parts.push(`${n} ${med.unit2Name || 'Unit 2'}`);
    remaining %= unit2Factor;
  }
  if (remaining || parts.length === 0) parts.push(`${remaining} ${med.baseUnitName || 'Unit'}`);
  return parts.join(' · ');
}

export function getLargestUnitFactor(med: Pick<Medicine, 'boxToStrip' | 'stripToTablet'> & Partial<Pick<Medicine, 'unit2Enabled' | 'unit3Enabled' | 'unit2Factor' | 'unit3Factor'>>): number {
  if (med.unit3Enabled !== false) return Math.max(1, Number(med.unit2Factor ?? med.stripToTablet) || 1) * Math.max(1, Number(med.unit3Factor ?? med.boxToStrip) || 1);
  if (med.unit2Enabled !== false) return Math.max(1, Number(med.unit2Factor ?? med.stripToTablet) || 1);
  return 1;
}

export function getUnitPricePaisas(med: Medicine, unit: SellingUnit): number {
  if (unit === 'BOX') return med.boxPricePaisas;
  if (unit === 'STRIP') return med.stripPricePaisas;
  return med.tabletPricePaisas;
}

export function getUnitFactor(med: Pick<Medicine, 'boxToStrip' | 'stripToTablet'> & Partial<Pick<Medicine, 'unit2Factor' | 'unit3Factor'>>, unit: SellingUnit): number {
  const unit2 = Math.max(1, Number(med.unit2Factor ?? med.stripToTablet) || 1);
  const unit3 = Math.max(1, Number(med.unit3Factor ?? med.boxToStrip) || 1);
  if (unit === 'BOX') return unit2 * unit3;
  if (unit === 'STRIP') return unit2;
  return 1;
}

export function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>): void {
  const escape = (val: string | number) => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const csv = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
