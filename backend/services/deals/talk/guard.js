'use strict';

/**
 * A person's own limit, checked apart from everything that decides (docs/product/deal-agent/design-revision-2.html, pages 9 and 10). It gets one side's
 * instruction and answers only yes or no: whoever asks never sees the number, or how far off an offer was. Nothing here is given both sides'.
 */

const takeHome = require('../takeHome');

/**
 * The poster's: what they pay in all, fees included. Without a limit their own numbers are one: the most they'd offer, and what they
 * said the extra work in this offer is worth to them.
 */
function forPoster(terms, { feeCents = 0 } = {}) {
  const worth = (offer) => (terms.trades || []).filter((trade) => trade.kind === 'include' && offer.answers.some((item) => item.key === trade.key && item.answer === 'included')).reduce((sum, trade) => sum + trade.up_to_cents, 0);
  return (offer) => offer.total_cents + feeCents <= (terms.limit_cents ?? Math.max(terms.last_cents || 0, terms.target_cents || 0) + worth(offer));
}

/** What a helper is left with for an offer: the sums of the review before a bid, extras that go out again taken off. */
function helperSums(offer, { trip, feePct, costsOf, workMinutes }) {
  return takeHome.sums({ totalCents: offer.total_cents, costCents: costsOf(offer), workMinutes: offer.duration_minutes || workMinutes, trip, feePct });
}
/** The least a helper takes for an hour: their minimum, else the lowest they'd offer themself. Never nothing. */
const leastOf = (terms) => terms.min_net_cents_per_hour || terms.last_cents_per_hour || terms.target_cents_per_hour || Infinity;
/** The helper's: the least for an hour, travel and costs taken off, compared before anything is rounded. */
function forHelper(terms, facts) {
  return (offer) => {
    const found = helperSums(offer, facts);
    return found.net > 0 && takeHome.reaches(found, leastOf(terms));
  };
}

module.exports = { forPoster, forHelper, helperSums, leastOf };
