'use strict';

/**
 * What a draft is likely to do, and what to know before paying for it (docs/product/insights-2026-12-25, part 2): the
 * composer's last step, in words, for every app to draw. An app works nothing out.
 *
 *   forecastFor(business, campaignId)   { expect: { rows, cover, ask }, checks }
 *   helpFor(business)                   what the first steps offer: goals, notice templates, and where a button can lead
 *
 * An overlap with homes that had the last mailing is said in words, never as a number: an exact one, while the owner moves
 * the area, would say which homes are which.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const directDb = require('../../config/directDb');
const logger = require('../../utils/logger');
const campaigns = require('./campaigns');
const orderTargets = require('./orderTargets');
const remaining = require('./remaining');
const { params, audienceWhere } = require('./audience');
const { words } = require('../campaignMoney/resultsPage');
const shared = require('../campaignMoney/shared');
const C = require('./constants');

const { num, cash, short, plural } = words;
const DAY_MS = 24 * 60 * 60 * 1000;
const PAST = 3;
// Under this many homes one mailing's share of readers says nothing about the next one.
const PAST_HOMES = 50;

const row = (label, value, extra = {}) => ({ kind: 'line', label, value, sub: null, private: false, strong: false, ...extra });
const read = async (query, what) => {
  const { data, error } = await query;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
};

// ─── What to expect ────────────────────────────────────────────

/** The share of homes that read this business's last mailings, or the usual estimate until it has some of its own. */
async function readRates(businessId) {
  const sent = await read(supabaseAdmin.from('AdCampaign').select('delivered_count, verified_read_count, budget_total_cents, price_per_read_cents, starts_at')
    .eq('business_user_id', businessId).neq('audience_mode', 'own_customers').not('funded_at', 'is', null)
    .not('dispatch_completed_at', 'is', null).lte('starts_at', new Date(Date.now() - 3 * DAY_MS).toISOString())
    .gte('delivered_count', PAST_HOMES).order('starts_at', { ascending: false }).limit(PAST * 5), 'past') || [];
  // One whose budget ran out stopped counting there: how many more would have read it isn't known.
  const rows = sent.filter((r) => (r.verified_read_count + 1) * r.price_per_read_cents <= r.budget_total_cents || r.verified_read_count >= r.delivered_count).slice(0, PAST);
  if (rows.length < PAST) return { low: C.READ_RATE_LOW, high: C.READ_RATE_HIGH, from: 'Our first estimate, until you have results of your own' };
  const rates = rows.map((r) => r.verified_read_count / r.delivered_count);
  // As far apart as they were, and never closer than a tenth either way.
  const mid = rates.reduce((a, b) => a + b, 0) / rates.length;
  return { low: Math.max(0, Math.min(...rates, mid * 0.9)), high: Math.min(1, Math.max(...rates, mid * 1.1)), from: `From ${PAST} of your last mailings` };
}

/** What this business usually sells for before a discount, in cents (the middle of its own sales); null under ten of them. */
async function usualSale(businessId) {
  const { data } = await supabaseAdmin.rpc('business_usual_sales', { p_business_user_id: businessId });
  const middle = Array.isArray(data) ? Number(data[1]) : 0;
  return middle > 0 ? middle : null;
}

/** What one sale leaves after this offer's discount: goods and labor are a share of the full price. Null when it can't be said. */
function keptOf(offer, sale, margin) {
  const order = Math.max(sale, offer.min_purchase_cents || 0);
  let off = null;
  if (offer.discount_type === 'percentage') off = Math.min(Math.round((order * offer.discount_value) / 100), offer.max_discount_cents || Infinity);
  if (offer.discount_type === 'fixed') off = Math.min(offer.discount_value, order);
  if (off === null) return null;
  return { order, left: Math.round((order * margin) / 100) - off, pill: offer.discount_type === 'percentage' ? `${offer.discount_value}% off` : `${short(offer.discount_value)} off` };
}

function coverOf(kept, highCost) {
  if (!kept) return null;
  if (kept.left <= 0) {
    return { text: 'More sales wouldn’t cover it.', sub: `At ${kept.pill}, a ${short(kept.order)} order leaves you nothing after your costs. A smaller discount or a higher minimum changes that.`, tone: 'warning' };
  }
  const sales = Math.max(1, Math.ceil(highCost / kept.left));
  return { text: `About ${plural(sales, 'extra sale')} would cover it.`, sub: `You keep about ${cash(kept.left)} of a ${short(kept.order)} order at ${kept.pill}.`, tone: 'success' };
}

// ─── Before you send ───────────────────────────────────────────

const ok = (title) => ({ ok: true, title, body: null, action: null });
const mind = (title, body, action = null) => ({ ok: false, title, body, action });

/** Whether what the coupon opens can be paid for right now. */
async function orderCheck(business, offer) {
  if (!offer || offer.redemption_mode === 'instore') return null;
  const target = await orderTargets.resolve(business, offer.order_target);
  if (!target || orderTargets.wasUnread(target)) return null;
  const booking = ['catalog_item', 'event_type'].includes(target.type) && Boolean(target.booking);
  if (target.available) return ok(booking ? 'Online booking is on' : target.type === 'storefront_order' ? 'Pickup ordering is on' : 'Online payment is on');
  return mind(booking ? 'Online booking is off' : 'Online ordering is off',
    `This coupon opens your ${booking ? 'booking' : 'order'} page. Turn it on, or make the coupon in store only.`,
    booking ? null : { kind: 'ordering_settings', label: 'Review ordering settings' });
}

/**
 * Homes of this audience that already had something from this business: how many, when the last came, and the mailing that was
 * the last for most of them, with how many homes and when.
 */
async function overlapWith(target, businessId, since, until) {
  const p = params();
  const where = audienceWhere(target, p);
  const mine = p.add(businessId);
  const rows = await directDb.read('mail_campaign_overlap', `
    WITH audience AS (
      SELECT h.id, x.deliver_at, x.campaign_id FROM "Home" h
      LEFT JOIN LATERAL (SELECT d.deliver_at, d.campaign_id FROM "CampaignDelivery" d WHERE d.home_id = h.id AND d.business_user_id = ${mine}::uuid
        AND d.status <> 'suppressed' AND d.deliver_at >= ${p.add(since)}::timestamptz AND d.deliver_at < ${p.add(until)}::timestamptz
        ORDER BY d.deliver_at DESC LIMIT 1) x ON true
      WHERE ${where}
    ), top AS (
      SELECT campaign_id, count(*)::int AS homes, max(deliver_at) AS at FROM audience WHERE campaign_id IS NOT NULL
      GROUP BY campaign_id ORDER BY count(*) DESC, max(deliver_at) DESC LIMIT 1
    )
    SELECT count(*)::int AS homes, count(a.deliver_at)::int AS had, max(a.deliver_at) AS last,
      (SELECT campaign_id FROM top) AS campaign_id, (SELECT homes FROM top) AS campaign_homes, (SELECT at FROM top) AS campaign_at
    FROM audience a`, p.values, { alone: true });
  return rows[0] || { homes: 0, had: 0 };
}

async function overlapCheck(row_, target, zone) {
  // Under the floor nothing is said about these homes at all: it could be one of them.
  if (!target || !Number(row_.k_anon_reach_estimate)) return null;
  const arrives = new Date(row_.starts_at);
  const at = arrives.toISOString();
  const cooldown = new Date(arrives.getTime() - C.BUSINESS_COOLDOWN_DAYS * DAY_MS).toISOString();
  const day = (when) => DateTime.fromJSDate(new Date(when)).setZone(zone).toFormat('LLLL d');
  const rested = await overlapWith(target, row_.business_user_id, cooldown, at);
  if (rested.homes && rested.had * 2 >= rested.homes) {
    // The first morning that is past their rest.
    const free = DateTime.fromJSDate(new Date(rested.last)).setZone(zone).plus({ days: C.BUSINESS_COOLDOWN_DAYS + 1 });
    return { ...mind('Most of these homes won’t get this one yet', `They had mail from you on ${day(rested.last)}, and a home hears from the same business once in ${C.BUSINESS_COOLDOWN_DAYS} days. Pick ${free.toFormat('LLLL d')} or later and it reaches them.`,
      { kind: 'change_day', label: `Choose ${free.toFormat('LLLL d')}`, change: free.toFormat('yyyy-MM-dd') }), resting: true };
  }
  const before = await overlapWith(target, row_.business_user_id, new Date(arrives.getTime() - 60 * DAY_MS).toISOString(), cooldown);
  if (before.homes && before.campaign_id && before.campaign_homes * 2 >= before.homes) {
    const last = await read(supabaseAdmin.from('AdCampaign').select('name, format').eq('id', before.campaign_id).maybeSingle(), 'last');
    if (last) return mind(`Most of these homes got “${last.name}”`, `It arrived ${day(before.campaign_at)}. You can still send this one.`);
  }
  return null;
}

async function forecastFor(business, campaignId) {
  const campaign = await campaigns.loadCampaign(business.id, campaignId);
  if (campaign.audience_mode === 'own_customers') return { expect: null, checks: [] };
  const creative = campaign.creative_payload || {};
  const zone = creative.time_zone || 'America/Los_Angeles';
  const offer = campaign.format === 'coupon' ? creative.offer : null;
  const target = await campaigns.targetFor(business.id, {
    audience_mode: campaign.audience_mode, audience_segment: campaign.audience_segment, business_location_id: campaign.business_location_id,
    radius_miles: creative.radius_miles, zipcodes: campaign.target_zipcodes || [],
  });
  const homes = Number(campaign.k_anon_reach_estimate) || 0;
  const [rates, sale, profile, orders, overlap, item] = await Promise.all([
    readRates(business.id), offer ? usualSale(business.id) : null,
    read(supabaseAdmin.from('BusinessProfile').select('default_margin_pct').eq('business_user_id', business.id).maybeSingle(), 'margin'),
    orderCheck(business, offer).catch((err) => { logger.warn('mailCampaigns.order_check_skipped', { error: err.message }); return null; }),
    overlapCheck(campaign, target, zone).catch((err) => { logger.warn('mailCampaigns.overlap_skipped', { error: err.message }); return null; }),
    remaining.itemFor(business.id, creative.sell_item_id).catch((err) => { logger.warn('mailCampaigns.item_unread', { error: err.message }); return undefined; }),
  ]);
  // Mail about one item is held against that item's own price and what is left of it.
  const selling = Boolean(creative.sell_item_id);
  const price = Number(campaign.price_per_read_cents) || C.PRICE_PER_READ_CENTS;
  const budget = Number(campaign.budget_total_cents) || homes * price;
  const most = Math.min(homes, Math.floor(budget / price));
  const low = Math.min(most, Math.round(homes * rates.low));
  const high = Math.min(most, Math.round(homes * rates.high));
  const range = (a, b, f) => (a === b ? f(a) : `${f(a)} to ${f(b)}`);
  const margin = Number(profile?.default_margin_pct) || null;
  const kept = offer && margin && sale ? keptOf(offer, sale, margin) : null;
  // Most of these homes would be passed over on that day: how many read it and what it costs would be made up.
  const { resting = false, ...said } = overlap || {};
  const expect = homes && !resting ? {
    rows: [
      row('Homes it can reach', `About ${num(homes)}`, { sub: `${cash(Math.max(homes * price, C.minBudgetCents(homes)))} covers every one of them` }),
      row('Homes likely to read it', range(low, high, num), { sub: rates.from }),
      row('Likely cost', range(low * price, high * price, cash), { strong: true }),
      row('Paper to the same homes', `About ${short(Math.round((homes * shared.PAPER_COST_PER_HOME_CENTS) / 100) * 100)}`),
      ...(offer && campaign.ends_at ? [row('Coupon ends', DateTime.fromISO(campaign.ends_at).setZone(zone).toFormat('ccc, LLL d'))] : []),
    ],
    cover: selling ? remaining.coverFor(item, offer, margin, high * price) : coverOf(kept, high * price),
    ask: (offer || selling) && !margin ? { kind: 'margin', value: null, label: 'What do you keep from a $100 sale, before ads?', sub: 'Optional. It tells you how many sales cover a mailing.' } : null,
  } : null;
  const checks = [
    resting ? said : null,
    orders,
    ...(selling && item !== undefined ? remaining.checksFor(item, creative.pause_when_sold_out === true, offer) : []),
    homes && homes < C.ENOUGH_TO_JUDGE ? mind(`Fewer than ${C.ENOUGH_TO_JUDGE} homes`, 'You’ll see uses and sales, but few details, so no home can be told apart.') : null,
    overlap && !resting ? said : null,
  ].filter(Boolean);
  return { expect, checks };
}

// ─── What the first steps offer ────────────────────────────────

// Each with the kind of mail and the homes that suit it, to start from. The keys are constants.GOALS; `sell_remaining` is answered
// beside them (`remaining`), with the items it is about: an app from before it can't ask which one.
const GOALS = [
  { key: 'new_customers', label: 'Bring new customers', format: 'coupon', segment: 'non_customers' },
  { key: 'bring_back', label: 'Bring customers back', format: 'coupon', segment: 'returning_customers' },
  { key: 'sell_item', label: 'Sell an item', format: 'coupon', segment: null },
  { key: 'fill_bookings', label: 'Fill open bookings', format: 'coupon', segment: null },
  { key: 'announce', label: 'Announce something', format: 'postcard', segment: null },
  { key: 'update_customers', label: 'Update customers', format: 'customer_note', segment: null },
];

const webBase = () => String(process.env.PUBLIC_WEB_URL || process.env.APP_URL || 'https://pantopus.com').trim().replace(/\/+$/, '');

/** "7:00 a.m." */
const clock = (time) => DateTime.fromFormat(String(time).slice(0, 5), 'HH:mm').toFormat('h:mm a').replace('AM', 'a.m.').replace('PM', 'p.m.');
const listed = (days) => (days.length < 2 ? days.join('') : `${days.slice(0, -1).join(', ')} and ${days[days.length - 1]}`);

/** The next days the main location is closed on purpose, and when it opens again; words to start from when none is set. */
async function holidayHours(business, zone) {
  const blank = { headline: 'We’re closed [day]', body: 'Back [day] at [time].' };
  const location = await read(supabaseAdmin.from('BusinessLocation').select('id, timezone').eq('business_user_id', business.id).eq('is_active', true)
    .order('is_primary', { ascending: false }).limit(1).maybeSingle(), 'location');
  if (!location) return blank;
  const today = DateTime.now().setZone(location.timezone || zone).startOf('day');
  const [special, usual] = await Promise.all([
    read(supabaseAdmin.from('BusinessSpecialHours').select('date, is_closed, open_time').eq('location_id', location.id)
      .gte('date', today.toISODate()).lte('date', today.plus({ days: 45 }).toISODate()).order('date'), 'special'),
    read(supabaseAdmin.from('BusinessHours').select('day_of_week, is_closed, open_time').eq('location_id', location.id), 'hours'),
  ]);
  const byDate = new Map((special || []).map((s) => [s.date, s]));
  const first = (special || []).find((s) => s.is_closed);
  if (!first) return blank;
  const closed = [];
  let back = null;
  for (let i = 0; i < 14 && !back; i += 1) {
    const day = DateTime.fromISO(first.date).plus({ days: i });
    const set = byDate.get(day.toISODate());
    const week = (usual || []).filter((h) => h.day_of_week === day.weekday % 7);
    const open = set ? !set.is_closed && set.open_time : week.find((h) => !h.is_closed && h.open_time)?.open_time;
    if (set?.is_closed) closed.push(day);
    else if (open) back = { day, open };
  }
  return {
    headline: `We’re closed ${listed(closed.map((d) => d.toFormat('LLLL d')))}`.slice(0, 48),
    body: back ? `Back ${back.day.toFormat('cccc, LLLL d')} at ${clock(back.open)}` : 'Back [day] at [time].',
  };
}

/** Where a button can lead: only what is open now. Order and book go to the business's own pages. */
async function linksFor(business, targets) {
  const at = business.username ? `${webBase()}/b/${encodeURIComponent(business.username)}` : null;
  const profile = await read(supabaseAdmin.from('BusinessProfile').select('website').eq('business_user_id', business.id).maybeSingle(), 'website');
  const order = targets.find((t) => t.type === 'storefront_order' && t.available);
  const book = targets.find((t) => t.booking && t.available);
  const site = /^https:\/\//i.test(profile?.website || '') ? profile.website : profile?.website ? `https://${String(profile.website).replace(/^http:\/\//i, '')}` : null;
  return [
    at ? { key: 'page', label: 'Your page', words: 'See our page', url: at } : null,
    order?.url ? { key: 'order', label: 'Order', words: 'Order now', url: order.url } : null,
    book?.url ? { key: 'book', label: 'Book', words: 'Book a time', url: book.url } : null,
    site ? { key: 'website', label: 'Website', words: 'Visit our website', url: site } : null,
  ].filter(Boolean);
}

async function helpFor(business) {
  const targets = await orderTargets.listTargets(business).catch(() => []);
  const [links, left] = await Promise.all([
    linksFor(business, targets),
    remaining.listFor(business, targets).catch((err) => { logger.warn('mailCampaigns.remaining_unread', { error: err.message }); return null; }),
  ]);
  const page = links.find((l) => l.key === 'page');
  const button = (label) => (page ? { label, url: page.url } : null);
  const hours = await holidayHours(business, 'America/Los_Angeles').catch((err) => {
    logger.warn('mailCampaigns.hours_unread', { error: err.message });
    return { headline: 'We’re closed [day]', body: 'Back [day] at [time].' };
  });
  return {
    goals: GOALS,
    // Null when nothing with a count can be ordered now.
    remaining: left,
    links,
    notices: [
      { key: 'holiday_hours', label: 'Holiday hours', ...hours, cta: button('See our hours') },
      { key: 'new_location', label: 'New location', headline: 'We have a new location', body: 'Find us at [address]. We open [day] at [time].', cta: button('See our page') },
      { key: 'service_alert', label: 'Service alert', headline: '[What] isn’t available today', body: 'We expect it back [when]. Thank you for your patience.', cta: button('See our page') },
      { key: 'event', label: 'Event or opening', headline: 'Join us [day]', body: '[What is happening], from [time] at [place].', cta: button('See our page') },
    ],
  };
}

module.exports = { forecastFor, helpFor };
