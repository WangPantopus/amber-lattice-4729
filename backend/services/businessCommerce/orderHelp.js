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
 *              told: { reason, words, at }, note, answered_by, answered_at, reminded_at, failed_told }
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
// A bank shows a refund within days; after this it isn't "coming back" any more.
const ON_ITS_WAY_MS = 14 * DAY_MS;
const BEFORE_PICKUP = ['accepted', 'preparing', 'ready'];
const FIELDS = 'id, user_id, kind, status, subject, due_at, outcome, created_at, updated_at, closed_at';

const REASONS = [
  { key: 'not_ready', label: "It wasn't ready", words: "My order wasn't ready at the pickup time." },
  { key: 'wrong_item', label: "It wasn't what I ordered", words: "It wasn't what I ordered." },
  { key: 'wrong_amount', label: 'I was charged the wrong amount', words: 'I was charged the wrong amount.' },
  { key: 'other', label: 'Something else', words: null },
];

const money = (cents) => shared.money(cents);
const refuse = (status, code, message) => Object.assign(new Error(message), { statusCode: status, code });
const CANT_ASK_NOW = () => refuse(409, 'CANT_ASK_NOW', "This can't be asked any more. The order has been brought up to date.");
const ALREADY_ASKED = () => refuse(409, 'ALREADY_ASKED', 'You already sent this from another phone.');
const ALREADY_ANSWERED = (words) => refuse(409, 'ALREADY_ANSWERED', words);

const idOf = (orderId) => idFrom(KIND, orderId);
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

/** When the shop is paid out for this payment, in ms: Infinity while it is held, null when that isn't known. */
function payoutAt(payment) {
  if (String(payment.payout_after) === 'infinity') return Infinity;
  const times = [payment.cooling_off_ends_at, payment.payout_after].filter(Boolean).map((at) => Date.parse(at)).filter(Number.isFinite);
  return times.length ? Math.max(...times) : null;
}

const CARD_NAMES = { visa: 'Visa', mastercard: 'Mastercard', amex: 'American Express', discover: 'Discover', diners: 'Diners Club', jcb: 'JCB', unionpay: 'UnionPay' };
const cardName = (payment) => (payment?.payment_method_last4 && CARD_NAMES[payment.payment_method_brand]
  ? `${CARD_NAMES[payment.payment_method_brand]} ending ${payment.payment_method_last4}` : null);

const FAILED = ['failed', 'canceled'];
const ACTIVE = ['pending', 'requires_action'];

/** What was paid for these orders and what has gone back, by order id. Throws when any of it can't be read. */
async function moneyOf(orders) {
  const paid = orders.filter((order) => order.payment_mode === 'prepaid' && order.payment_id);
  const ids = paid.map((order) => order.payment_id);
  const [payments, asked, refunds, gifts] = await Promise.all([
    shared.readByIds(ids, (some) => supabaseAdmin.from('Payment').select('*').in('id', some)),
    shared.readByIds(ids, (some) => supabaseAdmin.from('PaymentRefundRequest').select('id, payment_id, status, actor_mode, created_at').in('payment_id', some).eq('operation', 'refund')),
    shared.readByIds(ids, (some) => supabaseAdmin.from('Refund').select('id, payment_id, amount, refund_status, refund_succeeded_at, metadata').in('payment_id', some)),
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
    const returned = mine.map((refund) => ({ refund, note: refund.metadata?.returned })).filter(({ note }) => note);
    const cardPaid = taken ? payment.amount_total : 0;
    const cardBack = taken ? payment.refunded_amount || 0 : 0;
    // One the bank sent back was made good after that day.
    const last = Math.max(0, ...mine.flatMap((refund) => [refund.refund_succeeded_at, refund.metadata?.returned?.at]).map((at) => Date.parse(at)).filter(Number.isFinite));
    const requests = asked.filter((request) => request.payment_id === order.payment_id);
    return [order.id, {
      payment: taken ? payment : null, card: cardName(taken ? payment : null), gift,
      cardPaid, cardBack, cardLeft: cardPaid - cardBack,
      giftPaid: gift.paidCents, giftBack: gift.backCents, giftLeft: gift.voided ? 0 : gift.paidCents - gift.backCents,
      paid: cardPaid + gift.paidCents, back: cardBack + gift.backCents,
      // What the shop could still give back: nothing goes back onto a gift card that was voided since.
      left: cardPaid - cardBack + (gift.voided ? 0 : gift.paidCents - gift.backCents),
      lastBackAt: last || null,
      // A refund Stripe has yet to confirm, and one the bank sent back that nobody has made good (paymentRefundService).
      pending: requests.find((request) => ACTIVE.includes(request.status)) || returned.find(({ note }) => note.again && ACTIVE.includes(note.again.status)) || null,
      failed: requests.filter((request) => FAILED.includes(request.status)),
      sentBack: returned.filter(({ note }) => !note.again || FAILED.includes(note.again.status)).map(({ refund, note }) => ({ cents: refund.amount, at: note.at })),
    }];
  }));
}

/** Whether the shop can give anything back now: not once it was paid out, nor when the bank is involved. */
const refundable = (m) => (m.cardLeft > 0 ? require('../businessMoney/refunds').refundableOf(m.payment).can_refund : m.giftLeft > 0);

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
  if (m.sentBack.length) return 'sent_back';
  if (m.pending) return 'agreed';
  if (m.back > 0) {
    if (m.back < m.paid) return 'part_back';
    return m.cardPaid > 0 ? 'coming_back' : 'on_gift_card';
  }
  const was = request?.outcome.state;
  if (was === 'asked' && !(Date.parse(request.due_at) > now)) return 'no_answer';
  // The bank has the payment, or it was paid out after all: the shop can't answer any more, and Pantopus can.
  if (was === 'asked') return refundable(m) ? 'asked' : 'support';
  if (was === 'declined') return 'said_no';
  if (was === 'timed_out') return 'no_answer';
  if (!(m.paid > 0)) return 'tell_only';
  return (request?.outcome.asks || 0) < MOST_ASKS && answerBy(m, now) ? 'can_ask' : 'support';
}

/** Whether an order can be helped at all: with an account, accepted by the shop, and its card charged if one pays. */
const helpable = (order, m) => Boolean(order.customer_user_id && order.accepted_at)
  && !(order.payment_mode === 'prepaid' && order.payment_id && !m.payment);

// ─── The customer's words ──────────────────────────────────────────────────

const button = (kind, label, extra = {}) => ({ kind, label, style: 'plain', ...extra });

function helpView(order, m, request, { name, zone, now: at, on }) {
  const now = at.getTime();
  const local = DateTime.fromJSDate(at, { zone });
  const state = stateOf(m, request, now);
  const all = money(m.paid);
  const left = money(m.left);
  const told = Boolean(request?.outcome.told);
  const write = button('write_to_pantopus', 'Write to Pantopus', { about: `Order ${order.order_number}` });
  // Something new needs the switch.
  const tell = told || !on ? [] : [button('tell_shop', 'Just let them know')];
  const out = { state, title: null, line: null, facts: [], reasons: [], ask: null, told_line: told ? `${name} has your note` : null, answer_by: null, actions: [] };
  const giftWords = m.gift.last4 ? `gift card ending ${m.gift.last4}` : 'gift card';
  const choices = (actions) => ({ actions, reasons: actions.some((one) => one.kind !== write.kind) ? REASONS : [] });
  const wayBack = () => {
    // Without a refund of its own (a dispute the bank decided) nobody knows when it went.
    const over = !m.lastBackAt || now - m.lastBackAt > ON_ITS_WAY_MS;
    const parts = [
      m.cardBack > 0 ? `${m.giftBack > 0 ? `${money(m.cardBack)} ${over ? 'went' : 'is going'}` : over ? 'It went' : 'Going'} back to your ${m.card || 'card'}` : null,
      m.giftBack > 0 ? `${m.cardBack > 0 ? `${money(m.giftBack)} is back on your ${giftWords}` : capital(giftWords)}` : null,
    ].filter(Boolean);
    return { over, line: parts[0], facts: [...parts.slice(1), ...(m.cardBack > 0 && !over ? ['A bank can take a few days to show it', "You don't need to do anything."] : [])] };
  };
  switch (state) {
    case 'coming_back': case 'on_gift_card': {
      const { over, ...said } = wayBack();
      return { ...out, ...said, title: state === 'on_gift_card' ? `Your ${all} is back on your gift card` : over ? `Your ${all} was refunded` : `Your ${all} is coming back` };
    }
    case 'part_back': {
      const { over, ...said } = wayBack();
      const part = `${money(m.back)} of your ${all}`;
      return { ...out, ...said, title: m.cardBack > 0 ? `${part} ${over ? 'was refunded' : 'is coming back'}` : `${part} is back on your gift card`, actions: [write] };
    }
    case 'sent_back':
      return { ...out, title: "Your bank didn't take the refund", line: 'Pantopus has to look at it.', facts: [money(m.sentBack.reduce((sum, one) => sum + one.cents, 0))], actions: [write] };
    case 'agreed': {
      const who = m.pending.actor_mode === 'policy' ? name : 'Pantopus';
      return { ...out, title: 'Refund requested', line: `${request?.outcome.state === 'asked' && who === name ? `${name} said yes` : `${who} is refunding it`}. We're waiting for the payment to be confirmed.` };
    }
    case 'asked': {
      const by = inZone(request.due_at, zone);
      return { ...out, title: 'Refund requested', line: `Waiting for ${name} to answer`, answer_by: iso(request.due_at),
        facts: [`${left}, not refunded yet`, `They can answer until ${dayAndTime(by, local)}`], actions: [button('take_back_refund', 'Take it back', { id: order.id })] };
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

/** "Picked up at 7:42 AM · $6.25". Nobody who closes an order is noted, and the sweeper closes one a day after (orders.sweepStale). */
function receiptLine(order, { zone, now }) {
  if (order.status !== 'completed' || !order.completed_at) return null;
  const due = Math.max(...[order.accepted_at, order.pickup_window_end_at].filter(Boolean).map((at) => Date.parse(at)));
  const done = inZone(order.completed_at, zone);
  if (!(done.toMillis() < due + DAY_MS)) return `Not marked as picked up · ${money(order.total_cents)}`;
  const local = DateTime.fromJSDate(now, { zone });
  return `Picked up ${daysFrom(done, local) === 0 ? `at ${fullClock(done)}` : dayAndTime(done, local)} · ${money(order.total_cents)}`;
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

function askView(order, m, request, { firstName, zone, now }) {
  const state = stateOf(m, request, now.getTime());
  const { outcome } = request;
  const out = { state, title: null, words: outcome.words || null, line: null, note_only: false, refund_note: null, actions: [] };
  if (state === 'asked') {
    const all = money(m.left);
    return { ...out, title: `${firstName} asks for ${all} back`, line: `Answer by ${dayAndTime(inZone(request.due_at, zone), DateTime.fromJSDate(now, { zone }))}`,
      refund_note: BEFORE_PICKUP.includes(order.status) ? 'A full refund cancels this order.' : null,
      actions: [button('refund', `Refund ${all}`, { style: 'filled', amount_cents: m.left }), button('decline_refund', "We can't refund this")] };
  }
  if (outcome.state === 'asked' && state === 'agreed') return { ...out, title: `${firstName} asks for ${money(m.left)} back`, line: 'The refund is going through.' };
  if (state === 'said_no') return { ...out, title: 'You said no to a refund', line: outcome.note ? `You wrote: ${outcome.note}` : null };
  if (state === 'no_answer') return { ...out, title: `${firstName} asked for ${money(m.left)} back`, line: "It wasn't answered in time." };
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

/** What the customer sent, checked: { reason, words }. */
function reasonFrom(body) {
  const reason = REASONS.find((one) => one.key === body?.reason);
  const words = reason?.key === 'other' ? String(typeof body.words === 'string' ? body.words : '').trim() : reason?.words;
  if (!reason || typeof body.ask !== 'boolean') throw refuse(400, 'INVALID_REQUEST', 'Choose what was wrong.');
  if (!words) throw refuse(400, 'INVALID_REQUEST', 'Say what was wrong.');
  if (words.length > MOST_LETTERS) throw refuse(400, 'INVALID_REQUEST', `Use up to ${MOST_LETTERS} letters.`);
  return { reason: reason.key, words };
}

/** Writes a request only while it is as it was read. Answers false when somebody else was first. */
async function save(order, request, changes) {
  const at = new Date().toISOString();
  if (!request) {
    const { error } = await supabaseAdmin.from('AgentRequest').insert({
      id: idOf(order.id), user_id: order.customer_user_id, origin: 'nudge', kind: KIND, subject: { type: 'business', id: order.business_user_id },
      created_at: at, updated_at: at, ...changes,
    });
    if (error && error.code !== '23505') throw new Error(`Refund request save failed: ${error.message}`);
    return !error;
  }
  const saved = await read('Refund request', supabaseAdmin.from('AgentRequest').update({ updated_at: at, ...changes })
    .eq('id', request.id).eq('updated_at', request.updated_at).eq('status', request.status).select('id'));
  return saved.length > 0;
}

/**
 * "Ask for a refund" or "Just let them know". Two taps, from one phone or two, make one request. Throws { statusCode, code,
 * message }; the route answers with the order as it stands.
 */
async function ask(order, body) {
  const { reason, words } = reasonFrom(body);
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
      const { note: _note, reminded_at: _reminded, ...kept } = outcome;
      if (await save(order, request, { status: 'waiting', due_at: new Date(answerBy(m, now)).toISOString(), closed_at: null,
        outcome: { ...kept, state: 'asked', asks: (outcome.asks || 0) + 1, reason, words, asked_at: at } })) {
        await tellShop(order, { title: 'A refund was asked for', key: `asked:${(outcome.asks || 0) + 1}` });
        return;
      }
    } else {
      if (outcome.told) {
        if (outcome.told.reason === reason && outcome.told.words === words) return;
        throw ALREADY_ASKED();
      }
      if (!['can_ask', 'support', 'tell_only'].includes(state)) throw CANT_ASK_NOW();
      if (await save(order, request, { status: 'done', closed_at: at, outcome: { ...outcome, state: outcome.state || 'told', told: { reason, words, at } } })) {
        await tellShop(order, { title: 'A customer wrote about an order', key: 'told' });
        return;
      }
    }
  }
  throw refuse(503, 'HELP_UNAVAILABLE', "That didn't send. Try again.");
}

const ANSWERED = () => ALREADY_ANSWERED('This was already answered. The order has been brought up to date.');

/** "Take it back", until the shop has answered. */
async function takeBack(order) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { request, state } = await standing(order);
    if (request?.outcome.state === 'taken_back') return;
    if (state === 'no_answer') throw ALREADY_ANSWERED('The time to answer is over. The order has been brought up to date.');
    if (state !== 'asked') throw ANSWERED();
    const at = new Date().toISOString();
    if (await save(order, request, { status: 'cancelled', closed_at: at, outcome: { ...request.outcome, state: 'taken_back' } })) return;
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
    const at = new Date().toISOString();
    const outcome = { ...request.outcome, state: 'declined', answered_by: actorId, answered_at: at, ...(words ? { note: words } : {}) };
    if (await save(order, request, { status: 'done', closed_at: at, outcome })) {
      await tellCustomer(order, { key: String(outcome.asks) }).catch((err) => logger.warn('order_help.answer_not_told', { orderId: order.id, error: err.message }));
      return;
    }
  }
  throw refuse(503, 'HELP_UNAVAILABLE', "That didn't send. Try again.");
}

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

/** That the shop said no, or the time ran out: the answer itself is on the order. */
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

/** This person's requests that wait for a shop, for Taken care of. */
async function waitingOf(userId, now = Date.now()) {
  const rows = await read('Refund requests', supabaseAdmin.from('AgentRequest').select(FIELDS).eq('user_id', userId).eq('kind', KIND).eq('status', 'waiting')
    .order('due_at', { ascending: true }).limit(20));
  return (await standingOf(rows, now)).filter(({ state }) => state === 'asked');
}

/** For Needs you, for a day: [{ order, name, state, cents, at }] where the shop said no or didn't answer, or the bank sent the money back. */
async function answersFor(userId, now = Date.now()) {
  const since = new Date(now - DAY_MS).toISOString();
  const [rows, on] = await Promise.all([
    read('Refund answers', supabaseAdmin.from('AgentRequest').select(FIELDS).eq('user_id', userId).eq('kind', KIND).eq('status', 'done').gte('closed_at', since).limit(20)),
    isOn(userId),
  ]);
  const answers = (await standingOf(rows.filter((row) => ['declined', 'timed_out'].includes(row.outcome.state)), now))
    .filter(({ state }) => ['said_no', 'no_answer'].includes(state))
    .map(({ order, name, state, m, request }) => ({ order, name, state, cents: m.left, at: request.closed_at }));
  if (!on) return answers;
  const back = await read('Returned refunds', supabaseAdmin.from('Refund').select('amount, metadata, payment:payment_id!inner(payer_id, sold_type, metadata)')
    .eq('payment.payer_id', userId).eq('payment.sold_type', 'catalog_order').not('metadata->>returned', 'is', null).gte('metadata->returned->>at', since)
    .order('created_at', { ascending: false }).limit(20));
  const owed = back.filter(({ metadata, payment }) => payment.metadata?.order_id && (!metadata.returned.again || FAILED.includes(metadata.returned.again.status)));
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
  // Money went back, by whichever way: the customer hears of that already.
  if (m.back > 0) return close({ state: 'refunded' });
  if (state === 'agreed') return null;
  // Nobody but the bank or Pantopus can answer it now, and the order says so.
  if (state === 'support') return close({ state: 'ended' });
  if (state === 'no_answer') {
    if (!(await close({ state: 'timed_out' }))) return null;
    try {
      await tellCustomer(order, { key: String(request.outcome.asks) });
    } catch (err) {
      // Not told: it waits again, and the next run tells.
      await supabaseAdmin.from('AgentRequest').update({ status: 'waiting', closed_at: null, outcome: request.outcome }).eq('id', request.id).eq('status', 'done');
      throw err;
    }
    return true;
  }
  const { outcome } = request;
  const failed = m.failed.filter((one) => Date.parse(one.created_at) > Date.parse(outcome.asked_at)).map((one) => one.id).sort().pop();
  if (failed && outcome.failed_told !== failed) {
    await tellShop(order, { title: "A refund didn't go through", key: `failed:${failed}` });
    return save(order, request, { outcome: { ...outcome, failed_told: failed } });
  }
  const due = Date.parse(request.due_at);
  if (!outcome.reminded_at && now >= due - DAY_MS && Date.parse(outcome.asked_at) < due - DAY_MS - 2 * HOUR_MS) {
    await tellShop(order, { title: 'A refund waits for your answer', key: `reminded:${outcome.asks}` });
    return save(order, request, { outcome: { ...outcome, reminded_at: new Date(now).toISOString() } });
  }
  return null;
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
      // eslint-disable-next-line no-await-in-loop -- a handful at a time
      await follow(one, now);
    } catch (err) {
      failed += 1;
      logger.warn('order_help.follow_failed', { id: one.request.id, error: err.message });
    }
  }
  return { open: rows.length, failed };
}

module.exports = { KIND, REASONS, isOn, mayUse, forBuyer, forShop, ask, takeBack, decline, waitingOf, answersFor, waitingAt, countWords, runOrderHelp };
