'use strict';

/**
 * One delivered Local Offer as its resident may see it (Wave E): the "CampaignDelivery" row, its campaign's creative
 * (locked once the campaign is funded) and the offer's terms.
 *
 * Who may open one: a person who may read the Home's mail now (a proven occupancy: utils/homeMailAccess), or the
 * person a customer note was sent to. Anyone else is answered as if it did not exist.
 *
 * The creative is the campaign's, locked once funded and kept in memory by the creative cache
 * (services/mailCampaigns/creativeCache); `termsOf` and `creativeOf` say what is read from it.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { getAccessibleHomeIds } = require('../../utils/homeMailAccess');
const { discountLabel } = require('./couponMath');
const { IN_STORE_TYPES } = require('../mailCampaigns/constants');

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

/**
 * The coupon's terms, for the discount math (couponMath.applyCoupon), from the creative's offer as the composer keeps
 * it (services/mailCampaigns/campaigns.js): discount_type; discount_value, a percentage (1 to 100) or, for an amount
 * off, cents; min_purchase_cents; max_discount_cents. A free item and a two-for-one carry no price (only item_label):
 * what they take off is worked out from the sale's own lines. Null for a piece with no coupon.
 */
function termsOf({ creative }) {
  const offer = creative?.offer;
  if (!offer || !['percentage', 'fixed', 'free_item', 'bogo'].includes(offer.discount_type)) return null;
  const fixed = offer.discount_type === 'fixed';
  return {
    discount_type: offer.discount_type,
    discount_value: offer.discount_type === 'percentage' ? Number(offer.discount_value) : null,
    discount_value_cents: fixed ? cents(offer.discount_value) : null,
    max_discount_cents: cents(offer.max_discount_cents),
    min_purchase_cents: cents(offer.min_purchase_cents) || 0,
    eligible_item_cents: null,
    item_label: text(offer.item_label, 48),
  };
}

/** 'order' | 'qr' | 'both': where the coupon can be used. A postcard or a note with no coupon answers null. */
function redemptionModeOf({ creative }) {
  if (!creative?.offer) return null;
  // What these take off depends on what is on the counter: in store only, one made before that rule included.
  if (IN_STORE_TYPES.includes(creative.offer.discount_type)) return 'qr';
  const mode = String(creative.offer.redemption_mode || '').toLowerCase();
  if (mode === 'online') return 'order';
  if (mode === 'instore') return 'qr';
  return 'both';
}

/** What the ticket shows: the campaign's creative (from the creative cache) with the offer's terms spelled out. */
function creativeOf(loaded) {
  const c = loaded.creative || {};
  const terms = termsOf(loaded);
  const target = c.offer?.order_target;
  return {
    version: c.creative_version || 1,
    format: c.format || 'coupon',
    headline: text(c.headline, 120),
    subline: text(c.subline, 200),
    body: text(c.body, 600),
    hero_image_url: text(c.hero_image_url, 1000),
    fine_print: text(c.fine_print, 2000),
    cta_label: text(c.cta?.label, 60),
    cta_url: text(c.cta?.url, 1000),
    discount_label: terms ? text(c.offer.pill, 40) || discountLabel(terms) : null,
    discount_type: terms?.discount_type || null,
    discount_value: terms?.discount_value ?? null,
    discount_value_cents: terms?.discount_value_cents ?? null,
    item_label: terms?.item_label || null,
    min_purchase_cents: terms?.min_purchase_cents || 0,
    max_discount_cents: terms?.max_discount_cents ?? null,
    redemption_mode: redemptionModeOf(loaded),
    // What "Order on Pantopus" opens, with what a screen needs to open it (services/mailCampaigns/orderTargets):
    // { kind: 'business_page' | 'catalog_item' | 'event_type', id, label, url, username, available, price_cents, booking }.
    order_target: c.order_target
      || (target?.type ? { kind: text(target.type, 40), id: target.id ? text(String(target.id), 100) : null } : null),
  };
}

/** The business as a resident sees it on the ticket. */
function businessCard({ creative, campaign }) {
  const b = creative?.business || {};
  return {
    id: campaign.business_user_id,
    name: (b.name || b.username || 'A business').trim(),
    username: b.username || null,
    logo_url: b.logo_url || null,
    verified: b.verified === true,
    rating: b.rating ?? null,
    review_count: b.review_count || 0,
  };
}

/**
 * What the ticket says of the business beyond its name, all of it from its public page (services/mailCampaigns/ticket):
 * what its verification is, where it is, how far from the offer's Home and whether it is open. Never throws.
 */
async function ticketFacts({ creative, delivery }, viewer) {
  const ticket = require('../mailCampaigns/ticket');
  let homePoint = null;
  if (delivery.home_id && creative?.location) {
    try {
      homePoint = (await require('../mailCampaigns/shelf').homePoints([delivery.home_id])).get(delivery.home_id) || null;
    } catch (_) { /* the distance is a nicety */ }
  }
  return {
    verification: await ticket.verificationOf(creative?.business, viewer),
    place: ticket.placeOf(creative),
    distance_miles: delivery.home_id ? ticket.distanceOf(creative, homePoint) : null,
    hours: ticket.hoursOf(creative),
  };
}

/**
 * The delivery with its campaign (its state and money switches only) and its creative, whoever asks (no access check).
 * The creative comes from the creative cache (services/mailCampaigns/creativeCache), so opening an offer reads no
 * creative bytes from the database. Null when there is none.
 */
async function loadDelivery(deliveryId) {
  if (!UUID.test(String(deliveryId || ''))) return null;
  const { data: delivery, error } = await supabaseAdmin.from('CampaignDelivery').select('*').eq('id', deliveryId).maybeSingle();
  if (error) throw fail(503, 'OFFER_UNAVAILABLE', "We couldn't load this offer. Please try again.");
  if (!delivery) return null;
  const [{ data: campaign, error: campaignError }, creative] = await Promise.all([
    supabaseAdmin.from('AdCampaign')
      .select('id, business_user_id, status, format, offer_id, earn_enabled, resident_reward_cents, ends_at')
      .eq('id', delivery.campaign_id).maybeSingle(),
    require('../mailCampaigns/creativeCache').getCreative(delivery.campaign_id).catch(() => undefined),
  ]);
  if (campaignError || creative === undefined) throw fail(503, 'OFFER_UNAVAILABLE', "We couldn't load this offer. Please try again.");
  if (!campaign || !creative) return null;
  return { delivery, campaign, creative };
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
  // A coupon somebody saved stays theirs when it leaves the shelf ("Stop offers"): it lives on in the Vault.
  const saved = Boolean(delivery.clipped_at) && !['suppressed', 'dismissed'].includes(delivery.status);
  if (!saved && (['suppressed', 'dismissed'].includes(delivery.status) || delivery.dismissed_at)) throw NOT_FOUND();
  if (Date.parse(delivery.deliver_at) > Date.now()) throw NOT_FOUND();
  if (!allowExpired && isExpired(delivery)) throw fail(410, 'OFFER_EXPIRED', 'This offer has expired.');
  return { ...loaded, homeId: delivery.home_id || null };
}

function isExpired(delivery) {
  return delivery.status === 'expired' || !(Date.parse(delivery.expires_at) > Date.now());
}

/** The offer as the resident's screen draws it. Never who else opened it, never the campaign's money. */
async function offerView(loaded, redemption = null, viewer = null) {
  const { delivery, campaign } = loaded;
  const left = Date.parse(delivery.expires_at) - Date.now();
  const savings = require('../mailCampaigns/savings');
  // Why it came is a nicety: the offer stands without it.
  const [facts, why] = await Promise.all([ticketFacts(loaded, viewer), savings.whyFor(loaded).catch(() => null)]);
  return {
    delivery_id: delivery.id,
    campaign_id: campaign.id,
    // The Home it came to; null for a note addressed to the person.
    home_id: delivery.home_id || null,
    status: isExpired(delivery) && !delivery.redeemed_at ? 'expired' : delivery.status === 'scheduled' ? 'delivered' : delivery.status,
    deliver_at: delivery.deliver_at,
    expires_at: delivery.expires_at,
    days_left: left > 0 ? Math.ceil(left / DAY_MS) : 0,
    opened_at: delivery.opened_at || null,
    clipped_at: delivery.clipped_at || null,
    redeemed_at: delivery.redeemed_at || null,
    vault_mail_id: delivery.vault_mail_id || null,
    business: { ...businessCard(loaded), verification: facts.verification },
    place: facts.place,
    distance_miles: facts.distance_miles,
    hours: facts.hours,
    creative: creativeOf(loaded),
    redemption: redemption ? redemptionView(redemption, viewer) : null,
    why,
    // What this home said about it, and what it may say; nothing for a note, which came to one person.
    feedback: delivery.feedback || null,
    feedback_choices: delivery.home_id ? savings.CHOICES : [],
  };
}

// A scheduled order can still be waiting on its payment after the original checkout timer.
function held(row) {
  return row.status === 'reserved' && (row.awaitingOrderPayment === true || Date.parse(row.reserved_until) > Date.now());
}

// Compare the checkout that was displayed with the one still holding this coupon.
// Never send the payment intent to a household member. This is not permission to cancel.
function reservationVersion(row) {
  if (!held(row) || row.awaitingOrderPayment || !row.reserved_payment_intent_id) return null;
  return crypto.createHash('sha256')
    .update(JSON.stringify([row.id, row.reserved_payment_intent_id, row.reserved_until]))
    .digest('hex');
}

/**
 * A coupon's state for someone in its household. What the order came to is for whoever used it alone (online, whoever
 * paid: `paid_by`, offerRedemptions.redemptionForDelivery): the rest of the home sees that it was used, and what it took off.
 */
function redemptionView(row, viewer = null) {
  const inCheckout = held(row);
  const usedBy = row.payment_id ? row.paid_by : row.user_id;
  return {
    id: row.id,
    status: row.status === 'reserved' && !inCheckout ? 'clipped' : row.status === 'pending' ? 'clipped' : row.status,
    reserved_until: inCheckout && !row.awaitingOrderPayment ? row.reserved_until : null,
    reservation_version: reservationVersion(row),
    redeemed_at: row.redeemed_at || null,
    discount_applied_cents: row.discount_applied_cents ?? null,
    order_total_cents: viewer?.id && viewer.id === usedBy ? row.order_total_cents ?? null : null,
    where: row.status === 'redeemed' ? (row.redemption_type === 'in_store_qr' ? 'in_store' : 'online') : null,
  };
}

/** Whether mail campaigns are on for this person (or business): the routes answer 404 when they are not. */
async function campaignsOn(userOrId) {
  return require('../featureFlagService').isFeatureEnabled(FLAG, userOrId);
}

module.exports = {
  FLAG, EARN_FLAG, LIVE_CAMPAIGN, UUID, fail, loadDelivery, readableDelivery, isExpired, held, offerView, redemptionView, termsOf, creativeOf,
  redemptionModeOf, businessCard, campaignsOn, reservationVersion,
};
