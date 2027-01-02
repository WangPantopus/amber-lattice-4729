'use strict';

/**
 * Which homes of different lengths fit into a day together (docs/product/crew-day/README.md).
 *
 *  - A home's minutes, its way there included, go into one free stretch of the window. What is left of two stretches is never added up.
 *  - The answer is a short list, and it depends on the free stretches, never on who reserved: so it is still right when several
 *    homes reserve at the same moment. Each line says how many homes of each kind fit together; whatever is within a line fits.
 *    Only a home that agreed to extra work is known by itself: it takes longer than its kind (`longer`).
 *  - Pure: numbers in, numbers out.
 */

// With three different lengths a list stays short (45 lines at most for eight homes). A day never has more.
const MOST_KINDS = 3;

/** Whether these homes, each in minutes, all fit into these free stretches, each home in one. */
function together(stretches, homes) {
  const order = [...homes].sort((a, b) => b - a);
  const left = [...stretches];
  const place = (i) => {
    if (i === order.length) return true;
    const tried = new Set();
    for (let s = 0; s < left.length; s += 1) {
      // Two stretches with the same minutes left are the same choice.
      if (left[s] >= order[i] && !tried.has(left[s])) {
        tried.add(left[s]);
        left[s] -= order[i];
        if (place(i + 1)) return true;
        left[s] += order[i];
      }
    }
    return false;
  };
  return place(0);
}

const within = (counts, line) => counts.every((n, i) => n <= line[i]);

/** Only the lines that no other one covers. */
const widest = (list) => list.filter((one) => !list.some((other) => other !== one && within(one, other)));

/**
 * The lines for these kinds, in minutes, and at most `most` homes: [[how many of each kind]]. None that another one covers.
 * `longer`: homes that are there and take more than their kind: [{ kind, minutes }].
 */
function lines(stretches, kinds, most, longer = []) {
  if (kinds.length > MOST_KINDS) throw new Error('mixes: too many kinds');
  const found = [];
  const own = kinds.map((_, kind) => longer.filter((one) => one.kind === kind).map((one) => one.minutes).sort((a, b) => b - a));
  const homes = (kind, n) => Array.from({ length: n }, (_, i) => own[kind][i] ?? kinds[kind]);
  const counts = kinds.map(() => 0);
  const go = (kind, left) => {
    if (kind === kinds.length) {
      if (together(stretches, kinds.flatMap((_, i) => homes(i, counts[i])))) found.push([...counts]);
      return;
    }
    for (counts[kind] = 0; counts[kind] <= left; counts[kind] += 1) go(kind + 1, left - counts[kind]);
    counts[kind] = 0;
  };
  go(0, most);
  return widest(found);
}

/** What fits by both lists of lines. */
const both = (a, b) => widest([...new Map(a.flatMap((one) => b.map((other) => one.map((n, i) => Math.min(n, other[i])))).map((line) => [line.join(), line])).values()]);

/** Whether these numbers of each kind fit together, by the lines alone. */
const fits = (counts, list) => list.some((line) => within(counts, line));
/** Which kinds still take one more home: [true | false], with `counts` homes there already. */
const open = (counts, list) => counts.map((_, kind) => fits(counts.map((n, i) => (i === kind ? n + 1 : n)), list));

/** What still fits beside `counts` homes, `most` more at the most: lines like the ones above. Empty when nobody fits. */
function left(counts, list, most) {
  const found = [];
  const more = counts.map(() => 0);
  const go = (kind, rest) => {
    if (kind === counts.length) {
      if (more.some(Boolean) && fits(counts.map((n, i) => n + more[i]), list)) found.push([...more]);
      return;
    }
    for (more[kind] = 0; more[kind] <= rest; more[kind] += 1) go(kind + 1, rest - more[kind]);
    more[kind] = 0;
  };
  go(0, Math.max(0, most));
  return widest(found);
}
/** The most homes of any line. */
const mostOf = (list) => Math.max(0, ...list.map((line) => line.reduce((sum, n) => sum + n, 0)));

module.exports = { MOST_KINDS, together, lines, both, fits, open, left, mostOf };
