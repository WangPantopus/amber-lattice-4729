// How the fading Moments of a list are drawn (the founder's design of November 29, 2026): two tiles to a row, and the odd
// one of a run with a row to itself, its words beside its picture. The odd one is the last of its run, never the first, so
// a page that comes while scrolling changes only the bottom row; while more pages are coming by themselves, the odd one at
// the very end waits as a tile beside a placeholder until the next page says what follows it.

/** `tile`: half the list wide. `lead`: a row to itself. `waiting`: a tile with a placeholder beside it. */
export type MomentLook = 'tile' | 'lead' | 'waiting';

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
