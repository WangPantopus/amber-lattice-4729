'use strict';
// Folds the listings and official records that are one business at one place into one, by the tie rule
// (backend/utils/businessTieRule.js, plan Layer D): the names read as the same AND (the same phone OR the same street
// address and ZIP). The build hands this the rows that share a phone or a house number and ZIP with another row (a
// cheap SQL block that every true tie falls inside), one block per key, and this applies the rule itself to each
// candidate pair, so the catalog folds as the find route and the record search tie.
//
// One listing per place. A phone, an EIN or a UBI also ties the branches of one company, and one record that fits
// them all would pull them into a single listing: in December 2026 all 121 BECU branches of Washington were one, and
// 54 Fred Meyers. So past the street address itself, a tie also asks where the two stand:
//   1. The same street address and ZIP, and names that agree or the same brand (its Wikidata id): one place. So are
//      two listings with one house number whose names agree and whose pins stand within 150 m, however the street is
//      written ("201 S Main St", "201 S. Main, Town & Country Market") and whatever the ZIP says. "Labcorp at
//      Walgreens" is a shop of its own there, not Walgreens, unless they share a phone too.
//   2. An Overture row that names an AllThePlaces record is an older copy of it: one place, wherever that store is
//      now, unless the chain's list has another store at the copy's address.
//   3. Two listings with one phone: one place within 1 km (a shop that moved, or an address typed wrong). A number at
//      five addresses or more is a chain's or a call centre's: one place within 150 m only, or at one house number.
//   4. A record with a listing's phone, or with another record's EIN or UBI, is the same company. It joins the
//      company's one place; where the company has several, only the one at its own address (rule 1).
//   5. Two listings of a company under one phone of their own, further apart than 1 km, stay one when a record ties
//      them: more often a shop's old and new address than two shops. Not a chain's, not with a permit at each, and not
//      when a name says it is a branch ("Overlake Eyecare Kirkland", "Station 34").
//   6. What hides one address of a company hides them all: a contractor's or a person's own licence, or a listing of a
//      kind that works at its customers' (an electrician, a cleaner). Such a kind says nothing about a number at five
//      addresses or more, and "Alterations at Nordstrom" nothing about Nordstrom. A store at an address its chain's own
//      list gives is shown all the same (build.cjs, store_house). Where the county has a home, less is enough: a record
//      under the company's own number whose address may be a home, and what hides the place a room or a shop is in.
// No tie puts two stores of a chain's own list that are more than 150 m apart into one listing. A row never ties on a
// name alone, and nothing is dropped: a row that ties to nothing is its own business.
//
// The whole country has 5.3 million blocks and 2.6 billion pairs in them, so the rule is only asked about pairs that
// could pass it. Every test below is a necessary condition of namesAgree (sameBusinessName or the shortened-name rule,
// either way round) or of the street and distance rules, so skipping a pair never misses a tie:
//  - an address block is split by the exact street key first (the rule wants the whole street the same, or the pins
//    together);
//  - listings of one phone, or of one house number, are walked in latitude order, and a pair too far apart in latitude
//    is never compared;
//  - names: one name's words all among the other's, or the same letters once look-alike digits are read as letters,
//    or lengths and letter counts close enough for the one or two edits the rule allows, or every word's first letter
//    matched by a word of the other (the shortened-name rule).
// Only a group still over MAX_GROUP rows (a call centre's number, a tower of offices) is compared within names of
// one first letter, the one place a tie could be missed; the report counts those groups.

const fs = require('node:fs');
const { insideOther, namesAgree, normalizeStreet } = require('../../../backend/utils/businessTieRule.js');
const { nameWords } = require('../../../backend/utils/businessNameMatch.js');
const { houseNumber } = require('./houseNumber.cjs');
const { lines } = require('./lines.cjs');

const NEAR_M = 1000;
const SAME_SITE_M = 150;
// A number at this many addresses isn't one shop's own. In Washington and Oregon a number at three or four was one shop
// with its old addresses about nine times in ten (December 2026); from five on, kiosks and parking lots take over.
const SEVERAL = 5;
const TOLL_FREE = /^\+18(?:00|33|44|55|66|77|88)/;
const MAX_GROUP = 2000;
// Listings of one number past which nobody asks whether it is one shop's.
const MANY = 300;
// The look-alike characters sameBusinessName reads as letters ("M3ta").
const LOOKALIKES = { 0: 'o', 1: 'l', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's' };

// What a row is, as the build's SQL adds it up in `f` (flagsSql).
const LISTING = 1; // a listing with a point
const FINDER = 2; // from the chain's own list of its stores, as it is now
const SITE = 4; // stands at its own address: a storefront's permit, or a listing with no point
const AT_HOME = 8; // a contractor's or a person's own licence, whose street is never shown
const HOME_KIND = 64; // a listing of a kind that works at its customers', whose street is never shown either
const COUNTY_HOME = 128; // a listing at an address the county has as a home
const GUESS = 256; // a record whose own address may be a home: it names no suite
const NEVER_SHOWN = AT_HOME | HOME_KIND;
const DOUBT = NEVER_SHOWN | GUESS;
// Added here: the older copy of a store that is somewhere else now.
const MOVED = 16;
const SEEN = 32;

/** The SQL for `f`, over a row `r` of the build's table; `current` is true when its AllThePlaces record is in this run. */
const flagsSql = (r, current) => `(CASE WHEN ${r}.is_place AND ${r}.lat IS NOT NULL AND ${r}.lng IS NOT NULL THEN ${LISTING} ELSE 0 END
        + CASE WHEN ${r}.source = 'alltheplaces' OR (${r}.ovt_dataset IS NOT DISTINCT FROM 'AllThePlaces' AND NOT ${current}) THEN ${FINDER} ELSE 0 END
        + CASE WHEN ${r}.permit_category IS NOT NULL OR (${r}.is_place AND (${r}.lat IS NULL OR ${r}.lng IS NULL)) THEN ${SITE} ELSE 0 END
        + CASE WHEN ${r}.is_place AND ${r}.home_like_kind THEN ${HOME_KIND} WHEN ${r}.home_like_kind AND NOT ${r}.home_like_by_address THEN ${AT_HOME}
            WHEN ${r}.home_like_kind THEN ${GUESS} ELSE 0 END
        + CASE WHEN ${r}.is_place AND ${r}.nad_use = 'residential' THEN ${COUNTY_HOME} ELSE 0 END)`;

const RAD = Math.PI / 180;
function metres(latA, lngA, latB, lngB) {
  const dLat = (latB - latA) * RAD;
  const dLng = (lngB - lngA) * RAD * Math.cos(((latA + latB) / 2) * RAD);
  return 6371000 * Math.sqrt(dLat * dLat + dLng * dLng);
}

const zip5 = (row) => (String(row.postcode || '').match(/\d{5}/) || [])[0] || null;

/**
 * An address as a number, 0 for none: its house number and ZIP. The street is left out because it is written so many
 * ways, and this is only asked about rows whose name and phone, or name and record, already agree. Two of the country's
 * give one number less than once in a billion pairs.
 */
function addressNumber(row) {
  const zip = zip5(row);
  const house = zip && houseNumber(row.street, zip);
  if (!house) return 0;
  const key = `${house}|${zip}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193) >>> 0;
  return hash || 1;
}

const REASONS = [null, 'atp_record', 'npi', 'usdot', 'ein', 'ubi', 'street+name', 'street+brand', 'house+name', 'phone+name'];

/** The groups so far, and where the listings of each stand. Row ids run from 1 to `size`; plain arrays of numbers, so the whole country's fit. */
class Groups {
  constructor(size) {
    this.parent = new Int32Array(size + 1);
    this.reason = new Uint8Array(size + 1);
    this.flags = new Uint8Array(size + 1);
    this.site = new Uint8Array(size + 1); // of a group, on its leader: something in it stands at its own address
    this.home = new Uint8Array(size + 1); // likewise: what in it is never shown, and that the county has a home there
    this.lat = new Float32Array(size + 1);
    this.lng = new Float32Array(size + 1);
    this.address = new Uint32Array(size + 1);
    // A group's listings, as a chain from its leader.
    this.first = new Int32Array(size + 1);
    this.last = new Int32Array(size + 1);
    this.next = new Int32Array(size + 1);
  }

  /** Takes in what a row says about itself, the first time it is read (always before it can join anything). */
  see(row) {
    const { rid, f, lat, lng } = row;
    if (this.flags[rid] & SEEN) return;
    this.flags[rid] = (f & FINDER) | SEEN;
    if (f & SITE) this.site[rid] = 1;
    this.home[rid] = f & (NEVER_SHOWN | COUNTY_HOME);
    if (!(f & LISTING)) return;
    this.lat[rid] = lat;
    this.lng[rid] = lng;
    this.address[rid] = addressNumber(row);
    this.first[rid] = rid;
    this.last[rid] = rid;
  }

  find(x) {
    let root = x;
    while (this.parent[root] && this.parent[root] !== root) root = this.parent[root];
    for (let at = x; at !== root;) {
      const next = this.parent[at];
      this.parent[at] = root;
      at = next;
    }
    return root;
  }

  join(a, b, reason) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return false;
    // The smaller row id leads, so a group's id doesn't depend on the order pairs were seen.
    const [leader, other] = ra < rb ? [ra, rb] : [rb, ra];
    this.parent[leader] = leader;
    this.parent[other] = leader;
    this.site[leader] |= this.site[other];
    this.home[leader] |= this.home[other];
    if (this.first[other]) {
      if (this.first[leader]) this.next[this.last[leader]] = this.first[other];
      else this.first[leader] = this.first[other];
      this.last[leader] = this.last[other];
    }
    const why = REASONS.indexOf(reason);
    if (!this.reason[a]) this.reason[a] = why;
    if (!this.reason[b]) this.reason[b] = why;
    return true;
  }

  hasListing(root) { return this.first[root] !== 0; }

  /** The store this group's listings are copies of is somewhere else now: where they stand no longer counts. */
  moved(root) {
    for (let x = this.first[root]; x; x = this.next[x]) this.flags[x] |= MOVED;
  }

  /**
   * May the listings of two groups be one place? Each address of the one has to be within `limit` metres of each
   * address of the other, going by the listing nearest to it (one of several can have its pin wrong), and two stores of
   * a chain's own list are two places from SAME_SITE_M on.
   */
  near(a, b, limit) {
    const apart = new Map();
    for (let x = this.first[a]; x; x = this.next[x]) {
      if (this.flags[x] & MOVED) continue;
      for (let y = this.first[b]; y; y = this.next[y]) {
        if (this.flags[y] & MOVED) continue;
        const same = this.address[x] !== 0 && this.address[x] === this.address[y];
        const m = same ? 0 : metres(this.lat[x], this.lng[x], this.lat[y], this.lng[y]);
        if (m > SAME_SITE_M && (this.flags[x] & this.flags[y] & FINDER)) return false;
        const pair = `${this.address[x] || -x} ${this.address[y] || -y}`;
        if (!(apart.get(pair) <= m)) apart.set(pair, m);
      }
    }
    for (const m of apart.values()) if (m > limit) return false;
    return true;
  }
}

/** What the name tests need of a row, worked out once. */
function shape(row) {
  if (row.shape) return row.shape;
  const words = nameWords(row.name);
  const joined = words.join('');
  const letters = joined.replace(/[@$]/g, '');
  const counts = new Map();
  for (const ch of letters) counts.set(ch, (counts.get(ch) || 0) + 1);
  const firsts = new Map();
  for (const w of words) firsts.set(w[0], (firsts.get(w[0]) || 0) + 1);
  row.shape = {
    empty: words.length === 0,
    words,
    set: new Set(words),
    letters,
    look: joined.replace(/[013457@$]/g, (c) => LOOKALIKES[c]),
    counts,
    firsts,
    initial: (words[0] || '')[0] || '',
  };
  return row.shape;
}

function subset(fewer, more) {
  for (const w of fewer.set) if (!more.set.has(w)) return false;
  return true;
}

function lettersCovered(short, long) {
  if (short.words.length < 2 || long.words.length < short.words.length) return false;
  for (const [ch, n] of short.firsts) if ((long.firsts.get(ch) || 0) < n) return false;
  return true;
}

function withinEdits(a, b) {
  const shorter = Math.min(a.letters.length, b.letters.length);
  if (shorter < 5) return false;
  const edits = shorter >= 12 ? 2 : 1;
  if (Math.abs(a.letters.length - b.letters.length) > edits) return false;
  // Each edit changes at most two letter counts by one.
  let apart = 0;
  for (const [ch, n] of a.counts) apart += Math.abs(n - (b.counts.get(ch) || 0));
  for (const [ch, n] of b.counts) if (!a.counts.has(ch)) apart += n;
  return apart <= 2 * edits;
}

/** False only when namesAgree(a.name, b.name) is certainly false. */
function mayAgree(a, b) {
  const x = shape(a);
  const y = shape(b);
  if (x.empty || y.empty) return true;
  if (x.letters === y.letters || x.look === y.look) return true;
  if (x.set.size <= y.set.size ? subset(x, y) : subset(y, x)) return true;
  if (withinEdits(x, y)) return true;
  return lettersCovered(x, y) || lettersCovered(y, x);
}

/**
 * Do two rows' names read as the same? The rule is asked about the row numbered first first: sameBusinessName can
 * answer differently the other way round (two names of as many words, one repeating a word), and the order rows meet
 * in a block isn't fixed, so a rebuild from the same files must ask the same question.
 */
function agree(first, second, ctx) {
  ctx.counts.compared += 1;
  const [a, b] = first.rid < second.rid ? [first, second] : [second, first];
  return mayAgree(a, b) && namesAgree(a.name, b.name);
}

/** The rows in parts small enough to compare each with each: all of them, or by the name's first letter. */
function parts(rows, ctx) {
  if (rows.length <= MAX_GROUP) return [rows];
  ctx.counts.big_groups += 1;
  const byInitial = new Map();
  for (const row of rows) {
    const key = shape(row).initial;
    if (!byInitial.has(key)) byInitial.set(key, []);
    byInitial.get(key).push(row);
  }
  return [...byInitial.values()].map((part) => part.slice(0, MAX_GROUP));
}

/** The rows whose names read as the same (or pass `linked`), one leading to the next: [[row, …], …]. */
function byName(rows, ctx, linked = agree) {
  const out = [];
  for (const part of parts(rows, ctx)) {
    const at = part.map((_, i) => i);
    const lead = (i) => { let root = i; while (at[root] !== root) root = at[root]; at[i] = root; return root; };
    for (let i = 0; i < part.length; i += 1) {
      for (let j = i + 1; j < part.length; j += 1) {
        const [a, b] = [lead(i), lead(j)];
        if (a !== b && linked(part[i], part[j], ctx)) at[Math.max(a, b)] = Math.min(a, b);
      }
    }
    const sets = new Map();
    part.forEach((row, i) => {
      const root = lead(i);
      if (!sets.has(root)) sets.set(root, []);
      sets.get(root).push(row);
    });
    out.push(...sets.values());
  }
  return out;
}

function join(a, b, reason, { groups, counts }) {
  if (groups.join(a, b, reason)) counts[reason] = (counts[reason] || 0) + 1;
}

/** A territory's street that doesn't start with its number is the same street only word for word. */
function wordForWord(row) {
  const zip = zip5(row);
  if (!zip || !houseNumber(row.street, zip)) return null;
  return `${String(row.street).toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '').replace(/[^a-z0-9]+/g, ' ').trim()}|${zip}`;
}

/** Rule 1. The rows of one house number and ZIP: those of one street key meet, then those whose pins stand together. */
function sameAddress(rows, ctx) {
  const byStreet = new Map();
  for (const row of rows) {
    row.key = normalizeStreet(row.street, row.postcode) || wordForWord(row);
    if (!row.key) continue;
    if (!byStreet.has(row.key)) byStreet.set(row.key, []);
    byStreet.get(row.key).push(row);
  }
  for (const street of byStreet.values()) {
    for (const part of street.length > 1 ? parts(street, ctx) : []) {
      for (let i = 0; i < part.length; i += 1) {
        for (let j = i + 1; j < part.length; j += 1) {
          const [a, b] = [part[i], part[j]];
          if (ctx.groups.find(a.rid) === ctx.groups.find(b.rid)) continue;
          const alike = agree(a, b, ctx);
          if (alike && !insideOther(a.name, b.name)) join(a.rid, b.rid, 'street+name', ctx);
          else if (a.brand_wikidata && a.brand_wikidata === b.brand_wikidata) join(a.rid, b.rid, 'street+brand', ctx);
          else if (alike && (a.f | b.f) & COUNTY_HOME && (a.f | b.f) & DOUBT) ctx.inside.push([a, b]);
        }
      }
    }
  }
  sameHouse(rows, ctx);
}

/** The pairs of `rows` within `limit` metres of each other, northward: each pair's latitude is looked at first. */
function* pairsWithin(rows, limit) {
  const northward = [...rows].sort((p, q) => p.lat - q.lat || p.rid - q.rid);
  for (let i = 0; i < northward.length; i += 1) {
    const a = northward[i];
    for (let j = i + 1; j < northward.length && (northward[j].lat - a.lat) * 111000 <= limit; j += 1) {
      const b = northward[j];
      const m = metres(a.lat, a.lng, b.lat, b.lng);
      if (m <= limit) yield [a, b, m];
    }
  }
}

/** Rule 1, the same address written another way: listings with one house number whose pins stand together. */
function sameHouse(rows, ctx) {
  const { groups, counts } = ctx;
  const listings = rows.filter((row) => row.f & LISTING);
  if (listings.length < 2 || (listings[0].key && listings.every((row) => row.key === listings[0].key))) return;
  for (const part of parts(listings, ctx)) {
    for (const [a, b] of pairsWithin(part, SAME_SITE_M)) {
      const [ga, gb] = [groups.find(a.rid), groups.find(b.rid)];
      if (ga === gb || (a.key && a.key === b.key) || !agree(a, b, ctx) || insideOther(a.name, b.name)) continue;
      if (groups.near(ga, gb, NEAR_M)) join(a.rid, b.rid, 'house+name', ctx);
      else counts.kept_apart += 1;
    }
  }
}

/** Rule 2, and two records with one NPI or USDOT number (one provider, one carrier). */
function sameRecord({ reason, a, b }, ctx) {
  const { groups, counts } = ctx;
  groups.see(a);
  groups.see(b);
  const [ga, gb] = [groups.find(a.rid), groups.find(b.rid)];
  if (ga === gb) return;
  if (!groups.near(ga, gb, reason === 'atp_record' ? Infinity : NEAR_M)) {
    counts.kept_apart += 1;
    return;
  }
  // `a` is the older copy, `b` the store in the chain's list of today.
  if (reason === 'atp_record' && !groups.near(ga, gb, NEAR_M)) groups.moved(ga);
  join(a.rid, b.rid, reason, ctx);
}

/** How many addresses the listings among `rows` have. */
const addresses = (rows, { groups }) => new Set(rows.filter((row) => row.f & LISTING && groups.address[row.rid]).map((row) => groups.address[row.rid])).size;

/** Rule 3. The listings of one phone. */
function samePhone(rows, ctx) {
  const { groups, counts } = ctx;
  const listings = rows.filter((row) => row.f & LISTING);
  if (listings.length < 2) return;
  const sets = listings.length > MANY || addresses(listings, ctx) < SEVERAL ? [listings] : byName(listings, ctx);
  for (const set of sets) {
    const limit = addresses(set, ctx) < SEVERAL ? NEAR_M : SAME_SITE_M;
    for (const [a, b, m] of pairsWithin(set, NEAR_M)) {
      const [ga, gb] = [groups.find(a.rid), groups.find(b.rid)];
      const oneHouse = groups.address[a.rid] !== 0 && groups.address[a.rid] === groups.address[b.rid];
      if (ga === gb || (m > limit && !oneHouse) || !agree(a, b, ctx)) continue;
      if (groups.near(ga, gb, NEAR_M)) join(a.rid, b.rid, 'phone+name', ctx);
      else counts.kept_apart += 1;
    }
  }
}

const SIDES = new Set(['north', 'south', 'east', 'west', 'downtown', 'uptown', 'midtown']);
const holds = (words, part) => part.length > 0 && ` ${words.join(' ')} `.includes(` ${part.join(' ')} `);

/**
 * Does the name of `row` say it is a branch, next to `other`, a listing of the same company somewhere else? It is
 * called after its own town where the other isn't ("Overlake Eyecare Kirkland"), or it has a number or a side of town
 * the other doesn't ("Station 34", "Mosaic Community Church North").
 */
function namesBranch(row, other) {
  const [mine, theirs] = [shape(row), shape(other)];
  if ([...mine.set].some((word) => !theirs.set.has(word) && (/\d/.test(word) || SIDES.has(word)))) return true;
  const [town, otherTown] = [nameWords(row.city), nameWords(other.city)];
  return otherTown.length > 0 && town.join(' ') !== otherTown.join(' ') && holds(mine.words, town) && !holds(theirs.words, town);
}

/** Rules 4 and 5. One company's rows: they share a phone, an EIN or a UBI, and their names read as the same. */
function company(rows, { reason, ownNumber }, ctx) {
  const { groups, counts } = ctx;
  if (rows.length < 2 || rows.every((row) => row.f & LISTING)) return;
  const of = (test) => [...new Set(rows.map((row) => groups.find(row.rid)))].filter(test).sort((a, b) => a - b);
  const withListing = () => of((g) => groups.hasListing(g));
  const zips = (g) => new Set(rows.filter((row) => groups.find(row.rid) === g).map(zip5).filter(Boolean));
  const shareZip = (g, h) => { const mine = zips(g); return [...zips(h)].some((zip) => mine.has(zip)); };

  // One site whose listings have several addresses.
  let places = withListing();
  if (places.length > 1 && places.length <= MANY) {
    for (let i = 0; i < places.length; i += 1) {
      for (let j = i + 1; j < places.length; j += 1) {
        const [a, b] = [groups.find(places[i]), groups.find(places[j])];
        if (a !== b && groups.near(a, b, SAME_SITE_M)) join(a, b, reason, ctx);
      }
    }
    places = withListing();
  }
  // A shop's old address and its new one.
  if (ownNumber && places.length === 2) {
    const [a, b] = places;
    const listed = rows.filter((row) => row.f & LISTING);
    const [ofA, ofB] = [a, b].map((g) => listed.filter((row) => groups.find(row.rid) === g));
    const chain = listed.some((row) => row.brand_wikidata);
    const branches = ofA.some((x) => ofB.some((y) => namesBranch(x, y) || namesBranch(y, x)));
    if (ofA.length && ofB.length && !(groups.site[a] && groups.site[b]) && (!chain || shareZip(a, b)) && !branches && groups.near(a, b, Infinity)) {
      join(a, b, reason, ctx);
      places = withListing();
    }
  }
  // A storefront's permit whose address no listing has: the company's only listing in the same ZIP, with its address
  // written another way, or else a place nobody lists.
  if (places.length === 1) {
    for (const g of of((h) => !groups.hasListing(h) && groups.site[h])) if (shareZip(g, places[0])) join(g, places[0], reason, ctx);
  }
  // The other records: with each other, and with the one place there is.
  const others = of((g) => !groups.hasListing(g) && !groups.site[g]);
  for (const g of others.slice(1)) join(others[0], g, reason, ctx);
  const sites = of((g) => groups.hasListing(g) || groups.site[g]);
  if (others.length && sites.length === 1) join(others[0], sites[0], reason, ctx);
  else if (others.length && sites.length) counts.of_several_places += 1;
}

/**
 * Rule 6, once every row has joined what it joins: marks one listing of each place of a company with an address that is
 * never shown. The place that holds the licence, or the listing of such a kind, is hidden by it already.
 */
function sameOwner(rows, ctx) {
  const { groups } = ctx;
  const home = (row) => groups.home[groups.find(row.rid)];
  const own = addresses(rows, ctx) < SEVERAL;
  const hides = own ? NEVER_SHOWN : AT_HOME;
  if (rows.some((row) => home(row) & hides)) {
    for (const set of byName(rows, ctx, (a, b) => agree(a, b, ctx) && !insideOther(a.name, b.name))) {
      if (set.some((row) => home(row) & hides)) hideAll(set, 0, ctx);
    }
  }
  const doubts = (row) => row.f & DOUBT;
  if (own && rows.some(doubts) && rows.some((row) => home(row) & COUNTY_HOME)) {
    for (const set of byName(rows, ctx)) if (set.some(doubts)) hideAll(set, COUNTY_HOME, ctx);
  }
}

/** Marks the places these rows are in: all of them, or those that are `where` the county has a home. */
function hideAll(rows, where, { groups, atHome }) {
  const places = new Set(rows.map((row) => groups.find(row.rid)));
  if (places.size < 2) return;
  for (const g of places) {
    if (groups.hasListing(g) && !(groups.home[g] & NEVER_SHOWN) && (groups.home[g] & where) === where) atHome.add(groups.first[g]);
  }
}

/** The rows by state. A record has no point, so its state has to be the listing's: a shared 1-800 number ties nothing across states. */
function byState(rows) {
  const states = new Map();
  for (const row of rows) if (row.state) states.set(row.state, [...(states.get(row.state) || []), row]);
  return states.values();
}

/** The rows of a file sorted by `block`, a block at a time; a row's `see` comes first. */
async function* blocks(file, ctx) {
  let rows = [];
  if (!file || !fs.existsSync(file)) return;
  for await (const line of lines(fs.createReadStream(file))) {
    if (!line) continue;
    const row = JSON.parse(line);
    if (rows.length && row.block !== rows[0].block) {
      yield rows;
      rows = [];
    }
    ctx.groups.see(row);
    rows.push(row);
  }
  if (rows.length) yield rows;
}

async function write(file, rows) {
  const out = fs.createWriteStream(file);
  let n = 0;
  for (const row of rows) {
    n += 1;
    if (!out.write(`${JSON.stringify(row)}\n`)) await new Promise((resolve) => out.once('drain', resolve));
  }
  await new Promise((resolve, reject) => out.end((error) => (error ? reject(error) : resolve())));
  return n;
}

/**
 * Reads, all newline JSON:
 *   addressesFile, phonesFile  sorted by `block` ('<house>|<zip>'; '+1…') and rid: { block, rid, f, name, street, city,
 *                              postcode, state, brand_wikidata, lat, lng }, `f` from flagsSql
 *   housesFile                 as those, a block per house number and small square of the map: listings whose ZIPs differ
 *                              or are missing
 *   recordsFile                { reason, a, b }: rows tied by a shared AllThePlaces record, NPI or USDOT number, each side
 *                              { rid, f, street, postcode, lat, lng }
 *   companiesFile              as the blocks, one per EIN or UBI, with `reason`
 * and writes `outFile`, { rid, g, reason } for every row that joined another, and `atHomeFile`, { rid } of one listing in
 * each place whose address rule 6 hides. `size` is the highest rid.
 */
async function foldBlocks({ addressesFile, housesFile, phonesFile, recordsFile, companiesFile, outFile, atHomeFile, size }) {
  const groups = new Groups(size);
  const counts = { blocks: 0, big_groups: 0, compared: 0, kept_apart: 0, of_several_places: 0 };
  const ctx = { groups, counts, atHome: new Set(), inside: [] };
  for await (const rows of blocks(addressesFile, ctx)) {
    counts.blocks += 1;
    sameAddress(rows, ctx);
  }
  for await (const rows of blocks(housesFile, ctx)) {
    counts.blocks += 1;
    sameHouse(rows, ctx);
  }
  for await (const line of lines(fs.createReadStream(recordsFile))) if (line) sameRecord(JSON.parse(line), ctx);
  // Listings first, all of them: a record then finds how many places its company has.
  for await (const rows of blocks(phonesFile, ctx)) {
    counts.blocks += 1;
    samePhone(rows, ctx);
  }
  for await (const rows of blocks(phonesFile, ctx)) {
    if (rows.every((row) => row.f & LISTING)) continue;
    for (const inState of byState(rows)) {
      if (inState.length < 2 || inState.every((row) => row.f & LISTING)) continue;
      for (const set of byName(inState, ctx)) {
        company(set, { reason: 'phone+name', ownNumber: !TOLL_FREE.test(rows[0].block) && addresses(set, ctx) <= 2 }, ctx);
      }
    }
  }
  for await (const rows of blocks(companiesFile, ctx)) {
    for (const set of byName(rows, ctx)) company(set, { reason: rows[0].reason, ownNumber: false }, ctx);
  }
  // Asked about pairs that are counted already.
  const again = { ...ctx, counts: { compared: 0, big_groups: 0 } };
  for (const file of [phonesFile, companiesFile]) {
    for await (const rows of blocks(file, again)) {
      for (const inState of byState(rows)) if (inState.length > 1) sameOwner(inState, again);
    }
  }
  for (const pair of ctx.inside) hideAll(pair, COUNTY_HOME, ctx);
  const joined = function* joined() {
    for (let rid = 1; rid <= size; rid += 1) {
      if (groups.parent[rid]) yield { rid, g: groups.find(rid), reason: REASONS[groups.reason[rid]] };
    }
  };
  const rowsJoined = await write(outFile, joined());
  await write(atHomeFile, [...ctx.atHome].map((rid) => ({ rid })));
  return { ...counts, at_home_places: ctx.atHome.size, rows_joined: rowsJoined };
}

/** The rule as this build applied it, written into report.json for the person who reads the ties. */
const RULE = {
  tied: 'the names read as the same (businessTieRule.namesAgree) AND (the same phone OR the same street and ZIP)',
  also_tied: [
    `two listings with one house number whose names agree and whose pins are within ${SAME_SITE_M} m`,
    'an Overture row naming the same AllThePlaces record',
    'the same brand (Wikidata id) at the same street and ZIP',
    'two registry records carrying the exact same NPI or USDOT, or the exact same EIN or UBI when names agree',
  ],
  one_place: `two listings with one phone are one place within ${NEAR_M} m, or ${SAME_SITE_M} m when the number is at ${SEVERAL} addresses or more; a record tied by phone, EIN or UBI joins only a company with one place here`,
  at_home: `what hides one address of a company hides them all: a contractor's or a person's own licence, or a listing of a kind that works at its customers' (such a kind says nothing for a number at ${SEVERAL} addresses or more); where the county has a home, so does a record under the company's own number whose address may be one`,
  never: 'a name alone never ties; "Labcorp at Walgreens" is Walgreens only with its phone; two stores of a chain\'s own list more than 150 m apart never fold; nothing is dropped',
  big_group_rows: MAX_GROUP,
};

module.exports = { foldBlocks, flagsSql, mayAgree, RULE };
