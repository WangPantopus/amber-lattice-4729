// Add to Calendar on the web: a one-event .ics file the browser hands to the person's calendar (Calendar on a Mac or
// an iPhone opens its add sheet; other systems ask which app). Nothing is sent anywhere.
import type { StoryActionItem } from '@pantopus/api';
import { safeHttpUrl } from '@/lib/safeHttpUrl';

/** What the calendar needs: an action item, or a "Coming up" entry (which has the same times). */
export type CalendarItem = Pick<StoryActionItem, 'title' | 'starts_at' | 'ends_at' | 'all_day' | 'timezone'> & {
  place_label?: string | null;
  detail?: string | null;
  url?: string | null;
  /** The same clock time wherever the person is ("2027-01-01T00:00"), in place of `starts_at`; it lasts 15 minutes. */
  local?: string;
  /** Their calendar reminds them as it starts. */
  remind?: boolean;
  /** An all-day one that comes back every year, with reminders at 9 a.m. a week before and on the day. */
  yearly?: boolean;
};

const escape = (value: string) => value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Lines longer than 75 octets continue on the next line after a space (RFC 5545 §3.1). */
function fold(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let size = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (size + n > (parts.length ? 74 : 75)) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += ch;
    size += n;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

const utc = (at: Date) => at.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** The calendar date (YYYYMMDD) of an instant in a time zone. */
function dateIn(at: Date, timeZone: string): string {
  let zone: string | undefined = timeZone;
  try { new Intl.DateTimeFormat('en-US', { timeZone }); } catch { zone = undefined; }
  const parts = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zone }).format(at);
  return parts.replace(/-/g, '');
}

function nextDay(yyyymmdd: string): string {
  const at = new Date(Date.UTC(Number(yyyymmdd.slice(0, 4)), Number(yyyymmdd.slice(4, 6)) - 1, Number(yyyymmdd.slice(6, 8)) + 1));
  return at.toISOString().slice(0, 10).replace(/-/g, '');
}

/** The .ics text for one event. `uid` keeps a second download from adding a second copy. */
export function icsFor(item: CalendarItem, uid: string): string {
  const start = new Date(item.starts_at);
  const end = item.ends_at ? new Date(item.ends_at) : null;
  const link = safeHttpUrl(item.url);
  const description = [item.detail, link].filter(Boolean).join('\n\n');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Pantopus//Around you//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}@pantopus.com`,
    `DTSTAMP:${utc(new Date())}`,
  ];
  if (item.local) {
    // No zone on it: a calendar keeps it at that time on whatever clock the phone shows.
    lines.push(`DTSTART:${item.local.replace(/[-:]/g, '')}00`, 'DURATION:PT15M', 'TRANSP:TRANSPARENT');
  } else if (item.all_day) {
    const first = dateIn(start, item.timezone);
    const last = end ? dateIn(end, item.timezone) : first;
    lines.push(`DTSTART;VALUE=DATE:${first}`, `DTEND;VALUE=DATE:${nextDay(last < first ? first : last)}`);
  } else {
    lines.push(`DTSTART:${utc(start)}`);
    lines.push(`DTEND:${utc(end && end > start ? end : new Date(start.getTime() + 60 * 60 * 1000))}`);
  }
  lines.push(`SUMMARY:${escape(item.title)}`);
  if (item.place_label) lines.push(`LOCATION:${escape(item.place_label)}`);
  if (description) lines.push(`DESCRIPTION:${escape(description)}`);
  if (link) lines.push(`URL:${link}`);
  if (item.yearly) {
    lines.push('RRULE:FREQ=YEARLY', 'TRANSP:TRANSPARENT');
    // Counted from midnight as the day begins.
    for (const trigger of ['-P6DT15H', 'PT9H']) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escape(item.title)}`, `TRIGGER:${trigger}`, 'END:VALARM');
  }
  if (item.remind) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escape(item.title)}`, 'TRIGGER:PT0M', 'END:VALARM');
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

/** Downloads the event as a file named after it. */
export function downloadIcs(item: CalendarItem, uid: string): void {
  const blob = new Blob([icsFor(item, uid)], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${item.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'event'}.ics`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const ADDED_KEY = 'pantopus.aroundYou.calendar';

/** The events this browser already added (so "✓ Added" stays after a reload). */
export function addedToCalendar(): Set<string> {
  try {
    const raw = window.localStorage.getItem(ADDED_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

export function rememberAdded(id: string): void {
  try {
    const next = [...addedToCalendar(), id].slice(-200);
    window.localStorage.setItem(ADDED_KEY, JSON.stringify(next));
  } catch { /* private mode: the button just says it again */ }
}
