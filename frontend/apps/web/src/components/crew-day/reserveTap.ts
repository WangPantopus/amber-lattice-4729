import { AUTH_SESSION_CHANGE_KEY, getAuthToken, onTokenChange, type crewDays } from '@pantopus/api';

/**
 * A yes to a reservation, written down in this tab before it goes out: its answer can get lost, and then nobody may say yes again until it is known what became of it.
 * As lostTap.ts does for a visit; here there is no visit yet. Only which days were picked and how the reservation stood: no card, no sum, no words.
 */
export interface ReserveTap { /** The number of this very tap. */ id: string; way: 'make' | 'change'; /** Which home of theirs on the street. */ home: string; at: number; was: string; session: string }

const KEY = 'pantopus.crew-day-reserve-tap.';
const sessionNow = () => { try { return getAuthToken() ? window.localStorage.getItem(AUTH_SESSION_CHANGE_KEY) ?? '' : null; } catch { return null; } };
/** What a yes changes about a reservation, and nothing that changes by itself. */
const standing = (mine: crewDays.CrewDayReserved | null) => (mine ? JSON.stringify([mine.id, mine.mode, mine.card?.label ?? '', mine.status === 'open' ? mine.ends_text ?? '' : '',
  mine.alternatives.map((one) => [one.offer_id, one.option_id ?? '', [...(one.add_on_ids ?? [])].sort(), one.first]).sort()]) : '');

export function dropReserveTap(requestId: string) { try { window.sessionStorage.removeItem(KEY + requestId); } catch { /* Nothing was kept. */ } }
/** Writes it and reads it back. False: nobody is signed in, or this browser keeps nothing, and then nothing may be sent. */
export function noteReserveTap(requestId: string, way: ReserveTap['way'], home: string, mine: crewDays.CrewDayReserved | null): boolean {
  const session = sessionNow();
  if (session === null) return false;
  const kept = JSON.stringify({ id: crypto.randomUUID(), way, home, at: Date.now(), was: standing(mine), session } satisfies ReserveTap);
  try { window.sessionStorage.setItem(KEY + requestId, kept); return window.sessionStorage.getItem(KEY + requestId) === kept; } catch { return false; }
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
 * What this reading of the reservation says about the tap: it went through (`went`), it can't any more, since a crew has it by now or it ended (`over`), or null: not known yet.
 * No clock ever answers that: the request can still be on its way.
 *
 * Here the tap's number goes in (Contract BS): once the server takes a `try_id` for reserving, "Check again" asks it to settle exactly this number, and only that brings the button back
 * when the yes never arrived.
 */
export function becameOf(tap: ReserveTap, mine: crewDays.CrewDayReserved | null): 'went' | 'over' | null {
  if (!mine) return null;
  if (tap.way === 'change' && mine.status !== 'open') return 'over';
  return standing(mine) !== tap.was ? 'went' : null;
}

// Signing out, or somebody else signing in, takes the notes along.
if (typeof window !== 'undefined') {
  onTokenChange(() => { try { for (const key of Object.keys(window.sessionStorage)) if (key.startsWith(KEY)) window.sessionStorage.removeItem(key); } catch { /* Nothing was kept. */ } });
}
