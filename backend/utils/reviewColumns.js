'use strict';

// What anyone may read of a "Review". Never `*`: the row holds the invoice or booking it is about, which nobody gets.
const REVIEW_COLUMNS = 'id, gig_id, source, reviewer_id, reviewee_id, rating, comment, media_urls, owner_response, '
  + 'owner_responded_at, paid_customer, created_at, updated_at';

module.exports = { REVIEW_COLUMNS };
