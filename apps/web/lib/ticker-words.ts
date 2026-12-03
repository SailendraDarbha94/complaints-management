/**
 * When the reminder job last ran, in words: "at 07:02 today", "at 22:30 yesterday" or
 * "at 22:30 on 1 December" (plan 1.2 B). Shared by the Dashboard and Follow-ups.
 *
 * The day word comes from the difference, in whole calendar days in India, between the
 * day the job last ran and `today` (the council's own day, from the API, never the
 * browser's). A plain "was it in the last 24 hours" switch is not enough: the ticker only
 * counts as stale after 26 hours, so a run at 22:30 two days ago is still healthy at 00:30
 * today, and must not be called "yesterday".
 *
 * India keeps one offset all year (UTC+05:30, no daylight saving), so the arithmetic is done
 * by hand: no dependence on the server's or the browser's time-zone data.
 */

const IST_OFFSET_MS = 330 * 60_000;

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/** An instant as its wall-clock reading in India. */
function inIndia(iso: string): { y: number; m: number; d: number; time: string } {
  const t = new Date(new Date(iso).getTime() + IST_OFFSET_MS);
  const hh = String(t.getUTCHours()).padStart(2, '0');
  const mm = String(t.getUTCMinutes()).padStart(2, '0');
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), time: `${hh}:${mm}` };
}

/** Whole days from one calendar day to another (both 'YYYY-MM-DD' or parts). */
function dayNumber(y: number, m: number, d: number): number {
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

/**
 * "at 07:02 today" / "at 22:30 yesterday" / "at 22:30 on 1 December" (with the year when it
 * is not today's year). `lastSuccessAt` is an ISO instant; `today` is 'YYYY-MM-DD'.
 */
export function lastRanWords(lastSuccessAt: string, today: string): string {
  const ran = inIndia(lastSuccessAt);
  const [ty, tm, td] = today.split('-').map(Number) as [number, number, number];
  const days = dayNumber(ty, tm, td) - dayNumber(ran.y, ran.m, ran.d);
  // A run "after" today can only be a clock that is a little ahead; it ran today.
  if (days <= 0) return `at ${ran.time} today`;
  if (days === 1) return `at ${ran.time} yesterday`;
  const year = ran.y === ty ? '' : ` ${ran.y}`;
  return `at ${ran.time} on ${ran.d} ${MONTHS[ran.m - 1]}${year}`;
}
