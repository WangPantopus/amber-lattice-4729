// ============================================================
// TRANSACTION REVIEW ROUTES
// Create and read reviews tied to completed marketplace
// transactions (listing sales, trades, gigs).
// Writes to TransactionReview table (separate from gig Review).
// ============================================================

const express = require('express');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const optionalAuth = require('../middleware/optionalAuth');
const validate = require('../middleware/validate');
const Joi = require('joi');
const logger = require('../utils/logger');
const reputationService = require('../services/marketplace/reputationService');
const { loadChatPeople, reviewerRow } = require('../services/chatPeople');

// ============ VALIDATION ============

const createTransactionReviewSchema = Joi.object({
  reviewed_id: Joi.string().uuid().required(),
  context: Joi.string().valid('listing_sale', 'listing_trade', 'gig').required(),
  listing_id: Joi.string().uuid().allow(null),
  offer_id: Joi.string().uuid().allow(null),
  trade_id: Joi.string().uuid().allow(null),
  gig_id: Joi.string().uuid().allow(null),
  rating: Joi.number().integer().min(1).max(5).required(),
  comment: Joi.string().max(2000).allow('', null),
  communication_rating: Joi.number().integer().min(1).max(5).allow(null),
  accuracy_rating: Joi.number().integer().min(1).max(5).allow(null),
  punctuality_rating: Joi.number().integer().min(1).max(5).allow(null),
});

// ============ ROUTES ============

// Each context's transaction: the body field that names it, the row's two sides, and where the review keeps it.
// A gig's sides are its poster and the worker it was given to; a trade's are its proposer and the listing's owner.
const TRANSACTIONS = {
  listing_sale: {
    field: 'offer_id',
    notFound: 'Offer not found',
    read: (id) => supabaseAdmin.from('ListingOffer').select('id, listing_id, buyer_id, seller_id, status').eq('id', id).single(),
    sides: (offer) => [offer.buyer_id, offer.seller_id],
    keep: (offer) => ({ listing_id: offer.listing_id, offer_id: offer.id, gig_id: null }),
    reviewed: (query, offerId) => query.eq('offer_id', offerId),
  },
  listing_trade: {
    field: 'trade_id',
    notFound: 'Trade not found',
    read: (id) => supabaseAdmin.from('ListingTrade').select('id, target_listing_id, proposer_id, target_user_id, status, owner_swapped_at, proposer_swapped_at').eq('id', id).single(),
    sides: (trade) => [trade.proposer_id, trade.target_user_id],
    keep: (trade) => ({ listing_id: trade.target_listing_id, offer_id: null, gig_id: null, trade_id: trade.id }),
    // A server from before trade_id stored the review of a trade with its item alone.
    reviewed: (query, tradeId, trade) => (trade ? query.eq('context', 'listing_trade').is('trade_id', null).eq('listing_id', trade.target_listing_id) : query.eq('trade_id', tradeId)),
  },
  gig: {
    field: 'gig_id',
    notFound: 'Gig not found',
    read: (id) => supabaseAdmin.from('Gig').select('id, user_id, accepted_by, status').eq('id', id).single(),
    sides: (gig) => [gig.user_id, gig.accepted_by],
    keep: (gig) => ({ listing_id: null, offer_id: null, gig_id: gig.id }),
    reviewed: (query, gigId) => query.eq('gig_id', gigId),
  },
};

/**
 * POST /api/transaction-reviews
 * Create a transaction review for a completed marketplace transaction.
 * Rules:
 *   - The body names the transaction: offer_id (listing_sale), trade_id (listing_trade) or gig_id (gig)
 *   - The transaction is completed, the reviewer is one side of it and reviewed_id is the other side
 *   - One review per reviewer + transaction
 */
router.post('/', verifyToken, validate(createTransactionReviewSchema), async (req, res) => {
  try {
    const reviewerId = req.user.id;
    const {
      reviewed_id, context,
      rating, comment, communication_rating, accuracy_rating, punctuality_rating,
    } = req.body;

    // Cannot review yourself
    if (reviewerId === reviewed_id) {
      return res.status(400).json({ error: 'You cannot review yourself' });
    }

    const kind = TRANSACTIONS[context];
    const transactionId = req.body[kind.field];
    if (!transactionId) {
      return res.status(400).json({ error: `${kind.field} is required for ${context} reviews` });
    }

    // The transaction and the reviewer's earlier review of it, read together. A failed duplicate read falls
    // through to the insert, where the unique index still refuses a second review.
    const [{ data: transaction, error: transactionErr }, { data: existing }] = await Promise.all([
      kind.read(transactionId),
      kind.reviewed(supabaseAdmin.from('TransactionReview').select('id').eq('reviewer_id', reviewerId), transactionId).limit(1),
    ]);

    if (transactionErr || !transaction) {
      return res.status(404).json({ error: kind.notFound });
    }

    if (transaction.status !== 'completed') {
      return res.status(400).json({ error: 'Reviews can only be left on completed transactions' });
    }

    // The reviewer must be one side of the transaction, and the review is about the other side.
    const [firstSide, secondSide] = kind.sides(transaction).map((id) => (id ? String(id).toLowerCase() : null));
    const isFirst = firstSide === String(reviewerId).toLowerCase();
    const isSecond = secondSide === String(reviewerId).toLowerCase();

    if (!isFirst && !isSecond) {
      return res.status(403).json({ error: 'You are not a party to this transaction' });
    }

    if (String(reviewed_id).toLowerCase() !== (isFirst ? secondSide : firstSide)) {
      return res.status(400).json({ error: 'You can only review the other person in this transaction' });
    }

    if (context === 'listing_trade' && (!transaction.owner_swapped_at || !transaction.proposer_swapped_at)) {
      return res.status(409).json({ error: 'Both people must confirm the swap before leaving reviews.', code: 'NOT_CONFIRMED' });
    }

    const { data: older } = context === 'listing_trade' && !existing?.length
      ? await kind.reviewed(supabaseAdmin.from('TransactionReview').select('id').eq('reviewer_id', reviewerId).eq('reviewed_id', reviewed_id), transactionId, transaction).limit(1) : { data: [] };

    if (existing?.length > 0 || older?.length > 0) {
      return res.status(409).json({ error: 'You have already reviewed this transaction' });
    }

    // A sale's reviewer is its buyer or seller; the other contexts keep the column's default.
    const is_buyer = context === 'listing_sale' ? isFirst : true;

    // Insert the review
    const insertData = {
      reviewer_id: reviewerId,
      reviewed_id,
      context,
      ...kind.keep(transaction),
      rating,
      comment: comment || null,
      communication_rating: communication_rating || null,
      accuracy_rating: accuracy_rating || null,
      punctuality_rating: punctuality_rating || null,
      is_buyer,
    };

    const { data: review, error: insertErr } = await supabaseAdmin
      .from('TransactionReview')
      .insert(insertData)
      .select()
      .single();

    if (insertErr) {
      // Two submissions at once: the unique index keeps the first.
      if (insertErr.code === '23505') {
        return res.status(409).json({ error: 'You have already reviewed this transaction' });
      }
      if (context === 'listing_trade' && insertErr.code === '23514') {
        return res.status(409).json({ error: 'This trade is no longer available for review.', code: 'NOT_CONFIRMED' });
      }
      logger.error('TransactionReview insert error', { error: insertErr.message });
      return res.status(500).json({ error: 'Failed to create review' });
    }

    // Fire-and-forget: recompute reputation for the reviewed user
    reputationService.computeReputation(reviewed_id).catch(err => {
      logger.error('[transactionReviews] Reputation recompute failed', {
        reviewed_id,
        error: err.message,
      });
    });

    logger.info('TransactionReview created', {
      reviewId: review.id,
      reviewerId,
      reviewed_id,
      context,
      rating,
    });

    res.status(201).json({ review });
  } catch (err) {
    logger.error('TransactionReview creation error', { error: err.message });
    res.status(500).json({ error: 'Failed to create review' });
  }
});


/**
 * GET /api/transaction-reviews/user/:userId
 * Get transaction reviews for a user (public).
 * Returns reviews, average_rating, and total count.
 */
router.get('/user/:userId', optionalAuth, async (req, res) => {
  try {
    const { userId } = req.params;

    const { data: reviews, error } = await supabaseAdmin
      .from('TransactionReview')
      .select(`
        id,
        reviewer_id,
        reviewed_id,
        context,
        listing_id,
        offer_id,
        gig_id,
        rating,
        comment,
        communication_rating,
        accuracy_rating,
        punctuality_rating,
        is_buyer,
        created_at
      `)
      .eq('reviewed_id', userId)
      .order('created_at', { ascending: false })
      .limit(50);

    if (error) {
      logger.error('TransactionReview fetch error', { error: error.message, userId });
      return res.status(500).json({ error: 'Failed to fetch reviews' });
    }

    // Hydrate reviewer info: a writer goes by their Local Profile, as on their posts and comments
    // (services/chatPeople.js), so the card has their name and no first or last name.
    const reviewerIds = [...new Set((reviews || []).map(r => r.reviewer_id))];
    let reviewerMap = {};
    if (reviewerIds.length > 0) {
      const [{ data: reviewers }, people] = await Promise.all([
        supabaseAdmin
          .from('User')
          .select('id, first_name, last_name, username, profile_picture_url')
          .in('id', reviewerIds),
        loadChatPeople(reviewerIds),
      ]);
      (reviewers || []).forEach(u => { reviewerMap[u.id] = reviewerRow(u, people); });
    }

    const enriched = (reviews || []).map(r => ({
      ...r,
      reviewer: reviewerMap[r.reviewer_id] || null,
    }));

    const totalRating = enriched.reduce((sum, r) => sum + r.rating, 0);
    const average_rating = enriched.length > 0
      ? Math.round((totalRating / enriched.length) * 100) / 100
      : 0;

    res.json({
      reviews: enriched,
      average_rating,
      total: enriched.length,
    });
  } catch (err) {
    logger.error('TransactionReview fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch reviews' });
  }
});


module.exports = router;
