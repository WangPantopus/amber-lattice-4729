import { formatTime } from '@/components/scheduling/business/weeklyHours';

/**
 * One saved interval as visitors read it. A `24:00` close is midnight at the end
 * of the day, and a whole day, saved as 00:00–24:00 or 00:00–23:59, reads as it
 * does in the apps.
 */
export function formatHoursInterval(open?: string | null, close?: string | null): string {
  if (open?.startsWith('00:00') && (close?.startsWith('24:00') || close?.startsWith('23:59'))) return 'Open 24 hours';
  return `${open ? formatTime(open) : ''} – ${close ? formatTime(close) : ''}`;
}

/** Minutes past midnight of an 'HH:MM[:SS]' opening time, or -1 for a row with none, such as a closed day. */
function openingMinutes(time?: string | null): number {
  const m = time ? /^(\d{1,2}):(\d{2})/.exec(time) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
}

/** By day, then by opening time with a closed row first: the hours reads order by day only. */
export function compareHoursRows(
  a: { day_of_week: number; open_time?: string | null },
  b: { day_of_week: number; open_time?: string | null },
): number {
  return a.day_of_week - b.day_of_week || openingMinutes(a.open_time) - openingMinutes(b.open_time);
}
