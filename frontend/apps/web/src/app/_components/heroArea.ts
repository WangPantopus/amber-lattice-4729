// ============================================================
// Supported public area discovery for HeroLookup (Explore nearby, Shop nearby, Find help).
//
// Reuses existing backend public endpoints without building a second location/commerce stack:
// - POST /api/businesses/items/pickup-place  (Census town/ZIP validator; body-only, no URL leak)
// - GET  /api/businesses/items/to-pick-up    (Live orderable pickup items by town/ZIP + day + item)
// - GET  /api/public/businesses/directory    (Published businesses when business_directory is on)
// - GET  /api/public/news/:state/:city       (Verified Around You news hub check)
// - GET  /api/geo/reverse                    (Signed-in deliberate location tap only)
//
// Never calls /api/public/businesses/find (name/license lookup) for ZIP codes or bare cities.
// Separates unavailable, partial, empty, unknown-place and ambiguous-city states cleanly.
// ============================================================

import * as api from '@pantopus/api';
import type { DirectoryBusiness } from '@/lib/site/directory';
import { stateCenter } from './stateCenters';
import type { SupportedPickupDay } from './heroIntent';

export type ExploreWindow = 'Today' | 'This weekend' | 'This week';

export interface PickupFoundItem {
  id: string;
  name: string;
  price_text?: string | null;
  ready_text?: string | null;
  order_by_text?: string | null;
  low_stock?: boolean;
  image_url?: string | null;
  business: {
    id: string;
    name: string;
    username: string;
    town?: string | null;
  };
}

export interface PickupSearchResponse {
  area: string;
  day: string | null;
  items: PickupFoundItem[];
  total: number;
  next_day: string | null;
}

export interface AreaNewsSummary {
  href: string;
  placeLabel: string;
  topHeadline: string | null;
  storyCount: number;
}

export interface AreaDiscoveryResult {
  /** Canonical validated place parameter (e.g. "Camas, WA" or "98607"). */
  near: string;
  /** Human-readable coarse area label returned by the server (e.g. "Camas, WA"). */
  areaLabel: string;
  city?: string;
  state?: string;
  day: SupportedPickupDay;
  pickupStatus: 'ok' | 'unavailable';
  pickup: PickupSearchResponse | null;
  directoryStatus: 'ok' | 'disabled' | 'unavailable' | 'skipped';
  businesses: DirectoryBusiness[];
  directoryTotal: number;
  news: AreaNewsSummary | null;
  /** Overall classification so UI separates unavailable, partial and empty cleanly. */
  availability: 'ready' | 'partial' | 'empty' | 'unavailable';
}

export type PlaceResolution =
  | { status: 'resolved'; near: string; city?: string; state?: string }
  | { status: 'ambiguous'; city: string; choices: string[] }
  | { status: 'unknown' }
  | { status: 'unavailable' };

/**
 * Common U.S. city names shared across multiple states where a bare city name without a state
 * should prompt the visitor to pick which state rather than silently choosing one.
 */
const AMBIGUOUS_CITIES: Record<string, string[]> = {
  albany: ['Albany, NY', 'Albany, OR', 'Albany, GA'],
  arlington: ['Arlington, TX', 'Arlington, VA', 'Arlington, WA'],
  athens: ['Athens, GA', 'Athens, OH', 'Athens, AL'],
  auburn: ['Auburn, WA', 'Auburn, AL', 'Auburn, CA', 'Auburn, ME'],
  aurora: ['Aurora, CO', 'Aurora, IL', 'Aurora, OR'],
  bloomington: ['Bloomington, IN', 'Bloomington, MN', 'Bloomington, IL'],
  burlington: ['Burlington, VT', 'Burlington, NC', 'Burlington, WA'],
  cambridge: ['Cambridge, MA', 'Cambridge, MD', 'Cambridge, OH'],
  canton: ['Canton, OH', 'Canton, GA', 'Canton, MI'],
  charleston: ['Charleston, SC', 'Charleston, WV'],
  columbia: ['Columbia, SC', 'Columbia, MO', 'Columbia, MD', 'Columbia, TN'],
  columbus: ['Columbus, OH', 'Columbus, GA', 'Columbus, IN'],
  concord: ['Concord, CA', 'Concord, NC', 'Concord, NH'],
  decatur: ['Decatur, GA', 'Decatur, IL', 'Decatur, AL'],
  dover: ['Dover, DE', 'Dover, NH', 'Dover, NJ'],
  fayetteville: ['Fayetteville, NC', 'Fayetteville, AR'],
  florence: ['Florence, SC', 'Florence, AL', 'Florence, OR'],
  franklin: ['Franklin, TN', 'Franklin, MA', 'Franklin, WI'],
  georgetown: ['Georgetown, TX', 'Georgetown, KY', 'Georgetown, SC'],
  glendale: ['Glendale, AZ', 'Glendale, CA'],
  greenville: ['Greenville, SC', 'Greenville, NC', 'Greenville, TX'],
  jackson: ['Jackson, MS', 'Jackson, TN', 'Jackson, MI', 'Jackson, WY'],
  jacksonville: ['Jacksonville, FL', 'Jacksonville, NC', 'Jacksonville, OR'],
  'kansas city': ['Kansas City, MO', 'Kansas City, KS'],
  lafayette: ['Lafayette, LA', 'Lafayette, IN', 'Lafayette, CO'],
  lakewood: ['Lakewood, CO', 'Lakewood, WA', 'Lakewood, CA', 'Lakewood, NJ'],
  lancaster: ['Lancaster, CA', 'Lancaster, PA', 'Lancaster, OH'],
  lexington: ['Lexington, KY', 'Lexington, MA', 'Lexington, SC'],
  lincoln: ['Lincoln, NE', 'Lincoln, CA', 'Lincoln, RI'],
  madison: ['Madison, WI', 'Madison, AL', 'Madison, MS'],
  manchester: ['Manchester, NH', 'Manchester, CT', 'Manchester, TN'],
  medford: ['Medford, OR', 'Medford, MA'],
  midland: ['Midland, TX', 'Midland, MI'],
  milford: ['Milford, CT', 'Milford, MA', 'Milford, DE'],
  monroe: ['Monroe, LA', 'Monroe, NC', 'Monroe, WA'],
  newark: ['Newark, NJ', 'Newark, DE', 'Newark, CA'],
  newport: ['Newport, RI', 'Newport, OR', 'Newport, KY'],
  oakland: ['Oakland, CA', 'Oakland, NJ'],
  oxford: ['Oxford, MS', 'Oxford, OH', 'Oxford, AL'],
  pasadena: ['Pasadena, CA', 'Pasadena, TX'],
  peoria: ['Peoria, AZ', 'Peoria, IL'],
  plymouth: ['Plymouth, MA', 'Plymouth, MN', 'Plymouth, MI'],
  portland: ['Portland, OR', 'Portland, ME'],
  richmond: ['Richmond, VA', 'Richmond, CA', 'Richmond, KY'],
  rochester: ['Rochester, NY', 'Rochester, MN', 'Rochester, NH'],
  salem: ['Salem, OR', 'Salem, MA', 'Salem, VA', 'Salem, NH'],
  springfield: ['Springfield, IL', 'Springfield, MO', 'Springfield, MA', 'Springfield, OR', 'Springfield, OH'],
  troy: ['Troy, MI', 'Troy, NY', 'Troy, OH'],
  vancouver: ['Vancouver, WA'],
  warren: ['Warren, MI', 'Warren, OH', 'Warren, RI'],
  washington: ['Washington, DC', 'Washington, PA', 'Washington, UT'],
  watertown: ['Watertown, MA', 'Watertown, NY', 'Watertown, SD'],
  westminster: ['Westminster, CO', 'Westminster, CA', 'Westminster, MD'],
  wilmington: ['Wilmington, NC', 'Wilmington, DE', 'Wilmington, MA'],
  winchester: ['Winchester, VA', 'Winchester, MA', 'Winchester, KY'],
};

const STATE_CODE_RE = /\b(AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)\b/i;

export function splitCityState(label: string): { city?: string; state?: string } {
  const trimmed = label.trim();
  if (!trimmed || /^\d{5}(?:-\d{4})?$/.test(trimmed)) return {};
  const comma = trimmed.split(',').map((s) => s.trim()).filter(Boolean);
  if (comma.length >= 2 && /^[A-Za-z]{2}$/.test(comma[1])) {
    return { city: comma[0], state: comma[1].toUpperCase() };
  }
  const trailing = /^(.+?)\s+([A-Za-z]{2})$/.exec(trimmed);
  if (trailing && STATE_CODE_RE.test(trailing[2])) {
    return { city: trailing[1].trim(), state: trailing[2].toUpperCase() };
  }
  return { city: trimmed };
}

/** Detect a bare ambiguous city name typed without a state or ZIP code. */
export function detectAmbiguousCity(typed: string): string[] | null {
  const clean = typed.trim().replace(/\s+/g, ' ');
  if (!clean || /\d/.test(clean) || clean.includes(',')) return null;
  // If it ends with a 2-letter state code, it's already disambiguated
  if (/\s+[A-Za-z]{2}$/.test(clean) && STATE_CODE_RE.test(clean.slice(-2))) return null;
  const key = clean.toLowerCase();
  const choices = AMBIGUOUS_CITIES[key];
  return choices && choices.length > 1 ? choices : null;
}

export function exploreWindowToDay(window: ExploreWindow): SupportedPickupDay {
  if (window === 'Today') return 'today';
  if (window === 'This weekend') return 'weekend';
  return '';
}

/** Format an honest local calendar date hint for the chosen explore window. */
export function formatExploreWindowDate(window: ExploreWindow, now: Date = new Date()): string {
  const fmt = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const shortDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
  if (window === 'Today') return fmt.format(now);
  if (window === 'This weekend') {
    const dow = now.getDay(); // 0 Sun .. 6 Sat
    if (dow === 0) return `Sun, ${shortDay.format(now)}`;
    const sat = new Date(now);
    sat.setDate(now.getDate() + (6 - dow));
    const sun = new Date(sat);
    sun.setDate(sat.getDate() + 1);
    return `${shortDay.format(sat)}–${sun.getDate()}`;
  }
  const end = new Date(now);
  end.setDate(now.getDate() + 6);
  return `${shortDay.format(now)}–${shortDay.format(end)}`;
}

/** Resolve a typed town/ZIP using the backend's existing Census town/ZIP endpoint (POST body only). */
export async function resolvePickupPlace(typed: string, signal?: AbortSignal): Promise<PlaceResolution> {
  const clean = typed.trim();
  if (clean.length < 2) return { status: 'unknown' };

  const ambiguous = detectAmbiguousCity(clean);
  if (ambiguous) {
    return { status: 'ambiguous', city: clean, choices: ambiguous };
  }

  try {
    const res = await fetch('/api/businesses/items/pickup-place', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ near: clean.slice(0, 120) }),
      cache: 'no-store',
      signal,
    });
    if (res.status === 404) return { status: 'unknown' };
    if (!res.ok) return { status: 'unavailable' };
    const body = (await res.json()) as { near?: unknown };
    if (typeof body.near === 'string' && body.near.trim()) {
      const parsed = splitCityState(body.near);
      return { status: 'resolved', near: body.near.trim(), city: parsed.city, state: parsed.state };
    }
    return { status: 'unavailable' };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    return { status: 'unavailable' };
  }
}

/** Fetch live orderable pickup items for a validated coarse area (`near`), optional `day`, and optional item term `q`. */
export async function fetchPickupItems(
  params: { near: string; day?: SupportedPickupDay; q?: string },
  signal?: AbortSignal,
): Promise<{ status: 'ok'; data: PickupSearchResponse } | { status: 'unavailable' }> {
  const qs = new URLSearchParams();
  qs.set('near', params.near);
  if (params.day) qs.set('day', params.day);
  if (params.q) qs.set('q', params.q.slice(0, 60));
  try {
    const res = await fetch(`/api/businesses/items/to-pick-up?${qs.toString()}`, {
      cache: 'no-store',
      signal,
    });
    if (!res.ok) return { status: 'unavailable' };
    const data = (await res.json()) as PickupSearchResponse;
    return { status: 'ok', data };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    return { status: 'unavailable' };
  }
}

/** Fetch verified Around You local news hub summary if a hub exists for city+state. */
async function fetchAreaNewsHub(
  city: string,
  state: string,
  signal?: AbortSignal,
): Promise<AreaNewsSummary | null> {
  const stateLower = state.toLowerCase();
  const citySlug = city
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!stateLower || !citySlug) return null;
  try {
    const res = await fetch(`/api/public/news/${encodeURIComponent(stateLower)}/${encodeURIComponent(citySlug)}`, {
      cache: 'no-store',
      signal,
    });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      place_label?: string;
      stories?: Array<{ headline?: string }>;
    };
    const stories = Array.isArray(body.stories) ? body.stories : [];
    if (!stories.length) return null;
    return {
      href: `/news/${encodeURIComponent(stateLower)}/${encodeURIComponent(citySlug)}`,
      placeLabel: body.place_label || `${city}, ${state}`,
      topHeadline: stories[0]?.headline || null,
      storyCount: stories.length,
    };
  } catch {
    return null;
  }
}

/** Run complete supported area discovery for a validated `near` place and time window. */
export async function discoverArea(
  params: { near: string; window: ExploreWindow; bizExploreOpen: boolean; explicitDay?: SupportedPickupDay },
  signal?: AbortSignal,
): Promise<AreaDiscoveryResult> {
  const day: SupportedPickupDay = params.explicitDay !== undefined ? params.explicitDay : exploreWindowToDay(params.window);

  // 1. Live pickup availability (always honors `near` and `day`, and resolves ZIP -> "City, ST" area label)
  const pickupRes = await fetchPickupItems({ near: params.near, day }, signal);
  const pickupData = pickupRes.status === 'ok' ? pickupRes.data : null;
  const areaLabel = pickupData?.area || params.near;
  const parsed = splitCityState(areaLabel);

  // 2. Published business directory (only when business_directory launch key is on & we have a city)
  let directoryStatus: AreaDiscoveryResult['directoryStatus'] = params.bizExploreOpen ? 'skipped' : 'disabled';
  let businesses: DirectoryBusiness[] = [];
  let directoryTotal = 0;

  if (params.bizExploreOpen && parsed.city) {
    try {
      const dir = await api.publicBusinesses.getDirectory({
        city: parsed.city,
        state: parsed.state,
        open_now: day === 'today' ? true : undefined,
        page_size: 4,
      });
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      businesses = dir.businesses ?? [];
      directoryTotal = dir.total ?? businesses.length;
      directoryStatus = 'ok';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      directoryStatus = 'unavailable';
    }
  }

  // 3. Verified local news hub (non-blocking; 404 simply means <3 briefs for that town)
  const news =
    parsed.city && parsed.state ? await fetchAreaNewsHub(parsed.city, parsed.state, signal) : null;

  const pickupCount = pickupData?.items.length ?? 0;
  const anyResults = pickupCount > 0 || businesses.length > 0 || Boolean(news);
  const pickupFailed = pickupRes.status === 'unavailable';
  const dirFailed = directoryStatus === 'unavailable';

  let availability: AreaDiscoveryResult['availability'];
  if (pickupFailed && (!params.bizExploreOpen || dirFailed)) {
    availability = 'unavailable';
  } else if (pickupFailed || dirFailed) {
    availability = anyResults ? 'partial' : 'unavailable';
  } else if (anyResults) {
    availability = 'ready';
  } else {
    availability = 'empty';
  }

  return {
    near: params.near,
    areaLabel,
    city: parsed.city,
    state: parsed.state,
    day,
    pickupStatus: pickupRes.status,
    pickup: pickupData,
    directoryStatus,
    businesses,
    directoryTotal,
    news,
    availability,
  };
}

/** Haversine distance in miles between two coordinates. */
function milesApart(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Resolve a deliberate "Use my location" tap into a verified coarse town/ZIP.
 * Never falls back silently to an unrelated locality (>25 miles away).
 */
export async function resolveCoordsToCoarseArea(
  lat: number,
  lon: number,
  bizExploreOpen: boolean,
): Promise<{ status: 'resolved'; near: string } | { status: 'unsupported' }> {
  // Path A: Signed-in visitors can use Pantopus's authenticated reverse geocode directly
  if (api.hasActiveSession()) {
    try {
      const rev = (await api.geo.reverseGeocode(lat, lon)) as {
        normalized?: { city?: string; state?: string; zip?: string; zipcode?: string };
      };
      const city = rev?.normalized?.city?.trim();
      const state = rev?.normalized?.state?.trim();
      const zip = (rev?.normalized?.zip || rev?.normalized?.zipcode || '').trim();
      const candidate = city && state ? `${city}, ${state}` : zip;
      if (candidate) {
        const resolved = await resolvePickupPlace(candidate);
        if (resolved.status === 'resolved') return { status: 'resolved', near: resolved.near };
      }
    } catch {
      // Fall through to public tight-bbox directory check below
    }
  }

  // Path B: Signed-out visitors when public directory is enabled — inspect tight ~15 mi bounding box
  if (bizExploreOpen) {
    try {
      const dLat = 0.22;
      const dLon = 0.28;
      const dir = await api.publicBusinesses.getDirectory({
        bbox: [lat - dLat, lon - dLon, lat + dLat, lon + dLon],
        page_size: 12,
      });
      const ranked = (dir.businesses || [])
        .filter((b) => b.city && b.state)
        .map((b) => ({
          business: b,
          dist: b.point ? milesApart(lat, lon, b.point.latitude, b.point.longitude) : 12,
        }))
        .filter((entry) => entry.dist <= 25)
        .sort((a, b) => a.dist - b.dist);

      for (const entry of ranked) {
        const candidate = `${entry.business.city}, ${entry.business.state}`;
        const resolved = await resolvePickupPlace(candidate);
        if (resolved.status === 'resolved') return { status: 'resolved', near: resolved.near };
      }
    } catch {
      // Fall through to unsupported state
    }
  }

  return { status: 'unsupported' };
}

/** Build a /pickup URL carrying only validated coarse area, supported day and sanitized item term. */
export function pickupHref(params: { near?: string; day?: SupportedPickupDay; q?: string }): string {
  const qs = new URLSearchParams();
  if (params.near) qs.set('near', params.near);
  if (params.day) qs.set('day', params.day);
  if (params.q) qs.set('q', params.q.slice(0, 60));
  const str = qs.toString();
  return str ? `/pickup?${str}` : '/pickup';
}

/** Build a /businesses/explore URL carrying coarse city/state, query and open_now filter. */
export function directoryHref(params: { q?: string; city?: string; state?: string; open?: boolean; bookable?: boolean }): string {
  const qs = new URLSearchParams();
  if (params.q) qs.set('q', params.q);
  const cityText = params.city && params.state ? `${params.city}, ${params.state}` : params.city || '';
  if (cityText) qs.set('city', cityText);
  if (params.open) qs.set('open', '1');
  if (params.bookable) qs.set('book', '1');
  const str = qs.toString();
  return str ? `/businesses/explore?${str}` : '/businesses/explore';
}

/** Rough globe focus center for a coarse area label ("Camas, WA" -> WA regional view). */
export function coarseGlobeTarget(areaLabel: string): { lat: number; lon: number } | null {
  const { state } = splitCityState(areaLabel);
  return state ? stateCenter(state) : null;
}

const SESSION_AREA_KEY = 'pantopus.home.coarseArea.v1';

export interface SavedCoarseArea {
  near: string;
  areaLabel: string;
  window: ExploreWindow;
}

/** Persist only the validated coarse town/ZIP and explore window in sessionStorage for Back continuity. */
export function saveCoarseArea(saved: SavedCoarseArea | null): void {
  try {
    if (!saved) sessionStorage.removeItem(SESSION_AREA_KEY);
    else sessionStorage.setItem(SESSION_AREA_KEY, JSON.stringify(saved));
  } catch {
    // Private browsing or blocked storage — keep in memory only.
  }
}

export function loadSavedCoarseArea(): SavedCoarseArea | null {
  try {
    const raw = sessionStorage.getItem(SESSION_AREA_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedCoarseArea>;
    if (typeof parsed.near !== 'string' || !parsed.near.trim()) return null;
    const validWindow: ExploreWindow =
      parsed.window === 'Today' || parsed.window === 'This weekend' || parsed.window === 'This week'
        ? parsed.window
        : 'This weekend';
    return {
      near: parsed.near.trim(),
      areaLabel: typeof parsed.areaLabel === 'string' && parsed.areaLabel.trim() ? parsed.areaLabel.trim() : parsed.near.trim(),
      window: validWindow,
    };
  } catch {
    return null;
  }
}
