'use strict';

/**
 * "Your savings" (docs/product/insights-2026-12-25, part 2): what one person saved this year with mail coupons, punch-card
 * rewards and group deals on plans, and the coupons they have ready. Theirs alone: no business, and nobody else at home,
 * sees it. Every amount is one that was recorded when it was used; a store use with no amount makes it "at least".
 *
 * Money for reading mail is earned, not saved, so it is never in here (campaignMoney/earn).
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { getAccessibleHomeIds } = require('../../utils/homeMailAccess');
const mailDelivery = require('../mailDelivery');
const creativeCache = require('./creativeCache');
const homePreferences = require('./homePreferences');
const { words } = require('../campaignMoney/resultsPage');
const C = require('./constants');

const { num, cash, plural } = words;
const DAY_MS = 24 * 60 * 60 * 1000;
const SOON_DAYS = 3;
const MOST_READY = 20;
const MOST_PLACES = 3;
const ZONE = mailDelivery.FALLBACK_TIME_ZONE;

const rowsOf = async (query, what) => {
  const { data, error } = await query;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data || [];
};
const row = (label, value, sub = null) => ({ kind: 'line', label, value, sub, private: false, strong: false });
const sum = (list, of) => list.reduce((total, x) => total + (Number(of(x)) || 0), 0);

/** The time zone of the person's mailbox, so "this year" and "Ends Tuesday" are their own. */
async function zoneOf(homeIds) {
  if (!homeIds.length) return ZONE;
  return (await mailDelivery.homeTimeZone(homeIds[0]).catch(() => null)) || ZONE;
}

/** "Ends Tuesday" in its last days, "9 days left" before that. */
function endsText(expiresAt, zone, now) {
  const left = Math.ceil((new Date(expiresAt).getTime() - now.getTime()) / DAY_MS);
  if (left <= 1) return { text: 'Last day', soon: true };
  if (left <= SOON_DAYS) return { text: `Ends ${DateTime.fromJSDate(new Date(expiresAt)).setZone(zone).toFormat('cccc')}`, soon: true };
  return { text: `${left} days left`, soon: false };
}

/** Rows of a table by id, a hundred at a time: Map<id, row>. */
async function byId(table, columns, ids, key = 'id') {
  const wanted = [...new Set(ids.filter(Boolean))];
  const found = new Map();
  for (let i = 0; i < wanted.length; i += 100) {
    for (const r of await rowsOf(supabaseAdmin.from(table).select(columns).in(key, wanted.slice(i, i + 100)), table)) found.set(r[key], r);
  }
  return found;
}

/**
 * What this person used since a day. A coupon is anyone's at the home it came to, so a use online belongs to who paid or
 * ordered, not to who clipped it. A purchase that was paid back in full saved nothing.
 */
async function usedThisYear(userId, homeIds, since) {
  const mine = [`user_id.eq.${userId}`, ...(homeIds.length ? [`home_id.in.(${homeIds.join(',')})`] : [])].join(',');
  const [uses, rewards, deals] = await Promise.all([
    rowsOf(supabaseAdmin.from('OfferRedemption').select('id, user_id, merchant_id, discount_applied_cents, payment_id, verified_by_user_id').or(mine)
      .eq('status', 'redeemed').not('campaign_id', 'is', null).gte('redeemed_at', since).limit(1000), 'coupons'),
    rowsOf(supabaseAdmin.from('BusinessOrder').select('business_user_id, discount_cents, payment_id').eq('customer_user_id', userId).eq('status', 'completed')
      .eq('loyalty_reward_applied', true).gte('created_at', since).limit(1000), 'rewards'),
    rowsOf(supabaseAdmin.from('PlanRequest').select('deal_cents, refunded_cents, paid_cents, payment_id, deal_check_id').eq('user_id', userId).gt('deal_cents', 0)
      .gte('deal_used_at', since).limit(1000), 'deals'),
  ]);
  const online = uses.filter((u) => !u.verified_by_user_id);
  const [orders, checks] = await Promise.all([
    byId('BusinessOrder', 'coupon_redemption_id, customer_user_id', online.filter((u) => !u.payment_id).map((u) => u.id), 'coupon_redemption_id'),
    byId('BusinessInvoice', 'id, payment_id', deals.map((d) => d.deal_check_id)),
  ]);
  const paymentOf = (deal) => deal.payment_id || checks.get(deal.deal_check_id)?.payment_id || null;
  const payments = await byId('Payment', 'id, payer_id, payment_status', [...uses, ...rewards].map((x) => x.payment_id).concat(deals.map(paymentOf)));
  const kept = (paymentId) => payments.get(paymentId)?.payment_status !== 'refunded_full';
  return {
    coupons: uses.filter((u) => (payments.get(u.payment_id)?.payer_id || orders.get(u.id)?.customer_user_id || u.user_id) === userId && kept(u.payment_id)),
    rewards: rewards.filter((r) => kept(r.payment_id)),
    deals: deals.filter((d) => kept(paymentOf(d)) && !(d.paid_cents > 0 && d.refunded_cents >= d.paid_cents)),
  };
}

/** Coupons this person's homes clipped that can still be used, the soonest to end first. */
async function readyFor(userId, homeIds, zone, now) {
  const scope = [`target_user_id.eq.${userId}`, ...(homeIds.length ? [`home_id.in.(${homeIds.join(',')})`] : [])].join(',');
  const rows = await rowsOf(supabaseAdmin.from('CampaignDelivery').select('id, campaign_id, expires_at').or(scope).eq('status', 'clipped')
    .is('redeemed_at', null).gt('expires_at', now.toISOString()).order('expires_at', { ascending: true }).limit(MOST_READY * 2), 'ready');
  const creatives = await creativeCache.getCreatives(rows.map((r) => r.campaign_id));
  return rows.filter((r) => creatives.get(r.campaign_id)?.offer).slice(0, MOST_READY).map((r) => {
    const creative = creatives.get(r.campaign_id);
    const ends = endsText(r.expires_at, zone, now);
    return { delivery_id: r.id, title: creative.headline || creative.offer.pill, business: creative.business.name, ends_text: ends.text, soon: ends.soon };
  });
}

async function placesOf(coupons) {
  const counts = new Map();
  for (const c of coupons) if (c.merchant_id) counts.set(c.merchant_id, (counts.get(c.merchant_id) || 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, MOST_PLACES);
  if (!top.length) return [];
  const names = new Map((await rowsOf(supabaseAdmin.from('User').select('id, name, username').eq('account_type', 'business').in('id', top.map(([id]) => id)), 'places'))
    .map((b) => [b.id, b]));
  return top.filter(([id]) => names.has(id)).map(([id, n]) => ({ ...row(names.get(id).name, `${plural(n, 'offer')} used`), username: names.get(id).username }));
}

/** GET …/offers/savings: the whole page, in words. */
async function savingsFor(user, now = new Date()) {
  const homeIds = await getAccessibleHomeIds(user.id);
  const zone = await zoneOf(homeIds);
  const since = DateTime.fromJSDate(now).setZone(zone).startOf('year').toUTC().toISO();
  const [{ coupons, rewards, deals }, ready, prefs] = await Promise.all([
    usedThisYear(user.id, homeIds, since), readyFor(user.id, homeIds, zone, now), homePreferences.forHomes(homeIds),
  ]);
  const fromCoupons = sum(coupons, (c) => c.discount_applied_cents);
  const fromRewards = sum(rewards, (r) => r.discount_cents);
  const fromDeals = sum(deals, (d) => d.deal_cents);
  const saved = fromCoupons + fromRewards + fromDeals;
  const used = coupons.length + rewards.length + deals.length;
  const least = coupons.some((c) => c.discount_applied_cents == null);
  const soon = ready.filter((r) => r.soon).length;
  const homes = homeIds.map((id) => ({ id, ...prefs.get(id) }));
  const off = homes.length > 0 && homes.every((h) => h.allow_local_offers === false);
  const home = homes[0];
  const amount = `${least && saved ? 'at least ' : ''}${cash(saved)}`;
  return {
    version: 1,
    // The one row on the shelf that leads here; null until something was saved.
    line: saved > 0 ? `You saved ${amount} this year` : null,
    year: used || ready.length ? {
      label: 'This year', text: saved > 0 ? `You saved ${amount}.` : used ? 'You used offers with no amount recorded.' : 'Nothing saved yet this year.', good: saved > 0,
      tiles: [
        { label: 'Offers used', value: num(used), tone: 'neutral', private: false },
        { label: 'Kept for later', value: num(ready.length), tone: 'neutral', private: false },
        { label: 'Ending soon', value: num(soon), tone: soon ? 'warning' : 'neutral', private: false },
      ],
    } : null,
    empty: used || ready.length ? null : { title: 'Nothing saved yet.', body: 'When you use an offer or a punch-card reward, it adds up here.', button: off ? null : 'See local offers' },
    ready,
    sources: saved > 0 ? [
      ...(fromCoupons ? [row('Mail coupons', cash(fromCoupons))] : []), ...(fromRewards ? [row('Punch-card rewards', cash(fromRewards))] : []),
      ...(fromDeals ? [row('Group deals on plans', cash(fromDeals))] : []),
    ] : [],
    places: await placesOf(coupons),
    get: home && !off ? {
      home_id: home.id,
      rows: [
        row('Offers a week', home.max_offers_per_week ? `Up to ${num(home.max_offers_per_week)}` : 'None'),
        row('Kinds you chose', home.preferred_categories.length ? num(home.preferred_categories.length) : 'All'),
        row('Businesses you stopped', num(home.blocked_business_ids.length)),
      ],
      button: 'Household offer settings',
    } : null,
    off: off ? { home_id: home.id, title: 'Your household turned local offers off.', body: 'Coupons you already saved still work. Nothing new will come.', button: 'Household offer settings' } : null,
  };
}

// ─── Why this, and a say in it ─────────────────────────────────

/** "Why am I seeing this?": the area and the limit, as they were chosen; never anything about the person. */
async function whyFor(loaded) {
  const { delivery, campaign, creative } = loaded;
  const name = creative.business?.name || 'this business';
  const privacy = `${name} sees totals only. If you order, it sees that order, like any other.`;
  if (!delivery.home_id) return { text: `This note went to customers and followers of ${name}.`, privacy };
  const [{ data: sent }, prefs] = await Promise.all([
    supabaseAdmin.from('AdCampaign').select('audience_mode, audience_segment, creative_payload').eq('id', campaign.id).maybeSingle(),
    homePreferences.forHomes([delivery.home_id]),
  ]);
  const miles = sent?.creative_payload?.radius_miles;
  const where = sent?.audience_mode === 'zipcodes' ? `Your home is in a ZIP code ${name} chose`
    : miles ? `Your home is within ${miles} ${miles === 1 ? 'mile' : 'miles'} of ${name}` : `Your home is near ${name}`;
  const most = prefs.get(delivery.home_id)?.max_offers_per_week ?? C.DEFAULT_MAX_OFFERS_PER_WEEK;
  // Which kind of home it went to, and never which kind this one is.
  const chosen = { new_movers_90d: ' This one went to homes someone moved into lately.' }[sent?.audience_segment]
    || (['non_customers', 'returning_customers'].includes(sent?.audience_segment) ? ` It went to some homes there, chosen by whether they’ve bought from ${name} on Pantopus before.` : '');
  return { text: `${where}, and your household gets up to ${plural(most, 'offer')} a week.${chosen}`, privacy };
}

const SAYS = Object.freeze({ useful: 'Useful', not_for_me: 'Not for me', already_customer: 'Already a customer', fewer: 'Fewer like this' });
const CHOICES = Object.entries(SAYS).map(([key, label]) => ({ key, label }));

/**
 * What a home says about a piece. It changes which later offers it gets (audience.js), and the business never sees it:
 * "Not for me" and "Fewer like this" keep the business away for C.FEEDBACK_REST_DAYS, and "Not for me" takes the piece off the
 * shelf; "Already a customer" keeps its offers for new customers away.
 */
async function say(loaded, what) {
  const { delivery, creative } = loaded;
  const now = new Date().toISOString();
  // "Not for me" leaves the shelf without becoming "Dismissed": that total is the business's to see, and this is not.
  const leaves = what === 'not_for_me' && !delivery.dismissed_at;
  const { error } = await supabaseAdmin.from('CampaignDelivery').update({ feedback: what, feedback_at: now, ...(leaves ? { dismissed_at: now } : {}) }).eq('id', delivery.id);
  if (error) throw new Error(error.message);
  const name = creative.business?.name || 'this business';
  const text = {
    useful: 'Thanks. That helps us choose.',
    not_for_me: `Off your shelf. Nothing more from ${name} for ${C.FEEDBACK_REST_DAYS} days.`,
    already_customer: `Thanks. Offers ${name} makes for new customers won’t come to you.`,
    fewer: `You’ll get fewer. Nothing more from ${name} for ${C.FEEDBACK_REST_DAYS} days.`,
  }[what];
  return { feedback: what, text, removed: what === 'not_for_me' };
}

module.exports = { savingsFor, whyFor, say, SAYS: Object.keys(SAYS), CHOICES };
