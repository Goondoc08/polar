export const DAY_MS = 86_400_000;

const pad = (n: number): string => String(n).padStart(2, '0');

/** "YYYY-MM-DD" in local time. */
export function localDateString(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Ms epoch at local midnight of a "YYYY-MM-DD" string. */
export function parseLocalDate(s: string): number {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}

/** Whole local calendar days from a to b (negative if b is earlier). DST-safe. */
export function daysBetween(aMs: number, bMs: number): number {
  const a = new Date(aMs);
  const b = new Date(bMs);
  const aUtc = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const bUtc = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((bUtc - aUtc) / DAY_MS);
}
