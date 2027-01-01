// ============================================================
// MONTHLY RECEIPT SERVICE — Personalized monthly value summary
// Computes earnings, spending, marketplace, community & reputation
// stats for a given user and month, in the person's own time zone.
// Its money is Pay & Wallet's own summary (services/insights/moneyFacts):
// every kind of payment, after fees and refunds. The apps show that money
// in Pay & Wallet only; a profile shows the community part.
// ============================================================

const supabaseAdmin = require('../config/supabaseAdmin');
const periods = require('./insights/period');
const { earnedOf, spentOf, goodOf } = require('./insights/moneyFacts');

/** A summary kept before it counted every kind of payment has no version, and is worked out again when asked for. */
const VERSION = 2;

const MONTH_LABELS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/**
 * Compute a personalized monthly receipt for a user.
 * @param {string} userId
 * @param {number} year  — e.g. 2026
 * @param {number} month — 1-based (1 = January)
 * @returns {Promise<object>} receipt
 */
async function computeMonthlyReceipt(userId, year, month) {
  const zone = await periods.zoneOf(userId);
  // `endDate`: first instant of next month (exclusive), where the person is.
  const { from: startDate, to: endDate } = periods.monthOf(year, month, zone);
  const { from: prevStart } = month === 1 ? periods.monthOf(year - 1, 12, zone) : periods.monthOf(year, month - 1, zone);
  const span = { from: startDate, to: endDate };

  const [
    earningsResult,
    spendingResult,
    gigCategoryResult,
    listingsSoldResult,
    listingsBoughtResult,
    freeClaimedResult,
    postsResult,
    connectionsResult,
    goodResult,
    userResult,
    reviewsThisMonthResult,
    prevMonthReviewsResult,
  ] = await Promise.allSettled([
    // 0 — EARNINGS: tasks, tips, bookings, sales and the rest, after fees
    earnedOf(userId, span),

    // 1 — SPENDING: everything they paid for, after refunds
    spentOf(userId, span),

    // 2 — Top category for gigs worked
    supabaseAdmin
      .from('Gig')
      .select('category')
      .eq('accepted_by', userId)
      .eq('status', 'completed')
      .gte('owner_confirmed_at', startDate)
      .lt('owner_confirmed_at', endDate),

    // 3 — MARKETPLACE: listings sold
    supabaseAdmin
      .from('Listing')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('status', 'sold')
      .gte('sold_at', startDate)
      .lt('sold_at', endDate),

    // 4 — MARKETPLACE: listings bought (via ListingOffer)
    supabaseAdmin
      .from('ListingOffer')
      .select('id', { count: 'exact', head: true })
      .eq('buyer_id', userId)
      .eq('status', 'completed')
      .gte('completed_at', startDate)
      .lt('completed_at', endDate),

    // 5 — MARKETPLACE: free items claimed (via ListingOffer on free listings)
    supabaseAdmin
      .from('ListingOffer')
      .select('id, listing:listing_id(is_free)')
      .eq('buyer_id', userId)
      .eq('status', 'completed')
      .gte('completed_at', startDate)
      .lt('completed_at', endDate),

    // 6 — COMMUNITY: posts created
    supabaseAdmin
      .from('Post')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .gte('created_at', startDate)
      .lt('created_at', endDate),

    // 7 — COMMUNITY: connections made (accepted in date range)
    supabaseAdmin
      .from('Relationship')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'accepted')
      .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`)
      .gte('accepted_at', startDate)
      .lt('accepted_at', endDate),

    // 8 — COMMUNITY: the people they finished a task for
    goodOf(userId, span),

    // 9 — REPUTATION: current user rating
    supabaseAdmin
      .from('User')
      .select('average_rating, review_count')
      .eq('id', userId)
      .single(),

    // 10 — REPUTATION: reviews received this month
    supabaseAdmin
      .from('Review')
      .select('rating')
      .eq('reviewee_id', userId)
      .gte('created_at', startDate)
      .lt('created_at', endDate),

    // 11 — REPUTATION: reviews received previous month (for rating_change)
    supabaseAdmin
      .from('Review')
      .select('rating')
      .eq('reviewee_id', userId)
      .gte('created_at', prevStart)
      .lt('created_at', startDate),
  ]);

  // --- Extract earnings ---
  // Money that couldn't be read is an error, never "$0" in a summary that is kept and emailed.
  if (earningsResult.status === 'rejected') throw earningsResult.reason;
  if (spendingResult.status === 'rejected') throw spendingResult.reason;
  const earningsTotal = earningsResult.value.total_cents;
  const earningsGigCount = earningsResult.value.tasks_paid;

  // --- Top category ---
  let topCategory = null;
  if (gigCategoryResult.status === 'fulfilled' && gigCategoryResult.value?.data) {
    const cats = {};
    for (const row of gigCategoryResult.value.data) {
      if (row.category) {
        cats[row.category] = (cats[row.category] || 0) + 1;
      }
    }
    const entries = Object.entries(cats);
    if (entries.length) {
      topCategory = entries.sort((a, b) => b[1] - a[1])[0][0];
    }
  }

  // --- Spending ---
  const spendingTotal = spendingResult.value.total_cents;
  const spendingGigCount = spendingResult.value.tasks_paid;

  // --- Marketplace ---
  const listingsSold = listingsSoldResult.status === 'fulfilled'
    ? (listingsSoldResult.value?.count ?? 0) : 0;
  const listingsBought = listingsBoughtResult.status === 'fulfilled'
    ? (listingsBoughtResult.value?.count ?? 0) : 0;

  let freeItemsClaimed = 0;
  if (freeClaimedResult.status === 'fulfilled' && freeClaimedResult.value?.data) {
    freeItemsClaimed = freeClaimedResult.value.data.filter(
      (r) => r.listing?.is_free === true,
    ).length;
  }

  // --- Community ---
  const postsCreated = postsResult.status === 'fulfilled'
    ? (postsResult.value?.count ?? 0) : 0;
  const connectionsMade = connectionsResult.status === 'fulfilled'
    ? (connectionsResult.value?.count ?? 0) : 0;
  const neighborsHelped = goodResult.status === 'fulfilled' ? goodResult.value.people_helped : 0;

  // --- Reputation ---
  const userData = userResult.status === 'fulfilled' ? userResult.value?.data : null;
  const currentRating = Number(userData?.average_rating || 0);
  const reviewsReceived = reviewsThisMonthResult.status === 'fulfilled'
    ? (reviewsThisMonthResult.value?.data?.length ?? 0) : 0;

  let ratingChange = null;
  if (
    reviewsThisMonthResult.status === 'fulfilled' &&
    prevMonthReviewsResult.status === 'fulfilled'
  ) {
    const thisMonthReviews = reviewsThisMonthResult.value?.data || [];
    const prevMonthReviews = prevMonthReviewsResult.value?.data || [];
    if (thisMonthReviews.length && prevMonthReviews.length) {
      const avg = (arr) => arr.reduce((s, r) => s + (Number(r.rating) || 0), 0) / arr.length;
      ratingChange = Math.round((avg(thisMonthReviews) - avg(prevMonthReviews)) * 100) / 100;
    }
  }

  // --- Highlight ---
  // Read on a profile and in a notice on the lock screen, so it never says an amount: the money is in Pay & Wallet.
  const did = [
    neighborsHelped > 0 && `helped ${neighborsHelped} ${neighborsHelped === 1 ? 'person' : 'people'}`,
    postsCreated > 0 && `wrote ${postsCreated} post${postsCreated === 1 ? '' : 's'}`,
    connectionsMade > 0 && `made ${connectionsMade} new connection${connectionsMade === 1 ? '' : 's'}`,
  ].filter(Boolean);
  let highlight = 'Welcome to another month on Pantopus!';
  if (did.length) highlight = `You ${did.length > 1 ? `${did.slice(0, -1).join(', ')} and ${did.at(-1)}` : did[0]}!`;
  else if (earningsTotal > 0 || spendingTotal > 0) highlight = 'Your money for the month is added up in Pay & Wallet.';

  return {
    version: VERSION,
    period: { year, month, label: `${MONTH_LABELS[month - 1]} ${year}` },
    earnings: {
      total_cents: earningsTotal,
      gig_count: earningsGigCount,
      top_category: topCategory,
    },
    spending: {
      total_cents: spendingTotal,
      gig_count: spendingGigCount,
    },
    marketplace: {
      listings_sold: listingsSold,
      listings_bought: listingsBought,
      free_items_claimed: freeItemsClaimed,
    },
    community: {
      posts_created: postsCreated,
      connections_made: connectionsMade,
      neighbors_helped: neighborsHelped,
    },
    reputation: {
      current_rating: currentRating,
      reviews_received: reviewsReceived,
      rating_change: ratingChange,
    },
    highlight,
  };
}

module.exports = { computeMonthlyReceipt, VERSION };
