'use strict';

/**
 * Selling what a shop has left (V2.2, "Sell my remaining inventory"): a mail campaign about one item with a count. The campaign keeps
 * the item (`creative_payload.sell_item_id`) and whether it pauses by itself once that is sold out (`pause_when_sold_out`);
 * everything else is read from the item and its orders, so nothing here is stored twice.
 *
 *   listFor(business, targets)   what the composer offers: the counted items a customer can order now, the slowest first
 *   itemFor(businessId, id)      one item as it stands: { id, name, price_cents, left, sold_out, off_sale, old_count }
 *   coverFor(...)                the sales that would cover the mail, held against what is left
 *   resultsFor(campaign, ...)    what was sold of it since the mail arrived, beside the same days before
 *   pauseSoldOut()               the lifecycle job's part: a running campaign whose item sold out stops charging for reads
 *
 * No customer, address or single order leaves here, and none of it reaches a home: what a home sees of a campaign is
 * mailCampaigns/creativeCache.js, which names its own keys.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const money = require('../businessMoney/shared');
const storefront = require('../businessCommerce/storefront');
const batches = require('../businessCommerce/batch');
const shared = require('../campaignMoney/shared');
const { IN_STORE_TYPES } = require('./constants');
const { words, line, RULE } = require('../campaignMoney/resultsPage');

const { num, cash, short, plural } = words;
const DAY_MS = 24 * 60 * 60 * 1000;
const LATELY_DAYS = 28;
const NEW_DAYS = 7;
const LISTED = 20;
const WEEKS_BACK = 8;
const MIN_BUDGET_CENTS = 500;
const ITEM_COLUMNS = 'id, business_user_id, name, price_cents, status, is_orderable, in_stock, track_inventory, stock_quantity, external_provider, last_synced_at, created_at, updated_at, details';
// An order counts once the shop took it; one declined, cancelled or never picked up sold nothing.
const SOLD = ['accepted', 'preparing', 'ready', 'completed'];

const counted = (item) => item.track_inventory === true && Number.isSafeInteger(item.stock_quantity);
// Hidden, or not to be ordered: its count says nothing about that, and more stock wouldn't help.
const offSale = (item) => item.status !== 'active' || item.is_orderable !== true;
const soldOut = (item) => !item || offSale(item) || !storefront.inStock(item);
/** `item` as shown() answers it, or null: why it can't be ordered, and what the owner does about it. */
const gone = (item) => (item?.batch_over ? { why: 'can’t be ordered any more: its batch is over', todo: 'Offer it again' } : item && !item.off_sale ? { why: 'is sold out', todo: 'Add to its stock' } : { why: 'can’t be ordered right now', todo: 'Put it back on sale' });

function shown(item) {
  return {
    id: item.id, name: item.name, price_cents: item.price_cents, created_at: item.created_at,
    left: counted(item) ? Math.max(0, item.stock_quantity) : null, sold_out: soldOut(item), off_sale: offSale(item), old_count: storefront.oldCount(item), count_note: storefront.oldCountNote(item), batch_over: batches.isOver(item),
    for_later: batches.stateOf(item) === 'open' && Date.parse(batches.batchOf(item).from) > Date.now(),
  };
}

async function readItems(ids) {
  return money.readByIds(ids, (some) => supabaseAdmin.from('BusinessCatalogItem').select(ITEM_COLUMNS).in('id', some));
}

/** One item of this business, or null when it isn't there any more. Throws when it can't be read. */
async function itemFor(businessUserId, itemId) {
  if (!itemId) return null;
  const [item] = await readItems([itemId]);
  return item && String(item.business_user_id) === String(businessUserId) ? shown(item) : null;
}

/** The lines sold of these items in orders begun in [from, to), each with its order: a shop may accept one after the offer's last moment. */
async function linesOf(businessUserId, itemIds, from, to) {
  if (!itemIds.length) return [];
  return money.readAllRows((start, end) => supabaseAdmin.from('BusinessOrderItem')
    .select('id, catalog_item_id, quantity, line_total_cents, order:order_id!inner(id, business_user_id, status, payment_mode, created_at, subtotal_cents, discount_cents, tax_cents, tip_cents, total_cents, fulfillment_fee_cents, item_charges_cents, tax_terms, '
      + 'accepted_at, completed_at, pickup_window_end_at, pickup_proof, handed_over_by_user_id, payment_id, gift_card_id, gift_card_applied_cents, coupon_redemption_id, lines:BusinessOrderItem(id, line_total_cents))')
    .in('catalog_item_id', itemIds).eq('order.business_user_id', businessUserId).in('order.status', SOLD)
    .gte('order.created_at', from.toISOString()).lt('order.created_at', to.toISOString()).order('id').range(start, end));
}

// ─── The composer's list ───────────────────────────────────────

/** "While it lasts" beside the name, when both fit a headline. */
const headlineFor = (name) => (name.length + 16 <= 48 ? `${name}, while it lasts` : name.slice(0, 48).trim());

/** `targets`: what a coupon can open, as orderTargets.listTargets answered it. */
async function listFor(business, targets, now = new Date()) {
  const open = new Map(targets.filter((t) => t.type === 'catalog_item' && t.storefront && t.available).map((t) => [String(t.id), t]));
  const items = (await readItems([...open.keys()])).filter((item) => counted(item) && !soldOut(item));
  if (!items.length) return null;
  const sold = new Map();
  for (const row of await linesOf(business.id, items.map((item) => item.id), new Date(now.getTime() - LATELY_DAYS * DAY_MS), now)) {
    sold.set(row.catalog_item_id, (sold.get(row.catalog_item_id) || 0) + row.quantity);
  }
  const rows = items.map((item) => {
    const lately = sold.get(item.id) || 0;
    const age = Math.floor((now.getTime() - new Date(item.created_at).getTime()) / DAY_MS);
    const since = Math.min(LATELY_DAYS, Math.max(1, age));
    // Nothing sold of it in its first days says nothing yet: it goes last.
    return { item, lately, age, days: lately ? (item.stock_quantity * since) / lately : age < NEW_DAYS ? 0 : Infinity };
  }).sort((a, b) => b.days - a.days || b.item.stock_quantity - a.item.stock_quantity || a.item.name.localeCompare(b.item.name));
  return {
    label: 'Sell what I have left',
    question: 'What do you have left?',
    items: rows.slice(0, LISTED).map(({ item, lately, age }) => ({
      id: item.id, name: item.name, price_cents: item.price_cents, price_text: cash(item.price_cents), left: item.stock_quantity,
      line: `${num(item.stock_quantity)} left · ${lately ? `${num(lately)} sold` : 'none sold'} ${age >= LATELY_DAYS ? `in the last ${LATELY_DAYS} days` : `since you added it ${age < 1 ? 'today' : age === 1 ? 'yesterday' : `${age} days ago`}`}`,
      note: storefront.oldCountNote(item),
      headline: headlineFor(item.name), url: open.get(String(item.id)).url,
    })),
  };
}

// ─── Before it is paid for ─────────────────────────────────────

/** What one order of the item leaves: { each, order, off, pieces }, or null while the discount can't be worked out. */
function eachOf(item, offer, margin) {
  // A coupon with a smallest order takes that many of the item: they come off what is left.
  const pieces = Math.max(1, Math.ceil((offer?.min_purchase_cents || 0) / item.price_cents));
  const order = pieces * item.price_cents;
  let off = 0;
  if (offer?.discount_type === 'percentage') off = Math.min(Math.round((order * offer.discount_value) / 100), offer.max_discount_cents || Infinity);
  else if (offer?.discount_type === 'fixed') off = Math.min(offer.discount_value, order);
  else if (offer) return null;
  return { order, off, pieces, each: Math.round((order * margin) / 100) - off };
}

/**
 * The sales that would cover the mail, held against what is left. `highCost`: what it is likely to cost at most. Null when it can't
 * be said: no margin yet, a free item, or no count.
 */
function coverFor(item, offer, margin, highCost) {
  if (!item || item.sold_out || item.left === null || !(item.price_cents > 0) || !margin) return null;
  const sale = eachOf(item, offer, margin);
  if (!sale) return null;
  const at = sale.off ? `at ${short(sale.off)} off` : 'at full price';
  if (sale.each <= 0) {
    return { text: 'More sales wouldn’t cover it.', sub: `A ${short(sale.order)} order ${at} leaves you nothing after your costs. A smaller discount, or full price, changes that.`, tone: 'warning' };
  }
  const needed = Math.max(1, Math.ceil(highCost / sale.each));
  const keeps = `You keep about ${cash(sale.each)} of a ${short(sale.order)} order ${at}.${sale.pieces === 1 ? '' : ` The coupon starts at ${short(offer.min_purchase_cents)}, so an order is ${num(sale.pieces)} of them.`}`;
  const all = sale.pieces === 1 ? 'Selling all of them' : 'What you have left';
  const sales = sale.pieces === 1 ? plural(needed, 'extra sale') : `${plural(needed, 'extra order')} of ${num(sale.pieces)}`;
  if (needed * sale.pieces <= item.left) return { text: `About ${sales} would cover it, and you have ${num(item.left)} left.`, sub: keeps, tone: 'success' };
  const most = Math.floor((sale.each * Math.floor(item.left / sale.pieces)) / 100) * 100;
  return {
    text: `It would take about ${sales} to cover it, and you have ${num(item.left)} left.`,
    sub: `${keeps} ${most >= MIN_BUDGET_CENTS ? `${all} would cover about ${short(most)} of mail.` : `${all} wouldn’t cover a mailing. A free note to your customers costs nothing.`}`,
    tone: 'warning',
  };
}

/** What to know about the item first, in the words of forecast.js's checks. `offer`: the coupon's terms, or null. */
function checksFor(item, pauses, offer = null) {
  const mind = (title, body) => ({ ok: false, title, body, action: null });
  if (!item) return [mind('This item isn’t in your storefront any more', 'Choose another one, or write this mail without an item.')];
  if (item.sold_out) return [mind(`${item.name} ${gone(item).why}`, `${gone(item).todo} before you send this.`)];
  return [
    // A coupon isn't taken for a later pickup (businessCommerce/pricing.couponFor).
    item.for_later && offer && offer.redemption_mode !== 'instore' && !IN_STORE_TYPES.includes(offer.discount_type) ? mind(`This coupon won’t come off ${item.name} in the app`,
      `Coupons can’t be used on orders for a later pickup yet, and this batch is one. ${offer.redemption_mode === 'online' ? 'Let people use it in store, or send a postcard.' : 'People can only use it in store.'}`) : null,
    item.old_count ? mind(`Do you still have ${num(item.left)} of ${item.name}?`, item.count_note.replace('Check it first.', 'Check it before you pay.')) : null,
    pauses ? { ok: true, title: `Pauses by itself when ${item.name} sells out`, body: null, action: null }
      : mind('Reads are still charged after it sells out', 'Choose “Pause when it’s sold out” to stop that.'),
  ].filter(Boolean);
}

// ─── What it did ───────────────────────────────────────────────

/**
 * Units and money of the item in these lines. The discount and what went back are shared out once over all lines of an order (orderTender.shareOut). Money is what
 * stayed of the orders that were picked up: what is still to be (`open`), what only the clock closed (`unsaid`) and what isn't settled are units alone.
 */
async function addUp(rows, redemptionIds) {
  const orders = [...new Map(rows.map((row) => [row.order.id, row.order])).values()];
  const tender = require('../businessCommerce/orderTender');
  const views = require('../businessCommerce/orderViews');
  const [payments, gifts] = await Promise.all([
    money.readByIds(orders.map((o) => o.payment_id), (some) => supabaseAdmin.from('Payment').select('id, amount_total, refunded_amount, amount_platform_fee, amount_processing_fee, tip_cents, payment_status, sold_type, dispute_id, dispute_status, transfer_completed_at, metadata').in('id', some)),
    tender.refundedOf(orders.filter((o) => o.gift_card_id && o.gift_card_applied_cents > 0)),
  ]);
  const paymentOf = new Map(payments.map((p) => [p.id, p]));
  const sum = { units: 0, coupon: 0, open: 0, unsaid: 0, unsettled: 0, full: 0, discount: 0 };
  /** What stayed of an order: line id → { paid, left } in cents, together the order's own; null when all of it went back. */
  const stayed = new Map();
  const leftOf = (order, payment) => {
    if (stayed.has(order.id)) return stayed.get(order.id);
    const lines = [...order.lines].sort((a, b) => (a.id < b.id ? -1 : 1));
    const goods = order.subtotal_cents - (order.discount_cents || 0);
    const { card, gift } = tender.goodsOf(order, payment, gifts.get(order.id) || 0);
    const back = card.paid + gift.paid - card.left - gift.left;
    const paid = tender.shareOut(goods, lines.map((l) => l.line_total_cents));
    const given = tender.shareOut(back, paid);
    stayed.set(order.id, goods > 0 && back >= goods ? null : new Map(lines.map((l, i) => [l.id, { paid: paid[i], left: paid[i] - given[i] }])));
    return stayed.get(order.id);
  };
  for (const { id, quantity, line_total_cents: price, order } of rows) {
    const payment = paymentOf.get(order.payment_id) || null;
    const mine = leftOf(order, payment)?.get(id);
    if (!mine) continue; // All of it went back: nothing was sold.
    sum.units += quantity;
    // In dispute or on its way back, still to be picked up, or closed by the clock alone: nothing to add up.
    const unsure = tender.isUnsettled(payment) ? 'unsettled' : order.status !== 'completed' ? 'open' : order.pickup_proof && views.unconfirmed(order) ? 'unsaid' : null;
    if (unsure) sum[unsure] += quantity;
    if (order.coupon_redemption_id && redemptionIds.has(order.coupon_redemption_id)) sum.coupon += quantity;
    if (unsure) continue;
    // At full price, the part of it that stayed; less its discount that is what stayed.
    const full = mine.paid > 0 ? Math.round((price * mine.left) / mine.paid) : price;
    sum.full += full;
    sum.discount += full - mine.left;
  }
  return sum;
}

/** The latest earlier days of the same length and the same weekdays with no mail about this item, or null. */
function ordinaryDays(from, to, zone, others, since) {
  const start = DateTime.fromJSDate(from, { zone });
  const end = DateTime.fromJSDate(to, { zone });
  const first = Math.max(1, Math.ceil((to.getTime() - from.getTime()) / (7 * DAY_MS)));
  for (let weeks = first; weeks < first + WEEKS_BACK; weeks += 1) {
    const [a, b] = [start.minus({ weeks }).toJSDate(), end.minus({ weeks }).toJSDate()];
    if (a < since) return null;
    if (!others.some((o) => new Date(o.starts_at) < b && new Date(o.ends_at) > a)) return { from: a, to: b, weeks };
  }
  return null;
}

/** The results page's part about the item: { item, section }. Null for a campaign that isn't about one, or before it arrives. */
async function resultsFor(campaign, { spent = 0, margin = null, now = new Date() } = {}) {
  const itemId = campaign.creative_payload?.sell_item_id;
  if (!itemId) return null;
  const item = await itemFor(campaign.business_user_id, itemId);
  if (!item) return null;
  const from = new Date(campaign.starts_at);
  const to = new Date(Math.min(now.getTime(), campaign.ends_at ? new Date(campaign.ends_at).getTime() : Infinity));
  if (!(from < to)) return { item, section: null };
  const { data: others, error } = await supabaseAdmin.from('AdCampaign').select('starts_at, ends_at').eq('business_user_id', campaign.business_user_id)
    .eq('creative_payload->>sell_item_id', itemId).neq('id', campaign.id).not('dispatch_completed_at', 'is', null).lt('starts_at', from.toISOString()).limit(200);
  if (error) throw new Error(error.message);
  const zone = campaign.creative_payload?.time_zone || 'America/Los_Angeles';
  const usual = ordinaryDays(from, to, zone, others || [], new Date(item.created_at));
  const [rows, before] = await Promise.all([linesOf(campaign.business_user_id, [itemId], from, to), usual ? linesOf(campaign.business_user_id, [itemId], usual.from, usual.to) : []]);
  const redemptions = campaign.format === 'coupon' ? await money.readByIds(rows.map((r) => r.order.coupon_redemption_id),
    (some) => supabaseAdmin.from('OfferRedemption').select('id').eq('campaign_id', campaign.id).in('id', some)) : [];
  const [sold, base] = await Promise.all([addUp(rows, new Set(redemptions.map((r) => r.id))), addUp(before, new Set())]);
  return { item, section: sectionOf({ campaign, item, sold, base: usual ? base : null, weeks: usual?.weeks, spent, margin, early: now.getTime() - from.getTime() < 48 * 60 * 60 * 1000 }) };
}

function sectionOf({ campaign, item, sold, base, weeks, spent, margin, early }) {
  const sales = (x) => x.full - x.discount;
  const rows = [
    line('Sold since it arrived', num(sold.units), { strong: true, sub: campaign.format === 'coupon' ? `${num(sold.coupon)} with this coupon` : null }),
    ...(sold.open ? [line('Of these, still to be picked up', num(sold.open))] : []),
    ...(sold.unsaid ? [line('Of these, nobody marked as picked up', num(sold.unsaid))] : []),
    ...(sold.unsettled ? [line('Of these, not settled', num(sold.unsettled), { sub: 'In dispute, or a refund on its way' })] : []),
    ...(base ? [line(`Same days, ${weeks === 1 ? 'a week' : `${weeks} weeks`} earlier`, num(base.units))] : []),
    ...(item.left === null ? [] : [line('Left now', item.left > 0 ? num(item.left) : 'Sold out')]),
    RULE, line('Sales of it', cash(sales(sold)), { sub: sold.open || sold.unsaid || sold.unsettled ? 'Once picked up, after discounts and refunds' : 'After discounts and refunds' }), ...(base ? [line('Sales in those earlier days', cash(sales(base)))] : []),
  ];
  // Goods cost their share of the full price whatever the discount was, as in the profit estimate.
  const left = (x) => Math.round((x.full * margin) / 100) - x.discount;
  let callout = null;
  // Only once every order of these days and of the earlier ones is over and settled, with somebody's word where that is written down.
  if (base && margin && !early && !sold.open && !sold.unsettled && !sold.unsaid && !base.open && !base.unsaid && !base.unsettled) {
    const more = left(sold) - left(base) - spent;
    rows.push(line('More than in those days, after costs', more < 0 ? `− ${cash(-more)}` : cash(more),
      { strong: true, tone: more < 0 ? 'error' : 'success', sub: 'After discounts, goods and labor, and this mail' }));
  }
  if (!base) callout = { title: 'Nothing to compare it with yet.', body: 'There are no earlier days of the same length without mail about it.' };
  return {
    key: 'stock', icon: 'chart', title: item.name, summary: `${num(sold.units)} sold${base ? ` · ${num(base.units)} in the same days before` : ''}`,
    intro: null, rows, callout,
    note: { icon: 'info', text: 'Weather, season and your other news change sales too, so this doesn’t prove what the mail did.' },
  };
}

// ─── Sold out while it runs ────────────────────────────────────

async function tellPaused(campaign, item) {
  const ownerId = await require('../../utils/businessPermissions').getBusinessPrimaryOwnerId(campaign.business_user_id);
  if (!ownerId) return;
  await require('../notificationService').createNotification({
    userId: ownerId, type: 'business_mail_campaign', title: 'Your mail campaign is paused',
    body: `${item?.name || 'Its item'} ${gone(item).why}, so "${campaign.name}" stopped charging for reads. ${gone(item).todo} and resume it, or end it to get the rest back.`,
    icon: '✉️', link: `/app/businesses/${campaign.business_user_id}/dashboard?tab=mail`,
    metadata: { campaign_id: campaign.id, business_id: campaign.business_user_id },
    idempotencyKey: `mail_campaign_sold_out:${campaign.id}:${item?.updated_at || 'gone'}`,
  });
}

/** Every running campaign that asked for it and whose item sold out is paused. One that can't be read is left for the next run. */
async function pauseSoldOut() {
  let paused = 0;
  for (let after = null; ;) {
    let query = supabaseAdmin.from('AdCampaign').select('id, business_user_id, name, creative_payload').eq('status', 'active')
      .not('funded_at', 'is', null).eq('creative_payload->>pause_when_sold_out', 'true').order('id').limit(200);
    if (after) query = query.gt('id', after);
    const running = shared.must(await query, 'soldOut.running') || [];
    if (!running.length) return paused;
    after = running[running.length - 1].id;
    const items = new Map((await readItems(running.map((c) => c.creative_payload.sell_item_id))).map((item) => [item.id, item]));
    for (const campaign of running) {
      const item = items.get(campaign.creative_payload.sell_item_id);
      if (!campaign.creative_payload.sell_item_id || !soldOut(item)) continue;
      try {
        if (!await shared.moveCampaign(campaign.id, 'active', 'paused')) continue;
        paused += 1;
        await tellPaused(campaign, item ? { ...shown(item), updated_at: item.updated_at } : null);
      } catch (err) {
        logger.warn('mailCampaigns.sold_out_pause_failed', { campaignId: campaign.id, error: err.message });
      }
    }
  }
}

module.exports = { gone, listFor, itemFor, coverFor, checksFor, resultsFor, pauseSoldOut, ordinaryDays };
