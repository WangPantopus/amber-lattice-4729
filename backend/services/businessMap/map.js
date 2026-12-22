'use strict';

// The listings half of the business map's answer (CONTRACT.md §5): for a view and a zoom, either pins (each catalog
// listing in view, at most 400, the best first and spread over the view), count bubbles, or "zoom in" when this
// server's file can't count the view quickly. The server picks the mode; an app draws what it is given.

const catalog = require('../businessCatalog');
const { encodeGeohash } = require('../../utils/geohash');
const exclusions = require('./exclusions');
const { submissionToRow } = require('./submissions');
const cache = require('./cache');
const { openState } = require('./hours');

const ATTRIBUTION = 'Listings: Overture Maps Foundation, AllThePlaces, © OpenStreetMap contributors';

// Set from the December 10 measurements (CONTRACT.md §5; New York, Washington and Oregon): pins from zoom 13 when the
// view's cells hold at most PIN_ROUGH_MOST rows (an index-only count, a few ms) and the view itself at most READ_MOST
// pinnable rows (read at about 3 µs a row); otherwise bubbles from the file's stored counts, at the finest cell close
// in. A file without counts works them out row by row up to COUNT_MOST rows, and past that says "zoom in".
const PINS_ZOOM = 13;
const MAX_PINS = 400;
const PIN_ROUGH_MOST = 60000;
const READ_MOST = 25000;
// As the catalog's own sliced reads: look at the clock every 250 rows, and yield once 12 ms have gone by.
const SLICE_MS = 12;
const SLICE_CHECK_EVERY = 250;
const COUNT_MOST = 30000;
// Bubbles worked out row by row (open now, or a file without counts) only from zoom 10 and for at most this many rows
// in the view's cells; past that the answer is at once "zoom in".
const COUNT_ZOOM = 10;
const COUNT_ROUGH_MOST = 60000;

/** Bubble cell precision below zoom 13 (geohash letters; about 1,250, 156, 39 and 4.9 km): wider views, coarser cells. */
function bubblePrecision(zoom) {
  if (zoom < 7) return 2;
  if (zoom < 10) return 3;
  if (zoom < 12) return 4;
  return 5;
}

// How far past its view's own zoom an app may ask: a screen or a zoom scale this far from 1,024 pixels.
const ZOOM_SLACK = 2.5;

/**
 * The zoom of a view: the app's own, but never closer in than the view's size allows (a wide view at a street's zoom
 * would read every listing in it); when the app sends none, the zoom at which the view fills about 1,024 pixels.
 */
function zoomOf(view, given) {
  const widest = Math.max(view.east - view.west, view.north - view.south);
  const own = Math.max(0, Math.min(22, Math.log2((360 * 1024) / (256 * widest))));
  const z = Number(given);
  return Number.isFinite(z) && z >= 0 && z <= 24 ? Math.min(z, own + ZOOM_SLACK) : own;
}

/** How sure and how full a listing is: confidence, then hours, a website and a phone; down-rank unverified streets. */
function scoreOf(row) {
  return (Number(row.confidence) || 0.5)
    + (row.hours_json ? 0.2 : 0)
    + (row.website || row.website_domain ? 0.1 : 0)
    + (row.phone_e164 && row.phone_is_registry !== 1 ? 0.1 : 0)
    - (row.address_status === 'unverified_street' ? 0.15 : 0);
}

/** A spread-out best-first pick: the best of each small cell in turn, so a cap never empties part of the view. */
function spread(entries, view, most, { alreadySorted = false, sortedByCell6 = false } = {}) {
  const width = view.east - view.west;
  let precision = 6;
  // About 16 spread cells across the view.
  for (let p = 4; p <= 9; p += 1) {
    const cellWidth = 360 / 2 ** Math.ceil((5 * p) / 2);
    if (cellWidth <= width / 16) { precision = p; break; }
    precision = p;
  }
  const cells = new Map();
  const bucketsSorted = alreadySorted || (sortedByCell6 && precision >= 6);
  for (const e of entries) {
    const g9 = e.row.geohash9;
    const g6 = e.row.geohash6;
    const key = g9 ? g9.slice(0, precision)
      : (precision <= 6 && g6 ? g6.slice(0, precision) : encodeGeohash(e.row.lat, e.row.lng, precision));
    let bucket = cells.get(key);
    if (!bucket) {
      bucket = [e];
      cells.set(key, bucket);
    } else if (!bucketsSorted || bucket.length < most) {
      bucket.push(e);
    }
  }
  const queues = [...cells.values()];
  // Every geohash bucket of precision >= 6 lies strictly inside one geohash-6 sub-cell, so pre-sorted cell6 lists
  // guarantee every bucket is already sorted descending by score without re-sorting on the hot path.
  if (!bucketsSorted) {
    for (const list of queues) list.sort((a, b) => b.score - a.score);
  }
  queues.sort((a, b) => b[0].score - a[0].score);
  const out = [];
  for (let round = 0; out.length < most; round += 1) {
    let took = false;
    for (const q of queues) {
      if (round < q.length) {
        out.push(q[round]);
        took = true;
        if (out.length >= most) break;
      }
    }
    if (!took) break;
  }
  return out;
}

const pinOf = ({ row, group, open }) => ({
  id: row.pantopus_id,
  name: row.name,
  group,
  category: row.category || null,
  lat: row.lat,
  lng: row.lng,
  open_now: open.open_now,
  brand: row.brand || null,
});

function hoursOf(row) {
  if (!row.hours_json) return null;
  try { return JSON.parse(row.hours_json); } catch { return null; }
}

function empty(mode, release) {
  return {
    listings_mode: mode, listings: [], cells: [], listings_total: 0, listings_truncated: false, release,
    attribution: ATTRIBUTION,
  };
}

function inView(lat, lng, view) {
  return Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= view.south && lat <= view.north && lng >= view.west && lng <= view.east;
}

/**
 * Look up non-hidden overrides whose destination falls inside `cells5`, or inside `view` when `cells5` is null (using
 * the per-snapshot spatial index), and return any pinnable rows not already in `seenIds`. Handles cross-geohash pin
 * moves and home_like → pin fixes.
 */
function injectOverridesForCells(handle, cells5, ex, { view = null, groups = null, seenIds = new Set(), cellPrefix = null } = {}) {
  const byCell5 = exclusions.indexOverrides(ex);
  if (!byCell5 || byCell5.size === 0) return [];
  const injected = [];
  for (const cell5 of cells5 || exclusions.indexedCellsIn(byCell5, view)) {
    const list = byCell5.get(cell5);
    if (!list) continue;
    for (const ov of list) {
      if (seenIds.has(ov.pantopus_id) || exclusions.hides(ex, ov.pantopus_id)) continue;
      if (ov.serves_area === true) continue;
      const found = catalog.rawByIdInHandle(handle, ov.pantopus_id);
      if (!found) continue;
      const { row: baseRow, group } = found;
      if (handle.schema >= 2 && (baseRow.has_place_listing !== 1 || baseRow.is_individual === 1)) continue;
      if (baseRow.open_status === 'closed' || !group) continue;
      if (groups && !groups.includes(group)) continue;
      // Never pin a home-like row unless the admin explicitly cleared serves_area to false.
      if (baseRow.is_home_like === 1 && ov.serves_area !== false) continue;
      const row = exclusions.applyOverrideToRow(baseRow, ov);
      if (!Number.isFinite(row.lat) || !Number.isFinite(row.lng)) continue;
      if (cellPrefix && !(row.geohash6 && row.geohash6.startsWith(cellPrefix))) continue;
      if (view && !inView(row.lat, row.lng, view)) continue;
      seenIds.add(row.pantopus_id);
      injected.push({ row, group });
    }
  }
  return injected;
}

/**
 * Look up approved non-hidden neighbor submissions whose effective pin falls inside `cells5`, or inside `view` when
 * `cells5` is null (using the per-snapshot spatial index), and apply any admin override on top.
 */
function injectSubmissionsForCells(cells5, ex, { view = null, groups = null, seenIds = new Set(), cellPrefix = null } = {}) {
  const byCell5 = exclusions.indexSubmissions(ex);
  if (!byCell5 || byCell5.size === 0) return [];
  const injected = [];
  for (const cell5 of cells5 || exclusions.indexedCellsIn(byCell5, view)) {
    const list = byCell5.get(cell5);
    if (!list) continue;
    for (const sub of list) {
      if (seenIds.has(sub.pantopus_id) || exclusions.hides(ex, sub.pantopus_id)) continue;
      const group = sub.category_group || 'other';
      if (groups && !groups.includes(group)) continue;
      const ov = ex.overrides?.get(sub.pantopus_id);
      if (ov?.serves_area === true) continue;
      const baseRow = submissionToRow(sub);
      const row = ov ? exclusions.applyOverrideToRow(baseRow, ov) : baseRow;
      if (!Number.isFinite(row.lat) || !Number.isFinite(row.lng)) continue;
      if (cellPrefix && !(row.geohash6 && row.geohash6.startsWith(cellPrefix))) continue;
      if (view && !inView(row.lat, row.lng, view)) continue;
      seenIds.add(row.pantopus_id);
      injected.push({ row, group });
    }
  }
  return injected;
}

/** Compact row representation stored in the L1 geohash-5 pin cache (matches spread() and pinOf() directly). */
function compactPinEntry(row, group) {
  return {
    row: {
      pantopus_id: row.pantopus_id,
      name: row.name,
      brand: row.brand || null,
      category: row.category || null,
      lat: row.lat,
      lng: row.lng,
      geohash6: row.geohash6 || null,
      geohash9: encodeGeohash(row.lat, row.lng, 9),
      hours_json: row.hours_json || null,
    },
    group,
    score: scoreOf(row),
  };
}

/**
 * Read every pinnable row in one geohash-5 cell with exclusions and overrides applied (used by readsWorker to fill
 * the L1 geohash-5 pin cache off the main thread). Returns `{ overflow: true, entries: [] }` if the cell exceeds
 * `READ_MOST` so dense downtown views fall back cleanly to exact-view / bubble handling.
 */
async function pinnableRowsInCell({ cell, groups = null, ex: given = null }) {
  const map = catalog.mapHandle();
  if (!map) return { overflow: false, entries: [] };
  return catalog.withReader(map.handle, async () => {
    const { handle } = map;
    const ex = given || await exclusions.current();
    const { rows, more } = await catalog.rowsInCellAsync(handle, cell, { groups, most: READ_MOST, withHours: false });
    if (more) return { overflow: true, entries: [] };
    const seenIds = new Set();
    const entries = [];
    for (const entry of rows) {
      const id = entry.row.pantopus_id;
      if (exclusions.hides(ex, id)) continue;
      const ov = ex.overrides?.get(id);
      if (ov) {
        if (ov.serves_area === true) continue;
        const applied = exclusions.applyOverrideToRow(entry.row, ov);
        // Moved into another geohash-5 cell: that cell's injection step picks it up.
        if (!applied.geohash6 || !applied.geohash6.startsWith(cell)) continue;
        seenIds.add(id);
        entries.push(compactPinEntry(applied, entry.group));
      } else {
        seenIds.add(id);
        entries.push(compactPinEntry(entry.row, entry.group));
      }
    }
    const injected = injectOverridesForCells(handle, [cell], ex, { view: null, groups, seenIds, cellPrefix: cell });
    for (const { row, group } of injected) {
      if (entries.length >= READ_MOST) return { overflow: true, entries: [] };
      entries.push(compactPinEntry(row, group));
    }
    const injectedSubs = injectSubmissionsForCells([cell], ex, { view: null, groups, seenIds, cellPrefix: cell });
    for (const { row, group } of injectedSubs) {
      if (entries.length >= READ_MOST) return { overflow: true, entries: [] };
      entries.push(compactPinEntry(row, group));
    }
    // Pre-sort once per geohash-6 sub-cell (at most 32 per geohash-5 cell) and track each sub-cell's exact
    // min/max bounding box so viewport assembly skips out-of-view sub-cells in O(32) without scanning their rows.
    const bySub = new Map();
    for (const e of entries) {
      const g6 = e.row.geohash6 || cell;
      let sub = bySub.get(g6);
      if (!sub) {
        sub = { minLat: e.row.lat, maxLat: e.row.lat, minLng: e.row.lng, maxLng: e.row.lng, entries: [] };
        bySub.set(g6, sub);
      } else {
        if (e.row.lat < sub.minLat) sub.minLat = e.row.lat;
        if (e.row.lat > sub.maxLat) sub.maxLat = e.row.lat;
        if (e.row.lng < sub.minLng) sub.minLng = e.row.lng;
        if (e.row.lng > sub.maxLng) sub.maxLng = e.row.lng;
      }
      sub.entries.push(e);
    }
    const subCells = [...bySub.values()];
    for (const sub of subCells) sub.entries.sort((a, b) => b.score - a.score);
    return { overflow: false, totalRows: entries.length, subCells };
  });
}

/**
 * Adjust pre-computed `cell_counts` bubbles for claimed/suppressed listings AND overrides that hide a pin
 * (`serves_area: true`), add a pin (`serves_area: false`), or move a pin across bubble cells.
 */
function adjustCells(rawCells, prefixes, precision, groups, ex) {
  const out = rawCells.map((c) => ({ ...c }));
  const byCell = new Map(out.map((c) => [c.cell, c]));
  const prefixCovers = (cellKey) => prefixes.some((p) => cellKey.startsWith(p) || p.startsWith(cellKey));

  const applyChange = (id, at) => {
    if (!at || !at.group || (groups && !groups.includes(at.group))) return;
    const origPinnable = at.pinnable !== false && Boolean(at.geohash6);
    if (exclusions.hides(ex, id)) {
      if (!origPinnable) return;
      const oldCell = byCell.get(at.geohash6.slice(0, precision));
      if (oldCell) oldCell.count -= 1;
      return;
    }
    const ov = ex.overrides?.get(id);
    if (!ov) return;
    const nowPinnable = ov.serves_area === true
      ? false
      : (ov.serves_area === false ? Boolean(ov.geohash6 || at.geohash6) : origPinnable);
    const oldKey = origPinnable ? at.geohash6.slice(0, precision) : null;
    const newG6 = ov.geohash6 || at.geohash6;
    const newKey = nowPinnable && newG6 ? newG6.slice(0, precision) : null;
    if (oldKey === newKey) return;
    if (oldKey && byCell.has(oldKey)) byCell.get(oldKey).count -= 1;
    if (newKey && prefixCovers(newKey)) {
      if (byCell.has(newKey)) {
        byCell.get(newKey).count += 1;
      } else if (Number.isFinite(ov.lat) && Number.isFinite(ov.lng)) {
        const added = { cell: newKey, lat: ov.lat, lng: ov.lng, count: 1 };
        byCell.set(newKey, added);
        out.push(added);
      }
    }
  };

  for (const [id, at] of ex.where || []) applyChange(id, at);
  // Count approved non-hidden neighbor submissions inside the requested bubble prefixes.
  if (ex.submissions && ex.submissions.size > 0) {
    for (const [id, sub] of ex.submissions) {
      if (exclusions.hides(ex, id)) continue;
      const group = sub.category_group || 'other';
      if (groups && !groups.includes(group)) continue;
      const ov = ex.overrides?.get(id);
      if (ov?.serves_area === true) continue;
      const g6 = ov?.geohash6 || sub.geohash6;
      if (!g6) continue;
      const cellKey = g6.slice(0, precision);
      if (!prefixCovers(cellKey)) continue;
      if (byCell.has(cellKey)) {
        byCell.get(cellKey).count += 1;
      } else {
        const lat = ov?.lat != null ? ov.lat : sub.lat;
        const lng = ov?.lng != null ? ov.lng : sub.lng;
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          const added = { cell: cellKey, lat, lng, count: 1 };
          byCell.set(cellKey, added);
          out.push(added);
        }
      }
    }
  }
  return out.filter((c) => c.count > 0);
}

/**
 * @param {{ view, zoom?, groups?: string[]|null, openNow?: boolean, onPantopus?: boolean, verified?: boolean,
 *   now?: Date, ex? }} params  `view` from catalog.viewOf; `ex` stands in for the exclusions (measurements)
 * @returns {Promise<object>} the fields §5 adds to the map's answer
 */
async function listingsForMap(params) {
  const map = catalog.mapHandle();
  if (!map) return empty('pins', null);
  // The file stays open until the answer is ready: the reads below yield, and a new file swapped in meanwhile would
  // otherwise close this one between two of them.
  return catalog.withReader(map.handle, () => listingsFrom(map, params));
}

async function listingsFrom(map, { view, zoom, groups = null, openNow = false, onPantopus = false, verified = false,
  now = new Date(), ex: given = null }) {
  const { handle, release } = map;
  // Listings are never on Pantopus and never verified.
  if (onPantopus || verified) return empty('pins', release);
  const z = zoomOf(view, zoom);
  const ex = given || await exclusions.current();
  const openNowOf = (row) => openState(hoursOf(row), row.lat, row.lng, now);

  const rough = z >= PINS_ZOOM ? catalog.roughCount(handle, view, PIN_ROUGH_MOST) : Infinity;
  if (z >= PINS_ZOOM && rough <= PIN_ROUGH_MOST) {
    const { rows, more } = await catalog.rowsInViewAsync(handle, view, { groups, most: READ_MOST, withHours: openNow });
    if (!more) {
      const kept = [];
      const seenIds = new Set();
      // Working out open now for every row read is the slow part of this answer (about 125 ms in one piece on a wide
      // view), so it gives way to other requests between slices, as the reads do.
      let sliceStart = performance.now();
      let seen = 0;
      for (const entry of rows) {
        seen += 1;
        if (openNow && seen % SLICE_CHECK_EVERY === 0 && performance.now() - sliceStart >= SLICE_MS) {
          await new Promise((resolve) => setImmediate(resolve));
          sliceStart = performance.now();
        }
        const id = entry.row.pantopus_id;
        if (exclusions.hides(ex, id)) continue;
        let row = entry.row;
        const ov = ex.overrides?.get(id);
        if (ov) {
          if (ov.serves_area === true) continue;
          row = exclusions.applyOverrideToRow(row, ov);
          if (!inView(row.lat, row.lng, view)) continue;
        }
        seenIds.add(id);
        // Open now is worked out for every row only when it filters; otherwise for the pins sent.
        const open = openNow ? openNowOf(row) : null;
        if (openNow && open.open_now !== true) continue;
        kept.push({ row, group: entry.group, open, score: scoreOf(row) });
      }
      // Inject overrides that moved into this view from another geohash cell (or flipped serves_area: false).
      if ((ex.overrides && ex.overrides.size > 0) || (ex.submissions && ex.submissions.size > 0)) {
        if (ex.overrides && ex.overrides.size > 0) {
          for (const { row, group } of injectOverridesForCells(handle, null, ex, { view, groups, seenIds })) {
            const open = openNow ? openNowOf(row) : null;
            if (openNow && open.open_now !== true) continue;
            kept.push({ row, group, open, score: scoreOf(row) });
          }
        }
        if (ex.submissions && ex.submissions.size > 0 && !openNow) {
          for (const { row, group } of injectSubmissionsForCells(null, ex, { view, groups, seenIds })) {
            kept.push({ row, group, open: { open_now: null }, score: scoreOf(row) });
          }
        }
      }
      const picked = kept.length > MAX_PINS ? spread(kept, view, MAX_PINS) : kept.sort((a, b) => b.score - a.score);
      for (const p of picked) if (!p.open) p.open = p.row.hours_json ? openNowOf(p.row) : { open_now: null };
      return {
        listings_mode: 'pins',
        listings: picked.map(pinOf),
        cells: [],
        listings_total: kept.length,
        listings_truncated: kept.length > MAX_PINS,
        release,
        attribution: ATTRIBUTION,
      };
    }
    // Too many to read in time at this zoom: bubbles, as for a wider view.
  }

  // Close in and too dense for pins: 4.9 km cells at zoom 13, 1.2 km from zoom 14.
  const precision = z >= PINS_ZOOM ? (z >= PINS_ZOOM + 1 ? 6 : 5) : bubblePrecision(z);
  let cells = null;
  const countable = () => z >= COUNT_ZOOM
    && (rough !== Infinity ? rough : catalog.roughCount(handle, view, COUNT_ROUGH_MOST)) <= COUNT_ROUGH_MOST;
  if (openNow) {
    // Open now can't come from stored counts: worked out row by row, within the budget, yielding between slices.
    cells = countable() ? await countByRowsWithOverrides(handle, view, precision, { groups, openNow: true, openNowOf, ex }) : null;
  } else {
    // The file's stored counts (L1-cached by covering prefixes); a file without them: row by row, within the budget.
    const plan = catalog.countsPlan(handle, view, precision);
    if (plan) {
      const key = cache.cellsKey(release, ex.version, precision, plan.prefixes, groups);
      let adjusted = cache.cells.get(key);
      if (adjusted === undefined) {
        adjusted = await cache.flights.cells.run(key, () => {
          const raw = catalog.countsInPrefixes(handle, plan.prefixes, plan.stored, precision, { groups });
          const computed = adjustCells(raw, plan.prefixes, precision, groups, ex);
          cache.cells.set(key, computed);
          return computed;
        }, { onCoalesced: () => cache.cells.noteCoalesced() });
      }
      cells = adjusted.filter((c) => inView(c.lat, c.lng, view));
    } else {
      cells = countable() ? await countByRowsWithOverrides(handle, view, precision, { groups, openNow: false, openNowOf, ex }) : null;
    }
  }
  if (!cells) return empty('zoom_in', release);
  return formatCellsAnswer(cells, release);
}

function formatCellsAnswer(cells, release) {
  const sorted = [...cells].sort((a, b) => b.count - a.count);
  return {
    listings_mode: 'cells',
    listings: [],
    cells: sorted.map((c) => ({ cell: c.cell, lat: round(c.lat), lng: round(c.lng), count: c.count })),
    listings_total: sorted.reduce((sum, c) => sum + c.count, 0),
    listings_truncated: false,
    release,
    attribution: ATTRIBUTION,
  };
}

function cellsAnswerFromAdjusted(adjusted, view, release) {
  return formatCellsAnswer(adjusted.filter((c) => inView(c.lat, c.lng, view)), release);
}

async function countByRowsWithOverrides(handle, view, precision, { groups, openNow, openNowOf, ex }) {
  const { rows, more } = await catalog.rowsInViewAsync(handle, view, { groups, most: COUNT_MOST, withHours: openNow });
  if (more) return null;
  const merged = new Map();
  const seenIds = new Set();
  const addRow = (row) => {
    const key = row.geohash6.slice(0, precision);
    const m = merged.get(key) || { cell: key, n: 0, latSum: 0, lngSum: 0 };
    m.n += 1;
    m.latSum += row.lat;
    m.lngSum += row.lng;
    merged.set(key, m);
  };
  let sliceStart = performance.now();
  for (let i = 0; i < rows.length; i += 1) {
    if (i > 0 && i % SLICE_CHECK_EVERY === 0 && performance.now() - sliceStart >= SLICE_MS) {
      await new Promise((resolve) => setImmediate(resolve));
      sliceStart = performance.now();
    }
    let { row } = rows[i];
    const id = row.pantopus_id;
    if (exclusions.hides(ex, id)) continue;
    const ov = ex.overrides?.get(id);
    if (ov) {
      if (ov.serves_area === true) continue;
      row = exclusions.applyOverrideToRow(row, ov);
      if (!inView(row.lat, row.lng, view)) continue;
    }
    seenIds.add(id);
    if (openNow && openNowOf(row).open_now !== true) continue;
    addRow(row);
  }
  if ((ex.overrides && ex.overrides.size > 0) || (ex.submissions && ex.submissions.size > 0)) {
    if (ex.overrides && ex.overrides.size > 0) {
      for (const { row } of injectOverridesForCells(handle, null, ex, { view, groups, seenIds })) {
        if (openNow && openNowOf(row).open_now !== true) continue;
        addRow(row);
      }
    }
    if (ex.submissions && ex.submissions.size > 0 && !openNow) {
      for (const { row } of injectSubmissionsForCells(null, ex, { view, groups, seenIds })) {
        addRow(row);
      }
    }
  }
  return [...merged.values()].map((m) => ({ cell: m.cell, lat: m.latSum / m.n, lng: m.lngSum / m.n, count: m.n }));
}

const round = (x) => Math.round(x * 1e5) / 1e5;

module.exports = {
  listingsForMap,
  pinnableRowsInCell,
  ATTRIBUTION,
  PINS_ZOOM,
  MAX_PINS,
  READ_MOST,
  zoomOf,
  bubblePrecision,
  scoreOf,
  spread,
  pinOf,
  hoursOf,
  adjustCells,
  cellsAnswerFromAdjusted,
};
