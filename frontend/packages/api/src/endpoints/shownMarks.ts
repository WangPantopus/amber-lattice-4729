// The server's word that it showed somebody a shop (backend saleOrigin.js): a signed mark in every answer that lists shops, wherever it stands in it. They
// are picked up here as the answers come, so that no screen has to hand them on, and kept only until the page is closed. The bag takes the one it needs.

/** The answers that show shops. */
const ANSWERS = /^\/api\/(?:businesses\/(?:search|map|discover|suggest|items\/search|[^/]+\/items\/[^/]+\/elsewhere)|identity\/search|moments|posts\/[^/]+)(?:[/?]|$)/;
const MARK = /^([A-Za-z0-9_-]{20,1500})\.[A-Za-z0-9_-]{43}$/;
const MOST_SHOPS = 2000;
const MOST_PLACES = 5;
/** Shop and way → place → the last mark for it: things of one shop are found at several of its places. */
const seen = new Map<string, Map<string, string>>();
/** The sign-in they were shown to (client.authSessionMarker). What was shown to one person is no word about the next. */
let shownTo = '';

/** What a mark says of itself: which shop, by which way it was shown, and where. Only the server can tell whether it is genuine. */
export function readMark(mark: unknown): { businessId: string; channel: string; place: string } | null {
  const body = typeof mark === 'string' ? MARK.exec(mark)?.[1] : null;
  if (!body) return null;
  try {
    const said = JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/'))) as { b?: unknown; c?: unknown; l?: unknown };
    return typeof said.b === 'string' && typeof said.c === 'string' ? { businessId: said.b, channel: said.c, place: String(said.l) } : null;
  } catch {
    return null;
  }
}

function note(mark: unknown): void {
  const said = readMark(mark);
  if (!said) return;
  const key = `${said.businessId}:${said.channel}`;
  const places = seen.get(key) ?? new Map<string, string>();
  seen.delete(key);
  seen.set(key, places);
  places.delete(said.place);
  places.set(said.place, mark as string);
  if (places.size > MOST_PLACES) places.delete(places.keys().next().value as string);
  if (seen.size > MOST_SHOPS) seen.delete(seen.keys().next().value as string);
}

/** Called with each answer and the sign-in it was for. Never throws: an answer isn't lost for a mark. */
export function noteMarks(path: string, answer: unknown, signIn: string): void {
  if (!ANSWERS.test(path)) return;
  const look = (value: unknown, depth: number): void => {
    if (!value || typeof value !== 'object' || depth > 8) return;
    if (Array.isArray(value)) { for (const one of value) look(one, depth + 1); return; }
    for (const [key, one] of Object.entries(value)) {
      if (key === 'origin_mark') note(one);
      else if (key === 'origin_marks') { if (Array.isArray(one)) one.forEach(note); } else if (one && typeof one === 'object') look(one, depth + 1);
    }
  };
  if (signIn !== shownTo) { seen.clear(); shownTo = signIn; }
  try { look(answer, 0); } catch { /* The answer is what counts. */ }
}

/** The marks of this shop from this way since the page was opened or somebody else signed in, the newest first; none when it wasn't shown there. */
export const shownMarks = (businessId: string, channel: string, signIn: string): string[] => (signIn !== shownTo ? [] : [...(seen.get(`${businessId.toLowerCase()}:${channel}`)?.values() ?? [])].reverse());
