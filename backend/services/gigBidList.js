/**
 * The bids of one task as its poster weighs them: who each person is by the profile neighbors see, how far they live in whole
 * miles, what they have done in this category, and the order to show them in. The task page's list and Compare bids
 * (services/deals/compare.js) read it here, so the two can't disagree.
 */
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { haversineMiles } = require('../utils/geo');
const parsePostGISPoint = require('../utils/parsePostGISPoint');
const { hydrateTaskPeople, serializeTaskPerson } = require('../utils/listingCreatorIdentity');
const { notEndedYet } = require('../utils/homeAccessPolicy');
const gigPriceRules = require('./gigPriceRules');
const scope = require('./deals/scope');
const badges = require('./deals/badge');

// What `load` reads of the task.
const GIG_FIELDS = 'id, user_id, status, payment_status, owner_confirmed_at, category, exact_location, approx_location, requirements, scope_version';

// The bidder is named by their Local Profile (hydrateTaskPeople, before this), with the track record the poster
// weighs bids by.
function serializeGigBidForViewer(bid) {
  if (!bid) return null;
  const { bidder, sent_by_rule: rule, by_hand_at: byHand, ...safe } = bid;
  const bidderIdentity = serializeTaskPerson(bidder, { counts: true });
  return {
    ...safe,
    // Sent by the helper's own instruction, inside what they confirmed (services/deals/accept.js).
    ...(rule && !byHand ? { by_pantopus: true } : {}),
    bidder: bidderIdentity ? {
      ...bidderIdentity,
      average_rating: bidder?.average_rating ?? null,
      review_count: bidder?.review_count ?? null,
      reliability_score: bidder?.reliability_score ?? null,
      no_show_count: bidder?.no_show_count ?? null,
      gigs_completed: bidder?.gigs_completed ?? null,
    } : null,
  };
}

/**
 * Throws when they can't be read. The caller has checked that this person may see them.
 * @param {{ whole?: boolean, client?: string }} opts  whole: with the stored scope and its version, for the server's own use. client: which app reads it (taskBooking.asListed)
 */
async function load(gig, { whole = false, client = '' } = {}) {
  // Offers whose time is up lapse before the poster sees the list.
  await gigPriceRules.lapseOffers({ gigId: gig.id }).catch((err) => logger.warn('Offers not lapsed', { gigId: gig.id, error: err.message }));

  const { data: bids, error: bidsError } = await supabaseAdmin
    .from('GigBid')
    .select(
      `
      id,
      gig_id,
      user_id,
      bid_amount,
      posted_price,
      message,
      proposed_time,
      status,
      created_at,
      updated_at,
      expires_at,
      counter_amount,
      counter_message,
      countered_at,
      counter_status,
      withdrawal_reason,
      withdrawn_at,
      starts_at,
      ends_at,
      scope,
      scope_version,
      counter_include,
      sent_by_rule,
      by_hand_at,
      bidder:user_id (
        id,
        username,
        name,
        first_name,
        middle_name,
        last_name,
        profile_picture_url,
        average_rating,
        review_count,
        reliability_score,
        no_show_count,
        gigs_completed
      )
    `
    )
    .eq('gig_id', gig.id)
    .order('created_at', { ascending: false });

  if (bidsError) {
    logger.error('Error fetching bids', { message: bidsError.message, details: bidsError.details, hint: bidsError.hint, errorCode: bidsError.code, gigId: gig.id });
    throw new Error('Failed to fetch bids');
  }

  await hydrateTaskPeople(bids, ['bidder']);
  // Normalize 'assigned' → 'accepted' for backwards compat
  const normalizedBids = (bids || []).map((b) => ({
    ...serializeGigBidForViewer(b),
    status: b.status === 'assigned' ? 'accepted' : b.status,
  }));

  // ─── Enrich bids with distance, category completions ───
  const bidderIds = [...new Set(normalizedBids.map((b) => b.user_id).filter(Boolean))];

  if (bidderIds.length > 0) {
    // Extract gig coordinates (prefer exact, fall back to approx)
    const gigPoint = parsePostGISPoint(gig.exact_location || gig.approx_location);
    const gigLat = gigPoint?.latitude ?? null;
    const gigLng = gigPoint?.longitude ?? null;

    // Run distance + category completion queries in parallel
    const hasGigCoords = gigLat != null && gigLng != null;
    const [homeRows, categoryRows] = await Promise.all([
      // Batch: fetch primary home coords for each bidder
      hasGigCoords
        ? supabaseAdmin
            .from('HomeOccupancy')
            .select('user_id, home:home_id(map_center_lat, map_center_lng, location)')
            .in('user_id', bidderIds)
            .eq('is_active', true).or(notEndedYet())
            .order('created_at', { ascending: true })
            .then(({ data }) => data || [])
        : Promise.resolve([]),
      // Batch: count category completions per bidder
      gig.category
        ? supabaseAdmin
            .rpc('count_category_completions', {
              p_bidder_ids: bidderIds,
              p_category: gig.category,
            })
            .then(({ data }) => data)
            .catch((err) => { logger.warn('count_category_completions RPC failed', { error: err?.message }); return null; })
        : Promise.resolve(null),
    ]);

    // Build distance map from home rows
    const distanceMap = {};
    if (hasGigCoords && homeRows.length > 0) {
      const seen = new Set();
      for (const row of homeRows) {
        if (seen.has(row.user_id)) continue;
        seen.add(row.user_id);

        const home = row.home;
        if (!home) continue;

        let homeLat = home.map_center_lat;
        let homeLng = home.map_center_lng;
        if ((homeLat == null || homeLng == null) && home.location) {
          const point = parsePostGISPoint(home.location);
          homeLat = point?.latitude;
          homeLng = point?.longitude;
        }

        if (homeLat != null && homeLng != null) {
          // Whole miles, never under one: finer steps over a few tasks would show a poster where the helper lives.
          distanceMap[row.user_id] = Math.max(1, Math.round(haversineMiles(gigLat, gigLng, homeLat, homeLng)));
        }
      }
    }

    // Build category completions map
    const categoryCompletionsMap = {};
    if (categoryRows) {
      for (const row of categoryRows) {
        categoryCompletionsMap[row.user_id] = row.cnt;
      }
    } else if (gig.category) {
      // Fallback: direct query if RPC doesn't exist yet
      const { data: fallbackRows } = await supabaseAdmin
        .from('Gig')
        .select('accepted_by')
        .in('accepted_by', bidderIds)
        .eq('category', gig.category)
        .eq('status', 'completed');

      if (fallbackRows) {
        for (const row of fallbackRows) {
          categoryCompletionsMap[row.accepted_by] = (categoryCompletionsMap[row.accepted_by] || 0) + 1;
        }
      }
    }

    // Merge enrichment into each bid
    for (const bid of normalizedBids) {
      bid.bidder_distance_miles = distanceMap[bid.user_id] ?? null;
      bid.bidder_category_completions = categoryCompletionsMap[bid.user_id] ?? 0;
      bid.bidder_avg_response_minutes = null; // Not tracked yet
    }
  }

  const offers = await gigPriceRules.forPicking(normalizedBids);
  if (whole) return offers;
  // What a bid includes, only on a task that asks (docs/product/deal-agent/02-pilot-contract.md, section 4): elsewhere the answer
  // is the one installed apps know.
  const kept = Array.isArray(gig?.requirements) ? await require('./deals/reserve').keptAmong(offers) : new Set();
  const shown = offers.map(({ starts_at: _from, ends_at: _to, scope: _scope, scope_version: _version, counter_include: _include, ...offer }, i) => (
    { ...offer, ...scope.bidScope(gig, offers[i]), ...badges.onBid(gig, offers[i], 'poster', { reserved: kept.has(offers[i].id) }) }));
  return require('./deals/spend/taskBooking').asListed(shown, { client, listed: Boolean(gig?.requirements?.length) });
}

module.exports = { GIG_FIELDS, load };
