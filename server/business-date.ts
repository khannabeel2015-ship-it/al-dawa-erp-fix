/**
 * The pharmacy's accounting day follows Pakistan Standard Time (UTC+05:00),
 * regardless of the Windows PC's configured timezone.
 */
const PAKISTAN_OFFSET_MS = 5 * 60 * 60 * 1000;

function formatUtcDate(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getBusinessDate(now: Date = new Date()): string {
  return formatUtcDate(new Date(now.getTime() + PAKISTAN_OFFSET_MS));
}

export function shiftBusinessDate(date: string, dayOffset: number): string {
  const match = /^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(date);
  if (!match || !Number.isInteger(dayOffset)) {
    throw new RangeError('A valid YYYY-MM-DD date and whole-day offset are required.');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const base = new Date(Date.UTC(year, month - 1, day));
  if (base.getUTCFullYear() !== year || base.getUTCMonth() !== month - 1 || base.getUTCDate() !== day) {
    throw new RangeError('Invalid business date.');
  }
  base.setUTCDate(base.getUTCDate() + dayOffset);
  return formatUtcDate(base);
}
