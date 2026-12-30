'use strict';

/**
 * Which homes of different lengths fit into a day together (docs/product/crew-day/README.md).
 *
 *  - A home's minutes, its way there included, go into one free stretch of the window. What is left of two stretches is never added up.
 *  - The answer is a short list, and it depends on the free stretches alone, never on who reserved: so it is still right when several
 *    homes reserve at the same moment. Each line says how many homes of each kind fit together; whatever is within a line fits.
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

/** The lines for these kinds, in minutes, and at most `most` homes: [[how many of each kind]]. None that another one covers. */
function lines(stretches, kinds, most) {
  if (kinds.length > MOST_KINDS) throw new Error('mixes: too many kinds');
  const found = [];
  const counts = kinds.map(() => 0);
  const go = (kind, left) => {
    if (kind === kinds.length) {
      if (together(stretches, kinds.flatMap((minutes, i) => Array(counts[i]).fill(minutes)))) found.push([...counts]);
      return;
    }
    for (counts[kind] = 0; counts[kind] <= left; counts[kind] += 1) go(kind + 1, left - counts[kind]);
    counts[kind] = 0;
  };
  go(0, most);
  return found.filter((one) => !found.some((other) => other !== one && within(one, other)));
}

/** Whether these numbers of each kind fit together, by the lines alone. */
const fits = (counts, list) => list.some((line) => within(counts, line));
/** Which kinds still take one more home: [true | false], with `counts` homes there already. */
const open = (counts, list) => counts.map((_, kind) => fits(counts.map((n, i) => (i === kind ? n + 1 : n)), list));

module.exports = { MOST_KINDS, together, lines, fits, open };
