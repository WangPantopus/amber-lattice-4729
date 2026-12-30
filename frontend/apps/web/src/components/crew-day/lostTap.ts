import { AUTH_SESSION_CHANGE_KEY, onTokenChange, type crewDays } from '@pantopus/api';

/**
 * A tap that takes money, written down in this tab before it goes out: its answer can get lost, and then nobody may pay again until it is known what became of it.
 * Only which visit, what kind of tap, when, and how the visit stood. No card and no sum.
 */
export interface SentTap { way: 'pay' | 'card' | 'looks_good' | 'offer' | 'extra'; /** The household approved it with its bank. */ bank: boolean; at: number; was: string; session: string }

const KEY = 'pantopus.crew-day-tap.';
/** A request can still be on its way for a while, and the server knows nothing of it yet. */
const ON_ITS_WAY_MS = 3 * 60_000;
// Where the browser keeps nothing for a tab, it is known at least as long as the page stands.
const kept = new Map<string, SentTap>();

/** Changes whenever somebody signs in or out in this browser. A private link belongs to nobody signed in. */
const sessionOf = (who: crewDays.CrewDayHousehold) => { if (who) return 'link'; try { return window.localStorage.getItem(AUTH_SESSION_CHANGE_KEY) ?? ''; } catch { return ''; } };
/** How the visit stands about its money, in the server's own terms. */
const standing = (visit: crewDays.CrewDayVisit) => [visit.status, visit.state.title, ...visit.actions.map((action) => action.key).filter((key) => ['looks_good', 'fix_card', 'approve_extra'].includes(key))].join('|');

export function dropTap(id: string) {
  kept.delete(id);
  try { window.sessionStorage.removeItem(KEY + id); } catch { /* Nothing was kept. */ }
}
export function noteTap(visit: crewDays.CrewDayVisit, who: crewDays.CrewDayHousehold, way: SentTap['way'], bank = false) {
  const tap = { way, bank, at: Date.now(), was: standing(visit), session: sessionOf(who) };
  kept.set(visit.id, tap);
  try { window.sessionStorage.setItem(KEY + visit.id, JSON.stringify(tap)); } catch { /* It is known on this page. */ }
}
/** The tap nobody has an answer to, also after a reload. Somebody else's, or one from before a sign-out, is thrown away. */
export function lostTap(id: string, who: crewDays.CrewDayHousehold): SentTap | null {
  if (typeof window === 'undefined') return null;
  let tap = kept.get(id) ?? null;
  try { tap ??= JSON.parse(window.sessionStorage.getItem(KEY + id) || 'null') as SentTap | null; } catch { /* Nothing was kept. */ }
  if (!tap) return null;
  if (typeof tap.at !== 'number' || tap.session !== sessionOf(who)) { dropTap(id); return null; }
  kept.set(id, tap);
  return tap;
}
/**
 * Whether this reading of the visit, begun at `began`, says what became of the tap. It does when the visit stands otherwise by now: paid, refused, or with its bank.
 * That it still waits as before says so only in a reading that began long enough after the tap.
 */
export const tellsOf = (tap: SentTap, visit: crewDays.CrewDayVisit, began: number) => standing(visit) !== tap.was || began - tap.at >= ON_ITS_WAY_MS;

// Signing out, or somebody else signing in, takes the notes along.
if (typeof window !== 'undefined') {
  onTokenChange(() => {
    for (const [id, tap] of [...kept]) if (tap.session !== 'link') dropTap(id);
    try { for (const key of Object.keys(window.sessionStorage)) if (key.startsWith(KEY) && !window.sessionStorage.getItem(key)?.includes('"session":"link"')) window.sessionStorage.removeItem(key); } catch { /* Nothing was kept. */ }
  });
}
