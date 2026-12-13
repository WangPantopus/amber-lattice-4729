'use strict';

/**
 * One delivered Local Offer as its resident may see it (Wave E): the "CampaignDelivery" row, its campaign's creative
 * (locked once the campaign is funded) and the offer's terms.
 *
 * Who may open one: a person who may read the Home's mail now (a proven occupancy: utils/homeMailAccess), or the
 * person a customer note was sent to. Anyone else is answered as if it did not exist.
 *
 * The creative is read from AdCampaign.creative_payload with the linked "EarnOffer" behind it. The keys read are
 * listed at `termsOf` and `creativeOf`; a key the composer leaves out falls back to the EarnOffer row or to nothing.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { getAccessibleHomeIds } = require('../../utils/homeMailAccess');
const { PANTOPUS_VERIFIED_STATUSES } = require('../../utils/businessConstants');
const { discountLabel } = require('./couponMath');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FLAG = 'business_mail_campaigns';
const EARN_FLAG = 'mailbox_earn_rewards';
// A campaign whose offers a resident can still open, clip and redeem. A paused or spent campaign stops billing reads,
// never a coupon already in someone's mailbox.
const LIVE_CAMPAIGN = new Set(['dispatching', 'active', 'paused', 'budget_exhausted', 'settling', 'completed']);
const DAY_MS = 24 * 60 * 60 * 1000;

const fail = (status, code, error, extra = {}) => Object.assign(new Error(error), { statusCode: status, code, ...extra });
const NOT_FOUND = () => fail(404, 'OFFER_NOT_FOUND', "This offer isn't available.");

const text = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);
const cents = (value) => (Number.isSafeInteger(Number(value)) && Number(value) >= 0 && value !== null && value !== '' ? Number(value) : null);

/** The composer keeps the offer's terms under creative_payload.offer; a flat payload is read the same way. */
function offerPart(campaign) {
  const c = campaign?.creative_payload || {};
  return c.offer && typeof c.offer === 'object' ? { ...c, ...c.offer } : c;
}

/**
 * The coupon's terms, for the discount math (couponMath.applyCoupon).
 * Keys read from creative_payload.offer: discount_type, discount_value, discount_value_cents, max_discount_cents,
 * min_purchase_cents, eligible_item_cents. discount_type and discount_value fall back to the EarnOffer row.
 */
function termsOf(campaign, offer) {
  const c = offerPart(campaign);
  const type = text(c.discount_type, 20) || offer?.discount_type || null;
  if (!['percentage', 'fixed', 'free_item', 'bogo'].includes(type)) return null;
  const value = c.discount_value ?? offer?.discount_value ?? null;
  return {
    discount_type: type,
    discount_value: value === null ? null : Number(value),
    discount_value_cents: cents(c.discount_value_cents),
    max_discount_cents: cents(c.max_discount_cents),
    min_purchase_cents: cents(c.min_purchase_cents) || 0,
    eligible_item_cents: cents(c.eligible_item_cents),
  };
}

/** 'order' | 'qr' | 'both': where the coupon can be used. A postcard or a note with no coupon answers null. */
function redemptionModeOf(campaign) {
  const mode = String(offerPart(campaign).redemption_mode || '').toLowerCase();
  if (['order', 'pantopus', 'online'].includes(mode)) return 'order';
  if (['qr', 'in_store', 'instore', 'store'].includes(mode)) return 'qr';
  if (mode === 'both') return 'both';
  return campaign?.format === 'coupon' ? 'both' : null;
}

/**
 * What the ticket shows. Keys read from creative_payload: headline (or title), subline (or subtitle),
 * hero_image_url (or image_url), fine_print, cta_label, cta_url, order_target { kind, id, url }.
 */
function creativeOf(campaign, offer) {
  const c = offerPart(campaign);
  const terms = termsOf(campaign, offer);
  const target = c.order_target && typeof c.order_target === 'object' ? {
    kind: text(c.order_target.kind, 40), id: text(String(c.order_target.id || ''), 80), url: text(c.order_target.url, 500),
  } : null;
  return {
    version: campaign?.creative_version || 1,
    format: campaign?.format || 'coupon',
    headline: text(c.headline, 120) || text(c.title, 120) || text(offer?.offer_title, 120),
    subline: text(c.subline, 200) || text(c.subtitle, 200) || text(offer?.offer_subtitle, 200),
    hero_image_url: text(c.hero_image_url, 1000) || text(c.image_url, 1000),
    fine_print: text(c.fine_print, 2000),
    cta_label: text(c.cta_label, 60),
    cta_url: text(c.cta_url, 500),
    discount_label: discountLabel(terms),
    discount_type: terms?.discount_type || null,
    discount_value: terms?.discount_value ?? null,
    discount_value_cents: terms?.discount_value_cents ?? null,
    min_purchase_cents: terms?.min_purchase_cents || 0,
    max_discount_cents: terms?.max_discount_cents ?? null,
    redemption_mode: terms ? redemptionModeOf(campaign) : null,
    order_target: target && (target.kind || target.url) ? target : null,
  };
}

async function businessCard(businessUserId) {
  const [{ data: user }, { data: profile }] = await Promise.all([
    supabaseAdmin.from('User').select('id, name, username, profile_picture_url').eq('id', businessUserId).maybeSingle(),
    supabaseAdmin.from('BusinessProfile').select('verification_status').eq('business_user_id', businessUserId).maybeSingle(),
  ]);
  return {
    id: businessUserId,
    name: (user?.name || user?.username || 'A business').trim(),
    username: user?.username || null,
    logo_url: user?.profile_picture_url || null,
    verified: PANTOPUS_VERIFIED_STATUSES.has(profile?.verification_status),
  };
}

/** The delivery with its campaign and offer, whoever asks (no access check). Null when there is none. */
async function loadDelivery(deliveryId) {
  if (!UUID.test(String(deliveryId || ''))) return null;
  const { data: delivery, error } = await supabaseAdmin.from('CampaignDelivery').select('*').eq('id', deliveryId).maybeSingle();
  if (error) throw fail(503, 'OFFER_UNAVAILABLE', "We couldn't load this offer. Please try again.");
  if (!delivery) return null;
  const { data: campaign, error: campaignError } = await supabaseAdmin.from('AdCampaign')
    .select('id, business_user_id, name, status, format, audience_mode, offer_id, creative_payload, creative_version, '
      + 'earn_enabled, resident_reward_cents, price_per_read_cents, ends_at')
    .eq('id', delivery.campaign_id).maybeSingle();
  if (campaignError) throw fail(503, 'OFFER_UNAVAILABLE', "We couldn't load this offer. Please try again.");
  if (!campaign) return null;
  let offer = null;
  if (campaign.offer_id) {
    const { data } = await supabaseAdmin.from('EarnOffer')
      .select('id, offer_title, offer_subtitle, offer_code, discount_type, discount_value, expires_at, status, merchant_id')
      .eq('id', campaign.offer_id).maybeSingle();
    offer = data || null;
  }
  return { delivery, campaign, offer };
}

/**
 * The delivery `userId` may open now, or a 404: it reached their Home (and they may read that Home's mail) or them,
 * its morning has come, and nobody dismissed it. `allowExpired` keeps one whose time has passed (to say "Expired").
 * @returns {Promise<{ delivery: object, campaign: object, offer: object|null, homeId: string|null }>}
 */
async function readableDelivery(deliveryId, userId, { allowExpired = false } = {}) {
  const loaded = await loadDelivery(deliveryId);
  if (!loaded) throw NOT_FOUND();
  const { delivery, campaign } = loaded;
  if (delivery.home_id) {
    const homes = await getAccessibleHomeIds(userId);
    if (!homes.includes(delivery.home_id)) throw NOT_FOUND();
  } else if (delivery.target_user_id !== userId) {
    throw NOT_FOUND();
  }
  if (!LIVE_CAMPAIGN.has(campaign.status)) throw NOT_FOUND();
  // A piece stays 'scheduled' until someone opens it: it is delivered once its morning has come (as Mail.delivered_at).
  if (['suppressed', 'dismissed'].includes(delivery.status) || delivery.dismissed_at) throw NOT_FOUND();
  if (Date.parse(delivery.deliver_at) > Date.now()) throw NOT_FOUND();
  if (!allowExpired && isExpired(delivery)) throw fail(410, 'OFFER_EXPIRED', 'This offer has expired.');
  return { ...loaded, homeId: delivery.home_id || null };
}

function isExpired(delivery) {
  return delivery.status === 'expired' || !(Date.parse(delivery.expires_at) > Date.now());
}

/** The offer as the resident's screen draws it. Never who else opened it, never the campaign's money. */
async function offerView({ delivery, campaign, offer }, redemption = null) {
  const left = Date.parse(delivery.expires_at) - Date.now();
  return {
    delivery_id: delivery.id,
    campaign_id: campaign.id,
    status: isExpired(delivery) && !delivery.redeemed_at ? 'expired' : delivery.status === 'scheduled' ? 'delivered' : delivery.status,
    deliver_at: delivery.deliver_at,
    expires_at: delivery.expires_at,
    days_left: left > 0 ? Math.ceil(left / DAY_MS) : 0,
    opened_at: delivery.opened_at || null,
    clipped_at: delivery.clipped_at || null,
    redeemed_at: delivery.redeemed_at || null,
    vault_mail_id: delivery.vault_mail_id || null,
    business: await businessCard(campaign.business_user_id),
    creative: creativeOf(campaign, offer),
    redemption: redemption ? redemptionView(redemption) : null,
  };
}

function redemptionView(row) {
  // A hold that ran out is no hold: the coupon is the resident's to use again.
  const held = row.status === 'reserved' && Date.parse(row.reserved_until) > Date.now();
  return {
    id: row.id,
    status: row.status === 'reserved' && !held ? 'clipped' : row.status === 'pending' ? 'clipped' : row.status,
    reserved_until: held ? row.reserved_until : null,
    redeemed_at: row.redeemed_at || null,
    discount_applied_cents: row.discount_applied_cents ?? null,
    order_total_cents: row.order_total_cents ?? null,
    where: row.status === 'redeemed' ? (row.redemption_type === 'in_store_qr' ? 'in_store' : 'online') : null,
  };
}

/** Whether mail campaigns are on for this person (or business): the routes answer 404 when they are not. */
async function campaignsOn(userOrId) {
  return require('../featureFlagService').isFeatureEnabled(FLAG, userOrId);
}

module.exports = {
  FLAG, EARN_FLAG, UUID, fail, loadDelivery, readableDelivery, isExpired, offerView, redemptionView, termsOf, creativeOf,
  redemptionModeOf, businessCard, campaignsOn,
};
