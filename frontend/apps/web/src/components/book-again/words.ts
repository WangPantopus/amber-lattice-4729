import type { gigRequests } from '@pantopus/api';
import { otherClock, rangeText } from '@/components/deals/times';

type Terms = Pick<gigRequests.GigRequestTerms, 'start' | 'minutes'>;

export const LISTS_KEY = 'gig-requests';

/** States in which a request is over without a booking. */
export const OVER = ['declined', 'passed', 'no_answer', 'not_paid', 'taken_back', 'ended'];
/** Both said yes, and the money isn't held: nobody is booked yet. */
export const UNHELD = ['holding', 'unpaid'];

export const OFFLINE = 'You’re offline. Nothing was sent.';
export const LEAVE = { title: 'Leave without sending?', description: 'What you wrote here is not kept.', confirmLabel: 'Leave', cancelLabel: 'Keep writing' };

/** "Sam" of "Sam L.". Null: that account is gone. */
export const firstName = (person: { name: string } | null | undefined): string => person?.name.trim().split(/\s+/)[0] || 'Someone';

const zoned = (zone: string | null) => (zone ? { timeZone: zone } : {});
/** "Sat, Jan 16", and with the year when it isn't this one. */
export function dayOf(at: string, zone: string | null): string {
  const date = new Date(at);
  const year = (d: Date) => d.toLocaleDateString('en-US', { ...zoned(zone), year: 'numeric' });
  return date.toLocaleDateString('en-US', { ...zoned(zone), weekday: 'short', month: 'short', day: 'numeric', ...(year(date) === year(new Date()) ? {} : { year: 'numeric' }) });
}
/** "Sat, Jan 16, 9–11 AM", and the clock's name where it isn't the reader's. */
export function whenOf({ start, minutes }: Terms, zone: string | null): string {
  const from = new Date(start);
  const clock = otherClock(zone, from);
  return `${dayOf(start, zone)}, ${rangeText(from, new Date(from.getTime() + minutes * 60_000), zone)}${clock ? ` (${clock})` : ''}`;
}
/** "Sat, Jan 16, 9 AM", in the reader's own time: until when to answer. */
export function momentOf(at: string): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', ...(date.getMinutes() ? { minute: '2-digit' } : {}) });
  return `${dayOf(at, null)}, ${time}`;
}
/** "2 hours", "1 hour 30 min", "45 minutes". */
export function lengthOf(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} minutes`;
  return `${hours} ${hours === 1 ? 'hour' : 'hours'}${rest ? ` ${rest} min` : ''}`;
}
/** "$65", "$72.50", "$0" */
export const moneyOf = (dollars: number): string => `$${dollars.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(dollars) ? 0 : 2, maximumFractionDigits: 2 })}`;
export const priceOf = (dollars: number): string => (dollars > 0 ? moneyOf(dollars) : 'Free');

/**
 * "Milk (2 cartons, up to $8, from Safeway)", as the task's own page says it (backend/services/gigAnswers.js). One without a name says the
 * rest: "Up to $8, from Safeway". A budget that is no sum is said as it was typed. Null: there is nothing in it.
 */
export function itemLine(item: gigRequests.GigRequestItem | null | undefined): string | null {
  const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');
  const [name, notes, budget, store] = [item?.name, item?.notes, item?.budgetCap, item?.preferredStore].map(text);
  const sum = budget.replace(/^\$\s*/, '').replace(/,(?=\d{3}(\D|$))/g, '');
  const most = budget && (/^\d+(\.\d+)?$/.test(sum) ? `up to ${moneyOf(Number(sum))}` : `budget: ${budget}`);
  const more = [notes, most, store && `from ${store}`].filter(Boolean).join(', ');
  if (name) return more ? `${name} (${more})` : name;
  return more ? more[0].toUpperCase() + more.slice(1) : null;
}

export const itemLines = (items: gigRequests.GigRequest['items']): string[] => (Array.isArray(items) ? items : []).map(itemLine).filter((line): line is string => line !== null);

export const sameTime = (a: Terms, b: Terms): boolean => Date.parse(a.start) === Date.parse(b.start) && a.minutes === b.minutes;

interface Refused { data?: { error?: string; code?: string; request_id?: string; request?: gigRequests.GigRequest }; message?: string; code?: string; statusCode?: number }
/** What an answer that isn't a yes says. `lost`: nobody knows whether it arrived. */
export function refusalOf(error: unknown): { line: string; code: string | null; lost: boolean; missing: boolean; requestId: string | null; newest: gigRequests.GigRequest | null } {
  const e = (error ?? {}) as Refused;
  const lost = !e.statusCode || e.statusCode === 502 || e.statusCode === 504;
  return {
    line: lost ? 'We couldn’t confirm that. Send it again: it arrives only once.' : e.data?.error || e.message || 'Something went wrong. Please try again.',
    code: e.data?.code ?? e.code ?? null,
    lost,
    missing: e.statusCode === 404,
    requestId: e.data?.request_id ?? null,
    newest: e.data?.request ?? null,
  };
}
