// Business Insights words and numbers (Wave F, spec §5.2). Every count, rate, band and trend is the server's: this
// file only writes them out. No step-to-step conversion, no re-bucketed day, no raw home count, no trend the server
// didn't send.

import type { BusinessInsights, InsightsPeriod, InsightsTrend } from '@pantopus/api';

export const PERIODS: InsightsPeriod[] = ['7d', '30d', '90d'];

/** "last 30 days": the window every period number is labelled with. */
export function periodWords(period: InsightsPeriod | string): string {
  const days = period === '7d' ? 7 : period === '90d' ? 90 : 30;
  return `last ${days} days`;
}

/** "the previous 30 days": what a trend compares with (a window of equal length). */
export function previousWords(period: InsightsPeriod | string): string {
  const days = period === '7d' ? 7 : period === '90d' ? 90 : 30;
  return `the previous ${days} days`;
}

/** "1,234". */
export function count(n: number | null | undefined): string {
  return Math.trunc(Number(n || 0)).toLocaleString('en-US');
}

/** "1 view" / "2 views". */
export function plural(n: number | null | undefined, one: string, many: string): string {
  const v = Math.trunc(Number(n || 0));
  return `${v.toLocaleString('en-US')} ${v === 1 ? one : many}`;
}

/** True for the Wave F payload (business_insights_v2 on); the older shape has no capabilities. */
export function isWaveF(data: BusinessInsights | null | undefined): boolean {
  return Boolean(data && data.capabilities && typeof data.capabilities === 'object');
}

/**
 * A trend the server sent, or null. The older payload reports +100% whenever the previous window had nothing, so only
 * the Wave F payload's trends are shown (where that case is null).
 */
export function shownTrend(data: BusinessInsights | null | undefined, trend: InsightsTrend | undefined): number | null {
  if (!isWaveF(data)) return null;
  return typeof trend === 'number' && Number.isFinite(trend) ? Math.round(trend) : null;
}

/**
 * The trend of views, followers or reviews: their `trend_pct` when the server sends that key (null → no pill), else
 * their older whole-number `trend` (kept for shipped apps, 0 when there is nothing to compare).
 */
export function legacyTrend(section: { trend?: number | null; trend_pct?: number | null } | null | undefined): InsightsTrend | undefined {
  if (!section) return undefined;
  return 'trend_pct' in section ? section.trend_pct ?? null : section.trend;
}

/** The browser's own time zone, when it says. */
function browserZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/**
 * "Central Time" for the zone the server counted its days in, only when it differs from the browser's (a person in
 * the business's own zone needs no caption). Null otherwise.
 */
export function zoneCaption(zone: string | null | undefined): string | null {
  if (!zone) return null;
  const here = browserZone();
  try {
    const now = new Date();
    const sameOffset = (z: string) => new Intl.DateTimeFormat('en-US', { timeZone: z, timeZoneName: 'longOffset' })
      .formatToParts(now).find((p) => p.type === 'timeZoneName')?.value;
    if (here && (here === zone || sameOffset(here) === sameOffset(zone))) return null;
    const name = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longGeneric' })
      .formatToParts(now).find((p) => p.type === 'timeZoneName')?.value;
    return name || zone;
  } catch {
    return zone;
  }
}

/** "Up 24% from the previous 30 days". */
export function trendWords(trend: number, period: InsightsPeriod | string): string {
  if (trend === 0) return `Same as ${previousWords(period)}`;
  return `${trend > 0 ? 'Up' : 'Down'} ${Math.abs(trend)}% from ${previousWords(period)}`;
}

/**
 * A server calendar day ("2026-11-13") as it is: read as a date, not a moment, so no timezone moves it to another day.
 */
export function dayWords(date: string, style: 'short' | 'long' = 'short'): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toLocaleDateString('en-US', style === 'long'
    ? { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }
    : { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

const SOURCE_WORDS: Record<string, string> = {
  business_map: 'Business Map',
  business_moment: 'Business Moments',
  pulse_reply: 'Pulse replies',
  global_search: 'Items in search',
  search: 'Search',
  plan: 'Plans',
  mail_coupon: 'Digital Mail offers',
  mail_offer: 'Local Offers',
  mail_note: 'Your notes',
  direct_link: 'Direct link',
  public_page: 'Your page link',
  map: 'Map',
  discover: 'Discover',
  feed: 'Pulse',
};

/** The server's label for a source, else the known words for it, else the key made readable. */
export function sourceLabel(source: { source: string; label?: string }): string {
  if (source.label) return source.label;
  if (SOURCE_WORDS[source.source]) return SOURCE_WORDS[source.source];
  const words = String(source.source || 'Other').replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "18 min", "2 h 5 min", "3 days". */
export function minutesWords(minutes: number | null | undefined): string | null {
  if (minutes == null || !Number.isFinite(Number(minutes))) return null;
  const m = Math.max(0, Math.round(Number(minutes)));
  if (m < 60) return `${m} min`;
  if (m < 60 * 48) {
    const h = Math.floor(m / 60);
    const rest = m % 60;
    return rest ? `${h} h ${rest} min` : `${h} h`;
  }
  return `${Math.round(m / (60 * 24))} days`;
}

/** How old numbers may be and still read as live: older ones say when they were counted (the server may serve a copy). */
export const FRESH_MS = 60_000;

/**
 * "Updated 3 min ago" when the server counted these numbers more than a minute ago (it can answer from a copy up to a
 * few minutes old); nothing while they are fresh. `generated_at` is when they were counted.
 */
export function updatedWords(generatedAt: string | undefined, now = Date.now()): string | null {
  if (!generatedAt) return null;
  const at = Date.parse(generatedAt);
  if (!Number.isFinite(at) || now - at <= FRESH_MS) return null;
  const mins = Math.floor((now - at) / 60_000);
  if (mins < 60) return `Updated ${mins} min ago`;
  return `Updated ${new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

/**
 * Nothing has happened yet, ever (spec §5.2 zero-data state): no customers, followers or reviews all-time, and nothing
 * in this window. A business with history but a quiet week sees its zeros instead.
 */
export function isZeroData(data: BusinessInsights): boolean {
  const f = data.funnel;
  const s = data.services;
  const p = data.presence;
  // A section the server couldn't count says nothing either way: show the cards, with that one marked.
  if (!data.views || !data.followers || !data.reviews || !f || !s || !data.customers) return false;
  return (
    (data.views?.total ?? 0) === 0
    && (data.followers?.total ?? 0) === 0
    && (data.reviews?.total_count ?? data.reviews?.count ?? 0) === 0
    && (f?.map_card_opens ?? 0) === 0
    && (f?.action_taps?.total ?? 0) === 0
    && (data.customers?.total ?? 0) === 0
    && (s ? s.quote_requests + s.quotes_sent + s.bookings_completed : 0) === 0
    && (p?.moments?.posted_count ?? 0) === 0
    && (p?.pulse_replies?.replies_sent ?? 0) === 0
  );
}
