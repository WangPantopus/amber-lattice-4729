'use strict';

/**
 * Business search's own read, shared by GET /api/businesses/search (routes/businessDiscovery.js) and the public MCP
 * server (backend/mcp): the published businesses near a point, kept by what was typed and the filters asked for, in
 * the organic order. Nothing a business pays for changes that order.
 *
 * Who is found: find_businesses_nearby, which reads only published business accounts with an active primary
 * location, measures a business that keeps its address private to the point it shows (to the nearest 100 m) and
 * returns no street address for it.
 *
 * Two steps, so a caller can fit its own filters between them: findCandidates (who is near and matches what was
 * typed) and rankRows (score and order what is left). searchBusinesses is both, for a caller with no filters of its
 * own beyond the shared ones. Paging and the shape of a result stay with the caller.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const storefrontItems = require('../storefrontItems');
const { PANTOPUS_VERIFIED_STATUSES } = require('../../utils/businessConstants');
const { isNewBusiness, computeCompositeScore } = require('../../utils/discoveryScoring');

// How much a business that sells what was searched for rises in the relevance order (Wave D).
const ITEM_MATCH_LIFT = 1.15;
// In the relevance order the best new business is fourth at the latest.
const RESERVED_NEW_SLOT = 3;

/** A pop-up business is shown only inside its own dates. */
function insideActiveWindow(row, now) {
  if (row.business_type !== 'pop_up_temporary') return true;
  if (row.active_from && new Date(row.active_from) > now) return false;
  if (row.active_until && new Date(row.active_until) < now) return false;
  return true;
}

/** Does the business's own text (name, username, description, categories) carry every word typed? */
function textMatches(row, q) {
  const haystack = [
    row.name,
    row.username,
    row.description,
    ...(Array.isArray(row.categories) ? row.categories : []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return q.split(/\s+/).every((word) => haystack.includes(word));
}

/** Put the rows in the order asked for (the Trust Lens). Sorts in place. */
function sortRows(rows, sort) {
  switch (sort) {
    case 'distance':
      rows.sort((a, b) => (a.distance_meters || 0) - (b.distance_meters || 0));
      break;
    case 'rating':
      rows.sort((a, b) => {
        const ra = (parseFloat(b.average_rating) || 0) * Math.min((b.review_count || 0), 20) / 20;
        const rb = (parseFloat(a.average_rating) || 0) * Math.min((a.review_count || 0), 20) / 20;
        return ra - rb; // desc
      });
      break;
    case 'fastest_response':
      rows.sort((a, b) => {
        const aMin = a.avg_response_minutes;
        const bMin = b.avg_response_minutes;
        if (aMin == null && bMin == null) return 0;
        if (aMin == null) return 1; // nulls last
        if (bMin == null) return -1;
        return aMin - bMin;
      });
      break;
    case 'relevance':
    default:
      rows.sort((a, b) => b._compositeScore - a._compositeScore);
      break;
  }
  return rows;
}

/**
 * Step one: the published businesses near a point that what was typed finds, by their own text or by an item they
 * sell. Rows are find_businesses_nearby's, nearest first, untouched.
 *
 * @param {object} args
 * @param {number} args.lat            centre latitude
 * @param {number} args.lon            centre longitude
 * @param {number} args.radiusMeters   radius, in metres
 * @param {string|null} [args.viewerHomeId]  the asking person's home, for the counts the SQL personalises; null for a public read
 * @param {string[]|null} [args.categories]
 * @param {number|null} [args.ratingMin]
 * @param {string[]|null} [args.entityTypes]
 * @param {number} [args.candidateLimit=200]  how many of the nearest businesses are read
 * @param {string} [args.q]            what was typed, as given (items are matched by it when it is 2–80 characters)
 * @returns {Promise<{ rows: object[], matchedItems: Map<string, object[]>|null }>} `matchedItems` is business id →
 *   its matching item cards (storefrontItems.card), or null when nothing was typed or the catalog could not be read.
 * @throws when the businesses cannot be read
 */
async function findCandidates({
  lat, lon, radiusMeters, viewerHomeId = null, categories = null, ratingMin = null, entityTypes = null,
  candidateLimit = 200, q = '',
}) {
  const { data: candidates, error: searchErr } = await supabaseAdmin.rpc(
    'find_businesses_nearby',
    {
      p_center_lat: lat,
      p_center_lon: lon,
      p_radius_meters: radiusMeters,
      p_viewer_home_id: viewerHomeId,
      p_categories: categories,
      p_rating_min: ratingMin,
      p_limit: candidateLimit,
      p_entity_types: entityTypes,
    },
  );

  if (searchErr) {
    logger.error('Error calling find_businesses_nearby', { error: searchErr.message });
    throw new Error(searchErr.message);
  }

  let rows = candidates || [];

  // What these businesses sell that matches what was typed (Wave D): a business is found by its items too. Unread,
  // the search is by name, username, description and categories only.
  const itemText = storefrontItems.searchText(q);
  let matchedItems = null;
  if (itemText && rows.length > 0) {
    try {
      matchedItems = await storefrontItems.matchedItemsFor(rows.map((r) => r.business_user_id), itemText);
    } catch (itemErr) {
      logger.warn('business search: item match failed (non-critical)', { error: itemErr.message });
    }
  }

  const words = (q || '').toString().trim().toLowerCase();
  if (words) {
    rows = rows.filter((r) => matchedItems?.has(String(r.business_user_id)) || textMatches(r, words));
  }

  return { rows, matchedItems };
}

/**
 * Step two: score the rows that are left and put them in order. Each row gains `_compositeScore` and `_isNew`.
 *
 * @param {object[]} rows
 * @param {object} [options]
 * @param {Map<string, object[]>|null} [options.matchedItems]  from findCandidates
 * @param {string} [options.sort='relevance']  relevance | distance | rating | fastest_response
 * @param {boolean} [options.newOnly]  only new businesses were asked for, so none is moved up
 * @returns {object[]} a new array, in order
 */
function rankRows(rows, { matchedItems = null, sort = 'relevance', newOnly = false } = {}) {
  // A business that sells what was searched for is a better answer to it: a small lift in the organic order, the
  // same for every business (nothing paid moves a result).
  const results = rows.map((r) => ({
    ...r,
    _compositeScore: computeCompositeScore(r) * (matchedItems?.has(String(r.business_user_id)) ? ITEM_MATCH_LIFT : 1),
    _isNew: isNewBusiness(r.completed_gigs, r.profile_created_at),
  }));

  sortRows(results, sort);

  // Reserved new-business slot: the best new business is fourth at the latest. Every other one, new or not, keeps
  // its place.
  if (sort === 'relevance' && !newOnly) {
    const at = results.findIndex((r) => r._isNew);
    if (at > RESERVED_NEW_SLOT) {
      const [bestNew] = results.splice(at, 1);
      results.splice(RESERVED_NEW_SLOT, 0, bestNew);
    }
  }

  return results;
}

/**
 * Both steps with the filters every caller shares, for a caller with none of its own to fit between them.
 * Takes findCandidates' arguments and rankRows' options, plus:
 *
 * @param {boolean} [args.openNow]
 * @param {boolean} [args.verifiedOnly]  only businesses Pantopus verified
 * @param {Array<(row: object) => boolean>} [args.keep]  the caller's own filters; a row stays when every one says yes
 * @returns {Promise<{ rows: object[], matchedItems: Map<string, object[]>|null }>}
 * @throws when the businesses cannot be read
 */
async function searchBusinesses({ sort = 'relevance', newOnly = false, openNow = false, verifiedOnly = false, keep = [], ...where }) {
  const { rows, matchedItems } = await findCandidates(where);
  const now = new Date();
  const kept = rows.filter((r) => (!openNow || r.is_open_now === true)
    && (!verifiedOnly || PANTOPUS_VERIFIED_STATUSES.has(r.verification_status))
    && keep.every((fn) => fn(r))
    && insideActiveWindow(r, now));
  return { rows: rankRows(kept, { matchedItems, sort, newOnly }), matchedItems };
}

module.exports = { ITEM_MATCH_LIFT, findCandidates, rankRows, searchBusinesses, insideActiveWindow };
