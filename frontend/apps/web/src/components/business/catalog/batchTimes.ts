import type { CatalogItem } from '@pantopus/api';
import type { BatchInput, TeamBatch } from '@pantopus/api/endpoints/storefrontOrders';
import { ORDERED_KINDS } from '../shared/catalogItemForm';

// A batch's days and times as its form holds them: the shop's clock, wherever the person is who types them.

export type BatchTimes = Pick<BatchInput, 'pickup_day' | 'pickup_from' | 'pickup_until' | 'order_until_day' | 'order_until_time'>;

/** Whether an item can be offered as a batch: something people order, at one price, whose count isn't a register's. */
export const canBeBatch = (item: CatalogItem) => item.status !== 'archived' && ORDERED_KINDS.has(item.kind) && !item.external_provider
  && (item.price_cents ?? 0) >= 50 && item.price_max_cents == null;

/** How far ahead a pickup day can be (the server's rule). */
export const MOST_DAYS_AHEAD = 14;

/** An instant as a day and a time in `zone`. */
export function clockAt(instant: string | number, zone: string): { day: string; time: string } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date(instant)).map((part) => [part.type, part.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/** A day so many days on. Days are counted as days, so a night the clocks change is one like any other. */
export function dayPlus(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
}

/** Days from one day to another. */
const daysTo = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** The same times on another pickup day: the last day to order moves along, and is never a day that is over. */
export function onDay(times: BatchTimes, day: string, today: string): BatchTimes {
  const last = dayPlus(times.order_until_day, daysTo(times.pickup_day, day));
  return { ...times, pickup_day: day, order_until_day: last < today ? today : last };
}

const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

/** A first batch: the next Saturday that is at least two days off, 9 to 12, to be ordered until noon the day before. */
export function firstTimes(zone: string, now = Date.now()): BatchTimes {
  let day = dayPlus(clockAt(now, zone).day, 2);
  while (weekday(day) !== 6) day = dayPlus(day, 1);
  return { pickup_day: day, pickup_from: '09:00', pickup_until: '12:00', order_until_day: dayPlus(day, -1), order_until_time: '12:00' };
}

export function timesOf(batch: TeamBatch): BatchTimes {
  const from = clockAt(batch.pickup_from, batch.timezone);
  const orderUntil = clockAt(batch.order_until, batch.timezone);
  return { pickup_day: from.day, pickup_from: from.time, pickup_until: clockAt(batch.pickup_until, batch.timezone).time, order_until_day: orderUntil.day, order_until_time: orderUntil.time };
}

/** The same times on the next such weekday on which it can still be ordered. */
export function nextTimes(batch: TeamBatch, now = Date.now()): BatchTimes {
  const times = timesOf(batch);
  const { day, time } = clockAt(now, batch.timezone);
  const today = `${day}T${time}`;
  let weeks = 0;
  while (`${dayPlus(times.order_until_day, 7 * weeks)}T${times.order_until_time}` <= today) weeks += 1;
  return { ...times, pickup_day: dayPlus(times.pickup_day, 7 * weeks), order_until_day: dayPlus(times.order_until_day, 7 * weeks) };
}
