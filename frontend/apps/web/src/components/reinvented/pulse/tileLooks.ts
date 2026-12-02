// How the fading Moments of a list are drawn (the founder's design of November 29, 2026): two tiles to a row, and the odd
// one of a run with a row to itself, its words beside its picture. A person's Moments side by side fold into one stacked
// tile so busy days stay clean. The odd one is the last of its run, never the first, so a page that comes
// while scrolling changes only the bottom row; while more pages are coming by themselves, the odd one at the very end
// waits as a tile beside a placeholder until the next page says what follows it.

/** `tile`: half the list wide. `lead`: a row to itself. `waiting`: a tile with a placeholder beside it. */
export type MomentLook = 'tile' | 'lead' | 'waiting';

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
 * Folds fading Moments by one person that stand next to each other in the list (one band, nothing between them) into one
 * stacked tile, the first one not yet watched on top. Only neighbours fold, so the list keeps its order (nearest first) and
 * a page that comes while scrolling can only add to the last tile, in the bottom row. Returns the list as drawn and, for each
 * stacked tile, the ids of all its Moments, its top one first.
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
  // Who a Moment that may fold is by; null for anything else (a post, a kept Moment, a deck, a Retake, the curator).
  const authorOf = (item: T) => {
    if (item.type !== 'moment' || item.kept || options.isSpecial(item) || item.moment?.author?.kind === 'pantopus') return null;
    return item.moment?.author?.id || null;
  };
  let group: T[] = [];
  const flush = () => {
    if (group.length === 1) out.push(group[0]);
    else if (group.length > 1) {
      const pick = Math.max(0, group.findIndex((it) => !it.moment?.seen));
      const lead = group[pick];
      bursts.set(lead.id, [lead.id, ...group.filter((_, i) => i !== pick).map((it) => it.id)]);
      out.push(lead);
    }
    group = [];
  };
  for (const item of items) {
    const author = authorOf(item);
    const last = group[group.length - 1];
    if (!(author && last && authorOf(last) === author && (last.band ?? null) === (item.band ?? null))) flush();
    if (author) group.push(item);
    else out.push(item);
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
