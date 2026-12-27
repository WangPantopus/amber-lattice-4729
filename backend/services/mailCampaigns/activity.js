'use strict';

/**
 * What a home did with a piece of business mail, for the business's totals (docs/product/insights-2026-12-25, part 1):
 * that it was on screen, what was tapped, that an order was started, and sharing it with the rest of the household.
 *
 * Each is one time on the piece's own "CampaignDelivery" row, set once: the first time that home did it. No name, person
 * or device is kept with it, and nobody but this server ever reads the row. The business gets totals, and the small ones
 * are withheld (campaignMoney/resultsPage). None of this is a reason to charge anything: a visit from mail never makes a
 * customer one Pantopus brought. Only a coupon that was used does that.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { getAccessibleHomeIds, mailReaderIdsOrThrow, householdName } = require('../../utils/homeMailAccess');
const { TtlLru } = require('../businessInsights/cache');
const C = require('./constants');

const TAPS = Object.freeze({
  website: 'tapped_website_at', directions: 'tapped_directions_at', profile: 'tapped_profile_at', order: 'tapped_order_at',
});
const MOST_SEEN = 40;
const CHECKOUT_EVENT = 'business_checkout_started';
// The same person opening the same business's order page again within this time is one start. Held in memory, by a hash.
const ONE_START_MS = 30 * 60 * 1000;
const recentStarts = new TtlLru({ max: 20_000, ttlMs: ONE_START_MS });

const markDirty = (campaignId) => require('../coupons/readSessions').markDirty(campaignId);

/** Sets one time on one piece, the first time only. Answers whether it was the first. */
async function stamp(delivery, column) {
  if (delivery[column]) return false;
  const { data, error } = await supabaseAdmin.from('CampaignDelivery').update({ [column]: new Date().toISOString() })
    .eq('id', delivery.id).is(column, null).select('id');
  if (error) throw new Error(error.message);
  if (!data?.length) return false;
  await markDirty(delivery.campaign_id);
  return true;
}

/**
 * Pieces that were on this person's open shelf: at least half of each on screen for a second. Only pieces of theirs that
 * have arrived count; any other id is passed over without a word. Answers how many were new.
 */
async function seen(deliveryIds, userId) {
  const ids = [...new Set(deliveryIds)].slice(0, MOST_SEEN);
  if (!ids.length) return 0;
  const { data, error } = await supabaseAdmin.from('CampaignDelivery').select('id, campaign_id, home_id, target_user_id')
    .in('id', ids).is('seen_at', null).lte('deliver_at', new Date().toISOString()).in('status', C.SHELF_STATUSES);
  if (error) throw new Error(error.message);
  if (!data?.length) return 0;
  const homes = data.some((row) => row.home_id) ? await getAccessibleHomeIds(userId) : [];
  const mine = data.filter((row) => (row.home_id ? homes.includes(row.home_id) : row.target_user_id === userId));
  if (!mine.length) return 0;
  const { data: set, error: setError } = await supabaseAdmin.from('CampaignDelivery').update({ seen_at: new Date().toISOString() })
    .in('id', mine.map((row) => row.id)).is('seen_at', null).select('campaign_id');
  if (setError) throw new Error(setError.message);
  await Promise.all([...new Set((set || []).map((row) => row.campaign_id))].map(markDirty));
  return (set || []).length;
}

/** A tap on an opened offer: 'website', 'directions', 'profile' or 'order'. `loaded` is offerDeliveries.readableDelivery's. */
async function tapped(loaded, what) {
  return stamp(loaded.delivery, TAPS[what]);
}

/** The code was put on screen for the counter. Never throws. */
async function codeShown(loaded) {
  await stamp(loaded.delivery, 'qr_shown_at').catch((err) => logger.warn('mailCampaigns.code_not_noted', { error: err.message }));
}

/**
 * An order page opened with something to pay: one event for every kind of order page, with the business, whether mail led
 * there and the bag's subtotal (never who), and the piece's own time when there is one. For counting only. Never throws,
 * and nothing waits for it.
 *
 * @param {{ businessUserId: string, viewerId?: string|null, viewerKey: string, via: 'order'|'booking'|'payment',
 *   subtotalCents: number, deliveryId?: string|null }} start  `deliveryId`: a piece already checked to be this person's
 */
async function checkoutStarted({ businessUserId, viewerId = null, viewerKey, via, subtotalCents, deliveryId = null }) {
  try {
    if (viewerId && await require('../businessMoney/shared').isBusinessInsider(businessUserId, viewerId)) return;
    if (deliveryId) {
      const { data: delivery } = await supabaseAdmin.from('CampaignDelivery').select('id, campaign_id, business_user_id, checkout_started_at')
        .eq('id', deliveryId).maybeSingle();
      if (delivery && delivery.business_user_id === businessUserId) await stamp(delivery, 'checkout_started_at');
    }
    const key = crypto.createHash('sha256').update(`${viewerId || viewerKey}|${businessUserId}|${via}`).digest('base64url');
    if (recentStarts.get(key)) return;
    recentStarts.set(key, true);
    const { error } = await supabaseAdmin.from('AnalyticsEvent').insert({
      event: CHECKOUT_EVENT, user_id: businessUserId,
      properties: { via, from_mail: Boolean(deliveryId), subtotal_cents: Number.isSafeInteger(subtotalCents) ? subtotalCents : null },
    });
    if (error) throw new Error(error.message);
  } catch (err) {
    logger.warn('mailCampaigns.checkout_not_noted', { businessUserId, error: err.message });
  }
}

/**
 * Tells the rest of the household about an offer: everyone else who may read this Home's mail gets one notice, once for
 * each offer. Answers { shared_with, text }; nobody else there is said, never an error.
 */
async function shareWithHome(loaded, user) {
  const { delivery } = loaded;
  const deliveries = require('../coupons/offerDeliveries');
  if (!delivery.home_id) throw deliveries.fail(409, 'NOT_A_HOME_OFFER', 'This note was sent to you, not to your home.');
  const others = (await mailReaderIdsOrThrow(delivery.home_id)).filter((id) => id !== user.id);
  if (!others.length) return { shared_with: 0, text: 'You’re the only one here who gets this home’s mail.' };
  const creative = deliveries.creativeOf(loaded);
  const business = deliveries.businessCard(loaded);
  const from = (await householdName(user.id)) || 'Someone at home';
  const offer = [creative.discount_label, creative.headline].filter(Boolean).join(' · ');
  const { createNotification } = require('../notificationService');
  await Promise.all(others.map((userId) => createNotification({
    userId, type: 'mail_offer_shared', title: `${from} shared an offer from ${business.name}`,
    body: offer ? `${offer}. It’s with your Local Offers, in Mail.` : 'It’s with your Local Offers, in Mail.',
    icon: '🎟', link: '/app/mailbox', metadata: { delivery_id: delivery.id },
    idempotencyKey: `mail_offer_shared:${delivery.id}:${userId}`,
  })));
  await stamp(delivery, 'shared_at');
  const name = others.length === 1 ? await householdName(others[0]) : null;
  return { shared_with: others.length, text: name ? `Shared with ${name}.` : others.length === 1 ? 'Shared with your household.' : `Shared with ${others.length} people at home.` };
}

module.exports = { TAPS: Object.keys(TAPS), MOST_SEEN, CHECKOUT_EVENT, seen, tapped, codeShown, checkoutStarted, shareWithHome };
