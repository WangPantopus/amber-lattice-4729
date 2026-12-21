'use strict';

// The listings the business map leaves out beyond the catalog's own rules (CONTRACT.md §4, §8):
//   - claimed: a Pantopus business holds the listing's id (attributes.catalog_ids.pantopus_id, after a claim); its own
//     marker stands for it.
//   - suppressed: an admin accepted a report of kind closed, not_a_business, duplicate or remove_my_listing.
// Both are read whole and kept a minute, so a claim or an accepted report shows everywhere within minutes, and each id
// is followed through the live catalog file's aliases (a folded id lives on as another), so they outlive the monthly
// rebuild.

const logger = require('../../utils/logger');
const catalog = require('../businessCatalog');

const TTL_MS = 60 * 1000;
const HIDING_KINDS = ['closed', 'not_a_business', 'duplicate', 'remove_my_listing'];
const PAGE = 1000;

// { version, at, release, claimed: Map(id → business_user_id), byBusiness: Map(business_user_id → id),
//   suppressed: Set(id), where: Map(id → { geohash6, group }) }
let state = null;
let loading = null;
let version = 0;

async function readAll(build) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < PAGE) return out;
  }
}

async function load() {
  // eslint-disable-next-line global-require
  const supabaseAdmin = require('../../config/supabaseAdmin');
  const [claims, reports] = await Promise.all([
    readAll(() => supabaseAdmin.from('BusinessProfile')
      .select('business_user_id, pantopus_id:attributes->catalog_ids->>pantopus_id')
      .not('attributes->catalog_ids->>pantopus_id', 'is', null)
      .not('attributes->claim', 'is', null)
      .order('business_user_id')),
    readAll(() => supabaseAdmin.from('BusinessListingReport')
      .select('pantopus_id')
      .eq('status', 'accepted')
      .in('kind', HIDING_KINDS)
      .order('pantopus_id')),
  ]);
  const rawIds = [...new Set([...claims.map((c) => c.pantopus_id), ...reports.map((r) => r.pantopus_id)].filter(Boolean))];
  const resolved = await catalog.resolveIds(rawIds);
  const idOf = (raw) => resolved.get(raw)?.id || raw;
  const claimed = new Map();
  for (const c of claims) if (c.pantopus_id && !claimed.has(idOf(c.pantopus_id))) claimed.set(idOf(c.pantopus_id), c.business_user_id);
  const byBusiness = new Map([...claimed].map(([id, business]) => [business, id]));
  const suppressed = new Set(reports.map((r) => idOf(r.pantopus_id)));
  const where = new Map();
  for (const value of resolved.values()) where.set(value.id, { geohash6: value.geohash6, group: value.group });
  version += 1;
  return { version, at: Date.now(), release: catalog.status().release, claimed, byBusiness, suppressed, where };
}

/** The current exclusions (read again after a minute, or when the catalog file changed). */
async function current() {
  const release = catalog.status().release;
  if (state && Date.now() - state.at < TTL_MS && state.release === release) return state;
  if (!loading) {
    loading = load()
      .then((next) => { state = next; return next; })
      .catch((err) => {
        logger.warn('business_map.exclusions_failed', { error: err.message });
        // Keep what was known; with nothing known yet, fail rather than show a listing a report took down.
        if (state) return state;
        throw err;
      })
      .finally(() => { loading = null; });
  }
  return loading;
}

/** Forget the cache (a claim or an accepted report just changed it). */
function invalidate() {
  state = null;
}

/** Is this live id hidden from the map's listings (claimed or suppressed)? */
const hides = (ex, id) => ex.claimed.has(id) || ex.suppressed.has(id);

module.exports = { current, invalidate, hides, HIDING_KINDS };
