'use strict';

/**
 * What is known of the shops' pickup orders, one row an order, for the one report that counts returns and contribution
 * (scripts/eval/monthly-contribution.js `fieldReview`, S0). Facts only: nothing here counts who came back, says who brought
 * whom, or adds anybody up. No route calls it, and it writes, sends and stores nothing.
 *
 *   needsUntil(through, { shops })   every pickup order up to a moment, in that report's words
 *   mailBetween(from, to)            what mail earned, what it paid readers, and what is or was lost in a dispute
 *
 * A pickup is confirmed only by the customer's code or the shop's own tap (orderTender.wasPickedUp). The clock, an accept or a
 * payment confirms nothing. Money is what stayed, in microdollars: a card payment and a gift card's part less what went back, or
 * the counter's. A reward, a coupon, a card hold and a gift card's own purchase are never money here.
 *
 * Nobody can be told from a row: keys are made with a secret of the server's, the same for the same home, owner or order each
 * time. A person has none. A buyer whose home isn't proven, who has two, a guest and a deleted account all have `household` null,
 * and are never joined by an email, an address, a device or a name.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../config/supabaseAdmin');
const { readAllRows, readByIds } = require('./businessMoney/shared');
const { onlyHousehold, MAIL_PROVEN_SOURCES } = require('../utils/homeMailAccess');
const { lineOf } = require('./businessStatement');
const tender = require('./businessCommerce/orderTender');
const guestCheckout = require('./guestCheckout');
const { DISCOVERED } = require('./businessCommerce/pricing');

const MICRO = 10000; // of a cent
const NOTICE_MS = 7 * 24 * 60 * 60 * 1000;
const KEPT = new Set(['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial', 'refunded_full']);
const ORDER_COLUMNS = 'id, business_user_id, customer_user_id, payment_mode, status, subtotal_cents, discount_cents, tax_cents, tip_cents, total_cents, way_in, fee_basis, '
  + 'payment_id, coupon_redemption_id, loyalty_reward_applied, gift_card_id, gift_card_applied_cents, placed_at, accepted_at, completed_at, closed_at, '
  + 'pickup_code_required, pickup_proof, handed_over_by_user_id, counter_paid_at';
const PAYMENT_COLUMNS = 'id, payer_id, amount_total, refunded_amount, amount_platform_fee, amount_processing_fee, tip_cents, payment_status, sold_type, fee_basis, dispute_id, dispute_status, metadata';

/** The same home, owner or order always has the same key. `kind` keeps a home's from ever being an order's. */
function keyOf(kind, id) {
  if (!id) return null;
  return crypto.createHmac('sha256', guestCheckout.keys()[0]).update(`pantopus:return-study:v1:${kind}:${String(id).toLowerCase()}`).digest('base64url').slice(0, 27);
}

/** Buyer → the one home they are proven to live at. Somebody with none, or with two, isn't in it. */
async function homesOf(userIds) {
  const homes = new Map();
  for (const row of await readByIds(userIds, (some) => onlyHousehold(supabaseAdmin.from('HomeOccupancy').select('user_id, home_id').in('user_id', some))
    .in('verification_source', MAIL_PROVEN_SOURCES).neq('role_base', 'guest'))) {
    homes.set(row.user_id, new Set([...(homes.get(row.user_id) || []), row.home_id]));
  }
  return new Map([...homes].filter(([, ids]) => ids.size === 1).map(([user, [home]]) => [user, home]));
}

/** Shop → its earliest active owner: two shops of one owner aren't two sellers. A shop without one stands for itself. */
async function ownersOf(shopIds) {
  const owners = new Map();
  const seats = await readByIds(shopIds, (some) => supabaseAdmin.from('BusinessTeam').select('business_user_id, user_id, created_at')
    .in('business_user_id', some).eq('role_base', 'owner').eq('is_active', true));
  for (const seat of seats.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))) if (!owners.has(seat.business_user_id)) owners.set(seat.business_user_id, seat.user_id);
  return owners;
}

/** When Pantopus told these people of something at a shop, or put the shop's mail before them: "person:shop" → times. */
async function noticesOf(orders) {
  const people = [...new Set(orders.map((order) => order.customer_user_id).filter(Boolean))];
  const shops = new Set(orders.map((order) => order.business_user_id));
  const times = new Map();
  const add = (person, shop, at) => { if (shops.has(shop) && at) times.set(`${person}:${shop}`, [...(times.get(`${person}:${shop}`) || []), Date.parse(at)]); };
  const [watches, mail] = await Promise.all([
    readByIds(people, (some) => supabaseAdmin.from('Notification').select('user_id, created_at, shop:metadata->>businessId').in('user_id', some).eq('type', 'saved_search_match')),
    readByIds(people, (some) => supabaseAdmin.from('CampaignDelivery').select('opened_by_user_id, business_user_id, opened_at').in('opened_by_user_id', some)),
  ]);
  for (const row of watches) add(row.user_id, row.shop, row.created_at);
  for (const row of mail) add(row.opened_by_user_id, row.business_user_id, row.opened_at);
  return times;
}

const OUTCOMES = { completed: 'completed', no_show: 'no_show', cancelled: 'canceled', declined: 'declined', expired: 'expired' };

/**
 * How it ended: 'completed' (`confirmed` says whether anybody said so), 'open', how it was called off, or 'unsettled' while the
 * money is in dispute or on its way back, when nothing can be said of it yet.
 */
function outcomeOf(order, payment) {
  if (payment && (payment.payment_status === 'refund_pending' || payment.payment_status === 'disputed' || (payment.dispute_id && payment.dispute_status !== 'won'))) return 'unsettled';
  if (order.status === 'completed' && payment && !KEPT.has(payment.payment_status)) return 'unsettled';
  return OUTCOMES[order.status] || 'open';
}

/** What each means paid and got back, in cents. The counter's money is known to have been taken, never whether it was given back. */
function moneyOf(order, payment, giftBack, confirmed) {
  const parts = [];
  if (payment && KEPT.has(payment.payment_status)) {
    const line = lineOf(payment);
    parts.push({ tender: 'card', id: payment.id, paid: payment.amount_total, back: line.full ? payment.amount_total : line.refunded, fee: line.fee, cardFee: line.card, basis: payment.fee_basis || 'own' });
  }
  const gift = order.gift_card_id && order.accepted_at ? order.gift_card_applied_cents || 0 : 0;
  // Pantopus's fee on it was taken when the gift card was sold.
  if (gift) parts.push({ tender: 'gift', id: `${order.id}:gift`, paid: gift, back: ['completed', 'accepted', 'preparing', 'ready'].includes(order.status) ? giftBack : gift, fee: 0, cardFee: 0, basis: 'own' });
  const taken = order.payment_mode === 'pay_at_pickup' && (order.counter_paid_at || (confirmed && !order.pickup_code_required));
  if (taken) parts.push({ tender: 'counter', id: `${order.id}:counter`, paid: order.total_cents, back: 0, fee: 0, cardFee: 0, basis: 'own' });
  return parts;
}

/** Of an order's money, the part that was for what was bought: the tax and the tip aren't the shop's sale. */
const goodsOf = (order, cents) => (order.total_cents > 0 ? Math.round((cents * (order.subtotal_cents - order.discount_cents)) / order.total_cents * MICRO) : 0);

/** 'paid': a coupon out of paid mail was used. 'organic': the app says Pantopus showed them the shop. A link of the shop's own can't be told yet. */
function sourceOf(order, mailCoupons) {
  if (mailCoupons.has(order.coupon_redemption_id)) return 'paid';
  return DISCOVERED.has(order.way_in) || order.way_in === 'assistant' ? 'organic' : 'unknown';
}

/**
 * Every pickup order placed with a shop up to `through` (ms), oldest first: { through, needs, charges, offers }.
 *   needs     the report's own fields, and beside them what they are made of (`tenders`, `discount`, `came_by`, `sure`, `linked`)
 *   charges   one a settled means of payment, for the month's statement; none for a reward
 *   offers    null: a shop's batches aren't recorded yet. Not known, which isn't none
 * `trigger` is 'self' only where Pantopus had told them nothing of that shop in the seven days before; otherwise 'unknown'. It can't know
 * of a reminder by somebody else, or that the founder helped.
 */
async function needsUntil(through, { shops = null } = {}) {
  if (!Number.isSafeInteger(through) || through <= 0) throw new Error('needsUntil needs a moment in milliseconds');
  const until = new Date(through).toISOString();
  const orders = await readAllRows((from, to) => {
    let query = supabaseAdmin.from('BusinessOrder').select(ORDER_COLUMNS, { count: 'exact' }).eq('fulfillment_mode', 'pickup').not('placed_at', 'is', null).lte('placed_at', until);
    if (shops) query = query.in('business_user_id', shops);
    return query.order('placed_at').order('id').range(from, to);
  });
  const [payments, gifts, coupons, homes, owners, notices] = await Promise.all([
    readByIds(orders.map((order) => order.payment_id), (some) => supabaseAdmin.from('Payment').select(PAYMENT_COLUMNS).in('id', some)),
    tender.refundedOf(orders),
    readByIds(orders.map((order) => order.coupon_redemption_id), (some) => supabaseAdmin.from('OfferRedemption').select('id, campaign_id').in('id', some)),
    homesOf(orders.map((order) => order.customer_user_id)),
    ownersOf(orders.map((order) => order.business_user_id)),
    noticesOf(orders),
  ]);
  const paymentOf = new Map(payments.map((payment) => [payment.id, payment]));
  const mailCoupons = new Set(coupons.filter((coupon) => coupon.campaign_id).map((coupon) => coupon.id));
  const needs = [];
  const charges = [];
  for (const order of orders) {
    const payment = paymentOf.get(order.payment_id) || null;
    // Picked up after the moment asked for: at that moment it was still open.
    const ended = order.completed_at && Date.parse(order.completed_at) <= through;
    const outcome = order.status === 'completed' && !ended ? 'open' : outcomeOf(order, payment);
    const confirmed = outcome === 'completed' && tender.wasPickedUp(order);
    const parts = moneyOf(order, payment, gifts.get(order.id) || 0, confirmed);
    const sum = (of) => parts.reduce((total, part) => total + of(part), 0);
    const id = keyOf('need', order.id);
    const told = (notices.get(`${order.customer_user_id}:${order.business_user_id}`) || []).some((at) => at < Date.parse(order.placed_at) && at >= Date.parse(order.placed_at) - NOTICE_MS);
    needs.push({
      id, kind: 'pickup', channel: 'platform', outcome, confirmed,
      household: keyOf('home', homes.get(order.customer_user_id)),
      provider: keyOf('owner', owners.get(order.business_user_id) || order.business_user_id),
      completedAt: confirmed ? Date.parse(order.completed_at) : null,
      netPaid: goodsOf(order, sum((part) => part.paid - part.back)), refunded: goodsOf(order, sum((part) => part.back)),
      tender: parts.length === 0 ? 'unknown' : parts.length === 1 ? parts[0].tender : 'mixed',
      source: sourceOf(order, mailCoupons), trigger: order.customer_user_id && !told ? 'self' : 'unknown', eventWeek: null,
      linked: order.customer_user_id ? (homes.has(order.customer_user_id) ? 'home' : 'account') : 'none',
      sure: confirmed ? (order.pickup_proof === 'code' ? 'code' : 'shop') : null,
      came_by: order.way_in || null,
      discount: { coupon: order.coupon_redemption_id ? order.discount_cents * MICRO : 0, reward: order.loyalty_reward_applied ? order.discount_cents * MICRO : 0 },
      tax: order.tax_cents * MICRO, tip: order.tip_cents * MICRO,
      tenders: parts.map((part) => ({ tender: part.tender, paid: part.paid * MICRO, refunded: part.tender === 'counter' ? null : part.back * MICRO, fee: part.fee * MICRO, card_fee: part.cardFee * MICRO })),
    });
    // While it is unsettled nothing is a receipt.
    if (outcome === 'unsettled') continue;
    for (const part of parts) {
      charges.push({ id: keyOf('charge', part.id), need: id, basis: part.basis, netPaid: goodsOf(order, part.paid - part.back), earnedFee: part.fee * MICRO, settled: true });
    }
  }
  return { through, needs, charges, offers: null };
}

/**
 * What mail campaigns earned in [from, to), whole: { reads, settledMail, rewards, disputed }. The reader's reward comes out of what
 * the shop paid for the read, so it is a cost of Pantopus's, once, and never the shop's. It is what reached readers' wallets: a
 * read whose reward could never be paid still counts for the shop. `disputed` is the reads of campaigns whose card payment is with
 * the bank or was lost there, as known now. It is not in `settledMail`, but its rewards are in `rewards`: they were paid.
 */
async function mailBetween(from, to) {
  const during = (query) => query.gte('created_at', from).lt('created_at', to).order('id');
  const [reads, credits] = await Promise.all([
    readAllRows((first, last) => during(supabaseAdmin.from('CampaignLedgerEntry').select('id, campaign_id, amount_cents', { count: 'exact' })
      .eq('entry_type', 'read_settled')).range(first, last)),
    readAllRows((first, last) => during(supabaseAdmin.from('WalletTransaction').select('id, amount', { count: 'exact' })
      .eq('type', 'earn_ad_income').eq('direction', 'credit').eq('status', 'completed')).range(first, last)),
  ]);
  const held = new Map();
  for (const row of await readByIds([...new Set(reads.map((read) => read.campaign_id))], (some) => supabaseAdmin.from('CampaignLedgerEntry')
    .select('campaign_id, entry_type').in('campaign_id', some).in('entry_type', ['dispute_hold', 'dispute_reversed']))) {
    held.set(row.campaign_id, (held.get(row.campaign_id) || 0) + (row.entry_type === 'dispute_hold' ? 1 : -1));
  }
  const sum = (rows, of) => rows.reduce((total, row) => total + (Number(of(row)) || 0), 0) * MICRO;
  const [disputed, kept] = [reads.filter((read) => held.get(read.campaign_id) > 0), reads.filter((read) => !(held.get(read.campaign_id) > 0))];
  return { reads: kept.length, settledMail: sum(kept, (row) => row.amount_cents), rewards: sum(credits, (row) => row.amount), disputed: sum(disputed, (row) => row.amount_cents) };
}

module.exports = { needsUntil, mailBetween, keyOf };
