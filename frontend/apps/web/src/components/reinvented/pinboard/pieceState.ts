// What a pinboard's piece is now (LEAD-9, 13:45: an ended piece opens as kept, never "isn't there" or "Moment ended").
// A piece stays after it fades (coord/CONTRACT.md §8i), but its own read in today's viewer answers 410 once it has ended,
// and the board's answer carries no state per piece. So the piece is read once per visit as the map's own kept item
// (§11d, `GET /api/reinvented/kept/:id`): live opens the viewer as before, ended opens the kept card, and the viewer
// steps over ended neighbours (the board's other pieces are read when one is tapped). A piece the read can't place
// (offline, slow, a 404) goes to the viewer as before.

import { onTokenChange } from '@pantopus/api';
import { readKept, type MapKept } from '../pulse/listApi';

/** The kept item (live or ended), null for a 404, undefined while unknown (a failed or slow read). */
export type PieceNow = MapKept | null | undefined;

// Kept for a few minutes only: an answer carries signed picture links that run out, a "not there" can become there,
// and what one account may see is not what the next one signed in on this tab may. (Kept for as long as the tab was
// open, it handed one account's kept Moments to another and showed pictures whose links had expired.)
const KEEP_MS = 5 * 60_000;
const kept = new Map<string, { value: MapKept | null; at: number }>();
const known = {
  has(id: string): boolean {
    const entry = kept.get(id);
    if (entry && Date.now() - entry.at > KEEP_MS) kept.delete(id);
    return kept.has(id);
  },
  get(id: string): MapKept | null | undefined {
    return this.has(id) ? kept.get(id)?.value : undefined;
  },
  set(id: string, value: MapKept | null) {
    kept.set(id, { value, at: Date.now() });
  },
  clear() {
    kept.clear();
  },
};
if (typeof window !== 'undefined') {
  // Another account signed in or out (this tab or another): nothing read for the last one is kept.
  onTokenChange(() => known.clear());
}
// One read at a time per piece: a tap and the board's read of its other pieces share it.
const asking = new Map<string, Promise<PieceNow>>();
const WAIT_MS = 1500;

export function liveNow(m: { state?: string; expires_at?: string | null }): boolean {
  return m.state === 'live' && !!m.expires_at && Date.parse(m.expires_at) > Date.now();
}

/** True only for a piece known to have ended: the one case that never goes to the live viewer. */
export function endedPiece(k: PieceNow): k is MapKept {
  return !!k && !liveNow(k.moment);
}

export function pieceNow(id: string): Promise<PieceNow> {
  // Kept for the visit: a live one counts as ended once its `expires_at` has passed (liveNow reads the clock each time).
  if (known.has(id)) return Promise.resolve(known.get(id));
  const already = asking.get(id);
  if (already) return already;
  const read = (async (): Promise<PieceNow> => {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), WAIT_MS);
    try {
      const { kept } = await readKept(id, stop.signal);
      known.set(id, kept);
      return kept;
    } catch (e) {
      if ((e as { statusCode?: number })?.statusCode === 404) {
        known.set(id, null);
        return null;
      }
      return undefined;
    } finally {
      clearTimeout(timer);
      asking.delete(id);
    }
  })();
  asking.set(id, read);
  return read;
}

/** Reads every piece of a board not known yet (at most 24 at once), so the viewer's steps can decide without waiting. */
export function readPieces(ids: string[]): Promise<unknown> {
  return Promise.all(ids.filter((id) => !known.has(id)).slice(0, 24).map((id) => pieceNow(id)));
}

/** A piece already read and found ended (no waiting: what isn't known yet goes to the viewer as before). */
export function knownEnded(id: string): boolean {
  return endedPiece(known.get(id));
}

/**
 * From `ids[from]` in `dir`, the first piece the viewer can show (live or not known), and the ended ones passed on the way,
 * decided at once from what is already read: a step never waits for a read, so a key pressed meanwhile can't land on the
 * piece still on screen (round 12's "2 of 3"). `id` is null when none is left that way.
 */
export function nextShown(ids: string[], from: number, dir: 1 | -1): { id: string | null; ended: Set<string> } {
  const ended = new Set<string>();
  for (let i = from; i >= 0 && i < ids.length; i += dir) {
    if (knownEnded(ids[i])) ended.add(ids[i]);
    else return { id: ids[i], ended };
  }
  return { id: null, ended };
}
