'use strict';

// What the business map adds to a Pantopus business for the person looking (CONTRACT.md §5 and §11):
// its live Business Moments (Wave B) and its booking page (Wave C). Both are reads of what already exists: the Moments
// store's own rules decide which Moments a person sees (momentStore.liveBusinessMoments), and the booking page is the
// one GET /book/:slug shows (serviceBooking.bookingSummary). Neither ever fails the answer it is added to.

const logger = require('../../utils/logger');
const { liveBusinessMoments } = require('../moments/momentStore');
const { bookingSummary } = require('../scheduling/serviceBooking');

// A business's card shows its newest live Moment; the page keeps one more ready.
const CARD_MOMENTS = 2;

/**
 * For the markers of GET /api/businesses/map?listings=1: each Pantopus marker with `active_moment_count` and
 * `latest_moment` ({ id, kind, thumbnail_url, caption, text, background, expires_at, action_label }, or null), as this
 * viewer may see them. Markers come back unchanged when there is no one signed in, while Moments or Business Moments
 * are off for them, or when the read fails.
 */
async function withLiveMoments(markers, viewerId) {
  if (!viewerId || !markers.length) return markers;
  let live;
  try {
    live = await liveBusinessMoments(viewerId, markers.map((m) => m.business_user_id), { max: 1 });
  } catch (err) {
    logger.warn('business_map.moments_failed', { error: err.message });
    return markers;
  }
  // Moments off for the viewer: the markers say nothing of them.
  if (!live) return markers;
  return markers.map((marker) => {
    const mine = live.get(String(marker.business_user_id));
    const newest = mine?.moments?.[0] || null;
    return {
      ...marker,
      active_moment_count: mine?.count || 0,
      latest_moment: newest ? {
        id: newest.id,
        kind: newest.kind,
        thumbnail_url: newest.thumbnail_url,
        // One line for the strip: the caption, or a text Moment's words.
        caption: newest.caption || newest.text || null,
        text: newest.text,
        background: newest.background,
        expires_at: newest.expires_at,
        action_label: newest.action?.status === 'active' ? newest.action.label || null : null,
      } : null,
    };
  });
}

/**
 * For a business's public profile: [booking, active_moments], each a promise that never rejects. `booking` is
 * bookingSummary's answer (null or { enabled, slug, bookable_service_count }); `active_moments` the newest two live
 * Business Moments this viewer may see ([] signed out, with none, or while Moments are off for them).
 */
function businessCardExtras(businessId, viewerId = null) {
  const booking = bookingSummary(businessId, { viewerId });
  const moments = viewerId
    ? liveBusinessMoments(viewerId, [businessId], { max: CARD_MOMENTS })
      .then((live) => live?.get(String(businessId))?.moments || [])
      .catch((err) => {
        logger.warn('business_card.moments_failed', { error: err.message });
        return [];
      })
    : Promise.resolve([]);
  return [booking, moments];
}

module.exports = { withLiveMoments, businessCardExtras };
