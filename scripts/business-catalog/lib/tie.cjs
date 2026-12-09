'use strict';
// Folds listings that are one business, by the tie rule (backend/utils/businessTieRule.js, plan Layer D): the names
// read as the same AND (the same phone OR the same street address and ZIP). The build hands this the rows that share a
// phone or a house number and ZIP with another row (a cheap SQL block that every true tie falls inside), one block per
// key, and this applies the rule itself to each candidate pair, so the catalog folds exactly as the find route and
// the record search tie. Two more ties, both stricter than a name:
//  - an AllThePlaces store and an Overture row that names the same AllThePlaces record (Overture took it from there);
//  - the same brand (its Wikidata id) at the same street address and ZIP: "tie by brand + address" (plan Layer A).
// One guard the rule's county test didn't need: a chain's stores often share one central number, so a phone tie also
// needs the two points within 1 km when both have one. A row never ties on a fuzzy name alone, and nothing is dropped:
// a row that ties to nothing is its own business.
//
// The whole country has 5.3 million blocks and 2.6 billion pairs in them, so the rule is only asked about pairs that
// could pass it. Every test below is a necessary condition of namesAgree (sameBusinessName or the shortened-name rule,
// either way round) or of the street and distance rules, so skipping a pair never misses a tie:
//  - an address block is split by the exact street key first (the rule wants the whole street the same);
//  - a phone block is walked in latitude order and a pair more than 1 km apart in latitude is never compared;
//  - names: one name's words all among the other's, or the same letters once look-alike digits are read as letters,
//    or lengths and letter counts close enough for the one or two edits the rule allows, or every word's first letter
//    matched by a word of the other (the shortened-name rule).
// Only a group still over MAX_GROUP rows (a call centre's number, a tower of offices) is compared within names of
// one first letter, the one place a tie could be missed; the report counts those groups.

const fs = require('node:fs');
const { namesAgree, normalizeStreet } = require('../../../backend/utils/businessTieRule.js');
const { nameWords } = require('../../../backend/utils/businessNameMatch.js');
const { lines } = require('./lines.cjs');

const NEAR_M = 1000;
const NEAR_LAT = NEAR_M / 111000;
const MAX_GROUP = 2000;
// The look-alike characters sameBusinessName reads as letters ("M3ta").
const LOOKALIKES = { 0: 'o', 1: 'l', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's' };

function metres(a, b) {
  if (a.lat == null || b.lat == null || a.lng == null || b.lng == null) return null;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  return 6371000 * Math.sqrt(dLat * dLat + dLng * dLng);
}

class Groups {
  constructor() { this.parent = new Map(); }

  find(x) {
    let root = x;
    while (this.parent.has(root) && this.parent.get(root) !== root) root = this.parent.get(root);
    let at = x;
    while (at !== root) {
      const next = this.parent.get(at);
      this.parent.set(at, root);
      at = next;
    }
    return root;
  }

  join(a, b) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return false;
    // The smaller row id leads, so a group's id doesn't depend on the order pairs were seen.
    if (ra < rb) this.parent.set(rb, ra); else this.parent.set(ra, rb);
    if (!this.parent.has(ra)) this.parent.set(ra, ra);
    if (!this.parent.has(rb)) this.parent.set(rb, rb);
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
 * Why two rows of one block are one business, or null. The rule is asked about the row numbered first first:
 * sameBusinessName can answer differently the other way round (two names of as many words, one repeating a word), and
 * the order rows meet in a block isn't fixed, so a rebuild from the same files must ask the same question.
 */
function tieReason(kind, first, second) {
  const [a, b] = first.rid < second.rid ? [first, second] : [second, first];
  if (kind === 'p') {
    const apart = metres(a, b);
    if (apart != null && apart > NEAR_M) return null;
    // Registry rows carry no coordinates: require the same state so a shared 1-800 number never ties across states.
    if (apart == null && (!a.state || !b.state || a.state !== b.state)) return null;
    return mayAgree(a, b) && namesAgree(a.name, b.name) ? 'phone+name' : null;
  }
  // An address group shares the whole street key (see compareBlock).
  if (mayAgree(a, b) && namesAgree(a.name, b.name)) return 'street+name';
  if (a.brand_wikidata && a.brand_wikidata === b.brand_wikidata) return 'street+brand';
  return null;
}

function comparePairs(kind, rows, ctx, { byLatitude = false } = {}) {
  const list = rows;
  if (!byLatitude && list.length > MAX_GROUP) {
    ctx.counts.big_groups += 1;
    const byInitial = new Map();
    for (const row of list) {
      const key = shape(row).initial;
      if (!byInitial.has(key)) byInitial.set(key, []);
      byInitial.get(key).push(row);
    }
    for (const part of byInitial.values()) {
      if (part.length > 1) comparePairs(kind, part.length > MAX_GROUP ? part.slice(0, MAX_GROUP) : part, ctx, { byLatitude });
    }
    return;
  }
  if (byLatitude) {
    // Rows with a point in latitude order, each compared only with the ones within 1 km north of it; rows with no
    // point with every row (the distance guard needs both points).
    const placed = list.filter((r) => r.lat != null && r.lng != null).sort((p, q) => p.lat - q.lat);
    const unplaced = list.filter((r) => r.lat == null || r.lng == null);
    for (let i = 0; i < placed.length; i += 1) {
      for (let j = i + 1; j < placed.length && placed[j].lat - placed[i].lat <= NEAR_LAT; j += 1) {
        tryPair(kind, placed[i], placed[j], ctx);
      }
    }
    // Many rows with no point (a call centre's number) meet only names of the same first letter.
    const crowded = unplaced.length * list.length > MAX_GROUP * MAX_GROUP;
    if (crowded) ctx.counts.big_groups += 1;
    for (let i = 0; i < unplaced.length; i += 1) {
      const initial = shape(unplaced[i]).initial;
      for (let j = i + 1; j < unplaced.length; j += 1) {
        if (!crowded || shape(unplaced[j]).initial === initial) tryPair(kind, unplaced[i], unplaced[j], ctx);
      }
      for (const other of placed) {
        if (!crowded || shape(other).initial === initial) tryPair(kind, unplaced[i], other, ctx);
      }
    }
    return;
  }
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) tryPair(kind, list[i], list[j], ctx);
  }
}

function tryPair(kind, a, b, ctx) {
  const { groups, reasons, counts } = ctx;
  if (groups.find(a.rid) === groups.find(b.rid)) return;
  counts.compared += 1;
  const reason = tieReason(kind, a, b);
  if (reason && groups.join(a.rid, b.rid)) {
    counts[reason] = (counts[reason] || 0) + 1;
    if (!reasons.has(a.rid)) reasons.set(a.rid, reason);
    if (!reasons.has(b.rid)) reasons.set(b.rid, reason);
  }
}

function compareBlock(kind, rows, ctx) {
  if (kind === 'p') {
    comparePairs(kind, rows, ctx, { byLatitude: true });
    return;
  }
  // The same house number and ZIP: the rule wants the whole street the same, so only rows of one street key meet.
  const byStreet = new Map();
  for (const row of rows) {
    const key = normalizeStreet(row.street, row.postcode);
    if (!key) continue;
    if (!byStreet.has(key)) byStreet.set(key, []);
    byStreet.get(key).push(row);
  }
  for (const group of byStreet.values()) if (group.length > 1) comparePairs(kind, group, ctx);
}

/**
 * Reads `blocksFile` (newline JSON, sorted by `block`: { block: 'p:+1…'|'a:<house>|<zip>', rid, name, street,
 * postcode, brand_wikidata, lat, lng }) and `linksFile` (newline JSON { a, b }: rows tied by a shared AllThePlaces
 * record), and writes `outFile` (newline JSON { rid, g, reason }) for every row that joined another.
 */
async function foldBlocks({ blocksFile, linksFile, outFile }) {
  const groups = new Groups();
  const reasons = new Map();
  const counts = { blocks: 0, big_groups: 0, compared: 0, atp_record: 0 };
  const ctx = { groups, reasons, counts };
  if (linksFile && fs.existsSync(linksFile)) {
    for await (const line of lines(fs.createReadStream(linksFile))) {
      if (!line) continue;
      const link = JSON.parse(line);
      const { a, b } = link;
      const reason = link.reason || 'atp_record';
      if (link.check_name) {
        const [na, nb] = a < b ? [link.a_name, link.b_name] : [link.b_name, link.a_name];
        if (!namesAgree(na, nb)) continue;
      }
      if (groups.join(a, b)) {
        counts[reason] = (counts[reason] || 0) + 1;
        if (!reasons.has(a)) reasons.set(a, reason);
        if (!reasons.has(b)) reasons.set(b, reason);
      }
    }
  }
  let block = null;
  let rows = [];
  const flush = () => {
    if (rows.length > 1) {
      counts.blocks += 1;
      compareBlock(block[0], rows, ctx);
    }
    rows = [];
  };
  for await (const line of lines(fs.createReadStream(blocksFile))) {
    if (!line) continue;
    const row = JSON.parse(line);
    if (row.block !== block) {
      flush();
      block = row.block;
    }
    rows.push(row);
  }
  flush();
  const out = fs.createWriteStream(outFile);
  let joined = 0;
  for (const rid of groups.parent.keys()) {
    const g = groups.find(rid);
    joined += 1;
    if (!out.write(`${JSON.stringify({ rid, g, reason: reasons.get(rid) || null })}\n`)) {
      await new Promise((resolve) => out.once('drain', resolve));
    }
  }
  await new Promise((resolve, reject) => out.end((error) => (error ? reject(error) : resolve())));
  return { ...counts, rows_joined: joined };
}

/** The rule as this build applied it, written into report.json for the person who reads the ties. */
const RULE = {
  tied: 'the names read as the same (businessTieRule.namesAgree) AND (the same phone OR the same street and ZIP)',
  also_tied: [
    'an Overture row naming the same AllThePlaces record',
    'the same brand (Wikidata id) at the same street and ZIP',
    'two registry records carrying the exact same NPI or USDOT, or the exact same EIN or UBI when names agree',
  ],
  phone_tie_max_m: NEAR_M,
  phone_guard: 'a phone tie needs the two points within 1 km when both have one, or the same state when either lacks coordinates',
  never: 'a name alone never ties; nothing is dropped',
  big_group_rows: MAX_GROUP,
};

module.exports = { foldBlocks, tieReason, mayAgree, RULE };
