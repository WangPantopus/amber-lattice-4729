/**
 * Offers V2 Routes — Scored & ranked offers for Gigs MVP
 *
 * Mounted at /api/v2 in app.js.
 * Path: GET /api/v2/gigs/:gigId/offers
 *
 * Old frontend keeps calling /api/gigs/:gigId/offers (unchanged).
 * New v2 frontend calls this endpoint for scored/ranked offers
 * with trust capsule data.
 */

const express = require('express');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const logger = require('../utils/logger');
const { scoreOffers } = require('../services/offerScoringService');
const { forPicking, lapseOffers, paidTaskCounts } = require('../services/gigPriceRules');
const { asListed } = require('../services/deals/spend/taskBooking');
const { hasPermission } = require('../utils/businessPermissions');
const { hydrateListingCreatorIdentities, serializeTaskPerson } = require('../utils/listingCreatorIdentity');

async function getGigOwnerAccess(ownerUserId, actorUserId, permission = 'gigs.manage') {
  if (String(ownerUserId) === String(actorUserId)) {
    return { allowed: true, viaBusiness: false, ownerUserId };
  }

  const { data: owner } = await supabaseAdmin
    .from('User')
    .select('id, account_type')
    .eq('id', ownerUserId)
    .maybeSingle();

  if (!owner || owner.account_type !== 'business') {
    return { allowed: false, viaBusiness: false, ownerUserId };
  }

  let allowed = await hasPermission(ownerUserId, actorUserId, permission);
  if (!allowed && permission === 'gigs.manage') {
    allowed = await hasPermission(ownerUserId, actorUserId, 'gigs.post');
  }

  return { allowed, viaBusiness: allowed, ownerUserId };
}

// =====================================================================
//  GET /api/v2/gigs/:gigId/offers
// =====================================================================

router.get('/gigs/:gigId/offers', verifyToken, async (req, res) => {
  try {
    const { gigId } = req.params;
    const userId = req.user.id;

    // 1. Fetch gig — only owner can view offers
    const { data: gig, error: gigErr } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, status, engagement_mode, requirements')
      .eq('id', gigId)
      .single();

    if (gigErr || !gig) {
      return res.status(404).json({ error: 'Gig not found' });
    }

    const ownerAccess = await getGigOwnerAccess(gig.user_id, userId, 'gigs.manage');
    if (!ownerAccess.allowed) {
      return res.status(403).json({ error: 'Only the gig owner can view offers' });
    }

    await lapseOffers({ gigId }).catch((err) => logger.warn('Offers not lapsed', { gigId, error: err.message }));

    // 2. Fetch bids/offers for this gig
    const { data: offers, error: offersErr } = await supabaseAdmin
      .from('GigBid')
      .select('id, gig_id, user_id, bid_amount, posted_price, message, proposed_time, status, created_at, expires_at')
      .eq('gig_id', gigId)
      .order('created_at', { ascending: false });

    if (offersErr) {
      logger.error('Failed to fetch offers', { gigId, error: offersErr.message });
      return res.status(500).json({ error: 'Failed to fetch offers' });
    }

    if (!offers || offers.length === 0) {
      const { requirements: _list, ...task } = gig;
      return res.json({ gig: task, offers: [] });
    }

    // 3. Fetch each bidder's track record (batch query), and name each by their Local Profile, as the task's bid
    // list does (GET /api/gigs/:gigId/bids)
    const userIds = [...new Set(offers.map((o) => o.user_id))];
    const bidders = userIds.map((id) => ({ user_id: id }));
    const [{ data: users, error: usersErr }, counts] = await Promise.all([
      supabaseAdmin
        .from('User')
        .select('id, verified, average_rating, review_count, no_show_count, reliability_score')
        .in('id', userIds),
      paidTaskCounts?.(userIds) ?? new Map(),
      hydrateListingCreatorIdentities(bidders),
    ]);

    if (usersErr) {
      logger.error('Failed to fetch offer users', { gigId, error: usersErr.message });
      return res.status(500).json({ error: 'Failed to fetch offer details' });
    }

    const userMap = {};
    (users || []).forEach((u) => {
      userMap[u.id] = u;
    });
    const identityById = new Map(bidders.map((b) => [String(b.user_id), serializeTaskPerson(b.creator)]));

    // 4. Enrich offers with user data for scoring
    const enrichedOffers = offers.map((offer) => {
      const user = userMap[offer.user_id] || {};
      // Score the same paid work the poster can see. Missing proof is not a first job.
      const completed = counts.get(offer.user_id) ?? null;
      const reviews = Number.isSafeInteger(user.review_count) && user.review_count >= 0 ? user.review_count : null;
      const stars = Number(user.average_rating);
      const record = {
        average_rating: reviews > 0 && stars >= 1 && stars <= 5 ? stars : null,
        review_count: reviews,
        gigs_completed: completed,
        reliability_score: completed > 0 && user.reliability_score != null ? Number(user.reliability_score) : null,
        no_show_count: user.no_show_count ?? 0,
      };
      return {
        ...offer,
        price: Number(offer.bid_amount ?? 0),
        amount: Number(offer.bid_amount ?? 0),
        availability: offer.proposed_time ?? null,
        notes: null,
        bidder: {
          ...(identityById.get(String(offer.user_id)) || { id: offer.user_id }),
          ...record,
          verified: user.verified === true,
        },
        ...record,
        // distance_miles left null for now (would need helper location)
        distance_miles: null,
        // avg_response_minutes not tracked yet — use default
        avg_response_minutes: null,
        // For trust capsule
        _user_verified: user.verified === true,
      };
    });

    // 5. Score and rank
    // The poster's own order (verified homes, then the posted price); the score decides only among equals.
    // An incomplete batch must not give one bidder an advantage. Keep manual selection available.
    const canRank = enrichedOffers.every((offer) => offer.gigs_completed !== null);
    const ranked = canRank ? scoreOffers(enrichedOffers, gig) : enrichedOffers;
    const scored = await forPicking(ranked, { counts });

    // 6. Build response — add trust_capsule to each offer
    const responseOffers = scored.map((o, index) => ({
      id: o.id,
      gig_id: o.gig_id,
      user_id: o.user_id,
      price: o.price,
      amount: o.amount,
      message: o.message,
      availability: o.availability,
      notes: o.notes,
      status: o.status === 'assigned' ? 'accepted' : o.status,
      created_at: o.created_at,
      bidder: o.bidder,
      match_score: canRank ? o.match_score : null,
      match_rank: canRank ? index + 1 : null,
      is_recommended: canRank && index === 0,
      expires_at: o.expires_at,
      posted_price: o.posted_price,
      is_suggested_price: o.is_suggested_price,
      bidder_verified_home: o.bidder_verified_home,
      bidder_is_new: o.gigs_completed === null ? null : o.bidder_is_new,
      trust_capsule: {
        verified: o._user_verified,
        average_rating: o.average_rating,
        rating: o.average_rating,
        review_count: o.review_count,
        reliability_score: o.reliability_score,
        paid_task_count: o.gigs_completed,
        gigs_completed: o.gigs_completed,
        distance_miles: o.distance_miles,
      },
    }));

    const { requirements, ...task } = gig;
    return res.json({ gig: task, offers: await asListed(responseOffers, { client: req.get('x-client-platform'), listed: Boolean(requirements?.length), badge: false }) });
  } catch (err) {
    logger.error('V2 offers error', { error: err.message, stack: err.stack });
    return res.status(500).json({ error: 'Failed to fetch offers' });
  }
});

module.exports = router;
