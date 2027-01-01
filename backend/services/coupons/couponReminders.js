'use strict';

/**
 * "Your coupon ends soon" (Wave E, spec section 2, surface 2): clipping a Local Offer's coupon sets one reminder, three
 * days before it ends, for the person who saved it to the Vault, or else who clipped it (to show its code, or to order).
 * Run by the campaign lifecycle job.
 *
 * Once per coupon (the notice's idempotency key), in the person's own daytime, and only while it would still be
 * welcome: the coupon is unused, the Home hasn't stopped the business or turned offers off, and the person can still
 * read that Home's mail. A coupon clipped with less than three days left was just read, so it gets no reminder.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { getAccessibleHomeIds } = require('../../utils/homeMailAccess');
const { isFeatureEnabled } = require('../featureFlagService');
const deliveries = require('./offerDeliveries');
const { readRedemption, dayOf } = require('./offerRedemptions');

const BEFORE_MS = 3 * 24 * 60 * 60 * 1000;
// Pages are small: each one's ids go into the next read's address.
const PAGE = 100;
const EVERY_MS = 55 * 60 * 1000;
let lastRunAt = 0;
const DAY_STARTS = 9;
const DAY_ENDS = 20;

const keyOf = (deliveryId) => `mail_coupon_expiring:${deliveryId}`;

function must({ data, error }, what) {
  if (error) throw new Error(`${what}: ${error.message}`);
  return data || [];
}

/** Campaigns whose coupons end within three days. The offer keeps the coupon's own end when a campaign is ended early. */
async function campaignsEnding(now) {
  const until = new Date(now.getTime() + BEFORE_MS).toISOString();
  const ids = [];
  let after = null;
  for (;;) {
    let query = supabaseAdmin.from('EarnOffer').select('id').gt('expires_at', now.toISOString()).lte('expires_at', until)
      .order('id', { ascending: true }).limit(PAGE);
    if (after) query = query.gt('id', after);
    const offers = must(await query, 'reminders.offers');
    if (offers.length) {
      const rows = must(await supabaseAdmin.from('AdCampaign').select('id').in('status', [...deliveries.LIVE_CAMPAIGN])
        .in('offer_id', offers.map((row) => row.id)), 'reminders.campaigns');
      ids.push(...rows.map((row) => row.id));
    }
    if (offers.length < PAGE) return ids;
    after = offers[offers.length - 1].id;
  }
}

/** This campaign's clipped, unused coupons nobody has been reminded of yet. */
async function clippedCoupons(campaignId) {
  const found = [];
  let after = null;
  for (;;) {
    let query = supabaseAdmin.from('CampaignDelivery').select('id, home_id, business_user_id, expires_at, clipped_at, vault_mail_id')
      .eq('campaign_id', campaignId).not('clipped_at', 'is', null).is('redeemed_at', null).is('dismissed_at', null)
      .order('id', { ascending: true }).limit(PAGE);
    if (after) query = query.gt('id', after);
    const rows = must(await query, 'reminders.deliveries');
    if (rows.length) {
      const sent = new Set(must(await supabaseAdmin.from('Notification').select('idempotency_key')
        .in('idempotency_key', rows.map((row) => keyOf(row.id))), 'reminders.sent').map((row) => row.idempotency_key));
      found.push(...rows.filter((row) => !sent.has(keyOf(row.id))));
    }
    if (rows.length < PAGE) return found;
    after = rows[rows.length - 1].id;
  }
}

async function redemptionOf(deliveryId) {
  const { data, error } = await supabaseAdmin.from('OfferRedemption').select('*').eq('delivery_id', deliveryId).order('created_at').limit(1);
  if (error) throw new Error(`reminders.redemption: ${error.message}`);
  return data?.[0] || null;
}

async function remind(row, now) {
  // A copy in the Vault says who saved it. One deleted from there is a coupon they threw away.
  const { data: mail } = row.vault_mail_id
    ? await supabaseAdmin.from('Mail').select('id, created_at, deleted_at, mail_extracted').eq('id', row.vault_mail_id).maybeSingle()
    : { data: null };
  if (row.vault_mail_id && (!mail || mail.deleted_at)) return false;
  if (Date.parse(row.expires_at) - Date.parse(mail?.created_at || row.clipped_at) <= BEFORE_MS) return false;
  const saved = mail?.mail_extracted?.local_offer || {};
  const redemption = saved.redemption_id ? await readRedemption(saved.redemption_id) : await redemptionOf(row.id);
  if (!redemption || !['clipped', 'pending'].includes(redemption.status)) return false;
  const userId = saved.saved_by || redemption.user_id;
  if (!userId || !(await isFeatureEnabled(deliveries.FLAG, userId))) return false;

  const mailDelivery = require('../mailDelivery');
  const zone = (await mailDelivery.personTimeZone(userId)) || mailDelivery.FALLBACK_TIME_ZONE;
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(now));
  if (hour < DAY_STARTS || hour >= DAY_ENDS) return false;
  if (row.home_id) {
    if (!(await getAccessibleHomeIds(userId)).includes(row.home_id)) return false;
    if (await require('../mailCampaigns/homePreferences').homeRefusesBusiness(row.home_id, row.business_user_id)) return false;
  }
  const loaded = await deliveries.loadDelivery(row.id);
  if (!loaded || deliveries.isExpired(loaded.delivery)) return false;
  const label = deliveries.creativeOf(loaded).discount_label;
  const business = deliveries.businessCard(loaded);
  const made = await require('../notificationService').createNotification({
    userId,
    type: 'mail_coupon_expiring',
    title: `Your ${label ? `${label} ` : ''}coupon ends ${dayOf(row.expires_at, loaded, { weekday: 'long', month: 'short', day: 'numeric' })}`,
    body: mail ? `${business.name}. It's in your Vault, under Local Offers.` : `${business.name}. It's with your Local Offers, in Mail.`,
    icon: '🎟',
    // The phone apps open Mail from this link; none of them opens a link to one offer yet.
    link: mail ? `/app/mailbox/${row.vault_mail_id}` : '/app/mailbox',
    metadata: { delivery_id: row.id, ...(mail ? { mail_id: row.vault_mail_id } : {}) },
    idempotencyKey: keyOf(row.id),
  });
  return Boolean(made);
}

/** One pass, at most once an hour in this process. Answers how many reminders went out. */
async function sendExpiryReminders({ now = new Date() } = {}) {
  if (now.getTime() - lastRunAt < EVERY_MS) return { coupons_reminded: 0 };
  lastRunAt = now.getTime();
  let reminded = 0;
  for (const campaignId of await campaignsEnding(now)) {
    for (const row of await clippedCoupons(campaignId)) {
      try {
        if (await remind(row, now)) reminded += 1;
      } catch (err) {
        logger.warn('coupons.reminder_skipped', { deliveryId: row.id, error: err.message });
      }
    }
  }
  return { coupons_reminded: reminded };
}

module.exports = { sendExpiryReminders };
