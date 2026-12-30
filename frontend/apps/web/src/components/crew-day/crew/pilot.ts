import type { crewDays } from '@pantopus/api';

type Pilot = crewDays.CrewDayPilot;
type Hours = { date?: string | null; window_start?: string | null; window_end?: string | null };
const RETURN_WITHIN_DAYS = 21;
const NAMES = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** The limits, where this crew takes part in the first paid days. Anybody else only drafts and answers, and nothing is said of days and hours. */
export const limitsOf = (pilot: Pilot | null | undefined): Pilot | null => (pilot?.on && pilot.takes_part ? pilot : null);

/** The limits for one day's own dates and hours: null on a day that was opened before them. */
export const boundBy = (pilot: Pilot | null | undefined): Pilot | null => (pilot?.on && pilot.binds_day !== false ? pilot : null);

const dayFits = (days: number[], date?: string | null) => { if (!date) return true; const at = new Date(`${date}T12:00:00`).getDay(); return days.includes(at === 0 ? 7 : at); };
const hoursFit = (pilot: Pilot, { window_start: from, window_end: to }: Hours) => (!from || from.slice(0, 5) >= pilot.from) && (!to || to.slice(0, 5) <= pilot.to);

/** What a day doesn't keep to, by field, in words. The server has the last word when it opens. */
export function outside(pilot: Pilot | null, form: { service: string; service_date: string; window_start: string; window_end: string; radius_m: number; rain_date?: Hours | null }) {
  if (!pilot) return {};
  const rain = form.rain_date;
  const rainHours = rain && { window_start: rain.window_start ?? form.window_start, window_end: rain.window_end ?? form.window_end };
  return {
    ...(pilot.services.length && !pilot.services.includes(form.service) ? { service: "This kind of work isn't part of the first paid days." } : {}),
    ...(dayFits(pilot.days, form.service_date) ? {} : { service_date: `Pick a day from ${pilot.days_text}.` }),
    ...(hoursFit(pilot, form) ? {} : { hours: `Keep it inside ${pilot.hours_text}.` }),
    ...(form.radius_m > pilot.max_radius_m ? { radius_m: `${pilot.max_radius_m} meters at most for now.` } : {}),
    ...(rain && !dayFits(pilot.rain_days, rain.date) ? { rain_date: `Pick a day from ${NAMES[pilot.rain_days[0]]} to ${NAMES[pilot.rain_days[pilot.rain_days.length - 1]]}.` } : {}),
    ...(rainHours && !hoursFit(pilot, rainHours) ? { rain_hours: `Keep it inside ${pilot.hours_text}.` } : {}),
  } as Partial<Record<'service' | 'service_date' | 'hours' | 'radius_m' | 'rain_date' | 'rain_hours', string>>;
}
/** Whether hours lie inside the pilot's, the first before the second. */
export const insideHours = (pilot: Pilot, { from, to }: { from: string; to: string }) => from < to && hoursFit(pilot, { window_start: from, window_end: to });
/** The days a crew can come back to finish, as the clock on that street says them: the pilot's own, three weeks at most, and today only while its hours last. */
export function returnDays(pilot: Pilot, timezone: string, now = new Date()): string[] {
  const today = now.toLocaleDateString('en-CA', { timeZone: timezone });
  const time = now.toLocaleTimeString('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit' });
  return Array.from({ length: RETURN_WITHIN_DAYS + 1 }, (_, i) => { const at = new Date(`${today}T12:00:00Z`); at.setUTCDate(at.getUTCDate() + i); return at.toISOString().slice(0, 10); })
    .filter((date) => dayFits(pilot.days, date) && (date !== today || time < pilot.to));
}
/** One line for a form. */
export const limitsLine = (pilot: Pilot) => `For now, Crew Days run ${pilot.days_text}, ${pilot.hours_text}, up to ${pilot.max_radius_m} meters from the street.`;
