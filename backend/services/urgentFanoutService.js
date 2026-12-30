'use strict';

// A saved search or a nearby Home is not consent to an urgent request.
// There is no short-lived urgent opt-in or funded invitation claim on
// this path. Do not send or count urgent notices from a Task insert.
// The ordinary schedule preset "asap" alone does not request urgent help.
function hasOrdinaryTiming(gig) {
  return gig.is_urgent === false && gig.starts_asap === false
    && gig.response_window_minutes === null && gig.urgent_details === null
    && [null, 'curated_offers', 'quotes'].includes(gig.engagement_mode);
}

module.exports = { hasOrdinaryTiming };
