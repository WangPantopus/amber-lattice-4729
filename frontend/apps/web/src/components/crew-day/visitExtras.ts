import type { crewDays } from '@pantopus/api';

const stamp = (iso: string) => new Date(iso).toISOString().replace(/[-:]|\.\d{3}/g, '');
const text = (value: string) => value.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');

/** The visit as a calendar file. Its private link is never in it: calendars are shared. */
export function calendarFile(visit: crewDays.CrewDayVisit): Blob {
  const event = visit.calendar;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Pantopus//Crew Day//EN', 'BEGIN:VEVENT', `UID:crew-day-${visit.id}@pantopus.com`, `DTSTAMP:${stamp(new Date().toISOString())}`,
    `DTSTART:${stamp(visit.visit.starts_at)}`, `DTEND:${stamp(visit.visit.ends_at)}`, `SUMMARY:${text(event?.title ?? visit.day.title)}`, ...(event?.location ? [`LOCATION:${text(event.location)}`] : []),
    ...(event?.notes ? [`DESCRIPTION:${text(event.notes)}`] : []), 'END:VEVENT', 'END:VCALENDAR'];
  return new Blob([lines.join('\r\n')], { type: 'text/calendar' });
}

// A guest who goes to sign in or make an account keeps their visit: its link's token waits in this browser, for a day at
// most, and Your Crew Days takes it up. It never goes in an address.
const KEY = 'pantopus.claim-crew-day';
const DAY_MS = 24 * 60 * 60 * 1000;

export function keepClaim(token: string): void {
  try { window.localStorage.setItem(KEY, JSON.stringify({ token, at: Date.now() })); } catch { /* The link in the email still works. */ }
}

/** The visit waiting to be saved, taken once. */
export function takeClaim(): string | null {
  try {
    const kept = JSON.parse(window.localStorage.getItem(KEY) || 'null') as { token?: string; at?: number } | null;
    window.localStorage.removeItem(KEY);
    return kept?.token && Date.now() - Number(kept.at) < DAY_MS ? kept.token : null;
  } catch { return null; }
}
