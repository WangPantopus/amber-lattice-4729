'use strict';

/**
 * What a straight line doesn't know (docs/product/crew-day/README.md, D18): a river, a rail line, a bridge that is closed. The crew draws it and says how many minutes longer the
 * way around takes. Pure: no map service, and no speed of ours. How long a team needs from one street to the next is the crew's own number.
 */

const side = (a, b, c) => Math.sign((b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]));
const within = (a, b, c) => Math.min(a[0], b[0]) <= c[0] && c[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= c[1] && c[1] <= Math.max(a[1], b[1]);
/** Whether the stretches a-b and c-d touch. Streets of one town: the earth is flat enough here. */
function meets(a, b, c, d) {
  const [one, two, three, four] = [side(a, b, c), side(a, b, d), side(c, d, a), side(c, d, b)];
  if (one !== two && three !== four) return true;
  return (one === 0 && within(a, b, c)) || (two === 0 && within(a, b, d)) || (three === 0 && within(c, d, a)) || (four === 0 && within(c, d, b));
}
// One without a place has none, and never 0, 0.
const at = (point) => [Number(point.latitude ?? NaN), Number(point.longitude ?? NaN)];
const known = (...points) => points.every((point) => at(point).every(Number.isFinite));
/** Whether the straight way from one point to the other goes over this line: [[latitude, longitude], …]. Not while one of the points isn't known. */
const crosses = (line, from, to) => known(from, to) && line.some((point, i) => i > 0 && meets(at(from), at(to), line[i - 1], point));
/** The barriers between two points, each counted once. */
const between = (barriers, from, to) => barriers.filter((one) => crosses(one.line, from, to));

module.exports = { crosses, between };
