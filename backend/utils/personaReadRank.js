// The read rank an active or past_due membership grants on its Beacon's posts, broadcasts, notifications and
// Following previews: the rank of its tier, kept within the 1..4 ladder. A tier that can't be resolved reads as a
// free Follower. Only a paid tier (rank 2 and up; PersonaTier_price_rank_check keeps rank 1 free) reads above rank 1.
// The relationship label ('subscriber', 'member', ...) follows the Beacon's audience_label and grants nothing.
// No database access here, so pure readers (services/followingActivityService.js) can use it without a client.
function membershipReadRank(tierRank) {
  const rank = Number(tierRank) || 0;
  return rank >= 1 ? Math.min(rank, 4) : 1;
}

module.exports = { membershipReadRank };
