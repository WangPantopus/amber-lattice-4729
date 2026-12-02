// How the fading Moments of a list are drawn (the founder's design of November 29, 2026): two tiles to a row, and the odd
// one of a run with a row to itself, its words beside its picture. Same-author bursts within a band collapse into one
// stacked tile so high-volume days stay clean. The odd one is the last of its run, never the first, so a page that comes
// while scrolling changes only the bottom row; while more pages are coming by themselves, the odd one at the very end
// waits as a tile beside a placeholder until the next page says what follows it.

/** `tile`: half the list wide. `lead`: a row to itself. `waiting`: a tile with a placeholder beside it. */
export type MomentLook = 'tile' | 'lead' | 'waiting';

const URGENT_MINUTES = 180;

const normalizeWords = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');

/** Caption only when it adds words beyond `placeLabel` (prevents repeating the place name twice under a tile). */
export function distinctCaption(caption: string | null | undefined, placeLabel: string | null | undefined): string | null {
  const raw = (caption || '').trim();
  if (!raw) return null;
  const place = (placeLabel || '').trim();
  if (place && normalizeWords(raw) === normalizeWords(place)) return null;
  return raw;
}

/**
 * Visual countdown pill: shown only in the final 3 hours so expiration creates real urgency instead of "47 h left" clutter.
 * Full remaining time stays in `aria-label` via `timeLeft`.
 */
export function urgentTimeLeft(expiresAt: string | null | undefined, now: number): { words: string; soon: boolean } | null {
  const end = Date.parse(expiresAt || '');
  if (!Number.isFinite(end) || end <= now) return null;
  const minutes = Math.ceil((end - now) / 60_000);
  if (minutes >= URGENT_MINUTES) return null;
  return {
    words: minutes < 60 ? `${minutes} min left` : `${Math.floor(minutes / 60)} h left`,
    soon: minutes < 60,
  };
}

/**
 * Collapses multiple fading Moments by the same author within each contiguous band run into one stacked tile, keeping the
 * first unseen Moment on top. Returns the filtered list and a map from each stacked lead item id to all Moment ids inside it.
 */
export function stackFadingBursts<
  T extends { type: string; id: string; band?: string | null; kept?: boolean; moment?: { author?: { id?: string; kind?: string }; seen?: boolean } },
>(
  items: T[],
  options: { allowStack: boolean; isSpecial(item: T): boolean },
): { items: T[]; bursts: Map<string, string[]> } {
  if (!options.allowStack) return { items, bursts: new Map() };
  const out: T[] = [];
  const bursts = new Map<string, string[]>();
  let run: T[] = [];
  let runBand: string | null = null;

  const flush = () => {
    if (!run.length) return;
    const buckets: T[][] = [];
    const byAuthor = new Map<string, number>();
    for (const item of run) {
      const authorId = item.moment?.author?.id || '';
      const stackable = !!authorId && item.moment?.author?.kind !== 'pantopus' && !options.isSpecial(item);
      if (stackable && byAuthor.has(authorId)) {
        buckets[byAuthor.get(authorId)!].push(item);
      } else {
        if (stackable) byAuthor.set(authorId, buckets.length);
        buckets.push([item]);
      }
    }
    for (const bucket of buckets) {
      if (bucket.length === 1) {
        out.push(bucket[0]);
      } else {
        const leadIdx = bucket.findIndex((it) => !it.moment?.seen);
        const pick = leadIdx >= 0 ? leadIdx : 0;
        const lead = bucket[pick];
        const ordered = [lead.id, ...bucket.filter((_, i) => i !== pick).map((it) => it.id)];
        bursts.set(lead.id, ordered);
        out.push(lead);
      }
    }
    run = [];
    runBand = null;
  };

  for (const item of items) {
    const isFading = item.type === 'moment' && !item.kept;
    const band = item.band ?? null;
    if (isFading) {
      if (run.length && band !== runBand) flush();
      runBand = band;
      run.push(item);
    } else {
      flush();
      out.push(item);
    }
  }
  flush();
  return { items: out, bursts };
}

/**
 * The look of each of `count` items, null for one that is not a fading Moment.
 * `fading(i)`: item i is a Moment that fades. `breaks(i)`: something drawn before item i ends a run (a band's label).
 * `growing`: more pages will come without being asked for.
 */
export function momentLooks(
  count: number,
  fading: (index: number) => boolean,
  breaks: (index: number) => boolean,
  growing: boolean,
): (MomentLook | null)[] {
  const looks: (MomentLook | null)[] = new Array<MomentLook | null>(count).fill(null);
  let run: number[] = [];
  const close = (atEnd: boolean) => {
    const paired = run.length - (run.length % 2);
    run.forEach((index, at) => {
      looks[index] = at < paired ? 'tile' : atEnd && growing ? 'waiting' : 'lead';
    });
    run = [];
  };
  for (let index = 0; index < count; index += 1) {
    if (fading(index)) {
      if (breaks(index)) close(false);
      run.push(index);
    } else {
      close(false);
    }
  }
  close(true);
  return looks;
}
