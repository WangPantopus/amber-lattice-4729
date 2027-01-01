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
