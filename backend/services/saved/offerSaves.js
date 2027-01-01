'use strict';

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');

const NOT_SAVED = "We couldn't save this offer. Please try again.";

/**
 * Saves an Earn offer for someone: one row per person per offer, left as it is when it is already there (a save never
 * resets a used coupon to pending). Answers { status, error? }.
 */
async function saveOffer(offerId, userId) {
  const { data: offer, error: offerError } = await supabaseAdmin.from('EarnOffer')
    .select('id, merchant_id, status, expires_at').eq('id', offerId).maybeSingle();
  if (offerError) return offerError.code === '22P02' ? { status: 404, error: 'Offer not found' } : { status: 503, error: NOT_SAVED };
  if (!offer) return { status: 404, error: 'Offer not found' };
  // Wave E local-mail campaign offers must be clipped through the Wave E mailbox endpoints so campaign_id and
  // home_id attribution are set and legacy saves cannot collide on (offer_id, user_id). This comes before the
  // status check: a campaign's offer row keeps the status 'draft' for as long as it lives.
  const { data: campaign, error: campaignError } = await supabaseAdmin.from('AdCampaign')
    .select('id').eq('offer_id', offerId).limit(1).maybeSingle();
  if (campaignError) return { status: 503, error: NOT_SAVED };
  if (campaign) return { status: 409, error: 'Save this local offer directly from your mailbox.' };
  if ((offer.status && offer.status !== 'active') || (offer.expires_at && Date.parse(offer.expires_at) <= Date.now())) {
    return { status: 404, error: 'Offer not found' };
  }
  const { error } = await supabaseAdmin.from('OfferRedemption').upsert({
    offer_id: offerId, user_id: userId, merchant_id: offer.merchant_id || null, redemption_type: 'save', status: 'pending',
  }, { onConflict: 'offer_id,user_id', ignoreDuplicates: true });
  if (error) {
    logger.error('[Coupon] save failed', { offerId, error: error.message });
    return { status: 500, error: NOT_SAVED };
  }
  return { status: 200 };
}

module.exports = { saveOffer };
