'use strict';
/**
 * Place — neighborhood density read helper (W0.4)
 *
 * Reads the per-geohash-6 verified-neighbor count written by the
 * `neighborhoodPreviewRefresh` job (NeighborhoodPreview table) and floors it
 * into a k-anonymous bucket enum. The raw count is NEVER returned — only the
 * bucket — so a single cell can't be used to single out the first few
 * residents on a block.
 *
 * Consumed by the Place preview (W0.2) and dashboard (W0.3) composers, which
 * map the bucket enum to the signed-out copy (§4.1 of the Place product doc)
 * and the DensityCard design:
 *   none    → "No activity shown yet"            (0 dots)
 *   forming → "Your block is starting to form"   (1 dot)
 *   few     → "A few verified homes nearby"       (2 dots)
 *   growing → "Growing activity near this area"   (3 dots)
 *
 * @module services/place/densityReader
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');

// Bucket enum — ordered none < forming < few < growing.
const DENSITY_BUCKET = Object.freeze({
  NONE: 'none',
  FORMING: 'forming',
  FEW: 'few',
  GROWING: 'growing',
});

// k-anon floor: a non-empty cell with fewer than K_ANON_MIN verified
// neighbors never reveals more than 'forming', so counts of 1..K_ANON_MIN-1
// are indistinguishable from one another.
//
// This helper originally used k=5, but `placeIntelligenceService` had its own
// inline copy of the same flooring at k=10 with a 'few' band ending at 24 —
// and THAT copy was the one serving the dashboard, while this tested one had
// no callers at all. Two implementations of one privacy primitive is itself a
// leak: the same cell reporting different buckets on two surfaces narrows the
// underlying count by comparison.
//
// Reconciled here, on the stricter of the two, so consolidating could not
// loosen anything that was already live.
//
// A THIRD copy lived in routes/public.js on the unauthenticated surface with
// the loosest thresholds of all ({growing:10, few:3, forming:1} — a public
// `forming` meant 1–2 verified users). It now calls this helper too, so the
// floor is genuinely universal rather than merely asserted here.
const K_ANON_MIN = 10;
// Upper edge of the 'few' band; above it the cell reads as 'growing'. Bands
// stay wide on purpose so no exact count can be inferred from the bucket.
const FEW_MAX = 24;

/**
 * Floor a raw verified-neighbor count into a k-anon bucket enum.
 *
 * Pure + synchronous so it can be unit-tested without a database. Always
 * returns one of the DENSITY_BUCKET strings — never a number — so callers
 * cannot accidentally surface the underlying count.
 *
 * @param {number} count  raw verified_users_count for the cell
 * @returns {'none'|'forming'|'few'|'growing'}
 */
function bucketForCount(count) {
  const n = Math.floor(Number(count));
  if (!Number.isFinite(n) || n <= 0) return DENSITY_BUCKET.NONE;
  if (n < K_ANON_MIN) return DENSITY_BUCKET.FORMING; // 1 .. 9
  if (n <= FEW_MAX) return DENSITY_BUCKET.FEW;        // 10 .. 24
  return DENSITY_BUCKET.GROWING;                       // 25+
}

/**
 * Read the density bucket for a geohash-6 cell.
 *
 * Returns the floored bucket only — never the underlying count. A missing
 * cell or a read error fails closed to 'none' so nothing leaks and composers
 * always get a valid bucket.
 *
 * @param {string} geohash  geohash-6 prefix
 * @returns {Promise<{ geohash: (string|null), bucket: string }>}
 */
async function getDensityBucket(geohash) {
  if (!geohash || typeof geohash !== 'string') {
    return { geohash: geohash || null, bucket: DENSITY_BUCKET.NONE };
  }

  try {
    const { data, error } = await supabaseAdmin
      .from('NeighborhoodPreview')
      .select('verified_users_count')
      .eq('geohash', geohash)
      .maybeSingle();

    if (error) {
      logger.warn('placeDensityReader: NeighborhoodPreview read error', {
        geohash,
        error: error.message,
      });
      return { geohash, bucket: DENSITY_BUCKET.NONE };
    }

    return { geohash, bucket: bucketForCount(data ? data.verified_users_count : 0) };
  } catch (err) {
    logger.error('placeDensityReader: getDensityBucket failed', {
      geohash,
      error: err.message,
    });
    return { geohash, bucket: DENSITY_BUCKET.NONE };
  }
}

/**
 * The RAW verified count for a cell — the one deliberate exception to
 * this file's never-a-number rule, and it lives HERE so both reads of
 * the privacy primitive stay in one audited file (the k-anon lesson:
 * two implementations of one primitive drift).
 *
 * CONTRACT: callers may surface this number ONLY to a VERIFIED (T4)
 * occupant of a home inside this same cell — the Block Founders rank
 * and unlock meters. It must never reach previews, public payloads,
 * lower tiers, or members of other cells; route-level gates enforce
 * that, and any new caller must uphold it.
 *
 * @param {string} geohash  geohash-6 prefix
 * @returns {Promise<number>} 0 on missing cell or error (fails closed)
 */
async function readRawCountForVerifiedInsider(geohash) {
  if (!geohash || typeof geohash !== 'string') return 0;
  try {
    const { data, error } = await supabaseAdmin
      .from('NeighborhoodPreview')
      .select('verified_users_count')
      .eq('geohash', geohash)
      .maybeSingle();
    if (error || !data) return 0;
    const n = Math.floor(Number(data.verified_users_count));
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

// Made-up names (services/penName/gate.js): how many verified homes could have written a post made at a point, as
// one of three words and never a number. A post reaches people some miles around, so the crowd is every cell that
// shares the point's geohash-5 (about 5 km square), not its one geohash-6 cell. Below MADE_UP_NAME_MIN a made-up
// name would hide nobody and isn't offered; below MADE_UP_NAME_COMFORTABLE the composer says so plainly. A read
// error answers 'too_few': the name fails closed.
const MADE_UP_NAME_MIN = 10;
const MADE_UP_NAME_COMFORTABLE = 50;

async function crowdForMadeUpName(latitude, longitude) {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return 'too_few';
  try {
    // eslint-disable-next-line global-require
    const prefix = require('../../utils/geohash').encodeGeohash(lat, lng, 5);
    const { data, error } = await supabaseAdmin
      .from('NeighborhoodPreview')
      .select('verified_users_count')
      .like('geohash', `${prefix}%`)
      .limit(64);
    if (error) throw error;
    const total = (data || []).reduce((sum, row) => sum + Math.max(0, Math.floor(Number(row.verified_users_count)) || 0), 0);
    if (total < MADE_UP_NAME_MIN) return 'too_few';
    return total < MADE_UP_NAME_COMFORTABLE ? 'few' : 'enough';
  } catch (err) {
    logger.warn('placeDensityReader: crowdForMadeUpName failed', { error: err.message });
    return 'too_few';
  }
}

// ── Local verified-home potential (Wave F, spec section 4.3; F-INV-3) ──────────────────────────────────────────────
//
// What a business sees of the verified homes around it, for the Insights card that previews Digital Mailbox reach.
// Never an exact count: below K_ANON_MIN a radius reads 'forming' with no number at all, and above it the sum is
// floored to a step (10 below 100, 25 below 500, 50 from 500) so one home verifying or moving can't be told apart
// by comparing two reads. A home-based business is never measured around its private address: its center is the
// middle of its geohash-5 cell (about 5 km square) and its 1-mile radius is left out.

const METERS_PER_MILE = 1609.344;
const EARTH_RADIUS_MILES = 3958.7613;
const POTENTIAL_RADII_MILES = Object.freeze([1, 3, 5]);
const HOME_BASED_MIN_RADIUS_MILES = 3;
const POTENTIAL_DEFAULT_RADIUS_MILES = 3;
// The largest radius a caller may ask for (bounds the cells read in one query).
const POTENTIAL_MAX_RADIUS_MILES = 10;
// Local category demand: the asks of the last 30 days within the business's service radius, at least this far.
const DEMAND_MIN_RADIUS_MILES = 5;
const DEMAND_MAX_RADIUS_MILES = 25;
const DEMAND_WINDOW_DAYS = 30;
// Below this many asks the count isn't shown, only that there are a few.
const DEMAND_SHOWN_MIN = 5;

function milesBetween(lat1, lng1, lat2, lng2) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * A verified-home sum as the business may see it. Pure: never answers the sum itself.
 *   < 10      → { tier: 'forming', count_floor: null, display: 'Growing nearby' }
 *   10..99    → floored to 10s   ("40+ verified homes")
 *   100..499  → floored to 25s   ("425+ verified homes")
 *   500+      → floored to 50s   ("1,250+ verified homes")
 * @param {number} count
 * @returns {{ tier: 'forming'|'ready', count_floor: number|null, display: string }}
 */
function bandVerifiedHomes(count) {
  const n = Math.floor(Number(count));
  if (!Number.isFinite(n) || n < K_ANON_MIN) return { tier: 'forming', count_floor: null, display: 'Growing nearby' };
  const step = n < 100 ? 10 : n < 500 ? 25 : 50;
  const floor = Math.floor(n / step) * step;
  return { tier: 'ready', count_floor: floor, display: `${floor.toLocaleString('en-US')}+ verified homes` };
}

/**
 * Local requests in the business's categories over the last 30 days, banded. Pure.
 *   0     → { tier: 'none', count: 0, display: 'No local requests yet' }
 *   1..4  → { tier: 'few', count: null, display: 'A few local requests' }
 *   5+    → { tier: 'active', count, display: '14 local requests in 30 days' }
 */
function bandCategoryDemand(count) {
  const n = Math.floor(Number(count));
  if (!Number.isFinite(n) || n <= 0) return { tier: 'none', count: 0, display: 'No local requests yet' };
  if (n < DEMAND_SHOWN_MIN) return { tier: 'few', count: null, display: 'A few local requests' };
  return { tier: 'active', count: n, display: `${n.toLocaleString('en-US')} local requests in ${DEMAND_WINDOW_DAYS} days` };
}

/** The middle of the geohash cell of this precision holding the point. */
function cellCenter(lat, lng, precision) {
  // eslint-disable-next-line global-require
  const { encodeGeohash, decodeGeohashBbox } = require('../../utils/geohash');
  const box = decodeGeohashBbox(encodeGeohash(lat, lng, precision));
  return { latitude: (box.minLat + box.maxLat) / 2, longitude: (box.minLng + box.maxLng) / 2 };
}

/**
 * The geohash-6 cells whose centers lie within `miles` of the point, each with its center's distance. Pure.
 * @returns {Array<{ geohash: string, miles: number }>}
 */
function cellsWithin(lat, lng, miles) {
  // eslint-disable-next-line global-require
  const { encodeGeohash, decodeGeohashBbox } = require('../../utils/geohash');
  const sample = decodeGeohashBbox(encodeGeohash(lat, lng, 6));
  const cellLat = sample.maxLat - sample.minLat;
  const cellLng = sample.maxLng - sample.minLng;
  const dLat = miles / 69.0;
  const dLng = miles / (69.0 * Math.max(0.05, Math.cos((lat * Math.PI) / 180)));
  const out = new Map();
  for (let y = lat - dLat - cellLat; y <= lat + dLat + cellLat; y += cellLat / 2) {
    for (let x = lng - dLng - cellLng; x <= lng + dLng + cellLng; x += cellLng / 2) {
      if (y < -90 || y > 90) continue;
      const hash = encodeGeohash(y, ((x + 540) % 360) - 180, 6);
      if (out.has(hash)) continue;
      const box = decodeGeohashBbox(hash);
      const d = milesBetween(lat, lng, (box.minLat + box.maxLat) / 2, (box.minLng + box.maxLng) / 2);
      if (d <= miles) out.set(hash, d);
    }
  }
  return [...out.entries()].map(([geohash, d]) => ({ geohash, miles: d }));
}

/**
 * Privacy-safe verified-home reach around a business location (Wave F → Wave E bridge).
 * - Never returns exact counts (bandVerifiedHomes).
 * - Below K_ANON_MIN (10): tier 'forming', count_floor null, display 'Growing nearby'.
 * - The center is the middle of the location's geohash-6 cell; for a home-based business radii under 3 mi are dropped
 *   and the center is the middle of its geohash-5 cell.
 * - One indexed read of NeighborhoodPreview for every radius (the cells of the largest one), summed per radius by
 *   cell-center distance.
 * - Local category demand (open asks in its categories, last 30 days, within max(service radius, 5) mi of the same
 *   center), banded by bandCategoryDemand, when categories are given.
 *
 * Fails closed: a read that fails answers null (no numbers at all), never a guess.
 *
 * @param {{ latitude: number, longitude: number, isHomeBased?: boolean, radiiMiles?: number[],
 *   categories?: string[]|null, serviceRadiusMiles?: number|null }} input
 * @returns {Promise<null | { is_home_based: boolean, default_radius_miles: number,
 *   radii: Array<{ radius_miles: number, tier: string, count_floor: number|null, display: string }>,
 *   category_demand_30d: { tier: string, count: number|null, display: string } | null }>}
 */
async function localPotentialForBusiness({ latitude, longitude, isHomeBased = false, radiiMiles = POTENTIAL_RADII_MILES,
  categories = null, serviceRadiusMiles = null } = {}) {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const homeBased = Boolean(isHomeBased);
  let radii = [...new Set((radiiMiles || []).map(Number).filter((r) => Number.isFinite(r) && r > 0 && r <= POTENTIAL_MAX_RADIUS_MILES))]
    .sort((a, b) => a - b);
  if (homeBased) radii = radii.filter((r) => r >= HOME_BASED_MIN_RADIUS_MILES);
  if (!radii.length) return null;
  // Never the exact pin: a storefront is measured from the middle of its geohash-6 cell (so nudging the pin can't
  // probe single cells), a home-based business from the middle of its geohash-5 cell.
  const center = cellCenter(lat, lng, homeBased ? 5 : 6);
  const defaultRadius = radii.includes(POTENTIAL_DEFAULT_RADIUS_MILES) ? POTENTIAL_DEFAULT_RADIUS_MILES : radii[0];
  try {
    const cells = cellsWithin(center.latitude, center.longitude, radii[radii.length - 1]);
    const wantDemand = Array.isArray(categories) && categories.some((c) => typeof c === 'string' && c.trim());
    const demandMiles = Math.min(DEMAND_MAX_RADIUS_MILES, Math.max(DEMAND_MIN_RADIUS_MILES, Number(serviceRadiusMiles) || 0));
    const [counts, demand] = await Promise.all([
      supabaseAdmin.rpc('neighborhood_preview_cell_counts', { p_cells: cells.map((c) => c.geohash) }),
      wantDemand ? supabaseAdmin.rpc('local_ask_demand_count', {
        p_latitude: center.latitude,
        p_longitude: center.longitude,
        p_radius_m: demandMiles * METERS_PER_MILE,
        p_categories: categories.filter((c) => typeof c === 'string' && c.trim()).slice(0, 20),
        p_since: new Date(Date.now() - DEMAND_WINDOW_DAYS * 86400000).toISOString(),
      }) : { data: null, error: null },
    ]);
    if (counts.error) throw new Error(counts.error.message);
    if (demand.error) throw new Error(demand.error.message);
    const distance = new Map(cells.map((c) => [c.geohash, c.miles]));
    const sums = radii.map(() => 0);
    for (const row of counts.data || []) {
      const d = distance.get(row.geohash);
      const n = Math.max(0, Math.floor(Number(row.verified_users_count)) || 0);
      if (d === undefined || !n) continue;
      radii.forEach((r, i) => { if (d <= r) sums[i] += n; });
    }
    return {
      is_home_based: homeBased,
      default_radius_miles: defaultRadius,
      radii: radii.map((r, i) => ({ radius_miles: r, ...bandVerifiedHomes(sums[i]) })),
      category_demand_30d: wantDemand ? bandCategoryDemand(demand.data) : null,
    };
  } catch (err) {
    logger.warn('placeDensityReader: localPotentialForBusiness failed', { error: err.message });
    return null;
  }
}

/**
 * The neighborhood unlock threshold (Wedge Phase 1): the verified-home
 * count at which Pulse / Marketplace / Tasks open for a cell. Defaults to
 * the top of the 'few' band so the door and the density bucket agree;
 * env-tunable for launch experiments without a deploy.
 */
function unlockThreshold() {
  const n = parseInt(process.env.NEIGHBORHOOD_UNLOCK_THRESHOLD, 10);
  return Number.isFinite(n) && n > 0 ? n : FEW_MAX;
}

module.exports = {
  unlockThreshold,
  getDensityBucket,
  readRawCountForVerifiedInsider,
  crowdForMadeUpName,
  bucketForCount,
  localPotentialForBusiness,
  bandVerifiedHomes,
  bandCategoryDemand,
  cellsWithin,
  DENSITY_BUCKET,
  K_ANON_MIN,
  FEW_MAX,
  POTENTIAL_RADII_MILES,
};
