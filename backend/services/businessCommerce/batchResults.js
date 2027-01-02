'use strict';

/**
 * What became of one batch (batch.js), for the shop that offered it: what was ordered and picked up, what it kept, and its own earlier
 * rounds of the same item beside it. Written here once, words and all; an app only draws it. Nothing is stored.
 *
 * Only the shop's own orders are in it, which it sees one by one in its queue. Who bought, who came back and anything about another
 * shop are not. An earlier round stands beside it and proves nothing: what else was different that day isn't known.
 *
 * Money is this item's part of each order, without tax, tip and what bringing or sending it cost (orderTender.goodsOf). The discount, what went back and the fees are shared
 * out once over all lines of an order (orderTender.shareOut), so that its lines together are the order to the cent. While its payment is
 * in dispute, or a refund is on its way, none of it is kept. For people who may see money only (`finance`).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const batches = require('./batch');
const tender = require('./orderTender');
const views = require('./orderViews');
const { readAllRows, readByIds } = require('../businessMoney/shared');
const { lineOf } = require('../businessStatement');
const { walletCents, correctedCents } = require('../businessMoney/feeCorrection');
const { words, line, RULE } = require('../campaignMoney/resultsPage');
const { isHoldGoingBack } = require('../../stripe/paymentStateMachine');

const { num, cash, plural } = words;
const MINUTE_MS = 60 * 1000;
// A checkout begun before the last moment may still come in (batch.js).
const LATE_MS = 15 * MINUTE_MS;
const EARLIER = 5;
const KEPT = new Set(['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial', 'refunded_full']);
// In, also while a refund or a dispute of it is open.
const HAS = new Set([...KEPT, 'refund_pending', 'disputed']);
const HELD = new Set(['authorize_pending', 'authorized', 'capture_pending']);
const OPEN = ['placed', 'accepted', 'preparing', 'ready'];
const ORDER = 'id, business_user_id, status, payment_mode, fulfillment_mode, subtotal_cents, discount_cents, tax_cents, tip_cents, fulfillment_fee_cents, item_charges_cents, tax_terms, total_cents, payment_id, gift_card_id, gift_card_applied_cents, placed_at, accepted_at, '
  + 'completed_at, pickup_window_end_at, created_at, pickup_code_required, pickup_proof, handed_over_by_user_id, counter_paid_at';

/** This batch and the ones before it, the newest first, each with the time its orders came in and, until the next one, its mail: { round, from, until, tz, count, start, end, next }. */
function roundsOf(batch) {
  const all = [batch, ...(batch.before || [])].filter((one) => one.opened_at).slice(0, EARLIER + 1);
  return all.map((one, i) => {
    const next = i === 0 ? Infinity : Date.parse(all[i - 1].opened_at);
    const over = one.closed_at ? Date.parse(one.closed_at) : Date.parse(one.order_until);
    return { round: one.round || 1, from: one.from, until: one.until, tz: batch.tz, count: Number.isSafeInteger(one.count) ? one.count : null,
      start: Date.parse(one.opened_at), end: i === 0 ? Infinity : Math.min(next, over + LATE_MS), next };
  });
}

/** What of an order was picked up, is still open, or ended otherwise, as its own page says it. */
function fateOf(order) {
  if (OPEN.includes(order.status)) return 'open';
  if (order.status === 'completed') return views.unconfirmed(order) ? 'nobody_said' : 'picked_up';
  // Closed by the clock because nobody typed its code: that is no word on whether they came.
  if (order.status === 'no_show') return order.pickup_proof === 'unconfirmed' ? 'nobody_said' : 'no_show';
  return 'called_off';
}

/**
 * An order's money over its lines: line id → { card, back, fees, gift, counter, due, waiting, settling } in cents. Each amount of the order is
 * shared out once over all of its lines, by their price, in the order of their ids.
 */
function moneyByLine(order, payment, giftBack) {
  const fate = fateOf(order);
  const lines = [...order.lines].sort((a, b) => (a.id < b.id ? -1 : 1));
  const goods = tender.shareOut(order.subtotal_cents - (order.discount_cents || 0), lines.map((line) => line.line_total_cents));
  // A hold that is being let go was never charged: nothing came in and nothing is on its way back.
  const open = tender.isUnsettled(payment) && !isHoldGoingBack(payment);
  const settled = payment && !open && KEPT.has(payment.payment_status) ? payment : null;
  const { card, gift } = tender.goodsOf(order, settled, giftBack);
  const sale = tender.shareOut(tender.cardShare(order).saleCents, goods);
  const none = lines.map(() => 0);
  const [onCard, onGift] = [settled ? sale : none, goods.map((cents, i) => cents - sale[i])];
  const back = tender.shareOut(card.paid - card.left, onCard);
  const part = settled ? lineOf(settled) : null;
  // The tip isn't in here, nor what was paid to bring or send it, so neither is what the card fee took of those.
  const cardFee = part ? part.card - Math.min(part.card, part.tipCard) : 0;
  const { feeCents, chargesCents } = tender.cardShare(order);
  const gone = tender.backOf(order, settled);
  const [sent, stayed] = [feeCents + chargesCents - gone.fee - gone.charges, settled ? settled.amount_total - (settled.refunded_amount || 0) : 0];
  const onWay = sent > 0 && stayed > 0 ? Math.min(cardFee, Math.round((part.card * sent) / stayed)) : 0;
  // Less what a fee that was corrected after the payout gave back (businessMoney/feeCorrection.js).
  const given = settled ? walletCents(settled) && correctedCents(settled) : 0;
  const fees = part ? tender.shareOut(Math.max(0, part.fee + cardFee - onWay - given), onCard.map((cents, i) => cents - back[i])) : none;
  const giftLeft = order.gift_card_id && order.accepted_at && fate !== 'called_off' ? tender.shareOut(gift.left, onGift) : none;
  const atPickup = order.payment_mode === 'pay_at_pickup';
  // Paid by card at the counter or by its link (businessMoney/orderPayment.js): on the card, with its own fees.
  const app = atPickup && order.app_payment && HAS.has(order.app_payment.payment_status) && !isHoldGoingBack(order.app_payment) ? order.app_payment : null;
  if (app) {
    const [whole, appLine] = [goods.reduce((sum, cents) => sum + cents, 0), lineOf(app)];
    const gaveBack = appLine.full ? whole : Math.round((whole * appLine.refunded) / app.amount_total);
    const left = goods.map((cents, i) => cents - tender.shareOut(gaveBack, goods)[i]);
    const cost = tender.shareOut(appLine.fee + appLine.card, left);
    return new Map(lines.map((line, i) => [line.id, { card: goods[i], back: goods[i] - left[i], fees: cost[i], gift: 0, counter: 0, due: 0, waiting: 0, settling: 0 }]));
  }
  const taken = atPickup && (order.counter_paid_at || (fate === 'picked_up' && !order.pickup_code_required));
  return new Map(lines.map((line, i) => [line.id, {
    card: onCard[i], back: back[i], fees: fees[i], gift: giftLeft[i], counter: taken ? goods[i] : 0, due: atPickup && !taken && fate === 'open' ? goods[i] : 0,
    waiting: payment && !open && HELD.has(payment.payment_status) && fate !== 'called_off' ? sale[i] : 0, settling: open ? sale[i] : 0,
  }]));
}

/** One round added up from its lines. */
function addUp(lines, payments, gifts) {
  const sum = { sent: false, brought: false, ordered: 0, open: 0, picked_up: 0, nobody_said: 0, no_show: 0, called_off: 0, card: 0, back: 0, fees: 0, counter: 0, due: 0, gift: 0, waiting: 0, settling: 0 };
  const orders = new Set();
  const moneyOf = new Map();
  for (const { id, quantity, order } of lines) {
    const fate = fateOf(order);
    sum[fate] += quantity;
    if (order.fulfillment_fee_cents || order.item_charges_cents) sum.sent = true;
    if (['local_delivery', 'shipping'].includes(order.fulfillment_mode)) sum.brought = true;
    if (fate !== 'called_off') { sum.ordered += quantity; orders.add(order.id); }
    if (!moneyOf.has(order.id)) moneyOf.set(order.id, moneyByLine(order, payments.get(order.payment_id) || null, gifts.get(order.id) || 0));
    const mine = moneyOf.get(order.id).get(id);
    for (const key of ['card', 'back', 'fees', 'gift', 'counter', 'due', 'waiting', 'settling']) sum[key] += mine[key];
  }
  return { ...sum, orders: orders.size, kept: sum.card - sum.back - sum.fees + sum.counter + sum.gift };
}

/** What mail about this item cost: paid reads, less those credited back. A mailing belongs to the round that was on offer when it began. */
async function mailOf(item, round) {
  const data = await readAllRows((from, to) => supabaseAdmin.from('AdCampaign').select('id, price_per_read_cents', { count: 'exact' }).eq('business_user_id', item.business_user_id)
    .eq('creative_payload->>sell_item_id', item.id).not('funded_at', 'is', null).gte('starts_at', new Date(round.start).toISOString()).lt('starts_at', round.next < Date.parse(round.until) ? new Date(round.next).toISOString() : round.until).order('id').range(from, to));
  const reads = await readByIds(data.map((campaign) => campaign.id), (some) => supabaseAdmin.rpc('mail_campaign_billed_reads', { p_campaign_ids: some }));
  const priceOf = new Map(data.map((campaign) => [campaign.id, Number(campaign.price_per_read_cents) || 0]));
  return reads.reduce((total, row) => total + Number(row.billed_reads) * priceOf.get(row.campaign_id), 0);
}

const some = (label, n, sub = null) => (n > 0 ? [line(label, num(n), { sub })] : []);
const signed = (cents) => (cents < 0 ? `− ${cash(-cents)}` : cash(cents));
const minus = (label, cents, sub = null) => (cents > 0 ? [line(label, `− ${cash(cents)}`, { sub })] : []);
const plus = (label, cents, sub = null) => (cents > 0 ? [line(label, cash(cents), { sub })] : []);

function moneyRows(sum, mail) {
  const kept = sum.kept - mail;
  return [
    ...plus('Paid by card', sum.card), ...minus('Refunded', sum.back), ...minus('Fees', sum.fees, 'Pantopus and card fees'),
    ...plus('Paid to you at pickup', sum.counter, 'Money given back at the counter isn’t known here'),
    ...plus('Paid with gift cards', sum.gift, 'That money came in when the gift card was sold'),
    ...minus('Mail about it', mail),
    RULE, line(sum.open > 0 ? 'What you kept so far' : 'What you kept', signed(kept), { strong: true, sub: `Without tax and tips${sum.sent ? ', without what customers paid for delivery or shipping' : ''}, and before what it cost you to make` }),
    ...plus('Still to be paid at pickup', sum.due, 'Not in what you kept'),
    ...plus('Not charged yet', sum.waiting, 'Cards are charged when you accept'),
    ...plus('Not settled', sum.settling, 'In dispute, or a refund on its way. In none of the numbers above'),
  ];
}

/**
 * GET …/batch/results: { version, sections: [{ key, title, rows }], note }, or `sections: []` for an item without a batch.
 * @param {boolean} finance  whether this reader may see money
 */
async function read(businessUserId, itemId, { finance = false } = {}) {
  const item = await batches.readItem(businessUserId, itemId);
  const batch = batches.batchOf(item);
  const rounds = batch ? roundsOf(batch) : [];
  if (!rounds.length) return { version: 1, sections: [], note: null };
  const since = new Date(Math.min(...rounds.map((round) => round.start))).toISOString();
  const rows = await readAllRows((from, to) => supabaseAdmin.from('BusinessOrderItem').select(`id, quantity, order:order_id!inner(${ORDER}, lines:BusinessOrderItem(id, line_total_cents))`, { count: 'exact' })
    .eq('catalog_item_id', item.id).eq('order.business_user_id', businessUserId).not('order.placed_at', 'is', null).gte('order.created_at', since).order('id').range(from, to));
  const named = require('../businessMoney/orderPayment');
  const appOf = finance ? await named.paymentsOf(rows.map((row) => row.order)) : new Map();
  const appIn = (order) => named.moneyOf(appOf.get(order.id), order.counter_paid_at || (order.status === 'completed' ? order.completed_at : null));
  const [sold, payments, gifts, mail] = await Promise.all([
    // The sheet's own count of this batch, so the two can't differ.
    batches.ordersOf(item, batch),
    finance ? readByIds(rows.flatMap((row) => [row.order.payment_id, appIn(row.order)?.payment_id]), (ids) => supabaseAdmin.from('Payment')
      .select('id, gig_id, amount_total, refunded_amount, amount_platform_fee, amount_to_payee, amount_processing_fee, fee_pct, tip_cents, payment_status, captured_at, sold_type, transfer_completed_at, stripe_transfer_id, dispute_id, dispute_status, metadata').in('id', ids)) : [],
    finance ? tender.refundedOf(rows.map((row) => row.order)) : new Map(),
    finance ? Promise.all(rounds.map((round) => mailOf(item, round))) : rounds.map(() => 0),
  ]);
  const paid = new Map(payments.map((payment) => [payment.id, payment]));
  for (const row of rows) row.order.app_payment = paid.get(appIn(row.order)?.payment_id) || null;
  const sums = rounds.map(({ start, end }) => addUp(rows.filter(({ order }) => Date.parse(order.created_at) >= start && Date.parse(order.created_at) < end), paid, gifts));
  const [now, ...before] = sums;
  const [round, ...earlier] = rounds;
  const sections = [{
    key: 'orders', title: round.round > 1 ? `This time, round ${round.round}` : 'This batch',
    rows: [
      ...(round.count === null ? [] : [line('Offered', num(round.count))]),
      line('Ordered', num(sold.ordered), { strong: true, sub: sold.orders ? `In ${plural(sold.orders, 'order')}` : null }),
      ...some(now.brought ? 'Picked up or delivered' : 'Picked up', now.picked_up), ...some(now.brought ? 'Still to be picked up or delivered' : 'Still to be picked up', now.open),
      ...some('Closed after a day', now.nobody_said, 'Nobody marked it as picked up'), ...some('Not picked up', now.no_show),
      ...some('Cancelled or turned down', now.called_off, 'Not in “Ordered”'),
    ],
  }];
  if (finance) sections.push({ key: 'money', title: 'Money', rows: moneyRows(now, mail[0]) });
  if (earlier.length) {
    sections.push({ key: 'earlier', title: 'Earlier times', rows: earlier.map((one, i) => line(batches.windowText(one), `${num(before[i].ordered)}${one.count === null ? ' ordered' : ` of ${num(one.count)}`}`,
      { sub: [finance ? `You kept ${signed(before[i].kept - mail[i + 1])}${before[i].open ? ' so far' : ''}` : null, before[i].open ? `${num(before[i].open)} still to be picked up${before[i].brought ? ' or delivered' : ''}` : null].filter(Boolean).join(' · ') || null })) });
  }
  return { version: 1, sections, note: earlier.length ? 'Weather, season and your other news change sales too, so this doesn’t say why one time went better.' : 'Once you offer it again, the times stand side by side here.' };
}

module.exports = { read, roundsOf, addUp };
