// Days and times these screens fill in or say before the server has: a draft isn't posted, so there is nothing to ask it.
// The way of writing them is the server's own (backend/services/deals/words.js): "Sat · 9 AM–noon", "Fri · 4 PM".

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** For a datetime-local field, in this device's time. */
export function toField(at: Date | string | null | undefined): string {
  const date = at ? new Date(at) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
}
export function fromField(value: string): Date | null {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

const hourText = (date: Date) => {
  if (date.getHours() === 12 && date.getMinutes() === 0) return 'noon';
  if (date.getHours() === 0 && date.getMinutes() === 0) return 'midnight';
  return date.toLocaleTimeString('en-US', { hour: 'numeric', ...(date.getMinutes() ? { minute: '2-digit' } : {}) });
};
/** "Sat", and with the date when it is more than six days away: "Sat, Jan 9". */
export const dayText = (date: Date, now = new Date()): string => {
  const days = Math.round((new Date(date).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / DAY_MS);
  return date.toLocaleDateString('en-US', Math.abs(days) > 6 ? { weekday: 'short', month: 'short', day: 'numeric' } : { weekday: 'short' });
};
/** "9 AM–noon", "10–11 AM". */
export function rangeText(from: Date, to: Date): string {
  const [a, b] = [hourText(from), hourText(to)];
  const half = / (AM|PM)$/;
  return half.test(a) && half.test(b) && a.slice(-2) === b.slice(-2) ? `${a.replace(half, '')}–${b}` : `${a}–${b}`;
}
/** "Sat · 9 AM–noon" */
export const whenText = (from: Date | null, to: Date | null, now = new Date()): string | null => (from ? `${dayText(from, now)} · ${to ? rangeText(from, to) : hourText(from)}` : null);
/** "Fri · 4 PM" */
export const momentText = (at: Date, now = new Date()): string => `${dayText(at, now)} · ${hourText(at)}`;

/** The end a person typed ("12:00") for a start: the same day, or the next when it comes before it. */
export function endOf(from: Date | null, time: string): Date | null {
  if (!from || !/^\d{2}:\d{2}$/.test(time)) return null;
  const [hour, minute] = time.split(':').map(Number);
  const end = new Date(from);
  end.setHours(hour, minute, 0, 0);
  return end > from ? end : new Date(end.getTime() + DAY_MS);
}
export const timeField = (at: Date | string | null | undefined): string => toField(at).slice(11);

/**
 * "Compare until" as the server fills it in: 4 PM the day before the job; an hour before it when that is less than three
 * hours away; two days from now without a day. Never past the task's own deadline.
 */
export function compareUntil(start: Date | null, deadline: Date | null, now = new Date()): Date {
  let at = new Date(now.getTime() + 48 * HOUR_MS);
  if (start) {
    const before = new Date(start);
    before.setDate(before.getDate() - 1);
    before.setHours(16, 0, 0, 0);
    at = before.getTime() - now.getTime() >= 3 * HOUR_MS ? before : new Date(start.getTime() - HOUR_MS);
  }
  at.setSeconds(0, 0);
  return deadline && deadline < at ? deadline : at;
}

/** "about 1 hour", "about 30 minutes": as the server says it. */
export function lengthText(hours: number | null | undefined): string | null {
  if (!hours || !(hours > 0)) return null;
  const minutes = Math.round(hours * 60);
  if (minutes < 60) return `about ${minutes} minutes`;
  if (minutes === 240) return 'about half a day';
  const whole = Math.floor(minutes / 60);
  return `about ${whole} ${whole === 1 ? 'hour' : 'hours'}${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
}
