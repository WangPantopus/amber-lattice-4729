'use strict';
// A property's address from a list of address points, where a state publishes its parcels' shapes, their tax rolls and its address points apart
// (Virginia, North Dakota). A roll's own address is completed from the point on its parcel: the ZIP, the town, a missing street type. A parcel whose roll
// gives none takes the point's.

const { placeFinder } = require('./address-places.cjs');

/** A shape's area, holes taken out, and its box [left, bottom, right, top], in the map's own units. */
function measure(rings) {
  let doubled = 0;
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i += 1) {
      const [x, y] = ring[i];
      const [nextX, nextY] = ring[(i + 1) % ring.length];
      doubled += x * nextY - nextX * y;
      if (x < box[0]) box[0] = x;
      if (y < box[1]) box[1] = y;
      if (x > box[2]) box[2] = x;
      if (y > box[3]) box[3] = y;
    }
  }
  return { area: Math.abs(doubled) / 2, box };
}

function inside(rings, x, y) {
  let within = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      if ((ring[i][1] > y) !== (ring[j][1] > y) && x < ((ring[j][0] - ring[i][0]) * (y - ring[i][1])) / (ring[j][1] - ring[i][1]) + ring[i][0]) within = !within;
    }
  }
  return within;
}

/**
 * Finds the points inside a shape.
 * @param {object[]} points  Each with `on`, its [x, y] in the map's units
 * @param {number} square    How wide a square of the grid they're kept in is, in those units: about 200 meters
 * @returns {(rings: number[][][], box: number[]) => number[]} The points inside, by their place in the list
 */
function pointFinder(points, square) {
  const squares = new Map();
  points.forEach(({ on: [x, y] }, at) => {
    const key = `${Math.floor(x / square)},${Math.floor(y / square)}`;
    if (squares.has(key)) squares.get(key).push(at);
    else squares.set(key, [at]);
  });
  return (rings, box) => {
    const here = [];
    for (let across = Math.floor(box[0] / square); across <= Math.floor(box[2] / square); across += 1) {
      for (let up = Math.floor(box[1] / square); up <= Math.floor(box[3] / square); up += 1) {
        for (const at of squares.get(`${across},${up}`) || []) if (inside(rings, ...points[at].on)) here.push(at);
      }
    }
    return here;
  };
}

/**
 * Leaves each parcel only the points no other parcel has: where shapes lie on one another (a condominium's units), a point says which building, not
 * whose.
 * @param {{ here: number[] }[]} parcels  Changed in place: `alone` is the points in that parcel only
 */
function pointsAlone(parcels) {
  const parcelsAt = new Map();
  for (const { here } of parcels) for (const at of new Set(here)) parcelsAt.set(at, (parcelsAt.get(at) || 0) + 1);
  for (const parcel of parcels) parcel.alone = parcel.here.filter((at) => parcelsAt.get(at) === 1);
}

const sameLine = (a, b) => a.number === b.number && a.name === b.name && ['pre', 'suffix', 'post'].every((part) => !a[part] || !b[part] || a[part] === b[part]);

/**
 * @param {object[]} points  Addresses as addressKey reads them, each with its zip, city and `line` as written, and x and y as placeFinder reads them
 * @param {object} [options] placeFinder's
 */
function addressFinder(points, options) {
  const { listingOf, isElsewhere, zipOfLine } = placeFinder(points, options);
  const zips = new Set(points.map(({ zip }) => zip));
  const byLine = new Map();
  const byStreet = new Map();
  for (const point of points) {
    for (const [map, key] of [[byLine, `${point.number}|${point.name}`], [byStreet, point.name]]) {
      if (map.has(key)) map.get(key).push(point);
      else map.set(key, [point]);
    }
  }
  const taken = new Set();
  const placed = (address, listing) => ({ ...address, city: isElsewhere(address, listing) ? '' : listing.city, zip: listing.zip });
  /** A roll's own address, completed: { address, matched: whether the list has it }. Null when nothing on the list is within five miles. */
  const complete = (own, here, middle) => {
    const listing = here.map((at) => points[at]).find((point) => sameLine(point, own)) || listingOf(own, middle);
    if (!listing) return null;
    // On the same street, the address point's direction and type stand where the roll leaves them out.
    const whole = sameLine({ ...listing, number: own.number }, own) ? listing : own;
    const { form, ...street } = own;
    return { address: placed({ ...street, pre: own.pre || whole.pre, suffix: own.suffix || whole.suffix, post: own.post || whole.post }, listing), matched: sameLine(listing, own) };
  };
  return {
    complete,
    /** A roll's own address whose parcel isn't on the map: its own ZIP, if the list has that one at all, or the only ZIP its line is listed in. */
    unmapped(own) {
      const { form, ...street } = own;
      const zip = zips.has(own.zip) ? own.zip : zipOfLine(own);
      return zip ? { address: { ...street, zip, city: own.city || '' }, matched: false } : null;
    },
    /**
     * complete() for a roll's own address, without knowing where the parcel is: where the list has its line, or else its street, in one place only, or in
     * one with the ZIP the roll gives. Null for any other.
     */
    onlyPlace(own, zip = '') {
      const inZip = (list) => (zip && list.some((point) => point.zip === zip) ? list.filter((point) => point.zip === zip) : list);
      const [first, ...others] = inZip((byLine.get(`${own.number}|${own.name}`) || []).filter((point) => sameLine(point, own)));
      const [on, ...along] = first ? [first, ...others] : inZip((byStreet.get(own.name) || []).filter((point) => sameLine({ ...point, number: own.number }, own)));
      if (!on || !along.every((point) => ['zip', 'city', 'pre', 'suffix', 'post'].every((part) => point[part] === on[part]))) return null;
      const { form, ...street } = own;
      return { address: placed({ ...street, pre: own.pre || on.pre, suffix: own.suffix || on.suffix, post: own.post || on.post }, first || { ...on, x: Infinity }), matched: Boolean(first) };
    },
    /** The address point standing on a parcel (pointsAlone), { address, line }: of several, one that names no unit first, then the lowest number. */
    standing(alone) {
      const free = alone.filter((at) => !taken.has(at)).sort((a, b) => Boolean(points[a].unit) - Boolean(points[b].unit) || parseInt(points[a].number, 10) - parseInt(points[b].number, 10));
      if (!free.length) return null;
      taken.add(free[0]);
      const point = points[free[0]];
      // Many units on one parcel are a building's, and no one of them is the parcel's.
      const shared = free.filter((at) => sameLine(points[at], point)).length > 1;
      const { number, pre, name, suffix, post } = point;
      return { address: placed({ number, pre, name, suffix, post, unit: shared ? '' : point.unit, building: shared ? '' : point.building }, point), line: point.line };
    },
  };
}

module.exports = { measure, pointFinder, pointsAlone, addressFinder };
