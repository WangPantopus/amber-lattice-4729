'use strict';

// The business map's list and search (CONTRACT.md §7): catalog listings in a box, matching a name or a kind when one is
// typed, nearest first. Home-like listings come too, as `serves_area: true` with their city and no point or street
// (their stored point is their ZIP's middle, so a box finds them where they serve). Pantopus businesses stay in the
// search's own `results`.

const catalog = require('../businessCatalog');
const { fold } = require('../businessCatalog/format');
const exclusions = require('./exclusions');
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
  const stems = fold(q).split(' ').filter(Boolean).slice(0, 6).map(stemOf);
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
  const hoursOf = (row) => {
    if (!row.hours_json) return null;
    try { return JSON.parse(row.hours_json); } catch { return null; }
  };
  const entries = [];
  for (const { row, group } of read.rows) {
    if (exclusions.hides(ex, row.pantopus_id)) continue;
    const distance = metres(center.lat, center.lng, row.lat, row.lng);
    if (distance > radius) continue;
    // Open now: only listings known to be open (hours known and open at this moment).
    const open = row.hours_json ? openState(hoursOf(row), row.lat, row.lng, now).open_now : null;
    if (openNow && open !== true) continue;
    entries.push({ row, group, distance, open });
  }
  entries.sort((a, b) => a.distance - b.distance || (b.row.confidence ?? 0.5) - (a.row.confidence ?? 0.5));
  // A partial read knows only what it found: a lower bound, with more to come.
  const total = entries.length;
  const hasMore = complete ? pageNo * size < total : true;
  const pageRows = entries.slice((pageNo - 1) * size, pageNo * size);
  return {
    listings: pageRows.map(({ row, group, distance, open }) => {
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
    }),
    listings_total: total,
    listings_page: pageNo,
    listings_has_more: hasMore,
  };
}

module.exports = { listingsForSearch, stemOf };
