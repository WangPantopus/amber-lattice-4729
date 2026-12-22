'use strict';

// The business map's list and search (CONTRACT.md §7): catalog listings in a box, matching a name or a kind when one is
// typed, nearest first. Home-like listings come too, as `serves_area: true` with their city and no point or street
// (their stored point is their ZIP's middle, so a box finds them where they serve). Pantopus businesses stay in the
// search's own `results`.

const catalog = require('../businessCatalog');
const { fold } = require('../businessCatalog/format');
const exclusions = require('./exclusions');
const { submissionToRow } = require('./submissions');
const { openState } = require('./hours');

const MAX_PAGE_SIZE = 50;
// A box is read whole when its cells hold at most ROUGH_MOST rows and it holds at most READ_MOST listings; past that,
// the nearest part of the box around the centre is read.
const ROUGH_MOST = 40000;
const READ_MOST = 20000;
// The box around the centre stops growing once its cells hold this many rows, whatever a filtered search finds in them.
const GROW_ROUGH_MOST = 300000;

/** A typed word as the start of a word in a listing's folded name, brand and kind ('plumber' finds 'Plumbing'). */
function stemOf(word) {
  if (word.length <= 4) return word;
  return word.slice(0, Math.min(7, Math.max(4, word.length - 3)));
}

function metres(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2
    + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.sqrt(a)));
}

/** A box of `halfM` metres either side of a point, inside `within`. */
function boxAround(center, halfM, within) {
  const dLat = halfM / 111320;
  const dLng = halfM / (111320 * Math.max(0.1, Math.cos((center.lat * Math.PI) / 180)));
  return catalog.viewOf({
    south: Math.max(within.south, center.lat - dLat),
    north: Math.min(within.north, center.lat + dLat),
    west: Math.max(within.west, center.lng - dLng),
    east: Math.min(within.east, center.lng + dLng),
  });
}

function matchesStems(row, stems) {
  if (!stems.length) return true;
  const hay = ` ${fold([row.name, row.brand, row.category].filter(Boolean).join(' '))} `;
  return stems.every((stem) => hay.includes(` ${stem}`));
}

function inView(lat, lng, view) {
  return Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= view.south && lat <= view.north && lng >= view.west && lng <= view.east;
}

function parseHours(row) {
  if (!row.hours_json) return null;
  try { return JSON.parse(row.hours_json); } catch { return null; }
}

/**
 * Compact search candidates for a set of geohash-5 cells matching `stems` and `groups`, with exclusions and
 * overrides applied (used by readsWorker to populate the L1 search cache). Returns `{ overflow: true, entries: [] }`
 * if the cells hold more than `READ_MOST` matches so dense views fall back to expanding-ring search.
 */
async function searchRowsInCells({ cells, stems = [], groups = null, ex: given = null }) {
  const map = catalog.mapHandle();
  if (!map || !cells || !cells.length) return { overflow: false, entries: [] };
  return catalog.withReader(map.handle, async () => {
    const { handle } = map;
    const ex = given || await exclusions.current();
    const { rows, more } = await catalog.listRowsInCellsAsync(handle, cells, { stems, groups, most: READ_MOST, withHours: false });
    if (more) return { overflow: true, entries: [] };
    const cellSet = new Set(cells);
    const seenIds = new Set();
    const entries = [];
    const compact = (row, group) => ({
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
    });
    for (const { row: rawRow, group } of rows) {
      const id = rawRow.pantopus_id;
      if (exclusions.hides(ex, id)) continue;
      let row = rawRow;
      const ov = ex.overrides?.get(id);
      if (ov) {
        row = exclusions.applyOverrideToRow(row, ov);
        if (!row.geohash6 || !cellSet.has(row.geohash6.slice(0, 5))) continue;
        if (ov.name && stems.length && !matchesStems(row, stems)) continue;
      }
      seenIds.add(id);
      entries.push(compact(row, group));
    }
    const byCell5 = exclusions.indexOverrides(ex);
    if (byCell5 && byCell5.size > 0) {
      for (const c5 of cells) {
        const list = byCell5.get(c5);
        if (!list) continue;
        for (const ov of list) {
          if (seenIds.has(ov.pantopus_id) || exclusions.hides(ex, ov.pantopus_id)) continue;
          const found = catalog.rawByIdInHandle(handle, ov.pantopus_id);
          if (!found) continue;
          const { row: baseRow, group } = found;
          if (handle.schema >= 2 && (baseRow.has_place_listing !== 1 || baseRow.is_individual === 1)) continue;
          if (baseRow.open_status === 'closed' || !group) continue;
          if (groups && !groups.includes(group)) continue;
          const row = exclusions.applyOverrideToRow(baseRow, ov);
          if (!row.geohash6 || !cellSet.has(row.geohash6.slice(0, 5))) continue;
          if (!matchesStems(row, stems)) continue;
          if (entries.length >= READ_MOST) return { overflow: true, entries: [] };
          seenIds.add(row.pantopus_id);
          entries.push(compact(row, group));
        }
      }
    }
    const subsByCell5 = exclusions.indexSubmissions(ex);
    if (subsByCell5 && subsByCell5.size > 0) {
      for (const c5 of cells) {
        const list = subsByCell5.get(c5);
        if (!list) continue;
        for (const sub of list) {
          if (seenIds.has(sub.pantopus_id) || exclusions.hides(ex, sub.pantopus_id)) continue;
          const group = sub.category_group || 'other';
          if (groups && !groups.includes(group)) continue;
          const ov = ex.overrides?.get(sub.pantopus_id);
          const baseRow = submissionToRow(sub);
          const row = ov ? exclusions.applyOverrideToRow(baseRow, ov) : baseRow;
          if (!row.geohash6 || !cellSet.has(row.geohash6.slice(0, 5))) continue;
          if (!matchesStems(row, stems)) continue;
          if (entries.length >= READ_MOST) return { overflow: true, entries: [] };
          seenIds.add(row.pantopus_id);
          entries.push(compact(row, group));
        }
      }
    }
    return { overflow: false, entries };
  });
}

function stemsOf(q) {
  const folded = fold(q)
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/(\d)([a-z])/g, '$1 $2');
  return folded.split(' ').filter(Boolean).slice(0, 6).map(stemOf);
}

/**
 * Format exact search response from cached geohash-5 candidate entries: filters to exact `view`, computes exact
 * `distance_m` from `center`, sorts nearest-first, and computes fresh `open_now` only for the returned page.
 */
function finishSearchFromEntries(entries, { view, center, page = 1, pageSize = 20, now = new Date() }) {
  const size = Math.max(1, Math.min(Number(pageSize) || 20, MAX_PAGE_SIZE));
  const pageNo = Math.max(1, Number(page) || 1);
  const matched = [];
  for (const row of entries) {
    if (!inView(row.lat, row.lng, view)) continue;
    matched.push({ row, distance: metres(center.lat, center.lng, row.lat, row.lng) });
  }
  matched.sort((a, b) => a.distance - b.distance || (b.row.confidence ?? 0.5) - (a.row.confidence ?? 0.5));
  const total = matched.length;
  const pageRows = matched.slice((pageNo - 1) * size, pageNo * size);
  return {
    listings: pageRows.map(({ row, distance }) => {
      const servesArea = row.is_home_like === 1;
      const open = row.hours_json ? openState(parseHours(row), row.lat, row.lng, now).open_now : null;
      return {
        id: row.pantopus_id,
        name: row.name,
        group: row.group,
        category: row.category || null,
        city: row.city || null,
        lat: servesArea ? null : row.lat,
        lng: servesArea ? null : row.lng,
        serves_area: servesArea,
        open_now: open,
        distance_m: servesArea ? null : distance,
      };
    }),
    listings_total: total,
    listings_page: pageNo,
    listings_has_more: pageNo * size < total,
  };
}

/**
 * @param {{ q?: string, view, center: {lat, lng}, groups?: string[]|null, page?: number, pageSize?: number,
 *   now?: Date, ex? }} params  `ex`: the exclusions, when the caller has them (readsWorker)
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
  now = new Date(), ex: given = null }) {
  const size = Math.max(1, Math.min(Number(pageSize) || 20, MAX_PAGE_SIZE));
  const pageNo = Math.max(1, Number(page) || 1);
  const stems = stemsOf(q);
  const ex = given || await exclusions.current();
  const want = pageNo * size;

  // Read the box whole when its cells are small enough (an index-only count first); otherwise, or when it holds more
  // than can be read in time, the nearest part of it, growing from the centre until the page is full. Yield between
  // slices and cap total scanned rows so dense searches never block the event loop.
  let read = catalog.roughCount(handle, view, ROUGH_MOST) <= ROUGH_MOST
    ? await catalog.listRowsAsync(handle, view, { stems, groups, most: READ_MOST, withHours: openNow })
    : { rows: [], more: true };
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
      const next = await catalog.listRowsAsync(handle, box, { stems, groups, most: READ_MOST, withHours: openNow });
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
  const hoursOf = parseHours;
  const entries = [];
  const seenIds = new Set();
  for (const { row: rawRow, group } of read.rows) {
    const id = rawRow.pantopus_id;
    if (exclusions.hides(ex, id)) continue;
    let row = rawRow;
    const ov = ex.overrides?.get(id);
    if (ov) {
      row = exclusions.applyOverrideToRow(row, ov);
      if (!inView(row.lat, row.lng, view)) continue;
      if (ov.name && stems.length && !matchesStems(row, stems)) continue;
    }
    seenIds.add(id);
    const distance = metres(center.lat, center.lng, row.lat, row.lng);
    if (distance > radius) continue;
    // Open now: evaluate every row only when filtering by openNow; otherwise evaluate just the returned page.
    const open = openNow
      ? (row.hours_json ? openState(hoursOf(row), row.lat, row.lng, now).open_now : null)
      : undefined;
    if (openNow && open !== true) continue;
    entries.push({ row, group, distance, open });
  }

  // Inject overrides that moved into this view from another geohash cell OR were renamed to match `q`.
  const byCell5 = exclusions.indexOverrides(ex);
  if (byCell5 && byCell5.size > 0) {
    const candidates = byCell5.size <= 64
      ? [...byCell5.values()].flat()
      : exclusions.indexedCellsIn(byCell5, view).flatMap((c5) => byCell5.get(c5));
    for (const ov of candidates) {
      if (seenIds.has(ov.pantopus_id) || exclusions.hides(ex, ov.pantopus_id)) continue;
      const found = catalog.rawByIdInHandle(handle, ov.pantopus_id);
      if (!found) continue;
      const { row: baseRow, group } = found;
      if (handle.schema >= 2 && (baseRow.has_place_listing !== 1 || baseRow.is_individual === 1)) continue;
      if (baseRow.open_status === 'closed' || !group) continue;
      if (groups && !groups.includes(group)) continue;
      const row = exclusions.applyOverrideToRow(baseRow, ov);
      if (!inView(row.lat, row.lng, view)) continue;
      if (!matchesStems(row, stems)) continue;
      seenIds.add(row.pantopus_id);
      const distance = metres(center.lat, center.lng, row.lat, row.lng);
      if (distance > radius) continue;
      const open = openNow
        ? (row.hours_json ? openState(hoursOf(row), row.lat, row.lng, now).open_now : null)
        : undefined;
      if (openNow && open !== true) continue;
      entries.push({ row, group, distance, open });
    }
  }

  // Inject approved non-hidden neighbor submissions in view matching `groups` and `stems`.
  const subsByCell5 = exclusions.indexSubmissions(ex);
  if (subsByCell5 && subsByCell5.size > 0 && !openNow) {
    const candidates = subsByCell5.size <= 64
      ? [...subsByCell5.values()].flat()
      : exclusions.indexedCellsIn(subsByCell5, view).flatMap((c5) => subsByCell5.get(c5));
    for (const sub of candidates) {
      if (seenIds.has(sub.pantopus_id) || exclusions.hides(ex, sub.pantopus_id)) continue;
      const group = sub.category_group || 'other';
      if (groups && !groups.includes(group)) continue;
      const ov = ex.overrides?.get(sub.pantopus_id);
      const baseRow = submissionToRow(sub);
      const row = ov ? exclusions.applyOverrideToRow(baseRow, ov) : baseRow;
      if (!inView(row.lat, row.lng, view)) continue;
      if (!matchesStems(row, stems)) continue;
      seenIds.add(row.pantopus_id);
      const distance = metres(center.lat, center.lng, row.lat, row.lng);
      if (distance > radius) continue;
      entries.push({ row, group, distance, open: null });
    }
  }

  entries.sort((a, b) => a.distance - b.distance || (b.row.confidence ?? 0.5) - (a.row.confidence ?? 0.5));
  // A partial read knows only what it found: a lower bound, with more to come.
  const total = entries.length;
  const hasMore = complete ? pageNo * size < total : true;
  const pageRows = entries.slice((pageNo - 1) * size, pageNo * size);
  return {
    listings: pageRows.map(({ row, group, distance, open }) => {
      const servesArea = row.is_home_like === 1;
      const openNowVal = open !== undefined
        ? open
        : (row.hours_json ? openState(hoursOf(row), row.lat, row.lng, now).open_now : null);
      return {
        id: row.pantopus_id,
        name: row.name,
        group,
        category: row.category || null,
        city: row.city || null,
        lat: servesArea ? null : row.lat,
        lng: servesArea ? null : row.lng,
        serves_area: servesArea,
        open_now: openNowVal,
        distance_m: servesArea ? null : distance,
      };
    }),
    listings_total: total,
    listings_page: pageNo,
    listings_has_more: hasMore,
  };
}

module.exports = { listingsForSearch, searchRowsInCells, finishSearchFromEntries, stemsOf, stemOf };
