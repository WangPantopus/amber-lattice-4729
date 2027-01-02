'use strict';

/**
 * A person's money on Pantopus between two times: what they earned after fees, what they spent after refunds, what
 * coupons and rewards took off, and the good they did. One place adds it up, for Pay & Wallet, the monthly summary and
 * its email (services/monthlyReceiptService), so they always say the same.
 *
 * Every card payment is a "Payment" row whatever it was for, so that table is read once and each row is put under what
 * it paid for. What never makes such a row is added from where it is kept: an order paid at the counter, a listing two
 * people settled between them, a book of stamps bought in an app store, and rewards for reading local offers.
 *
 *  - A payment counts on the day the money was taken, not the day it was held or asked for.
 *  - Earned is the person's own share: after Pantopus's fee, the card fee where theirs, and anything refunded.
 *  - Spent is what reached the seller for good: a refund that the person's bank sent back is still spent
 *    (services/returnedRefunds). What a gift card paid was spent when the gift card was bought, so it isn't again.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const { readAllRows, readByIds, feesNow } = require('../businessMoney/shared');
const { capturedFeeCents, feeWorkerShare } = require('../../stripe/gigPaymentProof');
const returnedRefunds = require('../returnedRefunds');

const TAKEN = ['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'succeeded', 'refund_pending', 'refunded_partial',
  'refunded_full', 'refunded', 'partially_refunded', 'disputed'];
/** Taken, and not in the person's wallet yet. */
const CLEARING = new Set(['captured_hold', 'transfer_scheduled', 'transfer_pending', 'disputed']);
const PAYMENT_COLUMNS = 'id, payer_id, payee_id, gig_id, amount_total, amount_to_payee, refunded_amount, payment_status, payment_type, sold_type, '
  + 'captured_at, payment_succeeded_at, created_at, cooling_off_ends_at, payout_after, dispute_status, metadata';
const REWARD_EARNED = ['pending', 'verified', 'under_review', 'available', 'paid'];
const TIPS = new Set(['tip', 'plan_tip', 'invoice_tip', 'booking_tip']);
const OPEN_DISPUTE = (p) => p.payment_status === 'disputed';

const cents = (dollars) => Math.round((Number(dollars) || 0) * 100);
const sum = (rows, of) => rows.reduce((total, row) => total + of(row), 0);

/** `query`, for rows whose `column` falls in the span. */
const within = (query, column, { from, to }) => {
  const started = from ? query.gte(column, from) : query.not(column, 'is', null);
  return to ? started.lt(column, to) : started;
};

/** The day the money was taken: captured, else seen to succeed, else (rows from before either was written) made. */
function takenBetween({ from, to }) {
  const span = (column) => [from && `${column}.gte."${from}"`, to && `${column}.lt."${to}"`].filter(Boolean).join(',');
  return [
    `and(${['captured_at.not.is.null', span('captured_at')].filter(Boolean).join(',')})`,
    `and(${['captured_at.is.null', 'payment_succeeded_at.not.is.null', span('payment_succeeded_at')].filter(Boolean).join(',')})`,
    `and(${['captured_at.is.null', 'payment_succeeded_at.is.null', span('created_at')].filter(Boolean).join(',')})`,
  ].join(',');
}

const paymentsOf = (side, userId, span) => readAllRows((a, b) => supabaseAdmin.from('Payment').select(PAYMENT_COLUMNS, { count: 'exact' })
  .eq(side, userId).in('payment_status', TAKEN).or(takenBetween(span)).order('id').range(a, b));

/** What a payment was for: one of the kinds named in moneyPage.js. */
function kindOf(p) {
  const type = p.metadata?.type;
  if (type === 'listing_offer_checkout') return 'listing';
  if (p.payment_type === 'booking_payment' || p.payment_type === 'package_payment' || ['booking', 'package', 'booking_deposit', 'booking_tip'].includes(p.sold_type)) return 'booking';
  if (p.payment_type === 'plan_payment') return 'plan';
  if (p.gig_id || p.sold_type === 'task' || p.payment_type === 'tip' || p.payment_type === 'cancellation_fee') return 'task';
  if (p.sold_type === 'catalog_order') return 'order';
  if (p.sold_type === 'gift_card') return 'gift_card';
  if (p.sold_type === 'dispatch') return 'request';
  if (type === 'invoice_payment' || ['invoice', 'pay_link', 'invoice_tip'].includes(p.sold_type)) {
    return String(p.metadata?.way_in || '').startsWith('person_') ? 'person' : 'invoice';
  }
  return 'other';
}

/** The person's share of a payment made to them, after the fee and after refunds. */
function shareOf(payment) {
  const p = feesNow(payment);
  const total = Number(p.amount_total) || 0;
  const theirs = Number(p.amount_to_payee) || 0;
  const refunded = Number(p.refunded_amount) || 0;
  if (['refunded_full', 'refunded'].includes(p.payment_status)) return 0;
  const fee = capturedFeeCents(p);
  // A share worked out again after a refund already leaves the refund out (businessMoney/refunds).
  const repriced = refunded > 0 && String(p.metadata?.repriced_refunded_amount ?? '') === String(refunded);
  const base = fee !== null && total > 0 ? feeWorkerShare(p, fee) : theirs;
  return Math.max(0, base - (refunded > 0 && total > 0 && !repriced ? Math.floor((refunded * theirs) / total) : 0));
}

const add = (map, key, amount) => { if (amount > 0) map[key] = (map[key] || 0) + amount; };

/** The listing deals of one side that no card on Pantopus paid for: the two settled it between them. */
async function settledInPerson(side, userId, span) {
  const other = side === 'seller_id' ? 'buyer_id' : 'seller_id';
  const read = (column, wanted) => readAllRows((a, b) => {
    const deals = supabaseAdmin.from('ListingOffer').select('id, amount, listing:listing_id!inner(is_wanted)', { count: 'exact' })
      .eq(column, userId).eq('status', 'completed').gt('amount', 0);
    return within(wanted ? deals.is('listing.is_wanted', true) : deals.not('listing.is_wanted', 'is', true), 'completed_at', span).order('id').range(a, b);
  });
  // On a "looking for" listing its owner is the one who pays, though the row calls them the seller.
  const offers = (await Promise.all([read(side, false), read(other, true)])).flat();
  if (!offers.length) return 0;
  const paid = await readByIds(offers.map((o) => o.id), (some) => supabaseAdmin.from('Payment').select('offer_id:metadata->>offer_id')
    .in('metadata->>offer_id', some).in('payment_status', TAKEN).or(`payer_id.eq.${userId},payee_id.eq.${userId}`));
  const byCard = new Set(paid.map((p) => p.offer_id));
  return sum(offers.filter((o) => !byCard.has(o.id)), (o) => cents(o.amount));
}

/** Rewards for reading local offers, by the day of the read: one row each. Money earned, never part of what was saved. */
const rewardsOf = (userId, span) => readAllRows((a, b) => within(supabaseAdmin.from('EarnTransaction')
  .select('id, amount_cents, status, clearing_ends_at', { count: 'exact' })
  .eq('user_id', userId).not('campaign_id', 'is', null).in('status', REWARD_EARNED), 'created_at', span).order('id').range(a, b));

async function earnedOf(userId, span) {
  const [payments, inPerson, rewards] = await Promise.all([
    paymentsOf('payee_id', userId, span), settledInPerson('seller_id', userId, span), rewardsOf(userId, span),
  ]);
  const kinds = {};
  const clearing = { cents: 0, disputed_cents: 0, ready: [] };
  for (const p of payments) {
    const share = shareOf(p);
    add(kinds, p.payment_type === 'tip' || TIPS.has(p.sold_type) ? 'tip' : kindOf(p), share);
    if (share > 0 && CLEARING.has(p.payment_status)) {
      clearing.cents += share;
      if (OPEN_DISPUTE(p)) clearing.disputed_cents += share;
      else clearing.ready.push(p.payout_after || p.cooling_off_ends_at);
    }
  }
  add(kinds, 'listing', inPerson);
  for (const r of rewards) {
    const amount = Number(r.amount_cents) || 0;
    add(kinds, 'reward', amount);
    if (r.status !== 'paid' && r.status !== 'available') { clearing.cents += amount; clearing.ready.push(r.clearing_ends_at); }
  }
  return {
    kinds,
    total_cents: sum(Object.values(kinds), (n) => n),
    in_person_cents: inPerson,
    // The day the last of it is theirs to take out; null when one of them doesn't say.
    clearing: { cents: clearing.cents, disputed_cents: clearing.disputed_cents,
      ready_at: clearing.ready.length && clearing.ready.every(Boolean) ? clearing.ready.map((at) => new Date(at).toISOString()).sort().at(-1) : null },
    tasks_paid: new Set(payments.filter((p) => p.gig_id && kindOf(p) === 'task' && shareOf(p) > 0).map((p) => p.gig_id)).size,
  };
}

async function spentOf(userId, span) {
  const { BOOKS } = require('../mailStamps');
  const [payments, atCounter, inPerson, stamps] = await Promise.all([
    paymentsOf('payer_id', userId, span),
    // Paid at the counter: no card payment here, and the day is when it was handed over.
    readAllRows((a, b) => within(supabaseAdmin.from('BusinessOrder').select('id, payment_mode, total_cents, counter_paid_at, completed_at', { count: 'exact' })
      .eq('customer_user_id', userId).eq('payment_mode', 'pay_at_pickup').eq('status', 'completed'), 'completed_at', span).order('id').range(a, b)),
    settledInPerson('buyer_id', userId, span),
    readAllRows((a, b) => within(supabaseAdmin.from('MailStampPurchase').select('id, credits', { count: 'exact' })
      .eq('user_id', userId).eq('revoked', false), 'created_at', span).order('id').range(a, b)),
  ]);
  const returned = await returnedRefunds.shownFor(payments.filter((p) => p.refunded_amount > 0).map((p) => p.id));
  const kinds = {};
  let refundedCents = 0;
  for (const p of payments) {
    const amount = capturedFeeCents(p) ?? (Number(p.amount_total) || 0);
    const back = Math.min(amount, returnedRefunds.payerReads(Number(p.refunded_amount) || 0, returned.get(p.id)).cents);
    refundedCents += back;
    add(kinds, kindOf(p), amount - back);
  }
  // One paid by card at the counter or by its link is among the payments already.
  const named = require('../businessMoney/orderPayment');
  const own = await named.paymentsOf(atCounter);
  const counterCents = sum(atCounter.filter((o) => !named.moneyOf(own.get(o.id), o.counter_paid_at || o.completed_at)), (o) => Number(o.total_cents) || 0);
  add(kinds, 'order', counterCents);
  add(kinds, 'listing', inPerson);
  add(kinds, 'stamps', sum(stamps, (s) => BOOKS.find((b) => b.credits === s.credits)?.price_cents || 0));
  return {
    kinds,
    total_cents: sum(Object.values(kinds), (n) => n),
    refunded_cents: refundedCents,
    at_counter_cents: counterCents,
    in_person_cents: inPerson,
    tasks_paid: new Set(payments.filter((p) => p.gig_id && kindOf(p) === 'task').map((p) => p.gig_id)).size,
  };
}

/** What came off a price the person paid. Already missing from what they spent, and never income. */
async function discountsOf(userId, span) {
  const [coupons, rewards, deals] = await Promise.all([
    readAllRows((a, b) => within(supabaseAdmin.from('OfferRedemption')
      .select('id, campaign_id, discount_applied_cents, order_id, payment_id, booking_id, business_invoice_id, listing_order_id', { count: 'exact' })
      .eq('user_id', userId).eq('status', 'redeemed').gt('discount_applied_cents', 0), 'redeemed_at', span).order('id').range(a, b)),
    readAllRows((a, b) => within(supabaseAdmin.from('BusinessOrder').select('id, discount_cents', { count: 'exact' })
      .eq('customer_user_id', userId).eq('loyalty_reward_applied', true).gt('discount_cents', 0)
      .in('status', ['placed', 'accepted', 'preparing', 'ready', 'completed']), 'placed_at', span).order('id').range(a, b)),
    readAllRows((a, b) => within(supabaseAdmin.from('PlanRequest').select('id, deal_cents', { count: 'exact' })
      .eq('user_id', userId).gt('deal_cents', 0), 'deal_used_at', span).order('id').range(a, b)),
  ]);
  const kinds = {};
  for (const c of coupons) add(kinds, c.campaign_id ? 'mail_coupon' : 'coupon', Number(c.discount_applied_cents) || 0);
  add(kinds, 'reward', sum(rewards, (o) => Number(o.discount_cents) || 0));
  add(kinds, 'plan_deal', sum(deals, (d) => Number(d.deal_cents) || 0));
  // Used at a store's own counter: Pantopus took nothing off a payment of ours, and never saw what was paid.
  const inStore = coupons.filter((c) => !(c.order_id || c.payment_id || c.booking_id || c.business_invoice_id || c.listing_order_id));
  return { kinds, rewards: rewards.length, in_store_cents: sum(inStore, (c) => Number(c.discount_applied_cents) || 0), total_cents: sum(Object.values(kinds), (n) => n) };
}

/** What a person did for others: whom they finished a task for, what they gave away, and answers someone marked helpful. */
async function goodOf(userId, span) {
  const [tasks, given, helpful] = await Promise.all([
    readAllRows((a, b) => within(supabaseAdmin.from('Gig').select('id, user_id', { count: 'exact' })
      .eq('accepted_by', userId).eq('status', 'completed'), 'owner_confirmed_at', span).order('id').range(a, b)),
    within(supabaseAdmin.from('Listing').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('status', 'sold').eq('is_free', true)
      .not('is_wanted', 'is', true), 'sold_at', span),
    within(supabaseAdmin.from('PostComment').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('is_deleted', false), 'helpful_at', span),
  ]);
  for (const read of [given, helpful]) if (read.error) throw new Error(read.error.message);
  return { people_helped: new Set(tasks.map((t) => t.user_id)).size, given_away: given.count || 0, helpful_answers: helpful.count || 0 };
}

/** Everything at once: { earned, spent, discounts, good }. `span`: { from (null: since the beginning), to }. */
async function moneyFor(userId, span) {
  const [earned, spent, discounts, good] = await Promise.all([earnedOf(userId, span), spentOf(userId, span), discountsOf(userId, span), goodOf(userId, span)]);
  return { earned, spent, discounts, good };
}

module.exports = { moneyFor, earnedOf, spentOf, rewardsOf, discountsOf, goodOf, kindOf, shareOf, TAKEN, within };
