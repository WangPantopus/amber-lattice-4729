import { AUTH_SESSION_CHANGE_KEY, getAuthToken, onTokenChange, type crewDays } from '@pantopus/api';

/**
 * A yes to a reservation, written down in this tab before it goes out: its answer can get lost, and then nobody may say yes again until it is known what became of it.
 * As lostTap.ts does for a visit; here there is no visit yet. Only which days were picked and how the reservation stood: no card, no sum, no words.
 */
export interface ReserveTap { /** The number of this very tap, and whether the server takes one. */ id: string; numbered: boolean; way: crewDays.CrewDayReserveTap; /** Which home of theirs on the street. */ home: string; was: string; /** Its time could be started anew then: only a new yes takes that away. */ renew: boolean; session: string }

const KEY = 'pantopus.crew-day-reserve-tap.';
const sessionNow = () => { try { return getAuthToken() ? window.localStorage.getItem(AUTH_SESSION_CHANGE_KEY) ?? '' : null; } catch { return null; } };
/** What a yes changes about a reservation, and nothing that changes by itself. */
const standing = (mine: crewDays.CrewDayReserved | null) => (mine ? JSON.stringify([mine.id, mine.mode, mine.card?.label ?? '',
  mine.alternatives.map((one) => [one.offer_id, one.option_id ?? '', [...(one.add_on_ids ?? [])].sort(), one.first]).sort()]) : '');

export function dropReserveTap(requestId: string) { try { window.sessionStorage.removeItem(KEY + requestId); } catch { /* Nothing was kept. */ } }
/** Writes it and reads it back. Null: nobody is signed in, or this browser keeps nothing, and then nothing may be sent. */
export function noteReserveTap(requestId: string, way: ReserveTap['way'], home: string, stands: crewDays.CrewDayReservation): ReserveTap | null {
  const session = sessionNow();
  if (session === null) return null;
  const tap: ReserveTap = { id: crypto.randomUUID(), numbered: Boolean(stands.tries?.includes(way)), way, home, was: standing(stands.mine), renew: Boolean(stands.mine?.can.renew), session };
  const kept = JSON.stringify(tap);
  try { window.sessionStorage.setItem(KEY + requestId, kept); return window.sessionStorage.getItem(KEY + requestId) === kept ? tap : null; } catch { return null; }
}
/** The yes nobody has an answer to, also after a reload. Somebody else's, or one from before a sign-out, is thrown away. */
export function lostReserveTap(requestId: string): ReserveTap | null {
  if (typeof window === 'undefined') return null;
  try {
    const tap = JSON.parse(window.sessionStorage.getItem(KEY + requestId) || 'null') as ReserveTap | null;
    if (!tap) return null;
    if (tap.session !== sessionNow()) { dropReserveTap(requestId); return null; }
    return tap;
  } catch { return null; }
}
/**
 * What became of the tap: it went through (`went`), it never will (`not`), the reservation moved on without it (`over`), or null: not known yet.
 * `became`: what the server says of its number, and then nothing else counts. Without numbers the reservation itself decides, once it stands otherwise. No clock ever does: the request can still
 * be on its way.
 */
export function becameOf(tap: ReserveTap, mine: crewDays.CrewDayReserved | null, became: crewDays.CrewDayTry | null = null): 'went' | 'not' | 'over' | null {
  if (became?.id === tap.id) return !became.known ? null : became.outcome === 'done' ? 'went' : 'not';
  if (!mine) return null;
  if (tap.way === 'change' && mine.status !== 'open') return 'over';
  return standing(mine) !== tap.was || (tap.renew && !mine.can.renew) ? 'went' : null;
}

// Signing out, or somebody else signing in, takes the notes along.
if (typeof window !== 'undefined') {
  onTokenChange(() => { try { for (const key of Object.keys(window.sessionStorage)) if (key.startsWith(KEY)) window.sessionStorage.removeItem(key); } catch { /* Nothing was kept. */ } });
}
