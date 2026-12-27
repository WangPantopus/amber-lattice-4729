// Words and numbers for the business map's rows and cards. Nothing here invents a fact: each returns null when there is none.

export interface Here {
  lat: number;
  lng: number;
  /** "from home", "from you", or "from here" for an address that was searched. */
  from: 'home' | 'you' | 'here';
}

/** Metres between two points. */
export function metresBetween(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const r = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat),
    dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "0.4 mi", "12 mi". */
export function miles(metres: number): string {
  const mi = metres / 1609.344;
  if (mi < 0.1) return '0.1 mi';
  return `${mi < 10 ? mi.toFixed(1) : Math.round(mi).toLocaleString('en-US')} mi`;
}

/** "0.4 mi from home", or null with no point or no place to measure from. */
export function distanceLine(here: Here | null, lat: number | null | undefined, lng: number | null | undefined): string | null {
  if (!here || lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return `${miles(metresBetween(here.lat, here.lng, lat, lng))} from ${here.from}`;
}

/** "November 2026" from "2026-11-18"; null when it can't be read. */
export function monthYear(date: string | null | undefined): string | null {
  if (!date) return null;
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date}T12:00:00` : date);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

/** "(555) 010-0142" for a US number in E.164; the number as given otherwise. */
export function phoneDisplay(e164: string): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164.replace(/[^\d+]/g, ''));
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}

/** "corneroven.example" from "https://www.corneroven.example/". */
export function websiteDisplay(url: string): string {
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    return u.hostname.replace(/^www\./i, '') + (u.pathname !== '/' ? u.pathname.replace(/\/$/, '') : '');
  } catch {
    return url;
  }
}

/** A link a browser opens: the website as given, with https:// when it has no scheme; null for anything but http(s). */
export function websiteHref(url: string): string | null {
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Said over the closest matches when nothing where they looked holds the words (CONTRACT §7, `expanded_search`). */
export function closestNearLine(near: { city: string | null } | null | undefined): string {
  return `No matches right here — showing ${near?.city ? `closest near ${near.city}` : 'the closest'}`;
}

/** Directions to a point, in the map app the device has. */
export function routeHref(lat: number, lng: number): string {
  const apple = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
  return apple ? `https://maps.apple.com/?daddr=${lat},${lng}` : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

/** "$3.50", "$20–$40", "$15/hr"; null with no price. */
export function priceLine(cents: number | null | undefined, maxCents?: number | null, unit?: string | null, currency = 'USD'): string | null {
  if (cents == null || !Number.isFinite(cents)) return null;
  const f = (c: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD', minimumFractionDigits: c % 100 ? 2 : 0 }).format(c / 100);
  const base = maxCents != null && maxCents > cents ? `${f(cents)}–${f(maxCents)}` : f(cents);
  const per = unit && !['each', 'fixed', 'flat'].includes(unit) ? `/${unit.replace(/^per_?/, '').replace('hour', 'hr')}` : '';
  return `${base}${per}`;
}

const DAY_MS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** "7 PM" from "19:00" or "19:00:00". */
export function clock(t: string | null | undefined): string | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(t || '');
  if (!m) return null;
  const h = Number(m[1]),
    min = Number(m[2]);
  const ampm = h >= 12 && h < 24 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return min ? `${h12}:${String(min).padStart(2, '0')} ${ampm}` : `${h12} ${ampm}`;
}

/** The weekday (0 Sunday) where the business is, when its time zone is known. */
export function weekdayIn(timeZone: string | null | undefined, now = new Date()): number {
  if (!timeZone) return now.getDay();
  try {
    const name = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone }).format(now).toLowerCase();
    const i = DAY_MS.indexOf(name);
    return i >= 0 ? i : now.getDay();
  } catch {
    return now.getDay();
  }
}
