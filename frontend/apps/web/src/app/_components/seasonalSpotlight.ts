// The homepage's card spotlight for a date: which occasion the Mail & Cards section opens on, the words over it and
// the four occasion pills (docs/product/homepage-redesign/CONTRACT.md, section 2.2).
//
// Pure and deterministic: the same date and time zone always give the same spotlight. The page picks it on the server
// (getHomePageData, re-rendered hourly) by Pacific time, as the public card pages open their collections; a client
// may pick it again for the visitor's own date after hydration by passing their time zone.

export type CardOccasion = 'christmas' | 'new_year' | 'valentine' | 'thank_you';

export type OccasionPillId = 'seasonal' | 'photo' | 'travelling' | 'any_day';

export interface OccasionPill {
  id: OccasionPillId;
  label: string;
}

export interface SeasonalSpotlight {
  /** The occasion the card table opens on. */
  occasion: CardOccasion;
  /** The small line over the section, e.g. "This Christmas · Keepsake Cards". */
  eyebrow: string;
  headline: string;
  /** The month/day window this occasion runs in, both days included ("MM-DD"); null for the rest of the year. */
  window: { from: string; to: string } | null;
  /** The four pills, every one clickable all year; the first is the seasonal one and opens selected. */
  pills: OccasionPill[];
  /** The day it was picked for, "YYYY-MM-DD" in `timeZone`. */
  date: string;
  timeZone: string;
}

/** Pacific time, as the public card pages count their days. */
export const SPOTLIGHT_TIME_ZONE = 'America/Los_Angeles';

interface Season {
  occasion: CardOccasion;
  from: string;
  to: string;
  label: string;
  eyebrow: string;
  headline: string;
}

// In the contract's order. A window may run over New Year (from > to).
const SEASONS: Season[] = [
  {
    occasion: 'christmas',
    from: '11-01',
    to: '12-25',
    label: 'Christmas',
    eyebrow: 'This Christmas · Keepsake Cards',
    headline: 'Seal it by hand. Opens at 7:00 a.m. Christmas morning.',
  },
  {
    occasion: 'new_year',
    from: '12-26',
    to: '01-05',
    label: 'New Year',
    eyebrow: 'New Year · Keepsake Cards',
    headline: 'Start the year with a real note — sealed by hand.',
  },
  {
    occasion: 'valentine',
    from: '02-01',
    to: '02-14',
    label: 'Valentine’s',
    eyebrow: 'Valentine’s · Keepsake Cards',
    headline: 'A real card on linen — with your voice and photo inside.',
  },
];

const EVERY_DAY = {
  occasion: 'thank_you' as const,
  label: 'Thank You',
  eyebrow: 'Keepsake Cards',
  headline: 'A real card they open by hand — in any browser.',
};

const EVERGREEN_PILLS: OccasionPill[] = [
  { id: 'photo', label: 'Photo Card' },
  { id: 'travelling', label: 'Travelling Card' },
  { id: 'any_day', label: 'Birthday / Any Day' },
];

function inWindow(monthDay: string, from: string, to: string): boolean {
  return from <= to ? monthDay >= from && monthDay <= to : monthDay >= from || monthDay <= to;
}

/** "YYYY-MM-DD" for `date` in `timeZone` (an unknown zone falls back to Pacific time). */
function calendarDate(date: Date, timeZone: string): { iso: string; timeZone: string } {
  let zone = timeZone;
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  } catch {
    zone = SPOTLIGHT_TIME_ZONE;
    parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  }
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { iso: `${part('year')}-${part('month')}-${part('day')}`, timeZone: zone };
}

/** The spotlight for a calendar day ("MM-DD"), whatever the year. */
export function spotlightForMonthDay(monthDay: string): Omit<SeasonalSpotlight, 'date' | 'timeZone'> {
  const season = SEASONS.find((s) => inWindow(monthDay, s.from, s.to));
  const seasonal: OccasionPill = { id: 'seasonal', label: season ? season.label : EVERY_DAY.label };
  return {
    occasion: season ? season.occasion : EVERY_DAY.occasion,
    eyebrow: season ? season.eyebrow : EVERY_DAY.eyebrow,
    headline: season ? season.headline : EVERY_DAY.headline,
    window: season ? { from: season.from, to: season.to } : null,
    pills: [seasonal, ...EVERGREEN_PILLS],
  };
}

/**
 * The spotlight for `date` (default now) in `timeZone` (default Pacific time). For a visitor's own day, pass
 * `Intl.DateTimeFormat().resolvedOptions().timeZone`; to check a day, pass that day's date.
 */
export function getSeasonalSpotlight(date: Date = new Date(), timeZone: string = SPOTLIGHT_TIME_ZONE): SeasonalSpotlight {
  const day = calendarDate(date, timeZone);
  return { ...spotlightForMonthDay(day.iso.slice(5)), date: day.iso, timeZone: day.timeZone };
}
