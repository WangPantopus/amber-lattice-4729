import type { crewDays } from '@pantopus/api';
import type { SentCode } from './EmailCode';
import type { HomeDraft } from './HomeDetails';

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

/** The visit got another link while it waited here. */
export function moveClaim(from: string, to: string): void {
  try { if ((JSON.parse(window.localStorage.getItem(KEY) || 'null') as { token?: string } | null)?.token === from) keepClaim(to); } catch { /* Nothing was waiting. */ }
}

/** The visit waiting to be saved, taken once. */
export function takeClaim(): string | null {
  try {
    const kept = JSON.parse(window.localStorage.getItem(KEY) || 'null') as { token?: string; at?: number } | null;
    window.localStorage.removeItem(KEY);
    return kept?.token && Date.now() - Number(kept.at) < DAY_MS ? kept.token : null;
  } catch { return null; }
}

// What someone typed on an invitation, for this tab only and an hour at most: a phone can drop the page while they read
// the code in their email.
const DRAFT = 'pantopus.crew-day-draft.';
const HOUR_MS = 60 * 60 * 1000;
export interface InvitationDraft { draft: HomeDraft; person: { name: string; email: string }; message: string; sent: SentCode | null }

const VIAS: crewDays.CrewDayVia[] = ['crew', 'neighbor', 'nearby', 'request', 'invite', 'search'];
const viaKey = (code: string) => `crew-day-via:${code}`;
/** What led to an invitation, from the mark in its link. Kept in this tab: signing in or a reload comes back without the mark. */
export function rememberVia(code: string): void {
  const via = new URLSearchParams(window.location.search).get('via');
  if (!VIAS.some((one) => one === via)) return;
  try { window.sessionStorage.setItem(viaKey(code), String(via)); } catch { /* Without it nobody can tell, and nothing is guessed. */ }
}
export function viaOf(code: string): crewDays.CrewDayVia | undefined {
  try { const kept = window.sessionStorage.getItem(viaKey(code)); return VIAS.find((one) => one === kept); } catch { return undefined; }
}

export function keepDraft(code: string, kept: InvitationDraft): void {
  try { window.sessionStorage.setItem(DRAFT + code, JSON.stringify({ ...kept, at: Date.now() })); } catch { /* They type it again. */ }
}
export function dropDraft(code: string): void {
  try { window.sessionStorage.removeItem(DRAFT + code); } catch { /* Nothing was kept. */ }
}
export function readDraft(code: string): InvitationDraft | null {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(DRAFT + code) || 'null') as (InvitationDraft & { at: number }) | null;
    if (!kept || Date.now() - kept.at > HOUR_MS) { dropDraft(code); return null; }
    return kept;
  } catch { return null; }
}
