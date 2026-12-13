'use strict';

/**
 * "Your coupon ends soon" (Wave E, spec section 2, surface 2): saving a Local Offer's coupon to the Vault sets one
 * reminder, three days before it ends, for the person who saved it. Run by the campaign lifecycle job.
 *
 * Once per coupon (the notice's idempotency key), in the person's own daytime, and only while it would still be
 * welcome: the coupon is unused, the Home hasn't stopped the business or turned offers off, and the person can still
 * read that Home's mail. A coupon saved with less than three days left was just read, so it gets no reminder.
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

/** This campaign's saved, unused coupons nobody has been reminded of yet. */
async function savedCoupons(campaignId) {
  const found = [];
  let after = null;
  for (;;) {
    let query = supabaseAdmin.from('CampaignDelivery').select('id, home_id, business_user_id, expires_at, vault_mail_id')
      .eq('campaign_id', campaignId).not('vault_mail_id', 'is', null).is('redeemed_at', null).is('dismissed_at', null)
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

async function remind(row, now) {
  const { data: mail } = await supabaseAdmin.from('Mail').select('id, created_at, deleted_at, mail_extracted')
    .eq('id', row.vault_mail_id).maybeSingle();
  if (!mail || mail.deleted_at || Date.parse(row.expires_at) - Date.parse(mail.created_at) <= BEFORE_MS) return false;
  const saved = mail.mail_extracted?.local_offer || {};
  const redemption = saved.redemption_id ? await readRedemption(saved.redemption_id) : null;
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
    body: `${business.name}. It's in your Vault, under Local Offers.`,
    icon: '🎟',
    link: `/app/mailbox/${row.vault_mail_id}`,
    metadata: { delivery_id: row.id, mail_id: row.vault_mail_id },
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
    for (const row of await savedCoupons(campaignId)) {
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
