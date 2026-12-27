// ============================================================
// REVIEW ROUTES
// Create and read reviews: of a person or business after a completed gig, and of a business after a paid invoice, a
// completed booking, a finished quote, a paid plan or a package (services/businessReviews.js)
// ============================================================

const express = require('express');
const router = express.Router();
const supabaseAdmin = require('../config/supabaseAdmin');
const verifyToken = require('../middleware/verifyToken');
const validate = require('../middleware/validate');
const Joi = require('joi');
const logger = require('../utils/logger');
const optionalAuth = require('../middleware/optionalAuth');
const businessReviews = require('../services/businessReviews');
const blockService = require('../services/blockService');
const { loadChatPeople, reviewerRow } = require('../services/chatPeople');
const { chosenUsernameOrNull } = require('../utils/personalUsername');
const { REVIEW_COLUMNS } = require('../utils/reviewColumns');
const { reviewsShownTo } = require('../services/profilePage');
const {
  hydrateListingCreatorIdentities,
  serializeTaskPerson,
} = require('../utils/listingCreatorIdentity');

// ============ VALIDATION ============

const createReviewSchema = Joi.object({
  gig_id: Joi.string().uuid(),
  invoice_id: Joi.string().uuid(),
  booking_id: Joi.string().uuid(),
  quote_id: Joi.string().uuid(),
  plan_request_id: Joi.string().uuid(),
  package_credit_id: Joi.string().uuid(),
  order_id: Joi.string().uuid(),
  // Who a task's review is about; a business's is whoever sent the invoice or quote, or holds the booking.
  reviewee_id: Joi.string().uuid().when('gig_id', { is: Joi.exist(), then: Joi.required() }),
  rating: Joi.number().integer().min(1).max(5).required(),
  comment: Joi.string().max(2000).allow('', null),
}).xor('gig_id', ...Object.keys(businessReviews.SOURCES));

const reportReviewSchema = Joi.object({
  reason: Joi.string().valid('spam', 'harassment', 'inappropriate', 'misinformation', 'safety', 'other').required(),
  details: Joi.string().trim().max(1000).allow('', null),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ============ ROUTES ============

/**
 * POST /api/reviews
 * Leave a review: with `gig_id`, for someone after a completed gig (below); with `invoice_id`, `booking_id`, `quote_id`,
 * `plan_request_id` or `package_credit_id`, for the business that was paid, visited or did the job
 * (services/businessReviews.js).
 * Rules for a gig:
 *   - The gig must be in 'completed' status
 *   - Reviewer must be gig owner OR accepted worker
 *   - Reviewer cannot review themselves
 *   - Only one review per gig per reviewer
 */
router.post('/', verifyToken, validate(createReviewSchema), async (req, res) => {
  try {
    const reviewerId = req.user.id;
    const { gig_id, reviewee_id, rating, comment } = req.body;

    const field = Object.keys(businessReviews.SOURCES).find((name) => req.body[name]);
    if (field) {
      const saved = await businessReviews.create({
        userId: reviewerId, field, sourceId: req.body[field], stars: rating, comment: comment?.trim() || null,
      });
      // Told after the answer: a review stands whether or not its notice went out.
      res.status(saved.status).json(saved.body);
      if (saved.review) {
        logger.info('Review created', { reviewId: saved.review.id, source: saved.review.source, reviewerId });
        businessReviews.notifyReceived({ review: saved.review, reviewerId });
      }
      return undefined;
    }

    // Can't review yourself
    if (reviewerId === reviewee_id) {
      return res.status(400).json({ error: 'You cannot review yourself' });
    }

    // Fetch the gig
    const { data: gig, error: gigErr } = await supabaseAdmin
      .from('Gig')
      .select('id, user_id, accepted_by, status')
      .eq('id', gig_id)
      .single();

    if (gigErr || !gig) {
      return res.status(404).json({ error: 'Gig not found' });
    }

    // Gig must be completed
    if (gig.status !== 'completed') {
      return res.status(400).json({ error: 'Reviews can only be left on completed gigs' });
    }

    // Reviewer must be owner or worker
    const isOwner = gig.user_id === reviewerId;
    const isWorker = gig.accepted_by === reviewerId;

    if (!isOwner && !isWorker) {
      return res.status(403).json({ error: 'Only the gig owner or worker can leave a review' });
    }

    // Reviewee must be the other party
    if (isOwner && reviewee_id !== gig.accepted_by) {
      return res.status(400).json({ error: 'As the gig owner you can only review the worker' });
    }
    if (isWorker && reviewee_id !== gig.user_id) {
      return res.status(400).json({ error: 'As the worker you can only review the gig owner' });
    }

    // Check for existing review
    const { data: existing } = await supabaseAdmin
      .from('Review')
      .select('id')
      .eq('gig_id', gig_id)
      .eq('reviewer_id', reviewerId)
      .single();

    if (existing) {
      return res.status(409).json({ error: 'You have already reviewed this gig' });
    }

    // Create the review
    const { data: review, error: insertErr } = await supabaseAdmin
      .from('Review')
      .insert({
        gig_id,
        reviewer_id: reviewerId,
        reviewee_id,
        rating,
        comment: comment || null,
      })
      .select()
      .single();

    if (insertErr) {
      logger.error('Review insert error', { error: insertErr.message });
      return res.status(500).json({ error: 'Failed to create review' });
    }

    // Tell the reviewee (non-blocking).
    businessReviews.notifyReceived({ review, gigId: gig_id, reviewerId });

    logger.info('Review created', { reviewId: review.id, gigId: gig_id, reviewerId });

    res.status(201).json({ review });
  } catch (err) {
    logger.error('Review creation error', { error: err.message });
    res.status(500).json({ error: 'Failed to create review' });
  }
});


/**
 * GET /api/reviews/eligible?business_id=
 * What the signed-in person can review at a business now, so its page can offer "Write a review".
 */
router.get('/eligible', verifyToken, async (req, res) => {
  try {
    const businessUserId = String(req.query.business_id || '');
    if (!UUID.test(businessUserId)) return res.status(400).json({ error: 'A business is required.', code: 'VALIDATION' });
    const answer = await businessReviews.eligible({ userId: req.user.id, businessUserId });
    res.set('Cache-Control', 'private, no-store');
    return res.status(answer.status).json(answer.body);
  } catch (err) {
    logger.error('Eligible reviews error', { error: err.message });
    return res.status(503).json({ error: "We couldn't do that right now. Please try again.", code: 'REVIEWS_UNAVAILABLE' });
  }
});


/**
 * POST /api/reviews/:reviewId/report
 * Report a review: it joins the Reports queue as a report of its writer.
 */
router.post('/:reviewId/report', verifyToken, validate(reportReviewSchema), async (req, res) => {
  try {
    const { reviewId } = req.params;
    if (!UUID.test(reviewId)) return res.status(404).json({ error: "This review isn't here any more.", code: 'REVIEW_NOT_FOUND' });
    const answer = await businessReviews.report({
      reviewId, reporterId: req.user.id, reason: req.body.reason, details: req.body.details || null,
    });
    return res.status(answer.status).json(answer.body);
  } catch (err) {
    logger.error('Review report error', { error: err.message });
    return res.status(503).json({ error: "We couldn't do that right now. Please try again.", code: 'REVIEWS_UNAVAILABLE' });
  }
});


/**
 * GET /api/reviews/user/:userId
 * Get all reviews received by a user (for their profile page) or a business. The average, counts and stars are over all
 * of them. A signed-in viewer doesn't see the reviews of people they blocked, or who blocked them.
 */
router.get('/user/:userId', optionalAuth, async (req, res) => {
  try {
    const { userId } = req.params;
    // An id that is no id is a bad request, not a failed read.
    if (!UUID.test(String(userId))) return res.status(400).json({ error: 'Invalid user id', code: 'VALIDATION' });
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
    const offset = (page - 1) * limit;

    // A person's Reviews go to the people they chose (their profile's "who sees what"). Anyone else gets an empty
    // list with no numbers, as for someone with no reviews.
    if (!(await reviewsShownTo(req.user?.id || null, userId))) {
      return res.json({
        reviews: [], total: 0, average_rating: 0, paid_customer_count: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
        has_more: false, counts: { worker: 0, poster: 0, unknown: 0 }, page, limit,
      });
    }

    const resolveReceivedAs = (review, targetUserId) => {
      if (!review) return 'unknown';
      const gig = review.gig;
      if (!gig) return 'unknown';
      if (String(gig.accepted_by || '') === String(targetUserId)) return 'worker';
      if (String(gig.user_id || '') === String(targetUserId)) return 'poster';
      return 'unknown';
    };

    const numbersRead = businessReviews.listNumbers(userId);
    const blockedRead = blockService.blockedUserIds(req.user?.id);
    // Awaited below; a failure there answers for it.
    blockedRead.catch(() => {});
    const { data: reviewRows, error, count } = await supabaseAdmin
      .from('Review')
      .select(`
        id,
        gig_id,
        source,
        reviewer_id,
        reviewee_id,
        rating,
        comment,
        owner_response,
        owner_responded_at,
        media_urls,
        paid_customer,
        created_at,
        reviewer:User!Review_reviewer_id_fkey(id, username, name, first_name, last_name, profile_picture_url),
        gig:Gig!Review_gig_id_fkey(id, user_id, accepted_by, title)
      `, { count: 'exact' })
      .eq('reviewee_id', userId)
      .order('created_at', { ascending: false })
      // Reviews written together share created_at; without a tiebreak a page can repeat one and skip others.
      .order('id', { ascending: false })
      .range(offset, offset + limit - 1);

    const [numbers, blocked] = await Promise.all([numbersRead, blockedRead]);
    const shown = (rows) => (rows || []).filter((r) => !blocked.has(r.reviewer_id));
    const reviews = shown(reviewRows);
    const totals = {
      total: count ?? numbers.review_count ?? reviews.length,
      average_rating: numbers.average_rating,
      paid_customer_count: numbers.paid_customer_count,
      distribution: numbers.distribution,
      has_more: offset + limit < (count ?? numbers.review_count ?? 0),
    };

    // PGRST103: a page past the last one, which is an empty page.
    if (error && error.code !== 'PGRST103') {
      logger.error('Review fetch error', { error: error.message, userId });

      // Fallback: simpler query without join
      const { data: fallbackRows, error: fallbackErr } = await supabaseAdmin
        .from('Review')
        .select(REVIEW_COLUMNS)
        .eq('reviewee_id', userId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, offset + limit - 1);

      if (fallbackErr) {
        return res.status(500).json({ error: 'Failed to fetch reviews' });
      }
      const fallbackReviews = shown(fallbackRows);

      // Hydrate reviewer info: a writer goes by their Local Profile, as on their posts and comments
      // (services/chatPeople.js).
      const reviewerIds = [...new Set(fallbackReviews.map(r => r.reviewer_id))];
      const [{ data: reviewers }, people] = await Promise.all([
        supabaseAdmin
          .from('User')
          .select('id, username, name, first_name, last_name, profile_picture_url')
          .in('id', reviewerIds),
        loadChatPeople(reviewerIds),
      ]);

      // Hydrate gig role context (worker vs poster)
      const gigIds = [...new Set(fallbackReviews.map(r => r.gig_id).filter(Boolean))];
      let gigMap = {};
      if (gigIds.length > 0) {
        const { data: gigs } = await supabaseAdmin
          .from('Gig')
          .select('id, user_id, accepted_by, title')
          .in('id', gigIds);
        (gigs || []).forEach(g => { gigMap[g.id] = g; });
      }

      const reviewerMap = {};
      (reviewers || []).forEach(u => { reviewerMap[u.id] = reviewerRow(u, people); });

      const enriched = fallbackReviews.map(r => ({
        ...r,
        gig: gigMap[r.gig_id] || null,
        reviewer: reviewerMap[r.reviewer_id] || null,
        reviewer_name: reviewerMap[r.reviewer_id]?.name ||
                       reviewerMap[r.reviewer_id]?.first_name ||
                       chosenUsernameOrNull(reviewerMap[r.reviewer_id]?.username) || 'Anonymous',
        reviewer_avatar: reviewerMap[r.reviewer_id]?.profile_picture_url || null,
        reviewer_username: chosenUsernameOrNull(reviewerMap[r.reviewer_id]?.username),
        received_as: resolveReceivedAs({ ...r, gig: gigMap[r.gig_id] || null }, userId),
      }));

      const roleCounts = enriched.reduce((acc, r) => {
        if (r.received_as === 'worker') acc.worker += 1;
        else if (r.received_as === 'poster') acc.poster += 1;
        else acc.unknown += 1;
        return acc;
      }, { worker: 0, poster: 0, unknown: 0 });

      return res.json({
        reviews: enriched,
        ...totals,
        counts: roleCounts,
        page,
        limit
      });
    }

    // Enrich with reviewer_name: a writer goes by their Local Profile, as on their posts and comments
    // (services/chatPeople.js).
    const people = await loadChatPeople(reviews.map(r => r.reviewer_id));
    const enriched = reviews.map(r => {
      const reviewer = reviewerRow(r.reviewer, people);
      return {
        ...r,
        reviewer,
        reviewer_name: reviewer?.name ||
                       reviewer?.first_name ||
                       chosenUsernameOrNull(reviewer?.username) || 'Anonymous',
        reviewer_avatar: reviewer?.profile_picture_url || null,
        reviewer_username: chosenUsernameOrNull(reviewer?.username),
        received_as: resolveReceivedAs(r, userId),
      };
    });

    const roleCounts = enriched.reduce((acc, r) => {
      if (r.received_as === 'worker') acc.worker += 1;
      else if (r.received_as === 'poster') acc.poster += 1;
      else acc.unknown += 1;
      return acc;
    }, { worker: 0, poster: 0, unknown: 0 });

    res.json({
      reviews: enriched,
      ...totals,
      counts: roleCounts,
      page,
      limit,
    });
  } catch (err) {
    // The viewer's blocks couldn't be read: nothing is listed, and the app is told it can ask again.
    if (err.code === 'BLOCK_CHECK_UNAVAILABLE') {
      return res.status(503).json({ error: "We couldn't load reviews right now. Please try again.", code: err.code });
    }
    logger.error('Reviews fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch reviews' });
  }
});


/**
 * GET /api/reviews/gig/:gigId
 * Get all reviews for a specific gig
 */
router.get('/gig/:gigId', optionalAuth, async (req, res) => {
  try {
    const { gigId } = req.params;

    const { data: rows, error } = await supabaseAdmin
      .from('Review')
      .select(REVIEW_COLUMNS)
      .eq('gig_id', gigId)
      .order('created_at', { ascending: false });

    if (error) {
      return res.status(500).json({ error: 'Failed to fetch reviews' });
    }
    // Each goes to the people its subject chose, as on their profile, and always to the two it is between.
    const viewerId = req.user?.id || null;
    const mayRead = await Promise.all((rows || []).map((r) => (
      viewerId && [r.reviewer_id, r.reviewee_id].includes(viewerId) ? true : reviewsShownTo(viewerId, r.reviewee_id)
    )));
    const reviews = (rows || []).filter((_, i) => mayRead[i]);

    // Hydrate reviewer info: a writer goes by their Local Profile, as on their posts and comments
    // (services/chatPeople.js).
    const reviewerIds = [...new Set(reviews.map(r => r.reviewer_id))];
    let reviewerMap = {};
    if (reviewerIds.length > 0) {
      const [{ data: reviewers }, people] = await Promise.all([
        supabaseAdmin
          .from('User')
          .select('id, username, name, first_name, profile_picture_url')
          .in('id', reviewerIds),
        loadChatPeople(reviewerIds),
      ]);
      (reviewers || []).forEach(u => { reviewerMap[u.id] = reviewerRow(u, people); });
    }

    const enriched = reviews.map(r => ({
      ...r,
      reviewer_name: reviewerMap[r.reviewer_id]?.name || chosenUsernameOrNull(reviewerMap[r.reviewer_id]?.username) || 'Anonymous',
      reviewer_avatar: reviewerMap[r.reviewer_id]?.profile_picture_url || null,
    }));

    res.json({ reviews: enriched });
  } catch (err) {
    logger.error('Gig reviews fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch reviews' });
  }
});


/**
 * GET /api/reviews/my-pending
 * Get gigs where the current user can leave a review but hasn't yet. With ?include=business, also what they can review at
 * businesses (services/businessReviews.js waiting). Apps that don't ask for those can't read a row without a gig.
 */
router.get('/my-pending', verifyToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const atBusinesses = req.query.include === 'business' ? await businessReviews.waiting(userId) : [];

    // Find completed gigs where user is owner or worker
    const { data: gigsAsOwner } = await supabaseAdmin
      .from('Gig')
      .select('id, title, accepted_by, status')
      .eq('user_id', userId)
      .eq('status', 'completed')
      .not('accepted_by', 'is', null);

    const { data: gigsAsWorker } = await supabaseAdmin
      .from('Gig')
      .select('id, title, user_id, status')
      .eq('accepted_by', userId)
      .eq('status', 'completed');

    // Check which ones already have reviews from this user
    const allGigIds = [
      ...(gigsAsOwner || []).map(g => g.id),
      ...(gigsAsWorker || []).map(g => g.id),
    ];

    if (allGigIds.length === 0) {
      return res.json({ pending: atBusinesses });
    }

    const { data: existingReviews } = await supabaseAdmin
      .from('Review')
      .select('gig_id')
      .eq('reviewer_id', userId)
      .in('gig_id', allGigIds);

    const reviewedGigIds = new Set((existingReviews || []).map(r => r.gig_id));

    const pending = [];

    for (const gig of (gigsAsOwner || [])) {
      if (!reviewedGigIds.has(gig.id)) {
        pending.push({
          gig_id: gig.id,
          gig_title: gig.title,
          reviewee_id: gig.accepted_by,
          role: 'owner',
        });
      }
    }

    for (const gig of (gigsAsWorker || [])) {
      if (!reviewedGigIds.has(gig.id)) {
        pending.push({
          gig_id: gig.id,
          gig_title: gig.title,
          reviewee_id: gig.user_id,
          role: 'worker',
        });
      }
    }

    // Hydrate reviewee names: the other person on the task, named by their Local Profile as the task names them
    const reviewees = [...new Set(pending.map(p => String(p.reviewee_id)))].map(id => ({ user_id: id }));
    await hydrateListingCreatorIdentities(reviewees);
    const revieweeById = new Map(reviewees.map(r => [r.user_id, serializeTaskPerson(r.creator)]));

    const enriched = pending.map(p => {
      const reviewee = revieweeById.get(String(p.reviewee_id));
      return {
        ...p,
        reviewee_name: reviewee?.displayName || 'Unknown',
        reviewee_avatar: reviewee?.avatarUrl || null,
      };
    });

    res.json({ pending: [...atBusinesses, ...enriched] });
  } catch (err) {
    logger.error('Pending reviews fetch error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch pending reviews' });
  }
});


module.exports = router;
