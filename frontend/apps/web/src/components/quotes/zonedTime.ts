// A time typed into the quote form is meant where the business is, whatever zone the browser is in.

const pad = (n: number) => String(n).padStart(2, '0');

function safeZone(timeZone?: string | null): string | undefined {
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
  for (let i = 0; i < 2; i += 1) {
    const shown = wallTime(new Date(at), timeZone);
    at += wanted - Date.parse(`${shown.date}T${shown.time}:00Z`);
  }
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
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
