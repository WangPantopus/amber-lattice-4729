'use strict';

/**
 * Which homes go with which offers (docs/product/crew-day/README.md). One function: homes, offers and what each home said works for it go
 * in, the trips that can go and why somebody waits come out. It reads nothing, writes nothing and never includes a point in its answer.
 *
 * What it weighs, strictly in this order; a later point never outweighs an earlier one:
 *   1. What is confirmed or being confirmed stays: a home with a visit, and a group its crew is checking.
 *   2. A home only goes where it said yes.
 *   3. As many homes as possible are served.
 *   4. As many as possible get their first choice.
 *   5. Fewer trips for the same homes, then more left for the crews.
 *   6. More reliable crews, then lower prices for homes.
 *   7. Whoever was passed over before.
 * What a crew pays Pantopus isn't among it and can't be handed in.
 *
 * The same input gives the same answer, in whatever order it comes. Every arrangement of trips is looked at, and for each the best
 * way to fill it (a flow), so nothing is found by luck. A trip that depends on its proceeds never goes below them. Another way to
 * reach them can be missed, as can a fit around complicated dividing lines once the extra search budget runs out. Offers that share no home don't touch each other and are solved apart.
 */

const travel = require('./travel');
const rules = require('./rules');

const point = p => Number.isFinite(p?.latitude) && Math.abs(p.latitude) <= 90 &&
  Number.isFinite(p.longitude) && Math.abs(p.longitude) <= 180;

// Only live offers carry an area. Historical, anonymized replays have no
// location data. A supplied but unreadable area never admits a new home.
function together(area, points) {
  if (!area || !point(area.center) || !Number.isInteger(area.radius_m) || area.radius_m < rules.RADIUS_M.min ||
      area.radius_m > rules.RADIUS_M.max || !Array.isArray(area.barriers) ||
      !area.barriers.every(b => Array.isArray(b?.line) && b.line.length >= 2 && b.line.length <= 20 &&
        b.line.every(p => Array.isArray(p) && p.length === 2 && point({ latitude: p[0], longitude: p[1] })))) return false;
  return points.every((p, i) => point(p) && rules.distanceMeters(area.center, p) <= area.radius_m &&
    !travel.between(area.barriers, area.center, p).length &&
    points.slice(0, i).every(other => !travel.between(area.barriers, other, p).length));
}

const MOST_TOGETHER = 12;
const LEVELS = ['protected', 'served', 'first', 'trips', 'proceeds', 'reliable', 'price', 'turn'];
const byKey = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sum = (list, of) => list.reduce((total, one) => total + of(one), 0);

// Weights of one home's yes, as whole numbers far enough apart that a lower one never adds up to a higher one.
const E = (n) => 10n ** BigInt(n);
const whole = (n) => BigInt(Math.round(Number(n) || 0));

/** The best way to fill these trips: Map of home → offer, or null when one of them can't reach its minimum. */
function fill(homes, offers, room, least, weightOf) {
  // home i → offer j, each home once, offer j at most room[j]. Places up to the minimum are worth more than anything else.
  const place = new Map(offers.map((offer, j) => [offer.id, j]));
  const edges = homes.map((home) => home.accepts.filter((yes) => place.has(yes.offer)).map((yes) => ({ j: place.get(yes.offer), weight: weightOf(home, yes) })));
  const at = homes.map(() => -1);
  const used = offers.map(() => 0);
  const FILL = E(60);
  const worth = (j, n) => (n < least[j] ? FILL : 0n);
  for (;;) {
    // The best path from a home without a trip to a place that is free, by Bellman-Ford over homes and offers.
    const best = offers.map(() => null);
    const from = offers.map(() => null);
    homes.forEach((home, i) => { if (at[i] < 0) for (const edge of edges[i]) if (best[edge.j] === null || edge.weight > best[edge.j]) { best[edge.j] = edge.weight; from[edge.j] = i; } });
    for (let round = 0; round < offers.length; round += 1) {
      let changed = false;
      homes.forEach((home, i) => {
        if (at[i] < 0 || best[at[i]] === null) return;
        const here = edges[i].find((edge) => edge.j === at[i]).weight;
        for (const edge of edges[i]) {
          if (edge.j === at[i]) continue; // eslint-disable-line no-continue
          const value = best[at[i]] - here + edge.weight;
          if (best[edge.j] === null || value > best[edge.j]) { best[edge.j] = value; from[edge.j] = i; changed = true; }
        }
      });
      if (!changed) break;
    }
    let end = -1;
    let value = null;
    offers.forEach((offer, j) => { if (best[j] !== null && used[j] < room[j]) { const total = best[j] + worth(j, used[j]); if (value === null || total > value) { value = total; end = j; } } });
    if (end < 0) break;
    used[end] += 1;
    for (let j = end, i = from[j]; ;) { const before = at[i]; at[i] = j; if (before < 0) break; j = before; i = from[j]; }
  }
  if (offers.some((offer, j) => used[j] < least[j])) return null;
  return new Map(homes.map((home, i) => [home.key, at[i] < 0 ? null : offers[at[i]].id]));
}

const overlap = (a, b) => a.crew === b.crew && a.date === b.date && a.from < b.to && b.from < a.to;
const compare = (a, b) => { for (const level of LEVELS) if (a[level] !== b[level]) return a[level] > b[level] ? 1 : -1; return 0; };

/** One street's worth of offers that share homes. */
function solve(homes, offers, kept) {
  const mustGo = offers.filter((offer) => offer.confirmed);
  const rest = offers.filter((offer) => !offer.confirmed);
  const yesOf = (home, id) => home.accepts.find((yes) => yes.offer === id) || {};
  const score = (chosen, placed) => {
    const all = homes.filter((home) => placed.get(home.key)).map((home) => ({ home, yes: yesOf(home, placed.get(home.key)) }));
    const reliability = new Map(chosen.map((offer) => [offer.id, offer.reliability || 0]));
    return { protected: sum(chosen, (offer) => kept.get(offer.id).filter((home) => home.held).length), served: all.length + sum(chosen, (offer) => kept.get(offer.id).length), first: all.filter(({ yes }) => yes.first).length, trips: -chosen.length,
      proceeds: sum(all, ({ yes }) => yes.proceeds_cents || 0), reliable: sum(all, ({ yes }) => reliability.get(yes.offer)), price: -sum(all, ({ yes }) => yes.price_cents || 0), turn: sum(chosen, (offer) => offer.waited || 0) + sum(all, ({ home }) => home.waited || 0) };
  };
  const meetsProceeds = (offer, placed) => {
    if (!Object.hasOwn(offer, 'min_proceeds_cents') || offer.min_proceeds_cents == null) return true;
    const parts = [...kept.get(offer.id), ...homes.filter((home) => placed.get(home.key) === offer.id).map((home) => yesOf(home, offer.id))];
    return Number.isSafeInteger(offer.min_proceeds_cents) && offer.min_proceeds_cents > 0 &&
      parts.every((one) => Number.isSafeInteger(one.proceeds_cents) && one.proceeds_cents >= 0) &&
      sum(parts, (one) => one.proceeds_cents) >= offer.min_proceeds_cents;
  };
  // Two homes can each see the center around the tip of a short line,
  // yet a trip between them would cross it. Try both alternatives in key
  // order, scoring them as usual. Limit the extra work on tangled streets;
  // if exhausted, discard the conflicting arrangement, never a held home.
  let remaining = 64;
  const attempt = (chosen, eligible = homes) => {
    if (chosen.some((a, i) => chosen.some((b, k) => k > i && overlap(a, b)))) return null;
    const room = chosen.map((offer) => Math.max(0, offer.room - kept.get(offer.id).length));
    const least = chosen.map((offer) => (offer.confirmed ? 0 : Math.max(kept.get(offer.id).length ? 0 : 1, (offer.min_homes || 0) - kept.get(offer.id).length)));
    if (least.some((n, j) => n > room[j])) return null;
    const reliability = new Map(chosen.map((offer) => [offer.id, offer.reliability || 0]));
    const weigh = (richer) => (home, yes) => (richer.has(yes.offer) ? whole(yes.proceeds_cents) * E(46) : 0n) + (yes.first ? E(40) : 0n) + whole(yes.proceeds_cents) * E(24) + whole((reliability.get(yes.offer) || 0) * 1000) * E(18) - whole(yes.price_cents) * E(6) + whole(home.waited);
    let placed = fill(eligible, chosen, room, least, weigh(new Set()));
    if (!placed) return null;
    const poor = () => chosen.filter((offer) => !offer.confirmed && !meetsProceeds(offer, placed));
    if (poor().length) {
      // The same number of homes, with those that bring this trip most.
      placed = fill(eligible, chosen, room, least, weigh(new Set(poor().map((offer) => offer.id))));
      if (!placed || poor().length) return null;
    }
    for (const offer of chosen) {
      if (!offer.area?.barriers?.length) continue; // eslint-disable-line no-continue
      const added = eligible.filter(h => placed.get(h.key) === offer.id);
      for (const [i, a] of added.entries()) {
        const b = added.slice(i + 1).find(h => travel.between(offer.area.barriers, a.point, h.point).length);
        if (!b) continue; // eslint-disable-line no-continue
        if (!remaining) return null;
        remaining -= 1;
        const without = omit => attempt(chosen, eligible.map(h => h !== omit ? h :
          { ...h, accepts: h.accepts.filter(yes => yes.offer !== offer.id) }));
        const left = without(b);
        const right = without(a);
        return !left || (right && compare(right.score, left.score) > 0) ? right : left;
      }
    }
    return { chosen, placed, score: score(chosen, placed) };
  };
  let best = null;
  const better = (one) => { if (one && (!best || compare(one.score, best.score) > 0)) best = one; };
  if (rest.length <= MOST_TOGETHER) for (let mask = 0; mask < 2 ** rest.length; mask += 1) better(attempt([...mustGo, ...rest.filter((_, i) => mask & (1 << i))])); // eslint-disable-line no-bitwise
  else {
    // More than a street ever had: from the trips that must go, always the one more that helps most.
    better(attempt(mustGo));
    for (let more = true; more && best;) { const now = best; for (const offer of rest.filter((one) => !now.chosen.includes(one))) better(attempt([...now.chosen, offer].sort((a, b) => byKey(a.id, b.id)))); more = best !== now; }
  }
  return best || { chosen: mustGo, placed: new Map() };
}

/**
 * `homes`: [{ key, waited?, visit?: offer id, held?: offer id, proceeds_cents?, accepts: [{ offer, first?, proceeds_cents?, price_cents? }] }]. `visit`: it has its
 * place there. `held`: its group is with the crew, and it isn't given to another trip meanwhile.
 * `offers`: [{ id, crew, date, from, to, room, min_homes?, min_proceeds_cents?, confirmed?, reliability?, waited? }]. `room`: homes it can take in all, by
 * places and by minutes. Without a minimum it goes for one home. A live offer also has area { center, radius_m, barriers }, and its homes have point.
 *
 * Answers { trips: [{ offer, homes, added, first }], short: [{ offer, homes, needs }], waiting: [{ home, why }] }. `short`: a group whose crew is
 * checking and that no longer reaches its minimum; its homes stay with it. `why`: 'nothing_yet' (it said yes to none), 'too_few', 'full'.
 */
function match({ homes: givenHomes, offers: givenOffers }) {
  const offers = [...givenOffers].sort((a, b) => byKey(a.id, b.id));
  const byId = new Map(offers.map((offer) => [offer.id, offer]));
  const seen = new Set();
  const homes = [...givenHomes].sort((a, b) => byKey(a.key, b.key)).filter((home) => !seen.has(home.key) && seen.add(home.key));
  const kept = new Map(offers.map((offer) => [offer.id, []]));
  const free = [];
  const open = (home) => ({ ...home, accepts: (home.accepts || []).filter((yes) => byId.has(yes.offer)).sort((a, b) => byKey(a.offer, b.offer)) });
  const keep = (id, home) => kept.get(id).push({ key: home.key, point: home.point, held: !home.visit, proceeds_cents: home.proceeds_cents ?? home.accepts?.find((yes) => yes.offer === id)?.proceeds_cents });
  // Visits first, then a group that is with its crew, as far as the trip has room: who doesn't fit any more may go elsewhere.
  for (const home of homes.filter((one) => one.visit && byId.has(one.visit))) keep(home.visit, home);
  for (const home of homes.filter((one) => !one.visit).sort((a, b) => (b.waited || 0) - (a.waited || 0) || byKey(a.key, b.key))) {
    if (home.held && byId.has(home.held) && kept.get(home.held).length < byId.get(home.held).room) keep(home.held, home);
    else free.push(open(home));
  }
  for (const home of free) {
    home.accepts = home.accepts.filter(({ offer }) => {
      const trip = byId.get(offer);
      return !Object.hasOwn(trip, 'area') || together(trip.area, [...kept.get(offer).map(h => h.point), home.point]);
    });
  }
  free.sort((a, b) => byKey(a.key, b.key));
  // Offers that share a home, or a crew at one time, belong together.
  const group = new Map(offers.map((offer) => [offer.id, offer.id]));
  const root = (id) => { let at = id; while (group.get(at) !== at) at = group.get(at); return at; };
  const join = (a, b) => { const [x, y] = [root(a), root(b)].sort(byKey); group.set(y, x); };
  for (const home of free) for (const yes of home.accepts.slice(1)) join(home.accepts[0].offer, yes.offer);
  offers.forEach((a, i) => offers.slice(i + 1).forEach((b) => { if (overlap(a, b)) join(a.id, b.id); }));
  const trips = [];
  const short = [];
  const placed = new Map();
  for (const id of [...new Set(offers.map((offer) => root(offer.id)))]) {
    const mine = offers.filter((offer) => root(offer.id) === id);
    const theirs = free.filter((home) => home.accepts.length && root(home.accepts[0].offer) === id);
    const best = solve(theirs, mine, kept);
    for (const offer of mine) {
      const already = kept.get(offer.id).map((home) => home.key);
      if (best.chosen.includes(offer)) {
        const added = theirs.filter((home) => best.placed.get(home.key) === offer.id);
        added.forEach((home) => placed.set(home.key, offer.id));
        if (already.length + added.length) trips.push({ offer: offer.id, homes: [...already, ...added.map((home) => home.key)].sort(byKey), added: added.map((home) => home.key), first: added.filter((home) => home.accepts.find((yes) => yes.offer === offer.id).first).length });
      } else if (already.length) short.push({ offer: offer.id, homes: already, needs: Math.max(1, (offer.min_homes || 0) - already.length) });
    }
  }
  const goes = new Map(trips.map((trip) => [trip.offer, trip]));
  const waiting = free.filter((home) => !placed.has(home.key)).map((home) => ({ home: home.key, why: !home.accepts.length ? 'nothing_yet' : home.accepts.some((yes) => goes.has(yes.offer) && goes.get(yes.offer).homes.length >= byId.get(yes.offer).room) ? 'full' : 'too_few' }));
  return { trips: trips.sort((a, b) => byKey(a.offer, b.offer)), short, waiting };
}

module.exports = { match, together };
