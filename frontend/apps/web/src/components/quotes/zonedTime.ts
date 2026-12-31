// A time typed into the quote form is meant where the business is, whatever zone the browser is in.

const pad = (n: number) => String(n).padStart(2, '0');

export function safeZone(timeZone?: string | null): string | undefined {
  if (!timeZone) return undefined;
  try { new Intl.DateTimeFormat('en-US', { timeZone }); return timeZone; } catch { return undefined; }
}

/** The calendar date and clock time of an instant in a time zone: { date: "2026-12-10", time: "09:00" }. */
export function wallTime(at: Date, timeZone?: string | null): { date: string; time: string } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: safeZone(timeZone),
  }).formatToParts(at).map((part) => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/** The instant of a date and clock time in a time zone, as ISO; null when either isn't one. */
export function zonedIso(date: string, time: string, timeZone?: string | null): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const clock = /^(\d{2}):(\d{2})/.exec(time);
  if (!match || !clock) return null;
  const wanted = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(clock[1]), Number(clock[2]));
  // The zone's offset at the first guess, then at the corrected instant (they differ only around a clock change).
  let at = wanted;
  const off = () => {
    const shown = wallTime(new Date(at), timeZone);
    return wanted - Date.parse(`${shown.date}T${shown.time}:00Z`);
  };
  for (let i = 0; i < 2; i += 1) at += off();
  // A time the clocks skip that day (2:30 on the morning they go forward) is no time there: it is read as the clock
  // would show it an hour on (3:30), in every zone, and never as the hour before.
  const skipped = off();
  if (skipped > 0) at += skipped;
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

// A wall time can describe zero or two instants on a clock-change day. Try the
// offsets on both sides of that day and require exactly one round trip.
export function uniqueWallTime(day: string, time: string, zone: string): number | null {
  if (!safeZone(zone) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const local = Date.parse(`${day}T${time}:00Z`);
  if (!Number.isFinite(local)) return null;
  const matches = new Set<number>();
  for (const offset of [-1, 0, 1]) {
    const sample = local + offset * 86_400_000;
    const shown = wallTime(new Date(sample), zone);
    const at = local + sample - Date.parse(`${shown.date}T${shown.time}:00Z`);
    const check = wallTime(new Date(at), zone);
    if (check.date === day && check.time === time) matches.add(at);
  }
  return matches.size === 1 ? [...matches][0] : null;
}

// An appointment's finish limit stays on the clock chosen in the picker,
// even when someone switches the display zone while reviewing the visit.
export type FinishBy = { time: string; zone: string };
export type FinishParams = { finish_by?: string; finish_tz?: string };

export function readFinishBy({ finish_by, finish_tz }: FinishParams): FinishBy | null {
  if (finish_by === undefined && finish_tz === undefined) return null;
  const zone = typeof finish_tz === 'string' && safeZone(finish_tz);
  // Keep a damaged limit on, with an empty time that must be chosen again.
  const valid = zone && typeof finish_by === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(finish_by);
  return { time: valid ? finish_by : '', zone: zone || '' };
}

export function writeFinishBy(params: URLSearchParams, limit: FinishBy | null) {
  if (!limit) return;
  params.set('finish_by', limit.time);
  params.set('finish_tz', limit.zone);
}

export function fitsFinishBy(start: number, end: number, limit: FinishBy): boolean {
  if (!Number.isFinite(start) || !(end > start)) return false;
  const cutoff = uniqueWallTime(wallTime(new Date(start), limit.zone).date, limit.time, limit.zone);
  return cutoff !== null && end <= cutoff;
}

/** A date some days from today where the business is ("2026-12-22"). */
export function dateFromToday(days: number, timeZone?: string | null): string {
  const [year, month, day] = wallTime(new Date(), timeZone).date.split('-').map(Number);
  const at = new Date(Date.UTC(year, month - 1, day + days));
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
}

/** "Dec 22" for "2026-12-22". */
export function shortDate(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}
