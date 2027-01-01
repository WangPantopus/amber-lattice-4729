'use strict';

/**
 * A person's saved coupons outside Mail (Phase A): the list a checkout or their own page shows, with each coupon's code,
 * and what a typed code stands for. Works whether or not the mailbox is on. The coupons are the one engine's
 * (offerRedemptions.js), whose own checks alone decide whether one can be used.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { getAccessibleHomeIds } = require('../../utils/homeMailAccess');
const deliveries = require('./offerDeliveries');
const redemptions = require('./offerRedemptions');
const qr = require('./couponQr');

const { fail } = deliveries;
// The newest coupons a list reads: one is saved once per campaign and home, so this is years of them.
const MOST = 60;
const AT_A_TIME = 15;
const WHERE = { order: ['online', 'Online only'], qr: ['in_store', 'In store only'], both: ['both', 'Online or in store'] };
const ORDER = ['ready', 'in_use', 'used', 'expired'];

const money = (cents) => require('../businessMoney/shared').money(cents);

function stateOf(row, loaded) {
  const day = (at) => redemptions.dayOf(at, loaded, { month: 'short', day: 'numeric' });
  const ends = loaded.delivery.expires_at;
  if (row.status === 'redeemed') return ['used', row.redeemed_at ? `Used ${day(row.redeemed_at)}` : 'Used'];
  if (deliveries.isExpired(loaded.delivery) || ['expired', 'cancelled'].includes(row.status)) return ['expired', ends ? `Ended ${day(ends)}` : 'Ended'];
  if (redemptions.held(row)) return ['in_use', 'Being used in a checkout'];
  return ['ready', `Good until ${day(ends)}`];
}

/** One saved coupon as its list row; null when its campaign was never sent or can't be read now. */
async function viewOf(row) {
  const loaded = row.delivery_id ? await deliveries.loadDelivery(row.delivery_id) : null;
  if (!loaded || !deliveries.LIVE_CAMPAIGN.has(loaded.campaign.status) || !deliveries.termsOf(loaded)) return null;
  const [status, statusText] = stateOf(await redemptions.withOrderHold(row), loaded);
  const creative = deliveries.creativeOf(loaded);
  const business = deliveries.businessCard(loaded);
  const [where, whereText] = WHERE[creative.redemption_mode];
  return {
    offer_redemption_id: row.id,
    delivery_id: loaded.delivery.id,
    status,
    status_text: statusText,
    label: creative.discount_label || 'Coupon',
    headline: creative.headline || null,
    fine_print: creative.fine_print || null,
    min_purchase_cents: creative.min_purchase_cents,
    min_purchase_text: creative.min_purchase_cents > 0 ? `On ${money(creative.min_purchase_cents)} or more` : null,
    where,
    where_text: whereText,
    code: status === 'ready' ? qr.manualCode(row.id, business.name, loaded.creative.offer?.code_prefix) : null,
    expires_at: loaded.delivery.expires_at,
    used_at: row.redeemed_at || null,
    saved_at: row.created_at,
    business: { id: business.id, name: business.name, username: business.username, logo_url: business.logo_url, verified: business.verified },
  };
}

/** A coupon saved before codes were kept has its code found from now on, as clipping it again would. */
async function keepCode(row) {
  if (row.code_hash) return;
  const { error } = await supabaseAdmin.from('OfferRedemption').update({ code_hash: qr.manualCodeHash(row.merchant_id, qr.manualCodeBody(row.id)) })
    .eq('id', row.id).is('code_hash', null);
  if (error) logger.warn('coupons.code_not_kept', { redemptionId: row.id, error: error.message });
}

/** The coupons this person or their household saved, as stored, newest first. Empty while mail campaigns are off. */
async function rowsFor({ user, businessId = null, usable = false }) {
  if (!(await deliveries.campaignsOn(user)) && !(businessId && await deliveries.campaignsOn(String(businessId)))) return [];
  const homes = await getAccessibleHomeIds(user.id);
  let query = supabaseAdmin.from('OfferRedemption').select('*').not('campaign_id', 'is', null)
    .or([`user_id.eq.${user.id}`, ...(homes.length ? [`home_id.in.(${homes.join(',')})`] : [])].join(','));
  if (businessId) query = query.eq('merchant_id', businessId);
  if (usable) query = query.in('status', ['clipped', 'pending', 'reserved']);
  const { data, error } = await query.order('created_at', { ascending: false }).limit(MOST);
  if (error) throw fail(503, 'COUPON_UNAVAILABLE', "We couldn't load your coupons. Please try again.");
  return data || [];
}

/** GET /api/me/coupons: what this person or their household saved, ready ones first. */
async function list({ user, businessId = null, usable = false }) {
  const data = await rowsFor({ user, businessId, usable });
  const views = [];
  for (let i = 0; i < data.length; i += AT_A_TIME) {
    views.push(...await Promise.all(data.slice(i, i + AT_A_TIME).map(async (row) => {
      const view = await viewOf(row);
      if (view?.code) await keepCode(row);
      return view;
    })));
  }
  return views.filter((view) => view && (!usable || view.status === 'ready')).sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status)
    || (a.status === 'ready' ? Date.parse(a.expires_at) - Date.parse(b.expires_at) : Date.parse(b.used_at || b.expires_at) - Date.parse(a.used_at || a.expires_at)));
}

/**
 * The coupon a checkout was sent: its id, or the one a typed `offer_code` stands for at this business. Null when neither
 * was sent. Whether it is this buyer's and can be used is the sale's own check (couponForSale), which answers one that
 * isn't theirs exactly as one that doesn't exist. Throws what they are told.
 */
async function couponFrom(body, { businessUserId, buyerId }) {
  const { offer_redemption_id: id, offer_code: code } = body || {};
  if (!id && !code) return null;
  if (!buyerId) throw fail(403, 'SIGNIN_FOR_COUPON', 'Sign in to use a coupon.');
  if (!code) return id;
  if (id) throw fail(422, 'VALIDATION', 'Use one coupon at a time.', { field: 'offer_code' });
  const typed = qr.normalizeManualCode(code);
  if (!typed) throw fail(422, 'COUPON_CODE_INVALID', "That doesn't look like a coupon code. Check it and try again.", { field: 'offer_code' });
  const { data, error } = await supabaseAdmin.from('OfferRedemption').select('id')
    .eq('merchant_id', businessUserId).eq('code_hash', qr.manualCodeHash(businessUserId, typed)).limit(1);
  if (error) throw fail(503, 'COUPON_UNAVAILABLE', "We couldn't check this coupon. Please try again.");
  if (!data.length) throw redemptions.COUPON_GONE();
  return data[0].id;
}

module.exports = { list, rowsFor, viewOf, keepCode, couponFrom };
