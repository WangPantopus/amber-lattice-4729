'use strict';

// What anyone may read of a "Review". Never `*`: a column added to the table must not reach a public answer by itself.
const REVIEW_COLUMNS = 'id, gig_id, reviewer_id, reviewee_id, rating, comment, media_urls, owner_response, '
  + 'owner_responded_at, created_at, updated_at';

module.exports = { REVIEW_COLUMNS };
