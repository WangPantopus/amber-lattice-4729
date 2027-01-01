import { AUTH_SESSION_CHANGE_KEY, crewDays, getAuthToken, onTokenChange } from '@pantopus/api';
import { apiError } from '@/components/money/money';

/**
 * A yes to a reservation, written down in this tab before it goes out: its answer can get lost, and then nobody may say yes again until it is known what became of it.
 * As lostTap.ts does for a visit; here there is no visit yet. Only which days were picked and how the reservation stood: no card, no sum, no words.
 */
export interface ReserveTap { /** The number of this very tap, and whether the server takes one. */ id: string; numbered: boolean; way: crewDays.CrewDayReserveTap; /** Which home of theirs on the street. */ home: string; was: string; /** The days it asked for. */ meant: string; /** Its time could be started anew then: only a new yes takes that away. */ renew: boolean; session: string;
  /** What is stored there, where nobody can read it: which tap it was isn't known any more. It blocks, until somebody has the reservation read anew. */ raw?: string }

const KEY = 'pantopus.crew-day-reserve-tap.';
const sessionNow = () => { try { return getAuthToken() ? window.localStorage.getItem(AUTH_SESSION_CHANGE_KEY) ?? '' : null; } catch { return null; } };
/** What a yes changes about a reservation, and nothing that changes by itself. */
const standing = (mine: crewDays.CrewDayReserved | null) => (mine ? JSON.stringify([mine.id, mine.mode, mine.card?.label ?? '',
  mine.alternatives.map((one) => [one.offer_id, one.option_id ?? '', [...(one.add_on_ids ?? [])].sort(), one.first]).sort()]) : '');

/** The days, prices and extras of a choice, or of a reservation: the same for both when one is what the other asked for. */
const picks = (mode: string, options: { offer_id: string; option_id?: string | null; add_on_ids?: string[]; first?: boolean }[]) => JSON.stringify([mode,
  options.map((one) => [one.offer_id, one.option_id ?? '', [...(one.add_on_ids ?? [])].sort(), Boolean(one.first)]).sort()]);
const isMeant = (tap: ReserveTap, mine: crewDays.CrewDayReserved) => picks(mine.mode, mine.alternatives) === tap.meant;

const WAYS: ReserveTap['way'][] = ['make', 'change'];
const complete = (tap: Partial<ReserveTap> | null) => Boolean(tap && [tap.id, tap.home, tap.session].every((part) => typeof part === 'string') && tap.id && tap.home && typeof tap.was === 'string' && typeof tap.meant === 'string' && typeof tap.numbered === 'boolean' && typeof tap.renew === 'boolean' && WAYS.includes(tap.way as ReserveTap['way']));
/** The note as it stands there, whoever's it is. Something that can't be read, or lacks a part, is never "no note": it comes back with `raw`. */
const stored = (requestId: string): ReserveTap | null => {
  let raw: string | null = null;
  try { raw = window.sessionStorage.getItem(KEY + requestId); } catch { return null; }
  if (raw === null) return null;
  let tap: Partial<ReserveTap> | null = null;
  try { tap = JSON.parse(raw) as Partial<ReserveTap> | null; } catch { /* Broken. */ }
  return complete(tap) ? { ...tap as ReserveTap, raw: undefined } : { id: '', numbered: false, way: 'make', home: '', was: '', meant: '', renew: false, session: '', raw };
};
/** Over. The note of a newer tap stays, and another person's: a late answer never touches those. */
export function dropReserveTap(requestId: string, tap: ReserveTap) {
  const now = stored(requestId);
  if (now && now.id === tap.id && now.session === tap.session && now.raw === tap.raw) try { window.sessionStorage.removeItem(KEY + requestId); } catch { /* Nothing was kept. */ }
}
/** Writes it and reads it back. Null: nobody is signed in, or this browser keeps nothing, and then nothing may be sent. */
export function noteReserveTap(requestId: string, way: ReserveTap['way'], choice: crewDays.CrewDayReserveChoice, stands: crewDays.CrewDayReservation): ReserveTap | null {
  const session = sessionNow();
  if (session === null) return null;
  const tap: ReserveTap = { id: crypto.randomUUID(), numbered: Boolean(stands.tries?.includes(way)), way, home: choice.home_id, was: standing(stands.mine), meant: picks(choice.mode, choice.options), renew: Boolean(stands.mine?.can.renew), session };
  const kept = JSON.stringify(tap);
  try { window.sessionStorage.setItem(KEY + requestId, kept); return window.sessionStorage.getItem(KEY + requestId) === kept ? tap : null; } catch { return null; }
}
/** The yes nobody has an answer to, also after a reload. Somebody else's, or one from before a sign-out, is thrown away. */
export function lostReserveTap(requestId: string): ReserveTap | null {
  if (typeof window === 'undefined') return null;
  const tap = stored(requestId);
  if (!tap || tap.raw !== undefined || tap.session === sessionNow()) return tap;
  dropReserveTap(requestId, tap);
  return null;
}

// While a yes is on its way nobody asks about it by himself, in no tab of this browser: that would close one whose answer is just coming. The browser lets go of the mark when its tab is gone.
const sent = new Set<string>();
export async function onItsWay<T>(tap: ReserveTap, step: () => Promise<T>): Promise<T> {
  sent.add(tap.id);
  try { return await (navigator.locks ? navigator.locks.request(KEY + tap.id, step) as Promise<T> : step()); } finally { sent.delete(tap.id); }
}
/** Whether the page may ask about it by itself. One that nobody can read is set aside only by hand. */
export async function mayAsk(tap: ReserveTap) {
  if (tap.raw !== undefined || sent.has(tap.id)) return false;
  try { return !(await navigator.locks?.query())?.held?.some((lock) => lock.name === KEY + tap.id); } catch { return true; }
}
/** What the server says of it: by its number, or, where it knows none, by how the reservation stands. Throws when it can't be asked. */
export async function askAbout(requestId: string, tap: ReserveTap) {
  if (tap.numbered) {
    try {
      const { reservation, try: said } = await crewDays.settleReservation(requestId, tap.id, tap.home);
      return { reservation, said, became: becameOf(tap, reservation.mine, said) };
    } catch (error) { if (apiError(error).status !== 404) throw error; }
  }
  const { reservation } = await crewDays.readReservation(requestId, tap.home || null);
  return { reservation, said: undefined, became: tap.raw === undefined ? becameOf(tap, reservation.mine) : null };
}

/**
 * What became of the tap: it went through and this is what stands (`went`), it did and has changed or ended since (`since`), it never will (`not`), the reservation moved on without it
 * (`over`), or null: not known yet. `became`: what the server says of its number, and then nothing else counts; but a success is only shown for the days this tap asked for, never for others
 * that stand there. Without numbers the reservation itself decides, once it stands otherwise. No clock ever does: the request can still be on its way.
 */
export function becameOf(tap: ReserveTap, mine: crewDays.CrewDayReserved | null, became: crewDays.CrewDayTry | null = null): 'went' | 'since' | 'not' | 'over' | null {
  if (became?.id === tap.id) return !became.known ? null : became.outcome !== 'done' ? 'not' : mine && mine.status !== 'ended' && isMeant(tap, mine) ? 'went' : 'since';
  if (!mine) return null;
  if (tap.way === 'change' && mine.status !== 'open') return 'over';
  if (standing(mine) === tap.was && !(tap.renew && !mine.can.renew)) return null;
  // Without any day it is only half written.
  return isMeant(tap, mine) ? 'went' : mine.alternatives.length ? 'over' : null;
}

// Signing out, or somebody else signing in, takes the notes along.
if (typeof window !== 'undefined') {
  onTokenChange(() => { try { for (const key of Object.keys(window.sessionStorage)) if (key.startsWith(KEY)) window.sessionStorage.removeItem(key); } catch { /* Nothing was kept. */ } });
}
