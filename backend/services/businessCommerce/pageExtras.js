'use strict';

/**
 * What a business's public page carries beside its storefront (Phase C1), the same on every route that answers the page
 * (GET /api/businesses/public/:username, GET /api/b/:username and GET /api/b/:username/:slug):
 *   loyalty_summary   its punch card while it is on, with `viewer_card` for a signed-in viewer who is not on its team
 *   gift_cards        what a gift card here can be, where this viewer can buy one
 * Each key is simply absent when there is nothing to show. `viewer`: the signed-in person or null; `commerce`: the
 * page's own commerce object. Never throws. An answer with a viewer in it must not be cached for anyone else.
 */
async function pageExtras({ businessUserId, viewer = null, commerce = null }) {
  const [loyalty, giftCards] = await Promise.all([
    require('./loyalty').pageKeys({ businessUserId, viewerId: viewer?.id || null }),
    require('./giftCards').pageKeys({ viewer, commerce }),
  ]);
  return { ...loyalty, ...giftCards };
}

module.exports = { pageExtras };
