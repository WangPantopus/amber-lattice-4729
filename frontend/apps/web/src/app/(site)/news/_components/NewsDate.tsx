'use client';

import { useHydrated } from '@/hooks/useHydrated';

/**
 * When a story was published, in a list: "18m ago", "3h ago", "Yesterday", "Nov 30" in the reader's own time. The
 * server's HTML says the day in UTC ("Dec 2"), which no clock or time zone changes, so the page hydrates as drawn.
 */
export default function NewsDate({ iso }: { iso: string }) {
  const hydrated = useHydrated();
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  return <time dateTime={iso}>{hydrated ? ago(at, Date.now()) : new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}</time>;
}

function ago(at: number, now: number): string {
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 2) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const day = (value: number) => {
    const date = new Date(value);
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  };
  if (Math.round((day(now) - day(at)) / 86_400_000) === 1) return 'Yesterday';
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}
