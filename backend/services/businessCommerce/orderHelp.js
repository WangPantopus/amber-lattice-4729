'use strict';

/**
 * "Something was wrong" with an order: a note to the shop, and asking for the money back
 * (docs/product/autopilot-v2/14-ordering-contract.md, sections 6 to 8). Behind the switch `order_help`, read for the customer.
 *
 * Nothing here moves money. The refund is the one the shop has today (orders.refund), and how it stands is read from the
 * payment first, whoever made it; only then the request. "Refund requested" until Stripe has confirmed it, then "is coming back".
 *
 * A request is one AgentRequest row for each order (origin `nudge`, kind `refund_ask`), its id made from the order's, the
 * customer as its person and the shop as its subject. It waits until `due_at`, an hour before the shop is paid out.
 *
 *   outcome: { order_id, state: told|asked|taken_back|declined|timed_out|refunded|ended, asks, reason, words, asked_at,
 *              missing: [{ line, quantity }], missing_cents, own, told: { reason, words, at, missing?, own? }, note, answered_by, answered_at, reminded_at, failed_told, ended: dispute|paid_out,
 *              paying: { key, by, at } }
 *
 * `paying`: somebody at the shop pressed "Refund" on this request, and Stripe is being asked. Until that is over it can't be taken
 * back or refused, so the money and the request never go two ways.
 *
 * The switch off stops only what is new: a request that waits is still seen, answered and taken back, and ends on time.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isFeatureEnabled } = require('../featureFlagService');
const { idFrom } = require('../week/store');
const { inZone, iso, daysFrom, dayAndTime, fullClock, capital } = require('../ai/plainTimes');
const shared = require('../businessMoney/shared');
const views = require('./orderViews');
const returnedRefunds = require('../returnedRefunds');

const delivery = () => require('./deliverySteps');
const seal = () => require('./deliverySeal');

const KIND = 'refund_ask';
const SWITCH = 'order_help';
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
// A request ends this long before the shop is paid out, and needs this long to be answered.
const BEFORE_PAYOUT_MS = HOUR_MS;
const TO_ANSWER_MS = 2 * HOUR_MS;
// With nothing to pay out (a gift card paid), the shop has this long.
const NO_PAYOUT_MS = 7 * DAY_MS;
// One, and one more after taking it back.
const MOST_ASKS = 2;
const MOST_LETTERS = 200;
// A refund that starts from a request holds it for this long at most: by then it is reserved, or it never started.
const PAYING_MS = 5 * 60 * 1000;
// A bank shows a refund within days; after this it isn't "coming back" any more.
const ON_ITS_WAY_MS = 14 * DAY_MS;
const BEFORE_PICKUP = ['accepted', 'preparing', 'ready'];
// Stripe's words for a dispute that is over.
const DECIDED = ['won', 'lost', 'warning_closed', 'charge_refunded', 'prevented'];
const FIELDS = 'id, user_id, kind, status, subject, due_at, outcome, created_at, updated_at, closed_at';

const REASONS = [
  { key: 'not_ready', label: "It wasn't ready", words: "My order wasn't ready at the pickup time." },
  { key: 'wrong_item', label: "It wasn't what I ordered", words: "It wasn't what I ordered." },
  { key: 'wrong_amount', label: 'I was charged the wrong amount', words: 'I was charged the wrong amount.', question: 'What should it have been?', answer_starts: 'It should have been:' },
  { key: 'other', label: 'Something else', words: null },
];
// For an order the shop brings, "it wasn't ready" is no answer: what can be wrong is that it never came, or that something wasn't in it.
const DELIVERY_REASONS = [
  { key: 'never_came', label: "It didn't come", words: "My order didn't come." },
  { key: 'missing', label: 'Something was missing', words: 'Something was missing from my order.', question: 'What was missing?', answer_starts: 'Missing:' },
  ...REASONS.filter((one) => one.key !== 'not_ready'),
];
/** A parcel can also be damaged by whoever carried it. */
const SHIPPING_REASONS = [...DELIVERY_REASONS.slice(0, 2), { key: 'damaged', label: 'It was damaged', words: 'My order was damaged when it came.' }, ...DELIVERY_REASONS.slice(2)];
const reasonsFor = (order) => (delivery().isBrought(order) ? DELIVERY_REASONS : delivery().isSent(order) ? SHIPPING_REASONS : REASONS);
/** As a screen gets them. For a day after a sealed order was delivered, what was missing is chosen from its items
 * (deliverySeal.js); an app that doesn't know that yet asks its question, as before. */
const reasonsShown = (order, now) => reasonsFor(order).map((one) => (one.key === 'missing' && seal().reportUntil(order, now) ? { ...one, choose_items: true } : one));

const money = (cents) => shared.money(cents);
const refuse = (status, code, message) => Object.assign(new Error(message), { statusCode: status, code });
const CANT_ASK_NOW = () => refuse(409, 'CANT_ASK_NOW', "This can't be asked any more. The order has been brought up to date.");
const RETURN_FIRST = () => refuse(409, 'RETURN_BEING_REFUNDED', 'A return of this order is being refunded right now. Look again in a moment.');
const ALREADY_ASKED = () => refuse(409, 'ALREADY_ASKED', 'You already sent this from another phone.');
const ALREADY_ANSWERED = (words) => refuse(409, 'ALREADY_ANSWERED', words);

const idOf = (orderId) => idFrom(KIND, orderId);
/** This one asking of an order's request: asked again after taking it back, it is another one. */
const askIdOf = (request) => `${request.id}:${request.outcome.asks || 0}`;
const payingNow = (request, now = Date.now()) => (Date.parse(request?.outcome.paying?.at) > now - PAYING_MS ? request.outcome.paying : null);
const isOn = (userId) => isFeatureEnabled(SWITCH, String(userId)).catch(() => false);

// ─── What is true ──────────────────────────────────────────────────────────

const read = async (what, query) => {
  const { data, error } = await query;
  if (error) throw new Error(`${what} read failed: ${error.message}`);
  return data || [];
};

/** The requests of these orders, by order id. */
async function requestsOf(orders) {
  const ids = orders.filter((order) => order.customer_user_id).map((order) => idOf(order.id));
  const rows = await shared.readByIds(ids, (some) => supabaseAdmin.from('AgentRequest').select(FIELDS).in('id', some).eq('kind', KIND));
  return new Map(rows.map((row) => [row.outcome.order_id, row]));
}

/** What the customer said of this order, as it is kept, or null. */
const outcomeOf = async (order) => (order.customer_user_id ? (await requestsOf([order])).get(order.id)?.outcome || null : null);

/** When the shop is paid out for this payment, in ms: Infinity while it is held, null when that isn't known. */
function payoutAt(payment) {
  if (String(payment.payout_after) === 'infinity') return Infinity;
  const times = [payment.cooling_off_ends_at, payment.payout_after].filter(Boolean).map((at) => Date.parse(at)).filter(Number.isFinite);
  return times.length ? Math.max(...times) : null;
}

const CARD_NAMES = { visa: 'Visa', mastercard: 'Mastercard', amex: 'American Express', discover: 'Discover', diners: 'Diners Club', jcb: 'JCB', unionpay: 'UnionPay' };
const cardName = (payment) => (payment?.payment_method_last4 && CARD_NAMES[payment.payment_method_brand]
  ? `${CARD_NAMES[payment.payment_method_brand]} ending ${payment.payment_method_last4}` : null);

/** The most that a part of it can come to: a tip goes back only with everything, and all of it is no part. */
const mostInParts = (m) => m.left - ((m.cardLeft > 0 && m.payment.tip_cents) || 1);

/**
 * What a request is about, in cents: what was missing of the order where they chose that from its items, never more than that; else all that is
 * left. The shop can still give back more, or less, as on every order.
 */
function askedFor(m, request) {
  const cents = request?.outcome.missing_cents;
  if (!Number.isSafeInteger(cents) || cents >= m.left) return m.left;
  return Math.max(0, Math.min(cents, mostInParts(m)));
}

const { FAILED, PENDING: ACTIVE } = returnedRefunds;

/** What was paid for these orders and what has gone back, by order id. Throws when any of it can't be read. */
async function moneyOf(orders) {
  const paid = orders.filter((order) => order.payment_mode === 'prepaid' && order.payment_id);
  const ids = paid.map((order) => order.payment_id);
  const [payments, asked, refunds, gifts] = await Promise.all([
    shared.readByIds(ids, (some) => supabaseAdmin.from('Payment').select('*').in('id', some)),
    shared.readByIds(ids, (some) => supabaseAdmin.from('PaymentRefundRequest').select('id, payment_id, status, actor_mode, amount_cents, provider_refund_id, provider_status, created_at').in('payment_id', some).eq('operation', 'refund')),
    shared.readByIds(ids, (some) => supabaseAdmin.from('Refund').select(returnedRefunds.FIELDS).in('payment_id', some)),
    views.giftOf(orders),
  ]);
  const paymentOf = new Map(payments.map((payment) => [payment.id, payment]));
  const { wasTaken } = require('./orderPayments');
  return new Map(orders.map((order) => {
    const payment = paymentOf.get(order.payment_id) || null;
    if (order.payment_id && !payment) throw new Error('An order has a payment that could not be read');
    if (order.gift_card_id && order.gift_card_applied_cents > 0 && !gifts.has(order.id)) throw new Error("An order's gift card could not be read");
    const taken = Boolean(payment) && wasTaken(payment.payment_status);
    const gift = gifts.get(order.id) || { paidCents: 0, backCents: 0, last4: null, voided: false };
    const mine = refunds.filter((refund) => refund.payment_id === order.payment_id);
    // What the bank sent back, and what became of it: the customer doesn't have that part.
    const back = returnedRefunds.standOfAll(mine);
    const cardPaid = taken ? payment.amount_total : 0;
    const given = taken ? payment.refunded_amount || 0 : 0;
    const cardBack = taken ? returnedRefunds.reachedOf(payment, back) : 0;
    const requests = asked.filter((request) => request.payment_id === order.payment_id);
    // Read side by side, one that has just gone through can still look as if it were on its way.
    const pending = pendingOf(requests, mine, back);
    const inAll = cardPaid + gift.paidCents;
    return [order.id, {
      payment: taken ? payment : null, card: cardName(taken ? payment : null), gift,
      // `cardBack` is what reached the customer; `given` is what the shop gave back, and what is left to give goes by that.
      cardPaid, cardBack, given, cardLeft: cardPaid - given,
      giftPaid: gift.paidCents, giftBack: gift.backCents, giftLeft: gift.voided ? 0 : gift.paidCents - gift.backCents,
      paid: inAll, back: cardBack + gift.backCents,
      // What went back for things that weren't in a delivery is no answer about the rest of it (deliverySteps.js).
      // Nor is what went back for something that was returned (orderReturns.js).
      leftOut: (order.delivery?.left_out || []).reduce((sum, one) => sum + ({ none: 0, part: one.given }[one.money] ?? one.cents), 0)
        + (order.returns || []).reduce((sum, one) => sum + (one.cents || 0), 0),
      // What the shop could still give back: nothing goes back onto a gift card that was voided since.
      left: cardPaid - given + (gift.voided ? 0 : gift.paidCents - gift.backCents),
      lastBackAt: returnedRefunds.lastReachedAt(mine),
      // A refund Stripe has yet to confirm: { cents, byShop }, one made again by hand among them.
      pending: pending && cardBack + gift.backCents + pending.cents > inAll ? null : pending,
      // One that ended because the bank gave the customer as much is no refund that failed.
      failed: requests.filter((request) => FAILED.includes(request.status) && !require('../paymentRefundService').bankGave(request, payment)),
      owed: back?.owed || 0, settled: back?.settled || 0,
    }];
  }));
}

/** The refund that is on its way: the shop's own or Pantopus's first, also one made by hand at Stripe, else one made again by hand. */
function pendingOf(requests, refunds, back) {
  const mine = requests.filter((request) => ACTIVE.includes(request.status));
  const known = requests.map((request) => request.provider_refund_id);
  const byHand = refunds.filter((refund) => ACTIVE.includes(refund.refund_status) && !refund.metadata?.returned && !known.includes(refund.stripe_refund_id));
  const cents = mine.reduce((sum, request) => sum + (request.amount_cents || 0), 0) + byHand.reduce((sum, refund) => sum + refund.amount, 0);
  // `looked`: nothing more is sent by itself, and somebody at Pantopus looks at it.
  if (cents > 0) return { cents, byShop: mine.some((request) => request.actor_mode === 'policy'), looked: mine.some(require('../paymentRefundService').waitsForPerson) };
  return back?.again > 0 ? { cents: back.again, byShop: false, again: true } : null;
}

/** Whether the shop can give anything back now: not once it was paid out, nor when the bank is involved. */
const refundable = (m) => (m.cardLeft > 0 ? require('../businessMoney/refunds').refundableOf(m.payment).can_refund : m.giftLeft > 0);

/** Whether the customer's bank is looking at the payment at this moment. */
const inDispute = (m) => Boolean(m.payment?.dispute_id) && !DECIDED.includes(m.payment.dispute_status);

/** Until when the shop could answer a request made now (ms), or null when it can't refund this order any more. */
function answerBy(m, now) {
  if (!refundable(m)) return null;
  if (m.cardLeft > 0) {
    const payout = payoutAt(m.payment);
    if (payout === null) return null;
    const by = payout === Infinity ? now + NO_PAYOUT_MS : payout - BEFORE_PAYOUT_MS;
    return by - now >= TO_ANSWER_MS ? by : null;
  }
  return now + NO_PAYOUT_MS;
}

/** How an order's money and its request stand: the money first, then the request (contract, 7.2). Pure. */
function stateOf(m, request, now) {
  if (m.owed > 0) return 'sent_back';
  if (m.pending) return 'agreed';
  if (m.back > m.leftOut) {
    if (m.back + m.settled < m.paid) return 'part_back';
    return m.cardPaid > 0 ? 'coming_back' : 'on_gift_card';
  }
  // Everything that came back was settled another way.
  if (m.settled > 0) return 'settled';
  const was = request?.outcome.state;
  if (was === 'ended') return 'cant_refund';
  // One the shop is refunding at this moment was answered in time.
  if (was === 'asked' && !(Date.parse(request.due_at) > now) && !payingNow(request, now)) return 'no_answer';
  // The bank has the payment, or the shop was paid out after all: it can't answer any more, and Pantopus can.
  // While a refund is being reserved the payment says so before the refund can be read: nothing is decided then.
  if (was === 'asked') return refundable(m) || m.payment?.payment_status === 'refund_pending' ? 'asked' : 'cant_refund';
  if (was === 'declined') return 'said_no';
  if (was === 'timed_out') return 'no_answer';
  if (!(m.paid > 0)) return 'tell_only';
  return (request?.outcome.asks || 0) < MOST_ASKS && answerBy(m, now) ? 'can_ask' : 'support';
}

/** Why the shop can't refund it any more: the bank has the payment now (`dispute`), it had it (`disputed`: only Pantopus refunds such a one), or it was paid out. */
const whyNot = (m) => (inDispute(m) ? 'dispute' : m.payment?.dispute_id ? 'disputed' : 'paid_out');

/** Whether an order can be helped at all: with an account, accepted by the shop, and its card charged if one pays. */
const helpable = (order, m) => Boolean(order.customer_user_id && order.accepted_at)
  && !(order.payment_mode === 'prepaid' && order.payment_id && !m.payment);

// ─── The customer's words ──────────────────────────────────────────────────

const button = (kind, label, extra = {}) => ({ kind, label, style: 'plain', ...extra });

/** Before they take it back: whether they could ask again. `on`: the switch, which asking again needs. */
const ifTakenBack = (m, request, now, on) => (on && (request.outcome.asks || 0) < MOST_ASKS && answerBy(m, now) ? 'If you take it back, you can ask once more' : "If you take it back, you can't ask again");

function helpView(order, m, request, { name, zone, now: at, on }) {
  const now = at.getTime();
  const local = DateTime.fromJSDate(at, { zone });
  const state = stateOf(m, request, now);
  const all = money(m.paid);
  const left = money(m.left);
  // What reached them of it, when the rest was settled another way.
  const whole = m.settled > 0 ? money(m.back) : all;
  const settled = m.settled > 0 ? [`${money(m.settled)} was settled another way.`] : [];
  const told = Boolean(request?.outcome.told);
  const write = button('write_to_pantopus', 'Write to Pantopus', { about: `Order ${order.order_number}` });
  // Something new needs the switch.
  const tell = told || !on ? [] : [button('tell_shop', 'Just let them know')];
  const out = { state, title: null, line: null, facts: [], reasons: [], ask: null, told_line: told ? `${name} has your note` : null, answer_by: null, actions: [] };
  const giftWords = m.gift.last4 ? `gift card ending ${m.gift.last4}` : 'gift card';
  const choices = (actions) => ({ actions, reasons: actions.some((one) => one.kind !== write.kind) ? reasonsShown(order, now) : [] });
  const wayBack = () => {
    // Without a refund of its own (a dispute the bank decided) nobody knows when it went.
    const over = !m.lastBackAt || now - m.lastBackAt > ON_ITS_WAY_MS;
    const parts = [
      m.cardBack > 0 ? `${m.giftBack > 0 ? `${money(m.cardBack)} ${over ? 'went' : 'is going'}` : over ? 'It went' : 'Going'} back to your ${m.card || 'card'}` : null,
      m.giftBack > 0 ? `${m.cardBack > 0 ? `${money(m.giftBack)} is back on your ${giftWords}` : capital(giftWords)}` : null,
    ].filter(Boolean);
    return { over, line: parts[0], facts: [...parts.slice(1), ...settled, ...(m.cardBack > 0 && !over ? ['A bank can take a few days to show it', "You don't need to do anything."] : [])] };
  };
  switch (state) {
    case 'coming_back': case 'on_gift_card': {
      const { over, ...said } = wayBack();
      return { ...out, ...said, title: state === 'on_gift_card' ? `Your ${whole} is back on your gift card` : over ? `Your ${whole} was refunded` : `Your ${whole} is coming back` };
    }
    case 'part_back': {
      const { over, ...said } = wayBack();
      const part = `${money(m.back)} of your ${all}`;
      return { ...out, ...said, title: m.cardBack > 0 ? `${part} ${over ? 'was refunded' : 'is coming back'}` : `${part} is back on your gift card`, actions: [write] };
    }
    case 'sent_back':
      // With what else did reach them, or is on its way: both are true at once.
      return { ...out, title: `Your bank sent ${money(m.owed)} back`, line: 'Pantopus has to look at it.',
        facts: [...(m.back > 0 ? [`${money(m.back)} of your ${all} ${wayBack().over ? 'was refunded' : 'is coming back'}`] : []),
          ...(m.pending ? [`${money(m.pending.cents)} ${m.pending.again ? 'is being refunded again' : 'is being refunded'}`] : []), ...settled], actions: [write] };
    case 'settled':
      return { ...out, title: `${money(m.settled)} was settled another way`, line: `Your bank had sent the refund back, and Pantopus looked at it.`, actions: [write] };
    case 'agreed': {
      const { cents, byShop, again, looked } = m.pending;
      // The amount from the first moment: a yes to a part is no yes to all of it.
      const what = cents + m.back < m.paid ? `${money(cents)} of ${all}` : money(cents);
      const who = byShop ? `${name} ${request?.outcome.state === 'asked' ? `agreed to ${what}` : `is refunding ${what}`}` : `Pantopus is refunding ${again ? `${money(cents)} again` : what}`;
      return { ...out, title: 'Refund requested', line: `${who}. ${looked ? "It hasn't gone through yet, and Pantopus is looking at it." : "We're waiting for the payment to be confirmed."}`,
        facts: m.back > 0 ? [`${money(m.back)} of your ${all} ${wayBack().over ? 'was refunded' : 'is coming back'}`] : [] };
    }
    case 'cant_refund':
      return { ...out, ...(whyNot(m) === 'dispute' ? { title: 'Your bank is looking at this payment', line: `So ${name} can't refund it now.` }
        : { title: `${name} can't refund this any more`, line: 'Pantopus can look at it.' }), actions: [write] };
    case 'asked': {
      // Too late to take it back, and not refunded yet (startRefund).
      if (payingNow(request, now)) return { ...out, title: 'Refund requested', line: `${name} is refunding ${m.left > request.outcome.paying.cents && request.outcome.paying.cents > 0 ? `${money(request.outcome.paying.cents)} of it` : 'it'} right now`, facts: [`${left}, not refunded yet`] };
      const by = inZone(request.due_at, zone);
      return { ...out, title: 'Refund requested', line: `Waiting for ${name} to answer`, answer_by: iso(request.due_at),
        facts: [`${money(askedFor(m, request))}, not refunded yet`, `They can answer until ${dayAndTime(by, local)}`, ifTakenBack(m, request, now, on)], actions: [button('take_back_refund', 'Take it back', { id: order.id })] };
    }
    case 'said_no':
      return { ...out, title: `${name} said no`, line: request.outcome.note || null, actions: [write] };
    case 'no_answer':
      return { ...out, title: `${name} didn't answer in time`, line: 'Pantopus can look at it.', actions: [write] };
    case 'can_ask':
      return { ...out, ...choices([button('ask_refund', 'Ask for a refund', { style: 'filled' }), ...tell]),
        ask: { title: `Ask for your ${left} back?`, seen_by: `Only ${name} sees this`, after: "We'll tell you when they answer",
          line: `${name} decides${BEFORE_PICKUP.includes(order.status) ? '. If they agree, your order is canceled.' : ''}` } };
    case 'support':
      return { ...out, ...choices([...tell, write]) };
    default:
      return { ...out, ...choices(tell), line: order.payment_mode === 'prepaid' ? 'Nothing was paid for this order.'
        : `This order wasn't paid through Pantopus, so ask ${name} about the money.` };
  }
}

/** "Picked up at 7:42 AM · $6.25", or that nobody said so (orderViews.unconfirmed). */
function receiptLine(order, { zone, now }) {
  if (order.status !== 'completed' || !order.completed_at) return null;
  const done = inZone(order.completed_at, zone);
  if (views.unconfirmed(order)) return `Not marked as picked up · ${money(order.total_cents)}`;
  const local = DateTime.fromJSDate(now, { zone });
  return `${delivery().statusText(order) || 'Picked up'} ${daysFrom(done, local) === 0 ? `at ${fullClock(done)}` : dayAndTime(done, local)} · ${money(order.total_cents)}`;
}

/** Whether how a request ended can still be read with the switch off: for a day. */
const stillRead = (request, now) => Boolean(request) && (request.status === 'waiting' || Date.parse(request.closed_at) > now - DAY_MS);

/**
 * What these orders get on the customer's own view: order id → { help, paid_with, receipt_line }. An order isn't in it with the
 * switch off and no request open. Never throws: what can't be read is left out, and the order is shown all the same.
 * `businesses`: views.businessCards' answer. `viewerId`: who is looking, signed in; a receipt link shows none of it, also once
 * its order was saved to an account.
 */
async function forBuyer(orders, businesses, viewerId, now = new Date()) {
  const out = new Map();
  const mine = orders.filter((order) => viewerId && order.customer_user_id === viewerId);
  if (!mine.length) return out;
  try {
    const [requests, on] = await Promise.all([requestsOf(mine), isOn(viewerId)]);
    const shown = mine.filter((order) => on || stillRead(requests.get(order.id), now.getTime()));
    if (!shown.length) return out;
    const moneyFor = await moneyOf(shown);
    for (const order of shown) {
      const m = moneyFor.get(order.id);
      const words = { name: businesses.get(order.id)?.name || 'The shop', zone: businesses.get(order.id)?.timezone || 'America/Los_Angeles', now, on };
      const request = requests.get(order.id);
      // With the switch off there is nothing to read once a request was taken back, or a note only sent.
      if (!on && request.status !== 'waiting' && ['can_ask', 'support', 'tell_only'].includes(stateOf(m, request, now.getTime()))) continue;
      out.set(order.id, {
        help: helpable(order, m) ? helpView(order, m, request, words) : null,
        paid_with: m.card ? `Paid with ${m.card}` : null,
        receipt_line: receiptLine(order, words),
      });
    }
  } catch (err) {
    logger.warn('order_help.unread', { error: err.message });
  }
  return out;
}

/** Whether this customer may ask (`fresh`: something new, which needs the switch) or finish what is open. Throws when it can't be read. */
async function mayUse(order, { fresh }) {
  if (await isOn(order.customer_user_id)) return true;
  const request = (await requestsOf([order])).get(order.id);
  return !fresh && stillRead(request, Date.now());
}

// ─── The shop's words ──────────────────────────────────────────────────────

const CANT = {
  dispute: "Their bank is looking at this payment, so you can't refund it now.",
  disputed: "Their bank looked at this payment, so only Pantopus can refund it now.",
  paid_out: "This order was paid out, so you can't refund it here any more. Pantopus can.",
};

/** `refund_ask`, as somebody who may refund reads it. `id`: which asking it is; a refund that starts from it names it (startRefund). */
function askView(order, m, request, { firstName, zone, now }) {
  const state = stateOf(m, request, now.getTime());
  const { outcome } = request;
  const out = { id: askIdOf(request), state, title: null, words: outcome.words || null, line: null, note_only: false, refund_note: null, actions: [] };
  if (state === 'asked') {
    const cents = askedFor(m, request);
    const all = money(cents);
    return { ...out, title: `${firstName} asks for ${all} back`, line: `Answer by ${dayAndTime(inZone(request.due_at, zone), DateTime.fromJSDate(now, { zone }))}`,
      refund_note: cents === m.left && BEFORE_PICKUP.includes(order.status) ? 'A full refund cancels this order.' : null,
      actions: [button('refund', `Refund ${all}`, { style: 'filled', amount_cents: cents, ask_id: askIdOf(request) }), button('decline_refund', "We can't refund this")] };
  }
  if (outcome.state === 'asked' && state === 'agreed') return { ...out, title: `${firstName} asks for ${money(askedFor(m, request))} back`,
    line: `${m.pending.byShop ? 'Your' : "Pantopus's"} refund of ${money(m.pending.cents)} ${m.pending.looked ? "hasn't gone through yet. Pantopus is looking at it." : 'is going through.'}` };
  if (state === 'said_no') return { ...out, title: 'You said no to a refund', line: outcome.note ? `You wrote: ${outcome.note}` : null };
  if (state === 'no_answer') return { ...out, title: `${firstName} asked for ${money(askedFor(m, request))} back`, line: "It wasn't answered in time." };
  if (state === 'cant_refund') {
    return { ...out, title: `${firstName} asked for ${money(askedFor(m, request))} back`,
      line: CANT[whyNot(m)] };
  }
  // Refunded since, or taken back: the order itself says the first, and nobody waits any more after the second.
  return outcome.told ? { ...out, state: 'told', title: `A note from ${firstName}`, words: outcome.told.words, note_only: true } : null;
}

/**
 * What these orders get on the shop's view: order id → `refund_ask`. For someone who may refund; an order nobody asked anything
 * about isn't in it. Never throws. `customers`: views.customerCards' answer; `zones`: location id → time zone.
 */
async function forShop(orders, customers, now = new Date()) {
  const out = new Map();
  try {
    const requests = await requestsOf(orders);
    const asked = orders.filter((order) => requests.has(order.id));
    if (!asked.length) return out;
    const [moneyFor, zones] = await Promise.all([moneyOf(asked), zonesOf(asked)]);
    for (const order of asked) {
      out.set(order.id, askView(order, moneyFor.get(order.id), requests.get(order.id),
        { firstName: customers.get(order.id)?.first_name || 'A customer', zone: zones.get(order.id), now }));
    }
  } catch (err) {
    logger.warn('order_help.shop_unread', { error: err.message });
  }
  return out;
}

/** The time zone each order's place keeps: order id → zone. */
async function zonesOf(orders) {
  const cards = await views.businessCards(orders);
  return new Map(orders.map((order) => [order.id, cards.get(order.id)?.timezone || 'America/Los_Angeles']));
}

// ─── Asking, taking it back, saying no ─────────────────────────────────────

/** One order as it stands: { m, request, state }. */
async function standing(order, now = Date.now()) {
  // The money is read after the request: a refund that ends a request is recorded before the request is closed.
  const request = (await requestsOf([order])).get(order.id) || null;
  const m = (await moneyOf([order])).get(order.id);
  return { m, request, state: stateOf(m, request, now) };
}

/** Whether something about an order's money is still open: a refund on its way or sent back, one asked for, or the bank looking at it. */
async function moneyIsOpen(order, now = Date.now()) {
  const { m, state } = await standing(order, now);
  return Boolean(m.pending) || m.owed > 0 || inDispute(m) || state === 'asked' || m.payment?.payment_status === 'refund_pending';
}

/** What the customer sent, checked: { reason, words }. */
function reasonFrom(order, body) {
  const reason = reasonsFor(order).find((one) => one.key === body?.reason);
  const own = String(typeof body?.words === 'string' ? body.words : '').trim();
  // Their own words go behind the sentence of a reason that asks a question, as they typed them.
  const words = reason?.key === 'other' ? own : reason?.question && own && own !== reason.words ? `${reason.words} ${reason.answer_starts} ${own}` : reason?.words;
  if (!reason || typeof body.ask !== 'boolean') throw refuse(400, 'INVALID_REQUEST', 'Choose what was wrong.');
  if (!words) throw refuse(400, 'INVALID_REQUEST', 'Say what was wrong.');
  if ((reason.question ? own : words).length > MOST_LETTERS) throw refuse(400, 'INVALID_REQUEST', `Use up to ${MOST_LETTERS} letters.`);
  return { reason: reason.key, words };
}

/** What they chose as missing, checked against what was brought: { missing: [{ line, quantity }], cents, text }, or null when they chose nothing. */
async function missingFrom(order, body, now) {
  if (body?.items === undefined || body.items === null) return null;
  if (body.reason !== 'missing' || !seal().reportUntil(order, now)) throw refuse(400, 'INVALID_REQUEST', 'Say in your own words what was missing.');
  const asked = Array.isArray(body.items) ? body.items.slice(0, 50).map((one) => ({ line: String(one?.id || ''), quantity: Number(one?.quantity) })) : [];
  if (!asked.length || new Set(asked.map((one) => one.line)).size !== asked.length) throw refuse(400, 'INVALID_REQUEST', 'Choose what was missing.');
  const lines = new Map(((await views.itemsOf([order.id])).get(order.id) || []).map((item) => [item.id, item]));
  // What the shop left out was never brought, and its money went back already.
  const out = new Map();
  for (const one of (order.delivery?.left_out || []).flatMap((entry) => entry.items)) out.set(one.line, (out.get(one.line) || 0) + one.quantity);
  for (const [line, quantity] of require('./orderReturns').returnedOf(order)) out.set(line, (out.get(line) || 0) + quantity);
  for (const { line, quantity } of asked) {
    const brought = (lines.get(line)?.quantity || 0) - (out.get(line) || 0);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > brought) throw refuse(400, 'INVALID_REQUEST', 'Choose from what was brought.');
  }
  // In the order's own order, so that the same choice always reads the same.
  const missing = [...lines.keys()].flatMap((id) => asked.filter((one) => one.line === id));
  // Its part of the goods after the discount, and of their tax, as when the shop leaves something out. The delivery itself was made.
  const { items: priced } = delivery().priceOf(order, [...lines.values()], missing.map(({ line, quantity }) => ({ id: line, quantity })));
  return { missing, cents: priced.reduce((sum, one) => sum + one.cents, 0), text: `Missing: ${missing.map((one) => `${one.quantity} × ${lines.get(one.line).name_snapshot}`).join(', ')}.` };
}

/** An order that goes to an address keeps it while its money is asked back (orderAddress.js). Every other order: nothing. */
async function holdAddress(order, on) {
  if (!order?.address_sealed || (order.address_holds || []).includes('return') === on) return;
  await require('./orderAddress').hold(order.id, 'return', on);
}

/** Of these orders, the ids of those whose customer waits for their money back because of the delivery itself: it never came, or came damaged or not whole. */
async function deliveryDisputes(orders) {
  const rows = [...(await requestsOf(orders)).values()];
  return new Set(rows.filter((row) => row.status === 'waiting' && row.outcome.state === 'asked' && ['never_came', 'missing', 'damaged'].includes(row.outcome.reason)).map((row) => row.outcome.order_id));
}

/** Writes a request only while it is as it was read. Answers false when somebody else was first. */
async function save(order, request, changes) {
  const at = new Date().toISOString();
  // Before the request stands, never after: the address may be due this very hour. Lifted by the job, once the request is over.
  if (changes.status === 'waiting') await holdAddress(order, true);
  if (!request) {
    const { error } = await supabaseAdmin.from('AgentRequest').insert({
      id: idOf(order.id), user_id: order.customer_user_id, origin: 'nudge', kind: KIND, subject: { type: 'business', id: order.business_user_id },
      created_at: at, updated_at: at, ...changes,
    });
    // The database refuses one beside a return whose money is going back (order_refund_ask_alone).
    if (error?.code === 'PT409') throw RETURN_FIRST();
    if (error && error.code !== '23505') throw new Error(`Refund request save failed: ${error.message}`);
    return !error;
  }
  const { data: saved, error } = await supabaseAdmin.from('AgentRequest').update({ updated_at: at, ...changes })
    .eq('id', request.id).eq('updated_at', request.updated_at).eq('status', request.status).select('id');
  if (error?.code === 'PT409') throw RETURN_FIRST();
  if (error) throw new Error(`Refund request read failed: ${error.message}`);
  return saved.length > 0;
}

/**
 * "Ask for a refund" or "Just let them know". Two taps, from one phone or two, make one request. Throws { statusCode, code,
 * message }; the route answers with the order as it stands.
 */
async function ask(order, body) {
  const said = reasonFrom(order, body);
  const chosen = await missingFrom(order, body, Date.now());
  const { reason } = said;
  const own = chosen && typeof body.words === 'string' ? body.words.trim() : '';
  const words = chosen ? [chosen.text, own].filter(Boolean).join(' ') : said.words;
  const picked = chosen ? { missing: chosen.missing, ...(own ? { own } : {}) } : {};
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const now = Date.now();
    const { m, request, state } = await standing(order, now);
    if (!helpable(order, m)) throw CANT_ASK_NOW();
    const outcome = { order_id: order.id, ...request?.outcome };
    const at = new Date(now).toISOString();
    if (body.ask) {
      if (state === 'asked') {
        if (outcome.reason === reason && outcome.words === words) return;
        throw ALREADY_ASKED();
      }
      if (state !== 'can_ask') throw CANT_ASK_NOW();
      const { note: _note, reminded_at: _reminded, paying: _paying, missing: _missing, missing_cents: _cents, own: _own, ...kept } = outcome;
      // What they chose was free, or a coupon paid for all of it: that is a note, and never a request for the rest of the order.
      if (chosen && !(chosen.cents > 0)) throw refuse(409, 'NOTHING_TO_ASK', 'Nothing was paid for that, so there is no money to ask back. You can still let the shop know.');
      // A card can't be given back less than this.
      const cents = chosen ? Math.max(chosen.cents, m.cardLeft > 0 ? require('../businessMoney/refunds').MIN_REFUND_CENTS : 0) : null;
      if (await save(order, request, { status: 'waiting', due_at: new Date(answerBy(m, now)).toISOString(), closed_at: null,
        outcome: { ...kept, state: 'asked', asks: (outcome.asks || 0) + 1, reason, words, asked_at: at, ...picked, ...(chosen ? { missing_cents: cents } : {}) } })) {
        await changed(order);
        await tellShop(order, { title: 'A refund was asked for', key: `asked:${(outcome.asks || 0) + 1}` });
        return;
      }
    } else {
      if (outcome.told) {
        if (outcome.told.reason === reason && outcome.told.words === words) return;
        throw ALREADY_ASKED();
      }
      if (!['can_ask', 'support', 'tell_only'].includes(state)) throw CANT_ASK_NOW();
      if (await save(order, request, { status: 'done', closed_at: at, outcome: { ...outcome, state: outcome.state || 'told', told: { reason, words, at, ...picked } } })) {
        await changed(order);
        await tellShop(order, { title: 'A customer wrote about an order', key: 'told' });
        return;
      }
    }
  }
  throw refuse(503, 'HELP_UNAVAILABLE', "That didn't send. Try again.");
}

const ANSWERED = () => ALREADY_ANSWERED('This was already answered. The order has been brought up to date.');

const nameOf = async (order) => (await views.businessCards([order]).catch(() => new Map())).get(order.id)?.name || 'The shop';

/** "Take it back", until the shop has answered. */
async function takeBack(order) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { request, state } = await standing(order);
    if (request?.outcome.state === 'taken_back') return;
    if (state === 'no_answer') throw ALREADY_ANSWERED('The time to answer is over. The order has been brought up to date.');
    if (state !== 'asked') throw ANSWERED();
    if (payingNow(request)) throw ALREADY_ANSWERED(`${await nameOf(order)} is refunding it right now. Look again in a moment.`);
    const at = new Date().toISOString();
    if (await save(order, request, { status: 'cancelled', closed_at: at, outcome: { ...request.outcome, state: 'taken_back' } })) return void await changed(order);
  }
  throw refuse(503, 'HELP_UNAVAILABLE', "That didn't send. Try again.");
}

/** "We can't refund this". A refund that was made wins over a no. */
async function decline(order, { note = null, actorId }) {
  const words = typeof note === 'string' && note.trim() ? note.trim() : null;
  if (words && words.length > MOST_LETTERS) throw refuse(400, 'INVALID_REQUEST', `Use up to ${MOST_LETTERS} letters.`);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { request, state } = await standing(order);
    // The same no again, after an answer that was lost.
    if (state === 'said_no' && request.outcome.answered_by === actorId && (request.outcome.note || null) === words) return;
    if (state !== 'asked') throw ANSWERED();
    if (payingNow(request)) throw ALREADY_ANSWERED('Somebody on your team is refunding this right now. Look again in a moment.');
    const at = new Date().toISOString();
    const outcome = { ...request.outcome, state: 'declined', answered_by: actorId, answered_at: at, ...(words ? { note: words } : {}) };
    if (await save(order, request, { status: 'done', closed_at: at, outcome })) {
      await changed(order);
      await tellCustomer(order, { key: String(outcome.asks) }).catch((err) => logger.warn('order_help.answer_not_told', { orderId: order.id, error: err.message }));
      return;
    }
  }
  throw refuse(503, 'HELP_UNAVAILABLE', "That didn't send. Try again.");
}

// ─── A refund that starts from a request ───────────────────────────────────

/** Why a request can't be refunded any more, as the question the shop is asked before it refunds all the same. */
async function goneWords(order, request, askId) {
  const first = (await views.customerCards(order.business_user_id, [order]).catch(() => new Map())).get(order.id)?.first_name || 'The customer';
  const state = request && askIdOf(request) === askId ? request.outcome.state : 'taken_back';
  if (state === 'declined') return 'You already said no to this.';
  if (state === 'timed_out') return 'The time to answer this is over.';
  return `${first} took this back.`;
}

/**
 * "Refund" on a request (orders.refund): only while exactly that asking is still open, and held from now on, so that it can't be taken
 * back while Stripe is asked. The same refund sent again (`key`, its client_request_id) goes on. Throws 409 ASK_GONE, with
 * `confirm` for a shop that wants to refund all the same: a refund of its own, which names no request.
 */
async function startRefund(order, { askId, key, actorId, cents = null }) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { m, request, state } = await standing(order);
    const same = request && askIdOf(request) === askId;
    const paying = same && payingNow(request);
    // Neither open nor gone: its money is on its way, or back.
    const paid = same && !['asked', 'no_answer', 'said_no', 'can_ask', 'support', 'cant_refund'].includes(state);
    if (same && request.outcome.paying?.key === key && (paying || paid || request.outcome.state === 'refunded')) return;
    if (paid) throw refuse(409, 'ALREADY_ANSWERED', 'This was already answered with a refund. The order has been brought up to date.');
    // The bank has the payment, or it was paid out: refunding it anyway would be refused as well.
    if (same && state === 'cant_refund') throw refuse(409, 'CANT_REFUND', CANT[whyNot(m)]);
    if (paying) throw refuse(409, 'REFUND_IN_PROGRESS', 'Somebody on your team is refunding this right now. Look again in a moment.');
    if (!same || state !== 'asked') {
      const words = same && state === 'no_answer' ? 'The time to answer this is over.' : await goneWords(order, request, askId);
      throw Object.assign(refuse(409, 'ASK_GONE', `${words} Refund anyway?`), {
        confirm: { title: `${words} Refund anyway?`, line: BEFORE_PICKUP.includes(order.status) ? 'A full refund cancels this order.' : null, yes: 'Refund anyway', no: "Don't refund" },
      });
    }
    if (await save(order, request, { outcome: { ...request.outcome, paying: { key, by: actorId, cents, at: new Date().toISOString() } } })) return;
  }
  throw refuse(503, 'HELP_UNAVAILABLE', "That didn't go through. Try again.");
}

/** The refund was refused, so nothing went back: the request waits again as before. Never throws. */
async function stopRefund(order, key) {
  try {
    const request = (await requestsOf([order])).get(order.id);
    if (request?.outcome.paying?.key !== key || request.status !== 'waiting') return;
    const { paying: _over, ...outcome } = request.outcome;
    await save(order, request, { outcome });
  } catch (err) {
    logger.warn('order_help.paying_not_ended', { orderId: order.id, error: err.message });
  }
}

/** Both sides' open screens read the order again. Never throws. */
const changed = (order) => require('./orderEvents').helpChanged(order).catch((err) => logger.warn('order_help.screens_not_told', { orderId: order.id, error: err.message }));

// ─── Telling ───────────────────────────────────────────────────────────────

/** To everyone on the team who runs the orders and may refund one. It names nobody and nothing: it can show on a locked phone. */
async function tellShop(order, { title, key }) {
  try {
    const { getTeamMembersWithPermissions } = require('../../utils/businessPermissions');
    const [refunding, running] = await Promise.all(['finance.manage', 'orders.manage'].map((one) => getTeamMembersWithPermissions(order.business_user_id, [one])));
    await Promise.all(refunding.filter((userId) => running.includes(userId)).map((userId) => require('../notificationService').createNotification({
      userId, type: 'order_refund_asked', title, body: `Order ${order.order_number}`, icon: '🧾', context: 'personal',
      link: `/app/businesses/${order.business_user_id}/orders/${order.id}`,
      metadata: { order_id: order.id, business_id: order.business_user_id, order_number: order.order_number,
        deep_link: `pantopus://business/${order.business_user_id}/orders/${order.id}` },
      idempotencyKey: `order-refund:${key}:${order.id}:${userId}`,
    })));
  } catch (err) {
    logger.warn('order_help.shop_not_told', { orderId: order.id, error: err.message });
  }
}

/** That the shop said no, the time ran out, or it can't refund any more: the answer itself is on the order. */
async function tellCustomer(order, { key }) {
  const { quietHoursOf, inQuietHours } = require('../plans/planNotifications');
  const quiet = inQuietHours(await quietHoursOf(order.customer_user_id), new Date());
  await require('../notificationService').createNotification({
    userId: order.customer_user_id, type: 'order_refund_answer', title: 'About your refund', body: 'Open Pantopus to see the answer.', icon: '🛍️', context: 'personal',
    link: `/order/${order.id}`,
    metadata: { order_id: order.id, business_id: order.business_user_id, order_number: order.order_number, deep_link: `pantopus://order/${order.id}` },
    idempotencyKey: `order_refund_answer:${order.id}:${key}`, sendPush: !quiet, orThrow: true,
  });
}

// ─── What else reads it ────────────────────────────────────────────────────

const ordersOf = async (requests) => {
  const ids = requests.map((request) => request.outcome.order_id);
  const rows = await shared.readByIds(ids, (some) => supabaseAdmin.from('BusinessOrder').select('*').in('id', some));
  return new Map(rows.map((order) => [order.id, order]));
};

/** These requests with their orders, as they stand: [{ request, order, m, state, name }]. */
async function standingOf(requests, now) {
  if (!requests.length) return [];
  const orderOf = await ordersOf(requests);
  const found = requests.map((request) => ({ request, order: orderOf.get(request.outcome.order_id) })).filter(({ order }) => order);
  const orders = found.map(({ order }) => order);
  const [moneyFor, cards] = await Promise.all([moneyOf(orders), views.businessCards(orders)]);
  return found.map(({ request, order }) => {
    const m = moneyFor.get(order.id);
    return { request, order, m, state: stateOf(m, request, now), name: cards.get(order.id)?.name || 'The shop' };
  });
}

/** This person's requests that wait for a shop, for Taken care of, each with `after`: what taking it back would mean, or null while the shop refunds it. */
async function waitingOf(userId, now = Date.now()) {
  const rows = await read('Refund requests', supabaseAdmin.from('AgentRequest').select(FIELDS).eq('user_id', userId).eq('kind', KIND).eq('status', 'waiting')
    .order('due_at', { ascending: true }).limit(20));
  if (!rows.length) return [];
  const on = await isOn(userId);
  return (await standingOf(rows, now)).filter(({ state }) => state === 'asked')
    .map((one) => ({ ...one, after: payingNow(one.request, now) ? null : ifTakenBack(one.m, one.request, now, on) }));
}

/** For Needs you, for a day: [{ order, name, state, cents, at, why }] where the shop said no, didn't answer or can't any more, or the bank sent the money back. */
async function answersFor(userId, now = Date.now()) {
  const since = new Date(now - DAY_MS).toISOString();
  const [rows, on] = await Promise.all([
    read('Refund answers', supabaseAdmin.from('AgentRequest').select(FIELDS).eq('user_id', userId).eq('kind', KIND).eq('status', 'done').gte('closed_at', since)
      .order('closed_at', { ascending: false }).limit(20)),
    isOn(userId),
  ]);
  const answers = (await standingOf(rows.filter((row) => ['declined', 'timed_out', 'ended'].includes(row.outcome.state)), now))
    .filter(({ state }) => ['said_no', 'no_answer', 'cant_refund'].includes(state))
    .map(({ order, name, state, m, request }) => ({ order, name, state, cents: askedFor(m, request), at: request.closed_at, why: state === 'cant_refund' ? whyNot(m) : null }));
  if (!on) return answers;
  const back = await read('Returned refunds', supabaseAdmin.from('Refund').select('amount, metadata, payment:payment_id!inner(payer_id, sold_type, metadata)')
    .eq('payment.payer_id', userId).eq('payment.sold_type', 'catalog_order').not('metadata->>returned', 'is', null).gte('metadata->returned->>at', since)
    .order('created_at', { ascending: false }).limit(20));
  const owed = back.map((refund) => ({ ...refund, amount: returnedRefunds.standOf(refund).owed })).filter(({ amount, payment }) => payment.metadata?.order_id && amount > 0);
  if (!owed.length) return answers;
  const orderOf = await ordersOf(owed.map(({ payment }) => ({ outcome: { order_id: payment.metadata.order_id } })));
  // One for each order, however many of its refunds came back.
  const sentBack = new Map();
  for (const { amount, metadata, payment } of owed) {
    const order = orderOf.get(payment.metadata.order_id);
    const before = order && sentBack.get(order.id);
    const { at } = metadata.returned;
    if (order) sentBack.set(order.id, { order, name: null, state: 'sent_back', cents: amount + (before?.cents || 0), at: before && before.at > at ? before.at : at });
  }
  return [...answers.filter(({ order }) => !sentBack.has(order.id)), ...sentBack.values()];
}

/** Until when the shop's payout waits for a request about this order that is still open (ms), or null. Throws when it can't be read. */
async function waitingUntil(order) {
  if (!order.customer_user_id) return null;
  const [request] = await read('Refund request', supabaseAdmin.from('AgentRequest').select('due_at').eq('id', idOf(order.id)).eq('status', 'waiting'));
  return request ? require('./pickupSlots').msOf(request.due_at) + BEFORE_PAYOUT_MS : null;
}

/** The requests that wait at these businesses: business id → [{ request, order }], the first to end first. */
async function waitingAt(businessIds, now = Date.now()) {
  const out = new Map();
  if (!businessIds.length) return out;
  const rows = await read('Refund requests', supabaseAdmin.from('AgentRequest').select(FIELDS).in('subject->>id', businessIds).eq('kind', KIND).eq('status', 'waiting')
    .order('due_at', { ascending: true }).limit(200));
  for (const one of (await standingOf(rows, now)).filter(({ state }) => state === 'asked')) {
    out.set(one.order.business_user_id, [...(out.get(one.order.business_user_id) || []), one]);
  }
  return out;
}

const countWords = (count) => `${count} ${count === 1 ? 'refund' : 'refunds'} asked for`;

// ─── The job, every five minutes ───────────────────────────────────────────

async function follow({ request, order, m, state }, now) {
  const close = (outcome) => save(order, request, { status: 'done', closed_at: new Date(now).toISOString(), outcome: { ...request.outcome, ...outcome } });
  // Money went back, by whichever way: the customer hears of that already. Also what the bank has sent back since.
  if (m.given + m.giftBack > m.leftOut) return close({ state: 'refunded' });
  if (state === 'agreed') return null;
  // The shop hears of a refund that failed also when the time is over: the next run ends the request then.
  const { outcome } = request;
  const failed = m.failed.filter((one) => Date.parse(one.created_at) > Date.parse(outcome.asked_at)).map((one) => one.id).sort().pop();
  if (failed && outcome.failed_told !== failed) {
    await tellShop(order, { title: "A refund didn't go through", key: `failed:${failed}` });
    return save(order, request, { outcome: { ...outcome, failed_told: failed } });
  }
  // Its time is over, or nobody but the bank or Pantopus can answer it now: the order says so, and the customer hears of it.
  if (['no_answer', 'cant_refund'].includes(state)) {
    // Somebody is refunding it this minute.
    if (payingNow(request, now)) return null;
    if (!(await close(state === 'no_answer' ? { state: 'timed_out' } : { state: 'ended', ended: whyNot(m) }))) return null;
    try {
      await tellCustomer(order, { key: String(request.outcome.asks) });
    } catch (err) {
      // Not told: it waits again, and the next run tells.
      await supabaseAdmin.from('AgentRequest').update({ status: 'waiting', closed_at: null, outcome: request.outcome }).eq('id', request.id).eq('status', 'done');
      throw err;
    }
    await changed(order);
    return true;
  }
  const due = Date.parse(request.due_at);
  if (!outcome.reminded_at && now >= due - DAY_MS && Date.parse(outcome.asked_at) < due - DAY_MS - 2 * HOUR_MS) {
    await tellShop(order, { title: 'A refund waits for your answer', key: `reminded:${outcome.asks}` });
    return save(order, request, { outcome: { ...outcome, reminded_at: new Date(now).toISOString() } });
  }
  return null;
}

/**
 * Lifts the hold of a return that is over: answered, taken back, or never saved. One asked again in the same moment is safe: lifting gives
 * the address 30 more days, and the next run holds it again.
 */
async function letAddressesGo({ size = 200, now = Date.now() } = {}) {
  for (let after = null; ;) {
    let query = supabaseAdmin.from('BusinessOrder').select('id, address_sealed, address_holds').not('address_sealed', 'is', null).contains('address_holds', ['return']);
    if (after) query = query.gt('id', after);
    /* eslint-disable no-await-in-loop -- one page after another */
    const held = await read('Held addresses', query.order('id').limit(size));
    if (!held.length) return;
    const rows = await shared.readByIds(held.map((order) => idOf(order.id)), (some) => supabaseAdmin.from('AgentRequest').select('id, updated_at, status').in('id', some));
    // One changed this minute may be on its way back to waiting (follow).
    const open = new Set(rows.filter((row) => row.status === 'waiting' || Date.parse(row.updated_at) > now - PAYING_MS).map((row) => row.id));
    for (const order of held) if (!open.has(idOf(order.id))) await holdAddress(order, false);
    /* eslint-enable no-await-in-loop */
    if (held.length < size) return;
    after = held[held.length - 1].id;
  }
}

/** Ends what nobody answered in time and reminds the shop a day before. It runs whatever the switch says. */
async function runOrderHelp({ now = Date.now() } = {}) {
  const rows = await read('Open refund requests', supabaseAdmin.from('AgentRequest').select(FIELDS).eq('status', 'waiting').eq('kind', KIND)
    .order('due_at', { ascending: true }).limit(500));
  let failed = 0;
  const found = await standingOf(rows, now);
  // An order that is gone leaves nothing to answer.
  const gone = rows.filter((row) => !found.some(({ request }) => request.id === row.id)).map((row) => row.id);
  if (gone.length) await supabaseAdmin.from('AgentRequest').update({ status: 'cancelled', closed_at: new Date(now).toISOString() }).in('id', gone).eq('status', 'waiting');
  for (const one of found) {
    try {
      await holdAddress(one.order, true); // eslint-disable-line no-await-in-loop -- a handful at a time
      // eslint-disable-next-line no-await-in-loop -- a handful at a time
      await follow(one, now);
    } catch (err) {
      failed += 1;
      logger.warn('order_help.follow_failed', { id: one.request.id, error: err.message });
    }
  }
  await letAddressesGo().catch((err) => logger.warn('order_help.addresses_not_let_go', { error: err.message }));
  return { open: rows.length, failed };
}

module.exports = { KIND, REASONS, isOn, mayUse, forBuyer, forShop, ask, takeBack, decline, startRefund, stopRefund, waitingUntil, waitingOf, answersFor, waitingAt, countWords, runOrderHelp, moneyIsOpen, outcomeOf, deliveryDisputes };
