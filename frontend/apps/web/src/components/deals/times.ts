// Days and times these screens fill in or say before the server has: a draft isn't posted, so there is nothing to ask it.
// The way of writing them is the server's own (backend/services/deals/words.js): "Sat · 9 AM–noon", "Fri · 4 PM". `zone` is
// the clock at the task, where a helper's "10 to 11 AM" is meant; without one it is this device's.

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
export type Zone = string | null | undefined;

const two = (n: number) => String(n).padStart(2, '0');
/** The date and the time on a clock in that zone: "2027-01-09T09:00". */
function clock(date: Date, zone: Zone): string {
  if (!zone) return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}
const good = (date: Date | null): date is Date => !!date && !Number.isNaN(date.getTime());

/** For a datetime-local field. */
export function toField(at: Date | string | null | undefined, zone?: Zone): string {
  const date = at ? new Date(at) : null;
  return good(date) ? clock(date, zone) : '';
}
export function fromField(value: string, zone?: Zone): Date | null {
  if (!value) return null;
  if (!zone) { const date = new Date(value); return good(date) ? date : null; }
  // The moment whose clock there shows this: one guess, then what the clock is off by. An hour a clock change skips stays the later one.
  const wanted = Date.parse(`${value.slice(0, 16)}:00Z`);
  if (Number.isNaN(wanted)) return null;
  let at = wanted;
  for (let i = 0; i < 2; i += 1) at += wanted - Date.parse(`${clock(new Date(at), zone)}:00Z`);
  return new Date(at);
}
export const timeField = (at: Date | string | null | undefined, zone?: Zone): string => toField(at, zone).slice(11);

const inZone = (zone: Zone) => (zone ? { timeZone: zone } : {});
export const hourText = (date: Date, zone?: Zone) => {
  const time = timeField(date, zone);
  if (time === '12:00') return 'noon';
  if (time === '00:00') return 'midnight';
  return date.toLocaleTimeString('en-US', { ...inZone(zone), hour: 'numeric', ...(time.endsWith(':00') ? {} : { minute: '2-digit' }) });
};
/** "Sat", and with the date when it is more than six days away: "Sat, Jan 9". */
export const dayText = (date: Date, zone?: Zone, now = new Date()): string => {
  const days = Math.round((Date.parse(toField(date, zone).slice(0, 10)) - Date.parse(toField(now, zone).slice(0, 10))) / DAY_MS);
  return date.toLocaleDateString('en-US', { ...inZone(zone), weekday: 'short', ...(Math.abs(days) > 6 ? { month: 'short', day: 'numeric' } : {}) });
};
/** "9 AM–noon", "10–11 AM". */
export function rangeText(from: Date, to: Date, zone?: Zone): string {
  const [a, b] = [hourText(from, zone), hourText(to, zone)];
  const half = /\s(AM|PM)$/;
  return half.test(a) && half.test(b) && a.slice(-2) === b.slice(-2) ? `${a.replace(half, '')}–${b}` : `${a}–${b}`;
}
/** "Sat · 9 AM–noon" */
export const whenText = (from: Date | null, to: Date | null, zone?: Zone): string | null => (from ? `${dayText(from, zone)} · ${to ? rangeText(from, to, zone) : hourText(from, zone)}` : null);
/** "Fri · 4 PM" */
export const momentText = (at: Date, zone?: Zone): string => `${dayText(at, zone)} · ${hourText(at, zone)}`;

/** The end a person typed ("12:00") for a start: the same day, or the next when it comes before it. */
export function endOf(from: Date | null, time: string, zone?: Zone): Date | null {
  if (!from || !/^\d{2}:\d{2}$/.test(time)) return null;
  const end = fromField(`${toField(from, zone).slice(0, 10)}T${time}`, zone);
  if (!end) return null;
  return end > from ? end : fromField(`${toField(new Date(from.getTime() + DAY_MS), zone).slice(0, 10)}T${time}`, zone);
}

/** "Pacific Time", when the clock at the task isn't this device's. Else null. */
export function otherClock(zone: Zone, at: Date): string | null {
  if (!zone || toField(at, zone) === toField(at)) return null;
  return new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longGeneric' }).formatToParts(at).find((part) => part.type === 'timeZoneName')?.value ?? zone;
}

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
/** From when the helper of an automatic booking reads the address: "The address comes at 4:32 PM.", with the day when that isn't today there. */
export function addressComes(at: string, zone?: Zone): string {
  const [then, now] = [new Date(at), new Date()];
  return `The address comes ${toField(then, zone).slice(0, 10) === toField(now, zone).slice(0, 10) ? `at ${hourText(then, zone)}` : `on ${momentText(then, zone).replace(' · ', ' at ')}`}.`;
}
