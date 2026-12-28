'use strict';

// The business map's list and search (CONTRACT.md §7): catalog listings in a box, matching a name or a kind when one is
// typed, nearest first; and the listings nearest a point that match, however far, for the suggestions and for a search
// that found nothing in view (suggest.js). Home-like listings come too, as `serves_area: true` with their city and no
// point or street (their stored point is their ZIP's middle, so a box finds them where they serve). Pantopus businesses
// stay in the search's own `results`.

const catalog = require('../businessCatalog');
const businessGroups = require('../businessCatalog/groups');
const searchWords = require('./searchWords');
const exclusions = require('./exclusions');
const { submissionToRow } = require('./submissions');
const { openState } = require('./hours');
const { encodeGeohash, decodeGeohashBbox } = require('../../utils/geohash');

const MAX_PAGE_SIZE = 50;
// A box is read whole when its cells hold at most ROUGH_MOST rows and it holds at most READ_MOST listings; past that,
// the nearest part of the box around the centre is read.
const ROUGH_MOST = 40000;
const READ_MOST = 20000;
// The box around the centre stops growing once its cells hold this many rows, whatever a filtered search finds in them.
const GROW_ROUGH_MOST = 300000;
const WORLD = { south: -90, west: -180, north: 90, east: 180 };

function metres(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2
    + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.sqrt(a)));
}

/** A box of `halfM` metres either side of a point, inside `within`. */
function boxAround(center, halfM, within = WORLD) {
  const dLat = halfM / 111320;
  const dLng = halfM / (111320 * Math.max(0.1, Math.cos((center.lat * Math.PI) / 180)));
  // Half the way round and more is all the way round: from Guam the states are across the date line.
  const around = dLng >= 180;
  return catalog.viewOf({
    south: Math.max(within.south, center.lat - dLat),
    north: Math.min(within.north, center.lat + dLat),
    west: around ? within.west : Math.max(within.west, center.lng - dLng),
    east: around ? within.east : Math.min(within.east, center.lng + dLng),
  });
}

function inView(lat, lng, view) {
  return Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= view.south && lat <= view.north && lng >= view.west && lng <= view.east;
}

function parseHours(row) {
  if (!row.hours_json) return null;
  try { return JSON.parse(row.hours_json); } catch { return null; }
}

function openNowOf(row, now) {
  const hours = row.hours || parseHours(row);
  return hours ? openState(hours, row.lat, row.lng, now).open_now : null;
}

/** The typed words as the reads take them (searchWords.js), and whether they read as a street address. */
function wordsOf(q, { typing = false } = {}) {
  const terms = searchWords.termsOf(q, { typing });
  return { terms, stems: searchWords.pack(terms), street: terms.length > 0 && searchWords.readsAsAddress(q) };
}

/** May a row be listed at all: a live business the map can show (businessCatalog, `listable`), of a kind it shows? */
const listable = ({ handle, row, group }) => Boolean(group) && catalog.onMap(handle, row) && row.open_status !== 'closed';

/**
 * Rows of the file with what was said about them since: hidden ones left out, corrected ones as corrected (found by the
 * name and place they have now, wherever the file has them), and the businesses people added.
 * @param {{ terms: string[][], street?: boolean, groups: string[]|null, inside: (row) => boolean,
 *   touches: (cell5: string) => boolean }} want  `touches`: can a cell of five letters hold a row that is `inside`?
 */
function corrected(handle, read, ex, { terms, street = false, groups, inside, touches }) {
  const out = [];
  const seen = new Set();
  const take = (row, group) => { seen.add(row.pantopus_id); out.push({ row, group }); };
  const fits = (row) => inside(row) && searchWords.matches(row, terms, { street });
  for (const { row: asRead, group } of read) {
    const id = asRead.pantopus_id;
    if (exclusions.hides(ex, id)) continue;
    const ov = ex.overrides?.get(id);
    const row = ov ? exclusions.applyOverrideToRow(asRead, ov) : asRead;
    if (ov && !fits(row)) continue;
    take(row, group);
  }
  for (const [cell5, list] of exclusions.indexOverrides(ex)) {
    if (!touches(cell5)) continue;
    for (const ov of list) {
      if (seen.has(ov.pantopus_id) || exclusions.hides(ex, ov.pantopus_id)) continue;
      const found = catalog.rawByIdInHandle(handle, ov.pantopus_id);
      if (!found || !listable(found)) continue;
      const { row: baseRow, group } = found;
      if (groups && !groups.includes(group)) continue;
      const row = exclusions.applyOverrideToRow(baseRow, ov);
      if (fits(row)) take(row, group);
    }
  }
  for (const [cell5, list] of exclusions.indexSubmissions(ex)) {
    if (!touches(cell5)) continue;
    for (const sub of list) {
      if (seen.has(sub.pantopus_id) || exclusions.hides(ex, sub.pantopus_id)) continue;
      const group = sub.category_group || 'other';
      if (groups && !groups.includes(group)) continue;
      const row = exclusions.applyOverrideToRow(submissionToRow(sub), ex.overrides?.get(sub.pantopus_id));
      if (fits(row)) take(row, group);
    }
  }
  return out;
}

/** Does a geohash-5 cell reach into a box? */
function touching(view) {
  return (cell5) => {
    const cell = decodeGeohashBbox(cell5);
    return cell.maxLat >= view.south && cell.minLat <= view.north && cell.maxLng >= view.west && cell.minLng <= view.east;
  };
}

/** A listing as the list has it (CONTRACT.md §7). */
function listingOf(row, group, distance, open) {
  const servesArea = row.is_home_like === 1;
  return {
    id: row.pantopus_id,
    name: row.name,
    group,
    category: row.category || null,
    city: row.city || null,
    lat: servesArea ? null : row.lat,
    lng: servesArea ? null : row.lng,
    serves_area: servesArea,
    open_now: open,
    distance_m: servesArea ? null : distance,
  };
}

const nearestFirst = (a, b) => a.distance - b.distance || (b.row.confidence ?? 0.5) - (a.row.confidence ?? 0.5);

/**
 * Compact search candidates for a set of geohash-5 cells matching `stems` and `groups`, with exclusions and
 * overrides applied (used by readsWorker to populate the L1 search cache). Returns `{ overflow: true, entries: [] }`
 * if the cells hold more than `READ_MOST` matches so dense views fall back to expanding-ring search.
 */
async function searchRowsInCells({ cells, stems = [], street = false, groups = null, ex: given = null }) {
  const map = catalog.mapHandle();
  if (!map || !cells || !cells.length) return { overflow: false, entries: [] };
  return catalog.withReader(map.handle, async () => {
    const { handle } = map;
    const ex = given || await exclusions.current();
    const { rows, more } = await catalog.listRowsInCellsAsync(handle, cells, { stems, street, groups, most: READ_MOST });
    if (more) return { overflow: true, entries: [] };
    const wanted = new Set(cells);
    const entries = corrected(handle, rows, ex, {
      terms: stems.map(searchWords.unpack),
      street,
      groups,
      inside: (row) => Boolean(row.geohash6) && wanted.has(row.geohash6.slice(0, 5)),
      touches: (cell5) => wanted.has(cell5),
    });
    if (entries.length > READ_MOST) return { overflow: true, entries: [] };
    return {
      overflow: false,
      entries: entries.map(({ row, group }) => ({
        pantopus_id: row.pantopus_id,
        name: row.name,
        category: row.category || null,
        city: row.city || null,
        lat: row.lat,
        lng: row.lng,
        is_home_like: row.is_home_like === 1 ? 1 : 0,
        hours_json: row.hours_json || null,
        confidence: row.confidence ?? 0.5,
        group,
      })),
    };
  });
}

/**
 * Format exact search response from cached geohash-5 candidate entries: filters to exact `view`, computes exact
 * `distance_m` from `center`, sorts nearest-first, and computes fresh `open_now` only for the returned page.
 * `extra`: matching rows from beside the catalog, each { row, group } (osmFallback.js), listed among the others.
 */
function finishSearchFromEntries(entries, { view, center, page = 1, pageSize = 20, now = new Date(), extra = [] }) {
  const size = Math.max(1, Math.min(Number(pageSize) || 20, MAX_PAGE_SIZE));
  const pageNo = Math.max(1, Number(page) || 1);
  const matched = [];
  const seen = new Set();
  const add = (row, group) => {
    if (seen.has(row.pantopus_id) || !inView(row.lat, row.lng, view)) return;
    seen.add(row.pantopus_id);
    matched.push({ row, group, distance: metres(center.lat, center.lng, row.lat, row.lng) });
  };
  for (const row of entries) add(row, row.group);
  for (const { row, group } of extra) add(row, group);
  matched.sort(nearestFirst);
  const total = matched.length;
  return {
    listings: matched.slice((pageNo - 1) * size, pageNo * size)
      .map(({ row, group, distance }) => listingOf(row, group, distance, openNowOf(row, now))),
    listings_total: total,
    listings_page: pageNo,
    listings_has_more: pageNo * size < total,
  };
}

/**
 * @param {{ q?: string, view, center: {lat, lng}, groups?: string[]|null, page?: number, pageSize?: number,
 *   now?: Date, ex?, extra?: Array<{ row, group }> }} params  `ex`: the exclusions, when the caller has them
 *   (readsWorker); `extra`: as finishSearchFromEntries has it
 * @returns {Promise<{ listings, listings_total, listings_page, listings_has_more }>}
 */
async function listingsForSearch(params) {
  const { view, page = 1, onPantopus = false, verified = false } = params;
  const pageNo = Math.max(1, Number(page) || 1);
  const map = catalog.mapHandle();
  // The chips (CONTRACT.md §3): a listing is never on Pantopus and never verified.
  if (!map || !view || onPantopus || verified) return { listings: [], listings_total: 0, listings_page: pageNo, listings_has_more: false };
  // The file stays open until the answer is ready: the reads below yield, and a new file swapped in meanwhile would
  // otherwise close this one between two of them.
  return catalog.withReader(map.handle, () => listingsFrom(map.handle, params));
}

async function listingsFrom(handle, { q = '', view, center, groups = null, page = 1, pageSize = 20, openNow = false,
  now = new Date(), ex: given = null, extra = [] }) {
  const size = Math.max(1, Math.min(Number(pageSize) || 20, MAX_PAGE_SIZE));
  const pageNo = Math.max(1, Number(page) || 1);
  const { terms, stems, street } = wordsOf(q);
  const ex = given || await exclusions.current();
  const want = pageNo * size;

  // Read the box whole when its cells are small enough, or when the word index can say which listings match; otherwise,
  // or when it holds more than can be read in time, the nearest part of it, growing from the centre until the page is
  // full. Yield between slices and cap total scanned rows so dense searches never block the event loop.
  let read = await catalog.listRowsAsync(handle, view, { stems, street, groups, most: READ_MOST, withHours: openNow,
    scanMost: ROUGH_MOST });
  const complete = !read.more;
  let radius = Infinity;
  if (!complete) {
    let best = null;
    let totalScanned = 0;
    const MAX_TOTAL_SCANNED = 30000;
    const filtered = stems.length > 0 || Boolean(groups && groups.length) || openNow;
    for (let half = 400; half < 200000; half *= 2) {
      const box = boxAround(center, half, view);
      if (!box) break;
      // Only bail out on roughCount or total scan budget once we already have a usable ring (best !== null), and never
      // let unfiltered cell density abort a selective filtered query on the innermost ring.
      const roughMost = filtered ? GROW_ROUGH_MOST : ROUGH_MOST;
      if (best && (totalScanned >= MAX_TOTAL_SCANNED || catalog.roughCount(handle, box, roughMost) > roughMost)) break;
      const next = await catalog.listRowsAsync(handle, box, { stems, street, groups, most: READ_MOST, withHours: openNow });
      totalScanned += next.rows.length;
      if (next.more) break; // denser than can be read in time: keep the last whole read
      best = { read: next, half };
      const inside = next.rows.filter((r) => metres(center.lat, center.lng, r.row.lat, r.row.lng) <= half);
      const covers = box.south <= view.south && box.north >= view.north && box.west <= view.west && box.east >= view.east;
      if (inside.length >= want || covers) break;
    }
    read = best ? best.read : { rows: [], more: true };
    radius = best ? best.half : 0;
  }
  const entries = [];
  const seen = new Set();
  for (const { row, group } of [...corrected(handle, read.rows, ex, {
    terms, street, groups, inside: (r) => inView(r.lat, r.lng, view), touches: touching(view),
  }), ...extra]) {
    const distance = metres(center.lat, center.lng, row.lat, row.lng);
    if (distance > radius || seen.has(row.pantopus_id)) continue;
    seen.add(row.pantopus_id);
    // Open now: evaluate every row only when filtering by openNow; otherwise evaluate just the returned page.
    if (openNow && openNowOf(row, now) !== true) continue;
    entries.push({ row, group, distance });
  }
  entries.sort(nearestFirst);
  // A partial read knows only what it found: a lower bound, with more to come.
  const total = entries.length;
  return {
    listings: entries.slice((pageNo - 1) * size, pageNo * size)
      .map(({ row, group, distance }) => listingOf(row, group, distance, openNow ? true : openNowOf(row, now))),
    listings_total: total,
    listings_page: pageNo,
    listings_has_more: complete ? pageNo * size < total : true,
  };
}

// ---------------------------------------------------------------- nearest a point

// About 40 miles is around here. Past it a handful of matches is enough, and the box goes on growing until it has them
// or holds everything: Hawaii and Guam are far from everywhere.
const NEAR_M = 64000;
const FAR_M = 20000000;
const FAR_WANT = 12;
// Rows one box around the point may hold when the word index can't answer for the typed words.
const NEAR_SCAN_MOST = 40000;
const NEAR_WANT = 40;
// Fewer close matches than this, and the words are read again: without "best" and "in", then as the words used here.
const FEW = 4;
const CLOSE_M = 16000;

/**
 * The listings nearest `center` that hold the typed words, however many there are around: the box grows until it holds
 * `want`, reading what is close by and asking the word index further out.
 * @param {{ q: string, center: {lat, lng}, groups?: string[]|null, openNow?: boolean, typing?: boolean, want?: number,
 *   loose?: boolean, now?: Date, ex? }} params  `typing`: the last word may be half typed. `loose`: when few match, read
 *   the words again as far as they can be understood
 * @returns {Promise<{ q: string, meant: string, listings: object[] }>}  `q`: the words as they were read. `meant`: as they
 *   may be meant, when that isn't sure. Each listing as the list has it, with `brand`, `street`, `state`, `confidence`,
 *   and `rank_m`: how far, for the order only (a home-like listing's is from its ZIP's middle, and its `distance_m` stays
 *   null). `respelled`: found by the closest word, not the typed one; `guess`: and that isn't sure
 */
async function listingsNear(params) {
  const map = catalog.mapHandle();
  if (!map || !params.center || !String(params.q || '').trim()) return { q: params.q || '', meant: params.q || '', listings: [] };
  return catalog.withReader(map.handle, () => nearFrom(map.handle, params));
}

async function nearFrom(handle, { q, center, groups = null, openNow = false, typing = false, want = NEAR_WANT, loose = false,
  now = new Date(), ex: given = null }) {
  const ex = given || await exclusions.current();
  const read = (text) => nearestMatching(handle, { q: text, center, groups, openNow, typing, want, now, ex });
  const few = (rows) => rows.filter((r) => r.rank_m <= CLOSE_M).length < FEW;
  let text = q;
  let meant = q;
  let listings = await read(q);
  if (!loose || !few(listings)) return { q, meant, listings };
  const add = (more, as, how = {}) => {
    const seen = new Set(listings.map((l) => l.id));
    const fresh = more.filter((l) => !seen.has(l.id));
    if (!fresh.length) return;
    meant = as;
    if (!how.guess) text = as;
    listings = [...listings, ...fresh.map((l) => ({ ...l, ...how }))];
  };
  const plain = searchWords.withoutFiller(q);
  if (plain) add(await read(plain), plain);
  // Words that name a business around here are spelled as somebody spells them.
  if (few(listings)) {
    const closest = closestWords(handle, plain || q, center, { typing, found: listings.length,
      nearby: listings.filter((l) => l.rank_m <= NEAR_M).length });
    if (closest) add(await read(closest.q), closest.q, { respelled: true, guess: !closest.sure });
  }
  return { q: text, meant, listings };
}

async function nearestMatching(handle, { q, center, groups, openNow, typing, want, now, ex }) {
  const { terms, stems, street } = wordsOf(q, { typing });
  if (!stems.length) return [];
  const found = new Map();
  // With Open now, only the open ones count towards enough: at night the nearest twenty may all be closed.
  const openNows = new Map();
  const counts = (row) => {
    if (!openNow) return true;
    if (!openNows.has(row.pantopus_id)) openNows.set(row.pantopus_id, openNowOf(row, now) === true);
    return openNows.get(row.pantopus_id);
  };
  // A typed address is looked for in names first ("24 Hour Fitness"), then in the streets of places people go to.
  for (const byStreet of street ? [false, true] : [false]) {
    let best = { rows: [], half: 0 };
    for (let half = 250; ; half = Math.min(half * 2, FAR_M)) {
      const read = await catalog.listRowsAsync(handle, boxAround(center, half), { stems, street: byStreet, groups,
        most: READ_MOST, withHours: openNow, scanMost: NEAR_SCAN_MOST });
      if (read.more) break;
      // The index takes a common word whole ("auto"), where reading them one by one found "Autohaus" as well.
      const has = new Set(read.byWords ? read.rows.map((r) => r.row.pantopus_id) : []);
      const closer = read.byWords ? best.rows.filter((r) => !has.has(r.row.pantopus_id)) : [];
      best = { rows: [...read.rows, ...closer], half };
      const enough = half < NEAR_M ? want : Math.min(want, FAR_WANT);
      let counted = 0;
      if (best.rows.some(({ row }) => metres(center.lat, center.lng, row.lat, row.lng) <= half && counts(row) && (counted += 1) >= enough)) break;
      if (half === FAR_M) break;
      // The index answers for a wide box as quickly as for a small one.
      if (read.byWords && half < 8000) half = 8000;
    }
    const box = boxAround(center, Math.max(best.half, 250));
    const entries = [];
    for (const { row, group } of corrected(handle, best.rows, ex, {
      terms, street: byStreet, groups, inside: (r) => inView(r.lat, r.lng, box), touches: touching(box),
    })) {
      const distance = metres(center.lat, center.lng, row.lat, row.lng);
      if (distance <= best.half) entries.push({ row, group, distance });
    }
    entries.sort(nearestFirst);
    let taken = 0;
    for (const { row, group, distance } of entries) {
      if (taken >= want * 2) break;
      const open = openNowOf(row, now);
      if (openNow && open !== true) continue;
      taken += 1;
      if (!found.has(row.pantopus_id)) found.set(row.pantopus_id, nearListingOf(row, group, distance, open));
    }
  }
  return [...found.values()];
}

/**
 * The country's listings that hold the typed words, for somebody nobody knows the place of: by name, with what was said
 * about them since.
 */
async function listingsAnywhere({ q, groups = null, openNow = false, want = NEAR_WANT, now = new Date(), ex: given = null }) {
  const { terms } = wordsOf(q);
  catalog.assertLoaded();
  if (!terms.length || !catalog.mapHandle()) return { q, meant: q, listings: [] };
  const ex = given || await exclusions.current();
  const found = new Map();
  const add = (row, group) => {
    if (!group || found.has(row.pantopus_id) || exclusions.hides(ex, row.pantopus_id)) return;
    if (groups && !groups.includes(group)) return;
    const open = Number.isFinite(row.lat) ? openNowOf(row, now) : null;
    if (openNow && open !== true) return;
    found.set(row.pantopus_id, { ...nearListingOf(row, group, null, open), distance_m: null });
  };
  for (const sub of ex.submissions?.values() || []) {
    const row = exclusions.applyOverrideToRow(submissionToRow(sub), ex.overrides?.get(sub.pantopus_id));
    if (searchWords.matches(row, terms)) add(row, sub.category_group || 'other');
  }
  for (const [id, ov] of ex.overrides || []) {
    if (!ov.name || !searchWords.matches({ name: ov.name }, terms)) continue;
    const renamed = catalog.rawById(id);
    if (renamed && listable(renamed)) add(exclusions.applyOverrideToRow(renamed.row, ov), renamed.group);
  }
  for (const place of await catalog.search({ q, limit: Math.min(50, want * 2), placeOnly: true })) {
    if (!place.on_map || place.open_status === 'closed') continue;
    const ov = ex.overrides?.get(place.pantopus_id);
    const asNow = exclusions.applyOverrideToPlace(place, ov);
    // One that was renamed isn't found by the name it had.
    if (ov && !searchWords.matches(asNow, terms)) continue;
    add({ ...asNow, is_home_like: asNow.home_like ? 1 : 0 }, businessGroups.groupOf([asNow.category, ...(asNow.categories || [])]));
  }
  return { q, meant: q, listings: [...found.values()].slice(0, want) };
}

/**
 * The headquarters of the well-known companies called what was typed (businessCatalog's `headquarters`), wherever they are, as
 * listings: their kind says so and their town has its state, which is what every app prints under the name.
 * @returns {Promise<{ listings: object[], isOwn: (name: string) => boolean }>}
 */
async function headquartersListings({ q, center = null, now = new Date(), ex: given = null }) {
  const { places, isOwn } = catalog.headquarters(q);
  if (!places.length) return { listings: [], isOwn };
  const ex = given || await exclusions.current();
  const listings = places
    .filter((place) => place.on_map && place.open_status !== 'closed' && !exclusions.hides(ex, place.pantopus_id))
    .map((place) => {
      const asNow = exclusions.applyOverrideToPlace(place, ex.overrides?.get(place.pantopus_id));
      const far = center && Number.isFinite(asNow.lat) ? metres(center.lat, center.lng, asNow.lat, asNow.lng) : null;
      const listing = nearListingOf({ ...asNow, is_home_like: asNow.home_like ? 1 : 0 },
        businessGroups.groupOf([asNow.category, ...(asNow.categories || [])]) || 'other', far, openNowOf(asNow, now));
      return {
        ...listing,
        headquarters: true,
        category: 'Headquarters',
        city: [asNow.city, asNow.state].filter(Boolean).join(', ') || null,
        // Without its point when its street is hidden, but "Serves Los Gatos" is not what a headquarters does.
        serves_area: false,
        // Far away, the town says more than the miles.
        distance_m: listing.distance_m != null && listing.distance_m <= catalog.AROUND_M ? listing.distance_m : null,
      };
    });
  return { listings, isOwn };
}

/** A listing as listingsNear has it. */
function nearListingOf(row, group, distance, open) {
  return {
    ...listingOf(row, group, distance, open),
    brand: row.brand || null,
    street: row.is_home_like === 1 ? null : row.street || null,
    state: row.state || null,
    confidence: row.confidence ?? 0.5,
    rank_m: distance,
  };
}

/**
 * listingsNear's answer with matching rows from beside the catalog (osmFallback.js) in their place by distance: with
 * `want` listings at hand, only those nearer than the last of them.
 * @param {object[]} listings
 * @param {Array<{ row, group }>} extra
 */
function withExtra(listings, extra, { center, want = NEAR_WANT, openNow = false, now = new Date() }) {
  if (!extra.length) return listings;
  const furthest = listings.length >= want ? Math.max(...listings.map((l) => l.rank_m)) : Infinity;
  const seen = new Set(listings.map((l) => l.id));
  const added = [];
  for (const { row, group } of extra) {
    const distance = metres(center.lat, center.lng, row.lat, row.lng);
    if (seen.has(row.pantopus_id) || distance > furthest) continue;
    seen.add(row.pantopus_id);
    const open = openNowOf(row, now);
    if (!openNow || open === true) added.push(nearListingOf(row, group, distance, open));
  }
  return added.length ? [...listings, ...added].sort((a, b) => a.rank_m - b.rank_m) : listings;
}

// ---------------------------------------------------------------- mistyped words

const MOST_WORDS = 10;
// The words in the names around a point, how often each is used: kept for a few places at a time.
const WORDS_ROWS_MOST = 40000;
const wordsAround = new Map(); // `${file}|${geohash-5 cell}` → Map(word → times)

function wordsNear(handle, center) {
  const key = `${handle.file}|${encodeGeohash(center.lat, center.lng, 5)}`;
  const known = wordsAround.get(key);
  if (known) return known;
  let cells = null;
  for (const half of [2000, 4000, 8000, CLOSE_M, 2 * CLOSE_M, NEAR_M]) {
    const next = catalog.cellsCovering(boxAround(center, half), half > CLOSE_M ? 4 : 5);
    if (cells && catalog.rowsInCells(handle, next, WORDS_ROWS_MOST) > WORDS_ROWS_MOST) break;
    cells = next;
  }
  const words = new Map(searchWords.KNOWN.map((word) => [word, 3]));
  for (const text of catalog.foldedNames(handle, cells, WORDS_ROWS_MOST)) {
    for (const word of String(text || '').split(' ')) {
      if (word.length >= 4 && !/\d/.test(word)) words.set(word, (words.get(word) || 0) + 1);
    }
  }
  wordsAround.set(key, words);
  if (wordsAround.size > 8) wordsAround.delete(wordsAround.keys().next().value);
  return words;
}

/** How often the words around a point name this kind of business, in any of its forms (plumber, plumbing). */
function timesOfKind(words, kind) {
  const forms = searchWords.termsOf(kind)[0] || [];
  let sum = 0;
  for (const [word, times] of words) {
    if (forms.some((form) => (form.endsWith(' ') ? `${word} ` === form : word.startsWith(form)))) sum += times;
  }
  return sum;
}

/**
 * The typed text with each word nobody uses around here changed to the closest one somebody does ("starbuks cofee" →
 * "starbucks coffee"), or null when there is none to change or nothing close. `found`: how many listings hold the words as
 * they were typed, wherever they are, and `nearby` of them around here.
 * @returns {{ q: string, sure: boolean }|null}  `sure`: hardly anybody is called what was typed, so this is what was meant
 */
function closestWords(handle, q, center, { typing = false, found = 0, nearby = found } = {}) {
  const typed = searchWords.readQuery(q).split(' ').filter(Boolean);
  // Each word is held against every word used around here: only a few of them.
  if (typed.length > MOST_WORDS || !typed.some((word) => word.length >= 4 && !/\d/.test(word))) return null;
  const words = wordsNear(handle, center);
  let changed = false;
  let sure = true;
  const out = typed.map((word, i) => {
    if (word.length < 4 || /\d/.test(word)) return word;
    const half = typing && i === typed.length - 1;
    // A short word with a letter too many ("gass station").
    const short = half ? null : searchWords.knownShort(word);
    if (short) { changed = true; return short; }
    const most = word.length >= 6 ? 2 : 1;
    let best = null;
    let own = 0;
    for (const [other, times] of words) {
      if (other.startsWith(word)) { own += times; continue; }
      const first = other[0] === word[0] ? 0 : 1;
      if (first && word.length < 6) continue;
      let off = searchWords.editDistance(word, other, most);
      // While it is being typed, the beginning of a longer word will do; of a kind of business, when it is a name as well.
      if (half && off && other.length > word.length) {
        const start = searchWords.editDistance(word, other.slice(0, word.length), most);
        if (start < off && (!found || searchWords.isKind(other))) off = start;
      }
      if (off > most) continue;
      const score = off + first * 0.5 - Math.min(times, 1000) / 2000;
      if (!best || score < best.score) best = { word: other, times, off, score };
    }
    if (!best) return word;
    // One sign that says "Resturant" doesn't make it the word everybody else writes another way, and one Todd Plummer in
    // the next city doesn't make "plummer" his name; a name many have ("Taylor") stays one.
    const kind = word.length >= 6 && best.off <= (word.length >= 9 ? 2 : 1) && searchWords.isKind(best.word);
    const times = kind ? timesOfKind(words, best.word) : best.times;
    if ((own || found) && times < Math.max(own, nearby, 1) * 10) return word;
    if (times < Math.max(own, found) * (kind ? 25 : 50)) sure = false;
    changed = true;
    return best.word;
  });
  return changed ? { q: out.join(' '), sure } : null;
}

module.exports = {
  listingsForSearch, listingsNear, listingsAnywhere, headquartersListings, withExtra, searchRowsInCells, finishSearchFromEntries, wordsOf, closestWords, boxAround,
  metres,
};
