'use strict';

/**
 * Business search's own read, shared by GET /api/businesses/search (routes/businessDiscovery.js) and the public MCP
 * server (backend/mcp): the published businesses near a point, kept by what was typed and the filters asked for, in
 * the organic order. Nothing a business pays for changes that order.
 *
 * Who is found: find_businesses_nearby, or with words typed find_businesses_by_text (textSearch.js). Both read only
 * published business accounts, one row each, and measure a business that keeps its address private to the point it shows
 * (to the nearest 100 m), with no street address for it. Of a business with several places the row is the nearest one's.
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
const { haversineMeters } = require('../../utils/geo');
const { fold } = require('../businessCatalog/format');
const { businessesByText } = require('./textSearch');

// How much a business that sells what was searched for rises in the relevance order (Wave D), and one whose name it is.
const ITEM_MATCH_LIFT = 1.15;
const NAME_MATCH_LIFT = 1.3;
// In the relevance order the best new business is fourth at the latest.
const RESERVED_NEW_SLOT = 3;

/**
 * How far a map's box reaches from a point, in metres: to its farthest corner, and a hundredth more (the database measures
 * on an earth that is no perfect ball). Null for one so wide it has no end.
 */
function reachOf(box, lat, lon) {
  if (Math.max(box.east - lon, lon - box.west) >= 90) return null;
  const corners = [box.south, box.north].flatMap((y) => [[y, box.west], [y, box.east]]);
  return Math.ceil(1.01 * Math.max(...corners.map(([y, x]) => haversineMeters(lat, lon, y, x))));
}

/** A pop-up business is shown only inside its own dates. */
function insideActiveWindow(row, now) {
  if (row.business_type !== 'pop_up_temporary') return true;
  if (row.active_from && new Date(row.active_from) > now) return false;
  if (row.active_until && new Date(row.active_until) < now) return false;
  return true;
}

/** find_businesses_nearby's rows with the dates of the pop-ups among them, which it doesn't say. */
async function withPopUpDates(rows) {
  const ids = rows.filter((r) => r.business_type === 'pop_up_temporary').map((r) => r.business_user_id);
  if (!ids.length) return rows;
  const { data, error } = await supabaseAdmin.from('BusinessProfile')
    .select('business_user_id, active_from, active_until').in('business_user_id', ids);
  if (error) {
    logger.warn('business search: pop-up dates not read', { error: error.message });
    return rows;
  }
  const dates = new Map((data || []).map((d) => [d.business_user_id, d]));
  return rows.map((r) => ({ ...r, ...dates.get(r.business_user_id) }));
}

/** Does the business's own text (name, username, description, categories) carry every word typed? For when the database
 * can't be asked which ones do. */
function textMatches(row, q) {
  const rawHay = [
    row.name,
    row.username,
    row.description,
    ...(Array.isArray(row.categories) ? row.categories : []),
  ]
    .filter(Boolean)
    .join(' ');
  const lower = rawHay.toLowerCase();
  const rawWords = q.split(/\s+/).filter(Boolean);
  if (rawWords.every((word) => lower.includes(word))) return true;
  const foldedHay = fold(rawHay);
  const foldedQ = fold(q)
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/(\d)([a-z])/g, '$1 $2');
  const foldedWords = foldedQ.split(' ').filter(Boolean);
  if (foldedWords.length && foldedWords.every((w) => foldedHay.includes(w))) return true;
  const compactQ = foldedQ.replace(/\s+/g, '');
  return compactQ.length >= 3 && foldedHay.replace(/\s+/g, '').includes(compactQ);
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
 * sell, nearest first. Rows are find_businesses_nearby's; with words typed, find_businesses_by_text's beside them, whose
 * `matched_by` says what was found and whose shown point is null for a private address.
 *
 * @param {object} args
 * @param {number} args.lat            centre latitude
 * @param {number} args.lon            centre longitude
 * @param {number} args.radiusMeters   radius, in metres
 * @param {{ south: number, west: number, north: number, east: number }|null} [args.box]  the part of a map looked at:
 *   typed words are looked for in all of it, however far out it is, and nowhere else
 * @param {string|null} [args.viewerHomeId]  the asking person's home, for the counts the SQL personalises; null for a public read
 * @param {string[]|null} [args.categories]
 * @param {number|null} [args.ratingMin]
 * @param {string[]|null} [args.entityTypes]
 * @param {number} [args.candidateLimit=200]  how many of the nearest businesses are read
 * @param {string} [args.q]            what was typed, as given (items are matched by it when it is 2–80 characters)
 * @returns {Promise<{ rows: object[], matchedItems: Map<string, object[]>|null, further: () => Promise<object[]> }>} `matchedItems` is
 *   business id → its matching item cards (storefrontItems.card), or null when nothing was typed or the catalog could not
 *   be read. `further`: reads the businesses outside the radius (or the box) that hold the typed words.
 * @throws when the businesses cannot be read
 */
async function findCandidates({
  lat, lon, radiusMeters, box = null, viewerHomeId = null, categories = null, ratingMin = null, entityTypes = null,
  candidateLimit = 200, q = '',
}) {
  const typed = String(q || '').trim();
  const readNearby = async () => {
    const { data, error } = await supabaseAdmin.rpc(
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
    if (error) {
      logger.error('Error calling find_businesses_nearby', { error: error.message });
      throw new Error(error.message);
    }
    return withPopUpDates(data || []);
  };
  // The words are looked for in every business in the radius, not only in the nearest ones; those bring the counts that
  // are the viewer's own. Words that no business in the radius holds are read as somebody may have mistyped them only
  // when none holds them further away either.
  const readByText = async () => {
    const where = { q: typed, center: { lat, lng: lon }, limit: candidateLimit, categories, ratingMin, entityTypes };
    const reach = box ? reachOf(box, lat, lon) : radiusMeters;
    // One that keeps its address private shows no point, so its distance alone says whether it is in the box.
    const isInside = (r) => r.distance_meters !== null && (reach === null || r.distance_meters <= reach)
      && (!box || r.shown_lat === null
        || (r.shown_lat >= box.south && r.shown_lat <= box.north && r.shown_lng >= box.west && r.shown_lng <= box.east));
    const inside = (await businessesByText({ ...where, radiusMeters: reach, loose: false })).filter(isInside);
    // One found by another of its places is here, however far its main one is.
    const here = new Set(inside.map((r) => r.business_user_id));
    const outside = (all) => all.filter((r) => !isInside(r) && !here.has(r.business_user_id));
    if (inside.length) return { inside, further: async () => outside(await businessesByText(where)) };
    const anywhere = await businessesByText(where);
    return { inside: anywhere.filter(isInside), further: async () => outside(anywhere) };
  };
  const [nearby, byText] = await Promise.all([
    readNearby(),
    typed.length < 2 ? null : readByText().catch((err) => {
      logger.warn('business search: text read failed, using the nearest businesses', { error: err.message });
      return null;
    }),
  ]);

  let rows = nearby;
  if (byText) {
    const near = new Map(nearby.map((r) => [r.business_user_id, r]));
    rows = byText.inside.map((r) => {
      const nearest = near.get(r.business_user_id);
      if (!nearest || nearest.location_id === r.location_id) return { neighbor_count: 0, ...r, ...nearest };
      // By the words it is its main place, and another is nearer: that one, without the main one's point. On a map it is the place in view.
      return box ? { ...nearest, ...r } : { ...r, ...nearest, shown_lat: null, shown_lng: null };
    })
      .sort((a, b) => (a.distance_meters || 0) - (b.distance_meters || 0));
  }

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

  if (typed && !byText) {
    const words = typed.toLowerCase();
    rows = rows.filter((r) => matchedItems?.has(String(r.business_user_id)) || textMatches(r, words));
  }

  return { rows, matchedItems, further: byText?.further || (async () => []) };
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
  // A business with the searched name, or that sells what was searched for, is a better answer to it: a small lift in
  // the organic order, the same for every business (nothing paid moves a result).
  const liftOf = (r) => {
    if (r.matched_by === 'name') return NAME_MATCH_LIFT;
    return matchedItems?.has(String(r.business_user_id)) ? ITEM_MATCH_LIFT : 1;
  };
  const results = rows.map((r) => ({
    ...r,
    _compositeScore: computeCompositeScore(r) * liftOf(r),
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
