'use strict';

/**
 * Reviews of a business by the people it served (Wave C): after a paid invoice, pay-link or counter payment, a completed
 * booking, a plan they paid for once it's over, a package they bought, or a quote (whose deposit and final bill are reviewed only as the quote): once it's done, or when the business
 * kept the deposit and the job is long overdue. A task's review is routes/reviews.js's own and unchanged.
 *
 *  - The database decides who may review what (reviewable_jobs) and is the one writer (create_business_review): one
 *    review a job, one a person and business in 30 days, within 60 days; never the business's own team, someone who
 *    blocked it or whose review of it a moderator removed, or after a full refund or a dispute. "Paid customer" comes
 *    from the captured payment there; nothing a client sends reaches it.
 *  - No reader ever gets the invoice, booking or quote behind a review (utils/reviewColumns.js), so nobody can tie one to
 *    a bill.
 *  - A business's rating is its account's average_rating and review_count, kept by the database as reviews come and
 *    go (update_user_rating): every page that shows a rating shows that one.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { money } = require('./businessMoney/shared');

// The sources a review can be posted for besides a task: the body's field → the source's name.
const SOURCES = { invoice_id: 'invoice', booking_id: 'booking', quote_id: 'quote', plan_request_id: 'plan', package_credit_id: 'package', order_id: 'order' };
const FIELD_OF = Object.fromEntries(Object.entries(SOURCES).map(([field, source]) => [source, field]));

const REFUSALS = {
  REVIEW_NOT_FOUND: [404, "We couldn't find that visit or payment."],
  OWN_BUSINESS: [403, "You can't review your own business."],
  REVIEW_NOT_ALLOWED: [403, "You can't review this business."],
  ALREADY_REVIEWED: [409, "You've already reviewed this."],
  REVIEWED_RECENTLY: [409, "You've reviewed this business in the last 30 days."],
  NOT_PAID: [409, "You can review this once it's paid."],
  NOT_COMPLETED: [409, "You can review this once it's done."],
  REFUNDED: [409, "This was refunded, so it can't be reviewed."],
  DISPUTED: [409, "This payment is disputed, so it can't be reviewed."],
  REVIEW_CLOSED: [409, 'Reviews close 60 days after a visit or payment.'],
};
const UNAVAILABLE = { status: 503, body: { error: "We couldn't do that right now. Please try again.", code: 'REVIEWS_UNAVAILABLE' } };

const rating = (row) => (row?.average_rating === null || row?.average_rating === undefined ? null : Number(row.average_rating));

/**
 * Saves a review for an invoice, a booking or a quote. Answers { status, body, review, businessUserId }: `review` is set
 * only when this call saved it (a retry of the same review answers 200 with the saved one).
 */
async function create({ userId, field, sourceId, stars, comment }) {
  const { data, error } = await supabaseAdmin.rpc('create_business_review', {
    p_user_id: userId, p_source: SOURCES[field], p_source_id: sourceId, p_rating: stars, p_comment: comment,
  });
  if (error || !data) {
    logger.error('businessReviews.create_failed', { userId, field, error: error?.message });
    return UNAVAILABLE;
  }
  if (data.error) {
    const [status, message] = REFUSALS[data.error] || [];
    if (!status) return UNAVAILABLE;
    return { status, body: { error: message, code: data.error, ...(data.review ? { review: data.review } : {}) } };
  }
  const business = { id: data.business?.id, average_rating: rating(data.business), review_count: data.business?.review_count || 0 };
  if (!data.created) return { status: 200, body: { review: data.review, business, already_saved: true } };
  // The quote's card stops asking, in every chat that has it open.
  if (field === 'quote_id') require('./quotes/quoteCards').wakeCard(sourceId);
  return { status: 201, body: { review: data.review, business }, review: data.review, businessUserId: data.review.reviewee_id };
}

/** "Dec 3", in the person's own time zone when we know it. */
function day(at, timeZone) {
  try {
    return new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: timeZone || 'America/Los_Angeles' });
  } catch (_) {
    return new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Los_Angeles' });
  }
}

async function timeZoneOf(userId) {
  const { data } = await supabaseAdmin.from('UserNotificationPreferences').select('daily_briefing_timezone').eq('user_id', userId).maybeSingle();
  return data?.daily_briefing_timezone || null;
}

/**
 * What they're reviewing: "You paid $320.00 on Dec 3" (an overdue quote: its deposit), "Your visit on Dec 3" or "Your
 * visit on Dec 3, you paid $320.00" (before it, after it or both); a quote that's done, "Finished Dec 3, you paid $320.00".
 */
function detailText(job, timeZone) {
  const on = day(job.happened_at, timeZone);
  const paid = job.amount_cents > 0 ? money(job.amount_cents) : null;
  if (job.quote_done) return paid ? `Finished ${on}, you paid ${paid}` : `Finished ${on}`;
  if (['booking', 'plan'].includes(job.source) && paid) return `Your visit on ${on}, you paid ${paid}`;
  return paid ? `You paid ${paid} on ${on}` : `Your visit on ${on}`;
}

/**
 * Which of these jobs to ask about: { ask, answered, unread }. `answered`: a Crew Day visit whose person was asked before, as a guest by its private link, and rated it or
 * said "Not now" (./crewDay/guestRating.js). It may still get a public review, but nobody asks for one again. `unread`: nobody knows, so nobody asks now either.
 */
async function toAsk(jobs) {
  const invoices = jobs.filter((job) => job.source === 'invoice');
  if (!invoices.length) return { ask: jobs, answered: [], unread: [] };
  try {
    const said = await require('./crewDay/guestRating').saidOf(invoices.map((job) => job.source_id));
    const isAnswered = (job) => job.source === 'invoice' && said.has(String(job.source_id));
    return { ask: jobs.filter((job) => !isAnswered(job)), answered: jobs.filter(isAnswered), unread: [] };
  } catch (err) {
    logger.warn('businessReviews.asked_before_unread', { error: err.message, count: invoices.length });
    return { ask: jobs.filter((job) => job.source !== 'invoice'), answered: [], unread: invoices };
  }
}

/** What this person can review at this business now (api/reviews.md). Answers { status, body }. */
async function eligible({ userId, businessUserId }) {
  const [{ data, error }, timeZone] = await Promise.all([
    supabaseAdmin.rpc('review_eligibility', { p_user_id: userId, p_business_user_id: businessUserId }),
    timeZoneOf(userId).catch(() => null),
  ]);
  if (error || !data) {
    logger.error('businessReviews.eligible_failed', { userId, businessUserId, error: error?.message });
    return UNAVAILABLE;
  }
  if (!data.business) return { status: 200, body: { business_id: businessUserId, eligible: [], my_review: null } };
  const name = data.business.name || 'this business';
  const { ask, answered } = await toAsk(data.eligible.filter((job) => FIELD_OF[job.source]));
  const opening = (job) => ({
    source: job.source,
    post: { [FIELD_OF[job.source]]: job.source_id },
    prompt: `How was ${name}?`,
    detail_text: detailText(job, timeZone),
    happened_at: job.happened_at,
    closes_at: job.closes_at,
    paid_customer: job.paid_customer === true,
  });
  return {
    status: 200,
    body: {
      business_id: businessUserId,
      eligible: ask.map(opening),
      // May be reviewed too, but was asked about before: a list of its own, so that no page or app from before asks again.
      ...(answered.length ? { answered: answered.map(opening) } : {}),
      my_review: data.my_review || null,
    },
  };
}

// What reviews_waiting answers at once, and at most.
const [WAITING, WAITING_MOST] = [20, 50];
/**
 * Of the newest job at each business those that may be asked about, 20 at most. What was answered before takes nobody's place: behind it come the next job at the same business
 * and, when the list was full, the businesses after it.
 */
async function notAnswered(userId, jobs, read) {
  let { ask, answered, unread } = await toAsk(jobs);
  if ((answered.length || unread.length) && read >= WAITING) {
    const { data: more, error } = await supabaseAdmin.rpc('reviews_waiting', { p_user_id: userId, p_limit: WAITING_MOST });
    if (error) throw new Error(error.message);
    ({ ask, answered, unread } = await toAsk((more || []).filter((job) => FIELD_OF[job.source])));
  }
  const behind = await Promise.all(answered.map(async ({ business_user_id: business }) => {
    const { data, error } = await supabaseAdmin.rpc('review_eligibility', { p_user_id: userId, p_business_user_id: business });
    if (error) throw new Error(error.message);
    const [next] = (await toAsk((data?.eligible || []).filter((job) => FIELD_OF[job.source]))).ask;
    return next ? { ...next, business_user_id: business } : null;
  }));
  return [...ask, ...behind.filter(Boolean)].sort((a, b) => Date.parse(b.happened_at) - Date.parse(a.happened_at)).slice(0, WAITING);
}

/**
 * What someone can review at businesses now, the newest job at each, as rows of GET /api/reviews/my-pending?include=business.
 * Throws when unread.
 */
async function waiting(userId) {
  const [{ data: jobs, error }, timeZone] = await Promise.all([
    supabaseAdmin.rpc('reviews_waiting', { p_user_id: userId, p_limit: WAITING }), timeZoneOf(userId).catch(() => null)]);
  if (error) throw new Error(error.message);
  const known = await notAnswered(userId, (jobs || []).filter((job) => FIELD_OF[job.source]), (jobs || []).length);
  if (known.length === 0) return [];
  const { data: rows, error: readError } = await supabaseAdmin.from('User').select('id, name, username, profile_picture_url')
    .in('id', known.map((job) => job.business_user_id));
  if (readError) throw new Error(readError.message);
  const businesses = new Map((rows || []).map((row) => [row.id, row]));
  return known.filter((job) => businesses.has(job.business_user_id)).map((job) => {
    const business = businesses.get(job.business_user_id);
    const name = business.name || business.username;
    return {
      source: job.source, post: { [FIELD_OF[job.source]]: job.source_id }, role: 'customer', gig_id: null, gig_title: null,
      reviewee_id: business.id, reviewee_name: name, reviewee_avatar: business.profile_picture_url || null, reviewee_username: business.username,
      prompt: `How was ${name}?`, detail_text: detailText(job, timeZone), paid_customer: job.paid_customer === true,
      happened_at: job.happened_at, closes_at: job.closes_at,
    };
  });
}

/**
 * The business's reply, told once to the person who wrote the review: the first reply, never an edit of it. Never throws.
 */
async function notifyReplied({ reviewId, reviewerId, businessUserId }) {
  try {
    const { data: business } = await supabaseAdmin.from('User').select('name, username').eq('id', businessUserId).maybeSingle();
    if (!business) return;
    await require('./notificationService').createNotification({
      userId: reviewerId, type: 'review_response', title: `${business.name || business.username} replied to your review`,
      body: 'See what they said.', icon: '💬', link: `/b/${business.username}?reviews=1`,
      metadata: { business_user_id: businessUserId, review_id: reviewId }, idempotencyKey: `review-response:${reviewId}`,
    });
  } catch (err) {
    logger.warn('businessReviews.reply_notice_failed', { reviewId, error: err.message });
  }
}

/**
 * A new review told to whoever it is about: a business's team (its members who may answer reviews), never the
 * business's account, which nobody signs in to; a person themselves, as before. Never throws.
 */
async function notifyReceived({ review, gigId = null, reviewerId }) {
  try {
    const { loadTaskPersonName } = require('../utils/listingCreatorIdentity');
    const { isBusinessAccount } = require('./businessMoney/shared');
    const reviewerName = await loadTaskPersonName(reviewerId, 'Someone', review.reviewee_id);
    // An invoice, a booking or a quote is always a business's; only a task's review needs asking.
    if (!gigId || await isBusinessAccount(review.reviewee_id)) {
      await require('./businessNotifications').notifyBusinessTeam(review.reviewee_id, {
        permissions: ['reviews.respond'],
        type: 'review_received',
        title: (name) => `New review of ${name}`,
        body: `${reviewerName} left ${review.rating} star${review.rating === 1 ? '' : 's'}`,
        icon: '⭐',
        link: `/app/businesses/${review.reviewee_id}/dashboard?tab=reviews`,
        metadata: { review_id: review.id },
        idempotencyKeyPrefix: `review-received:${review.id}`,
      });
      return;
    }
    await require('./notificationService').createNotification({
      userId: review.reviewee_id,
      type: 'review_received',
      title: `${reviewerName} left you a review`,
      body: `${review.rating} ${review.rating === 1 ? 'star' : 'stars'}. See what they said.`,
      link: `/gigs/${gigId}`,
      metadata: { gig_id: gigId, review_id: review.id },
    });
  } catch (e) {
    logger.warn('Review notification failed', { error: e.message, reviewId: review.id, revieweeId: review.reviewee_id });
  }
}

/**
 * Customers who were claimed but whose notice wasn't made are asked again at the next run, not in 30 days: their claim
 * (BusinessCustomer.review_asked_at) is cleared, unless the notice is there after all (an earlier run made it, and
 * createNotification answers nothing for one that exists). Answers how many were released. A failure here leaves the
 * claim standing.
 */
async function releaseUnasked(asks, since) {
  if (!asks.length) return 0;
  const made = new Set();
  for (let from = 0; from < asks.length; from += 25) {
    const { data: there, error } = await supabaseAdmin.from('Notification').select('idempotency_key')
      .in('idempotency_key', asks.slice(from, from + 25).map((ask) => ask.idempotencyKey));
    if (error) {
      logger.warn('businessReviews.nudges_not_released', { error: error.message, count: asks.length });
      return 0;
    }
    for (const row of there || []) made.add(row.idempotency_key);
  }
  // Only this run's own claim (`since`: just before it claimed): never an earlier run's, whose notice may have been
  // made and deleted by the person since.
  let released = 0;
  for (const ask of asks.filter((one) => !made.has(one.idempotencyKey))) {
    const { data: rows, error: releaseError } = await supabaseAdmin.from('BusinessCustomer').update({ review_asked_at: null })
      .eq('business_user_id', ask.business_user_id).eq('user_id', ask.user_id).gte('review_asked_at', since).select('user_id');
    if (releaseError) logger.warn('businessReviews.nudge_not_released', { error: releaseError.message });
    else released += (rows || []).length;
  }
  return released;
}

const NUDGE_ROUNDS = 10;
/**
 * "How was your visit?" a day after someone paid or came, or their quote was done: one notice in the app, no push, once a business in 30 days
 * (claim_review_nudges claims each customer before anything is sent; one whose notice then couldn't be made is released
 * for the next run). Run hourly. Never throws.
 */
async function sendNudges({ limit = 100 } = {}) {
  let sent = 0;
  try {
    // When this run claimed, less five minutes for a clock that differs from the database's.
    const claimedFrom = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const { createNotification } = require('./notificationService');
    const unmade = [];
    const keyOf = (ask) => `review-nudge:${ask.source}:${ask.source_id}:${ask.user_id}`;
    let [claimed, answeredBefore, failure] = [0, 0, null];
    // One batch, and another as long as a full one held somebody who isn't to be asked now: they take nobody's turn.
    for (let round = 0; round < NUDGE_ROUNDS; round += 1) {
      /* eslint-disable no-await-in-loop -- batch after batch */
      const { data, error } = await supabaseAdmin.rpc('claim_review_nudges', { p_limit: limit });
      if (error) { failure = error; break; }
      const { ask: asks, answered, unread } = await toAsk(data || []);
      claimed += (data || []).length;
      // Their claim stands: they were asked, only somewhere else.
      answeredBefore += answered.length;
      // Nobody knows: the claim is given back at the end, and they come again at the next run.
      unmade.push(...unread.map((ask) => ({ ...ask, idempotencyKey: keyOf(ask) })));
      for (const ask of asks) {
        const idempotencyKey = keyOf(ask);
        const made = await createNotification({
          userId: ask.user_id,
          type: 'review_nudge',
          title: `How was your visit with ${ask.business_name}?`,
          body: 'Leave a quick review.',
          icon: '⭐',
          link: `/b/${ask.business_username}?review=1`,
          metadata: { business_user_id: ask.business_user_id, review: { [FIELD_OF[ask.source]]: ask.source_id } },
          idempotencyKey,
          sendPush: false,
        });
        if (made) sent += 1;
        else unmade.push({ ...ask, idempotencyKey });
      }
      if ((data || []).length < limit || !(answered.length + unread.length)) break;
      /* eslint-enable no-await-in-loop */
    }
    const released = await releaseUnasked(unmade, claimedFrom);
    if (claimed) logger.info('businessReviews.nudges', { claimed, sent, released, answered_before: answeredBefore });
    if (failure) throw new Error(failure.message);
  } catch (err) {
    logger.warn('businessReviews.nudges_failed', { error: err.message });
  }
  return sent;
}

/**
 * The numbers over an account's reviews, over all of them: { average_rating (0 for none), review_count,
 * paid_customer_count, distribution }. The same average and count its account carries. Throws when unread.
 */
async function summary(userId) {
  const { data, error } = await supabaseAdmin.rpc('review_summary', { p_user_id: userId });
  if (error || !data) throw new Error(error?.message || 'Review summary unavailable');
  return { ...data, average_rating: rating(data) ?? 0 };
}

/**
 * The numbers beside a list of reviews, which opens without them. Unread, they are the account's own average and count
 * (the same ones), with no stars or paid customers; with that unread too, none. Never throws.
 */
async function listNumbers(userId) {
  try {
    return await summary(userId);
  } catch (err) {
    logger.warn('businessReviews.summary_unread', { userId, error: err.message });
  }
  try {
    const { data } = await supabaseAdmin.from('User').select('average_rating, review_count').eq('id', userId).maybeSingle();
    if (data) return { average_rating: rating(data) ?? 0, review_count: data.review_count || 0 };
  } catch (err) {
    logger.warn('businessReviews.account_rating_unread', { userId, error: err.message });
  }
  return {};
}

/** One report a review and reporter: the same report again finds the same row. */
function reportId(reviewId, reporterId) {
  const hex = crypto.createHash('sha256').update(`pantopus:user-report:review:v1:${reviewId}:${reporterId}`.toLowerCase()).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Reports a review: a report of its writer in the Reports queue, pointing at the review (UserReport.review_id) with
 * its words as they were. Answers { status, body }.
 */
async function report({ reviewId, reporterId, reason, details }) {
  const { data: review, error } = await supabaseAdmin.from('Review').select('id, reviewer_id, rating, comment').eq('id', reviewId).maybeSingle();
  if (error) return UNAVAILABLE;
  if (!review) return { status: 404, body: { error: "This review isn't here any more.", code: 'REVIEW_NOT_FOUND' } };
  if (String(review.reviewer_id) === String(reporterId)) {
    return { status: 400, body: { error: "You can't report your own review.", code: 'OWN_REVIEW' } };
  }
  const words = `Review, ${review.rating} of 5${review.comment ? `: “${review.comment}”` : ' (no words)'}`;
  const { data: rows, error: saveError } = await supabaseAdmin.from('UserReport').upsert({
    id: reportId(review.id, reporterId), reported_user_id: review.reviewer_id, reported_by: reporterId, reason,
    details: details ? `${details}\n\n${words}` : words, review_id: review.id,
  }, { onConflict: 'id', ignoreDuplicates: true }).select('id');
  if (saveError) {
    logger.error('businessReviews.report_failed', { reviewId, reporterId, error: saveError.message });
    return UNAVAILABLE;
  }
  const created = Boolean(rows?.length);
  if (created) {
    require('./adminAlerts').notifyReportToReview({ kind: 'user', reason, reportId: rows[0].id }).catch(() => {});
  }
  return {
    status: 200,
    body: {
      message: created ? 'Review reported. We will review it shortly.' : 'Review already reported. We will review it shortly.',
      already_reported: !created,
    },
  };
}

module.exports = { SOURCES, create, eligible, waiting, notifyReceived, notifyReplied, sendNudges, summary, listNumbers, report };
