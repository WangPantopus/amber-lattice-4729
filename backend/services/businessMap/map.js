'use strict';

// The listings half of the business map's answer (CONTRACT.md §5): for a view and a zoom, either pins (each catalog
// listing in view, at most 400, the best first and spread over the view), count bubbles, or "zoom in" when this
// server's file can't count the view quickly. The server picks the mode; an app draws what it is given.

const catalog = require('../businessCatalog');
const { encodeGeohash } = require('../../utils/geohash');
const exclusions = require('./exclusions');
const { openState } = require('./hours');

const ATTRIBUTION = 'Listings: Overture Maps Foundation, AllThePlaces. Hours: © OpenStreetMap contributors';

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

/** How sure and how full a listing is: confidence, then hours, a website and a phone. */
function scoreOf(row) {
  return (Number(row.confidence) || 0.5)
    + (row.hours_json ? 0.2 : 0)
    + (row.website || row.website_domain ? 0.1 : 0)
    + (row.phone_e164 && row.phone_is_registry !== 1 ? 0.1 : 0);
}

/** A spread-out best-first pick: the best of each small cell in turn, so a cap never empties part of the view. */
function spread(entries, view, most) {
  const width = view.east - view.west;
  let precision = 6;
  // About 16 spread cells across the view.
  for (let p = 4; p <= 9; p += 1) {
    const cellWidth = 360 / 2 ** Math.ceil((5 * p) / 2);
    if (cellWidth <= width / 16) { precision = p; break; }
    precision = p;
  }
  const cells = new Map();
  for (const e of entries) {
    const key = encodeGeohash(e.row.lat, e.row.lng, precision);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(e);
  }
  const queues = [...cells.values()].map((list) => list.sort((a, b) => b.score - a.score));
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
        if (exclusions.hides(ex, entry.row.pantopus_id)) continue;
        // Open now is worked out for every row only when it filters; otherwise for the pins sent.
        const open = openNow ? openNowOf(entry.row) : null;
        if (openNow && open.open_now !== true) continue;
        kept.push({ ...entry, open, score: scoreOf(entry.row) });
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
  const subtractHidden = (list) => {
    // Take hidden listings off their cells' counts.
    for (const [id, at] of ex.where) {
      if (!exclusions.hides(ex, id) || !at.geohash6 || !at.group || (groups && !groups.includes(at.group))) continue;
      const cell = list.find((c) => at.geohash6.startsWith(c.cell));
      if (cell) cell.count -= 1;
    }
    return list.filter((c) => c.count > 0);
  };
  const countable = () => z >= COUNT_ZOOM
    && (rough !== Infinity ? rough : catalog.roughCount(handle, view, COUNT_ROUGH_MOST)) <= COUNT_ROUGH_MOST;
  if (openNow) {
    // Open now can't come from stored counts: worked out row by row, within the budget, yielding between slices.
    cells = countable() ? await catalog.countsByRowsAsync(handle, view, precision, {
      groups, most: COUNT_MOST, withHours: true,
      keep: (row) => !exclusions.hides(ex, row.pantopus_id) && openNowOf(row).open_now === true,
    }) : null;
  } else {
    // The file's stored counts; a file without them: row by row, within the budget.
    const counted = catalog.countsInView(handle, view, precision, { groups });
    cells = counted
      ? subtractHidden(counted)
      : (countable() ? await catalog.countsByRowsAsync(handle, view, precision, {
        groups, most: COUNT_MOST, keep: (row) => !exclusions.hides(ex, row.pantopus_id),
      }) : null);
  }
  if (!cells) return empty('zoom_in', release);
  cells.sort((a, b) => b.count - a.count);
  return {
    listings_mode: 'cells',
    listings: [],
    cells: cells.map((c) => ({ cell: c.cell, lat: round(c.lat), lng: round(c.lng), count: c.count })),
    listings_total: cells.reduce((sum, c) => sum + c.count, 0),
    listings_truncated: false,
    release,
    attribution: ATTRIBUTION,
  };
}

const round = (x) => Math.round(x * 1e5) / 1e5;

module.exports = { listingsForMap, ATTRIBUTION, PINS_ZOOM, MAX_PINS, zoomOf, bubblePrecision };
