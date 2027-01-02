'use strict';

/**
 * Sending something back to a shop because the customer changed their mind. The one list of what it does is
 * docs/product/buying-journey/returns/README.md; the shop's rule is returnRules.js, and what an order was sold under is kept on it.
 *
 * A return is one AgentRequest row for each order (origin `nudge`, kind `order_return`), its id made from the order's, so there is never
 * a second one open. Its person is the customer, its subject the shop.
 *
 *   outcome: { order_id, state: asked|accepted|sent|refunding|refunded|declined|timed_out|expired|taken_back|ended, asks, items: [{ line, quantity }], cents, given,
 *              reason, words, way: mail|in_person, asked_at, answered_by, answered_at, note, sent: { carrier, number, at }, quiet_at, photo,
 *              back: { key, by, at, condition, restock, cents, all, seen, note, restocked_at, tried_at }, wait: { why, short, at }, staff_told, hand: { at, by }, refunded: { cents, at } }
 *
 *  - Money goes back only once the shop says it has the thing back: that stands first, under the order's lock (begin_order_return_refund), then the
 *    refund goes, by one id for good. What it doesn't get to, the round of every five minutes finishes.
 *  - What had gone back of the order when they pressed (`back.seen`) goes with every try of the refund. Anything given back beside it since stops
 *    the refund for a person. Staff hear of one that hasn't gone out after three days, and can end it as settled by hand (services/moneyCases.js).
 *  - After the shop was paid out, only from money its wallet has (businessMoney/afterPayout.js). Until then the return waits.
 *  - What came back stands on the order (`returns`, finish_order_return), so the same thing is never refunded twice, here or as left out.
 *  - Notices name no person, item or amount. Where to send it is read anew from the shop's own place, for the customer alone, while the return is on its way.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { idFrom } = require('../week/store');
const shared = require('../businessMoney/shared');
const views = require('./orderViews');
const rules = require('./returnRules');
const proof = require('./deliveryProof');

const steps = () => require('./deliverySteps');
const carriers = () => require('./shippingSteps').CARRIERS;

const KIND = 'order_return';
const DAY_MS = 24 * 60 * 60 * 1000;
const TO_ANSWER_MS = 3 * DAY_MS;
const TO_SEND_DAYS = 14;
const QUIET_MS = 10 * DAY_MS;
// A parcel nobody says anything about: after this nobody waits for it any more.
const OVER_MS = 90 * DAY_MS;
const MOST_ASKS = 3;
const MOST_LETTERS = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIELDS = 'id, user_id, kind, status, subject, due_at, outcome, created_at, updated_at, closed_at';
const ON_ITS_WAY = ['accepted', 'sent'];
const REASONS = [
  { key: 'changed_mind', label: 'I changed my mind', words: 'I changed my mind.' },
  { key: 'not_right', label: 'It doesn’t suit me', words: 'It doesn’t suit me.' },
  { key: 'other', label: 'Another reason', words: null },
];
const CONDITIONS = [
  { key: 'as_sent', label: 'As it was sent' }, { key: 'used', label: 'Used or damaged' }, { key: 'other', label: 'Something else came' },
];

const money = (cents) => shared.money(cents);
const fail = (status, code, message, extra = {}) => Object.assign(new Error(message), { statusCode: status, code, ...extra });
const invalid = (field, message) => fail(400, 'VALIDATION', message, { field });
const unavailable = () => fail(503, 'RETURN_UNAVAILABLE', "That didn't send. Try again.");
const MOVED_ON = () => fail(409, 'RETURN_MOVED_ON', 'This return has changed. It has been brought up to date.');
const button = (kind, label, extra = {}) => ({ kind, label, style: 'plain', ...extra });
const day = (at, zone) => DateTime.fromJSDate(new Date(at), { zone }).toFormat('ccc, LLL d');
const idOf = (orderId) => idFrom(KIND, orderId);
/** This one asking: asked again it is another one, with a refund of its own. */
const askIdOf = (request) => `${request.id}:${request.outcome.asks || 1}`;
const refundIdOf = (request) => idFrom('order_return_refund', askIdOf(request));
const textOf = (value, most = MOST_LETTERS) => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length > most) throw fail(400, 'VALIDATION', `Use up to ${most} letters.`);
  return text || null;
};

const read = async (query) => { const { data, error } = await query; if (error) throw new Error(`Returns read failed: ${error.message}`); return data || []; };

/** The returns of these orders, by order id. */
async function requestsOf(orders) {
  const ids = orders.filter((order) => order.customer_user_id).map((order) => idOf(order.id));
  const rows = ids.length ? await shared.readByIds(ids, (some) => supabaseAdmin.from('AgentRequest').select(FIELDS).in('id', some).eq('kind', KIND)) : [];
  return new Map(rows.map((row) => [row.outcome.order_id, row]));
}
const requestOf = async (order) => (await requestsOf([order])).get(order.id) || null;

// ─── What is true ──────────────────────────────────────────────────────────

/** What came back on earlier returns: line id → how many. */
const returnedOf = (order) => {
  const out = new Map();
  for (const one of (order.returns || []).flatMap((entry) => entry.items || [])) out.set(one.line, (out.get(one.line) || 0) + one.quantity);
  return out;
};
const leftOutOf = (order) => {
  const out = new Map();
  for (const one of (order.delivery?.left_out || []).flatMap((entry) => entry.items)) out.set(one.line, (out.get(one.line) || 0) + one.quantity);
  return out;
};

/** The lines of an order that can go back, each with how many: [{ line, name, quantity, item }]. */
function linesLeft(order, items) {
  const [back, out] = [returnedOf(order), leftOutOf(order)];
  return items.filter((item) => item.returnable === true).map((item) => ({ line: item.id, name: item.name_snapshot, item, quantity: item.quantity - (back.get(item.id) || 0) - (out.get(item.id) || 0) }))
    .filter((one) => one.quantity > 0);
}

/** Until when something of this order can be sent back, in ms: the end of that day where the shop is. Null where it was sold without such a rule. */
function untilOf(order, zone) {
  const days = order.return_terms?.days;
  if (!(days > 0) || order.status !== 'completed' || !order.completed_at) return null;
  return DateTime.fromJSDate(new Date(order.completed_at), { zone }).plus({ days }).endOf('day').toMillis();
}

/** What goes back for these: { cents, rows: [{ line, quantity, name, goods, tax, cents }] }. The item's part after the discount, and its tax. Never shipping, delivery or the tip. */
function worthOf(order, items, chosen) {
  const { items: priced } = steps().priceOf(order, items, chosen.map(({ line, quantity }) => ({ id: line, quantity })), { parts: true });
  const rows = priced.map((one) => ({ ...one, name: items.find((item) => item.id === one.line)?.name_snapshot || 'Item' }));
  return { cents: rows.reduce((sum, one) => sum + one.cents, 0), rows };
}

/**
 * What can be refunded of `cents` now: { cents, all }. A card can't be given back less than fifty cents, and what is left without the tip is the most a part can
 * be. Zero where nothing is left.
 */
function payable(order, left, cents) {
  if (!(cents > 0) || left.all <= 0) return { cents: 0, all: false };
  const least = require('../businessMoney/refunds').MIN_REFUND_CENTS;
  const onCard = require('./orderTender').holdsTaxBesideGift(order, left.payment) ? 0 : cents - left.gift;
  const wanted = onCard > 0 && onCard < least ? cents + least - onCard : cents;
  if (wanted >= left.all) return { cents: left.all, all: true };
  return { cents: Math.min(wanted, Math.max(left.parts, 0)), all: false };
}

/** Whether a bank is looking at the payment, or did: only Pantopus refunds it then. */
const withBank = (left) => Boolean(left.payment?.dispute_id);

/** How the order's return stands, by its time too. */
function stateOf(request, now) {
  const { state } = request.outcome;
  if (!(Date.parse(request.due_at) > now)) {
    if (state === 'asked') return 'timed_out';
    if (state === 'accepted') return 'expired';
    if (state === 'sent' && request.outcome.quiet_at) return 'timed_out';
  }
  return state;
}

// ─── The customer's words ──────────────────────────────────────────────────

const STEPS = ['Asked', 'Accepted', 'Sent back', 'Refunded'];
const DONE = { asked: 1, accepted: 2, sent: 3, refunding: 3, refunded: 4 };
const progress = (state, way) => STEPS.map((label, i) => ({ label: i === 2 && way === 'in_person' ? 'Brought back' : label, done: i < (DONE[state] || 0) }));
const write = (order) => button('write_to_pantopus', 'Write to Pantopus', { about: `Return of order ${order.order_number}` });

/** The shop's place for returns, as it is now: { name, line1, line2, text }, or null where it has none any more. */
async function placeOf(order, name) {
  const profiles = await read(supabaseAdmin.from('BusinessProfile').select('commerce_settings').eq('business_user_id', order.business_user_id).limit(1));
  const id = rules.resolve(profiles[0]?.commerce_settings).location_id;
  if (!id) return null;
  const [place] = await read(supabaseAdmin.from('BusinessLocation').select('address, address2, city, state, zipcode').eq('business_user_id', order.business_user_id).eq('id', id).eq('is_active', true).limit(1));
  if (!place?.address || !place.city) return null;
  const line1 = [place.address, place.address2].filter(Boolean).join(', ');
  const line2 = [place.city, [place.state, place.zipcode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return { name: `${name}, Returns`, line1, line2, text: `${name}, Returns\n${line1}\n${line2}` };
}

const sentView = (sent) => (sent ? { carrier: sent.carrier || null, carrier_name: carriers()[sent.carrier]?.name || null, number: sent.number || null,
  tracking_url: require('./shippingSteps').trackingUrl(sent), at: views.iso(sent.at) } : null);

/** The rule an order was sold under, before or beside a return: what both apps show under the items. */
function ruleOf(order, items) {
  const rule = rules.words(order.return_terms, { sent: steps().isSent(order) });
  if (!rule || rule.days === 0) return rule;
  const cant = items.filter((item) => item.returnable === false).map((item) => item.name_snapshot);
  return rules.withoutThese(rule, items.length, cant);
}

/** What can be chosen now, where a return can be asked for: null where it can't. */
function askable(order, { items, request, left, until, now, refundAsked }) {
  const outcome = request?.outcome;
  if (!until || until <= now || order.payment_mode !== 'prepaid') return null;
  if (request?.status === 'waiting' || (outcome && !['taken_back', 'refunded'].includes(outcome.state) && !(outcome.state === 'ended' && outcome.hand)) || (outcome?.asks || 0) >= MOST_ASKS) return null;
  if (refundAsked || withBank(left) || left.all <= 0) return null;
  const lines = linesLeft(order, items);
  // Something that cost nothing has no money to bring back.
  return lines.some((one) => worthOf(order, items, [one]).cents > 0) ? lines : null;
}

async function buyerView(order, { request, items, left, card, now, refundAsked, mine }) {
  const name = card?.name || 'The shop';
  const zone = card?.timezone || 'America/Los_Angeles';
  const rule = ruleOf(order, items);
  const until = untilOf(order, zone);
  const out = { state: 'rule', rule, title: null, line: null, facts: [], progress: [], items: [], choose: null, send_to: null, sent: null, refund: null, has_photo: false, actions: [] };
  const terms = order.return_terms;
  const ask = mine ? askable(order, { items, request, left, until, now, refundAsked }) : null;
  // After one that was refunded, it is about something else.
  const open = (again = false) => {
    const ways = [...(terms.by_mail ? [{ key: 'mail', label: 'I mail it', line: terms.postage === 'shop' ? 'The shop pays the postage and writes you how' : 'You buy the postage' }] : []),
      ...(terms.in_person ? [{ key: 'in_person', label: 'I bring it to the shop', line: card?.location_address || null }] : [])];
    const notBack = [order.fulfillment_fee_cents > 0 ? `${steps().isBrought(order) ? 'Delivery' : 'Shipping'} of ${money(order.fulfillment_fee_cents)}` : null, order.tip_cents > 0 ? 'the tip' : null].filter(Boolean).join(' and ');
    return { choose: { until: views.iso(until), until_text: `Until ${day(until, zone)}`, reasons: REASONS.map(({ key, label }) => ({ key, label })), ways, not_refunded: notBack ? `${notBack.charAt(0).toUpperCase()}${notBack.slice(1)} isn’t refunded.` : null,
      items: ask.map(({ line, name: what, quantity }) => ({ id: line, name: what, quantity,
        // For every count, so that the screen adds nothing up itself.
        back: Array.from({ length: Math.min(quantity, 50) }, (_, i) => worthOf(order, items, [{ line, quantity: i + 1 }]).rows[0]).map((one) => ({ goods_cents: one.goods, tax_cents: one.tax, cents: one.cents })) })) },
    actions: [button('start_return', again ? 'Send something else back' : 'Send something back', { line: `${again ? '' : 'You changed your mind. '}Until ${day(until, zone)}.` })], button_text: `Ask ${name}` };
  };
  if (!request || (request.status !== 'waiting' && request.outcome.state === 'taken_back')) {
    if (ask) return { ...out, state: 'can_ask', ...open() };
    // The time is over, or nothing of it can go back: the rule stays readable, and no button leads nowhere.
    if (rule && rule.days > 0 && !mine) return { ...out, line: order.customer_user_id ? null : 'Save this order to your account to send something back.' };
    if (rule && rule.days > 0 && until && until <= now) return { ...out, line: `That was possible until ${day(until, zone)}.` };
    if (rule && rule.days > 0 && order.payment_mode !== 'prepaid') return { ...out, line: `You paid at the counter, so bring it to ${name}. They give the money back there.` };
    return rule ? out : null;
  }
  const { outcome } = request;
  const state = stateOf(request, now);
  const what = (outcome.items || []).map((one) => ({ name: items.find((item) => item.id === one.line)?.name_snapshot || 'Item', quantity: one.quantity }));
  const base = { ...out, state, title: 'Your return', items: what, progress: progress(state, outcome.way), sent: sentView(outcome.sent), has_photo: Boolean(outcome.photo), way: outcome.way };
  const keep = button('keep_it', 'I’m keeping it');
  const gets = `You get back ${money(outcome.cents)} once ${name} has it and has looked at it.`;
  const late = (since) => (now - Date.parse(since) > TO_ANSWER_MS ? [write(order)] : []);
  switch (state) {
    case 'asked':
      return { ...base, title: `Waiting for ${name}`, line: `They can answer until ${day(request.due_at, zone)}.`, facts: [gets], actions: [keep] };
    case 'accepted': case 'sent': {
      const mail = outcome.way === 'mail';
      const place = await placeOf(order, name);
      const quiet = state === 'sent' && Boolean(outcome.quiet_at);
      return { ...base, title: state === 'sent' ? 'You sent it back' : `${name} said yes`,
        line: state === 'sent' ? (quiet ? `${name} hasn’t said that it came. Pantopus can look at it.` : null) : `${mail ? 'Send' : 'Bring'} it by ${day(request.due_at, zone)}.`,
        send_to: place || { name: null, line1: null, line2: null, text: null, words: `Ask ${name} where it goes before you ${mail ? 'send' : 'bring'} it.` },
        facts: [...(mail && state === 'accepted' ? [`Put a note with order ${order.order_number} in the box.`] : []), ...(mail && terms?.postage === 'shop' ? [`${name} pays the postage. They write you how.`] : []), gets],
        ...(mail ? { carriers: Object.entries(carriers()).map(([key, one]) => ({ key, name: key === 'other' ? 'Another carrier' : one.name })) } : {}),
        actions: [...(mail && state === 'accepted' ? [button('sent', 'I sent it', { style: 'filled' })] : []), ...(mail && state === 'sent' ? [button('sent', outcome.sent?.number ? 'Change the number' : 'Add a tracking number')] : []),
          keep, ...(quiet ? [write(order)] : [])] };
    }
    case 'refunding':
      return { ...base, title: `${name} has it back`, line: outcome.hand ? 'Pantopus settled this return. It ends in a few minutes.' : outcome.wait?.why === 'pantopus' ? 'Pantopus has to look at your refund.' : outcome.wait ? 'Your refund hasn’t gone out yet.' : 'Your refund is on its way out.',
        ...refundKeys(outcome), actions: outcome.hand || outcome.wait?.why === 'pantopus' ? [write(order)] : late(outcome.back.at) };
    case 'refunded': {
      const again = ask ? open(true) : {};
      const bank = left.card + (left.payment?.refunded_amount || 0) > 0;
      return { ...base, ...again, title: outcome.hand ? `${money(outcome.refunded.cents)} was given back` : `${name} refunded ${money(outcome.refunded.cents)}`,
        line: [outcome.hand ? 'Pantopus settled this return.' : null, outcome.refunded.cents < outcome.cents ? `Of ${money(outcome.cents)}.` : null, bank ? 'Your bank can take a few days to show it.' : null].filter(Boolean).join(' ') || null,
        ...refundKeys(outcome, outcome.refunded.cents),
        actions: [...(outcome.refunded.cents < outcome.cents ? [button('write_to_pantopus', 'I don’t agree', { about: `Return of order ${order.order_number}`, line: 'Somebody at Pantopus reads both sides.' })] : []), ...(again.actions || [])] };
    }
    case 'declined':
      return { ...base, progress: [], title: `${name} said no`, line: null, refund: { words: outcome.note || null }, actions: [button('write_to_pantopus', 'I don’t agree', { about: `Return of order ${order.order_number}`, line: 'Somebody at Pantopus reads both sides.' })] };
    case 'timed_out':
      return { ...base, progress: [], title: outcome.sent ? `${name} didn’t say that it came` : `${name} didn’t answer in time`, line: 'Nothing was refunded. Pantopus can look at it.', actions: [write(order)] };
    case 'expired':
      return { ...base, progress: [], title: 'This return is over', line: `${name} didn’t say that it came back in time, so nothing was refunded.`, actions: [write(order)] };
    default:
      // Settled by staff with nothing given back on this order: what they agreed isn't known here, so it isn't said.
      if (outcome.hand) {
        const again = ask ? open(true) : {};
        return { ...base, ...again, progress: [], title: 'This return is over', line: 'Pantopus settled this return. Write to us if something is missing.', actions: [write(order), ...(again.actions || [])] };
      }
      return { ...base, progress: [], title: 'This return is over', line: 'This order’s money went back another way.' };
  }
}

const refundKeys = (outcome, cents = outcome.back.cents) => ({ refund: { cents, text: money(cents), of_text: cents < outcome.cents ? money(outcome.cents) : null, words: outcome.back.note || null } });

/** `returns` for the customer's own page of one order. Nothing where nothing is to be said, or it can't be read: the order is shown all the same. */
async function forBuyer(order, { viewerId = null, now = Date.now() } = {}) {
  try {
    if (!order.return_terms && !order.returns) return null;
    const mine = Boolean(viewerId) && order.customer_user_id === viewerId;
    const [items, request, cards] = await Promise.all([views.itemsOf([order.id]).then((found) => found.get(order.id) || []), mine ? requestOf(order) : null, views.businessCards([order])]);
    const left = mine && order.status === 'completed' ? await steps().moneyLeft(order) : { all: 0, parts: 0, gift: 0, card: 0, payment: null };
    const refundAsked = mine && order.status === 'completed' ? await refundOpen(order) : false;
    return await buyerView(order, { request, items, left, card: cards.get(order.id), now, refundAsked, mine });
  } catch (err) {
    logger.warn('order_returns.unread', { orderId: order.id, error: err.message });
    return null;
  }
}

/** Whether a refund asked for under "Something was wrong" waits, or its money is on its way. */
async function refundOpen(order) {
  const rows = await read(supabaseAdmin.from('AgentRequest').select('id').eq('id', idFrom('refund_ask', order.id)).eq('status', 'waiting'));
  return rows.length > 0;
}

// ─── The shop's words ──────────────────────────────────────────────────────

/** `order_return`, as somebody who may refund reads it. `finance`: whether they may see what is missing in the wallet. */
function shopView(order, { request, items, left, first, zone, stock, finance, now, refundAsked }) {
  const { outcome } = request;
  const state = stateOf(request, now);
  const worth = worthOf({ ...order, returns: (order.returns || []).filter((one) => one.refund !== refundIdOf(request)) }, items, outcome.items);
  const row = ({ name, quantity, goods }) => ({ name, quantity, goods_cents: goods, goods_text: money(goods) });
  const goods = worth.rows.reduce((sum, one) => sum + one.goods, 0);
  const byMail = outcome.way === 'mail';
  const out = { id: askIdOf(request), state, title: null, line: null, items: worth.rows.map(row), words: outcome.words, facts: [], tax_cents: worth.cents - goods, tax_text: worth.cents > goods ? money(worth.cents - goods) : null,
    refund_cents: outcome.cents, refund_text: money(outcome.cents), sent: sentView(outcome.sent), has_photo: Boolean(outcome.photo), conditions: [], can_restock: false, restock_text: null, actions: [] };
  const back = () => {
    const most = payable(order, left, outcome.cents);
    const count = stock.reduce((sum, one) => sum + one.quantity, 0);
    return { conditions: CONDITIONS, can_restock: count > 0, restock_text: count > 0 ? `Yes, ${count} more in stock` : null, max_refund_cents: most.cents, max_refund_text: money(most.cents),
      refund_note: `${left.card > 0 ? `To the card ${first} paid with.` : `To the gift card ${first} paid with.`}${goods > 0 && left.card > 0 ? ' Pantopus gives back its fee on what you refund.' : ''}` };
  };
  const cameBack = refundAsked ? [] : [button('came_back', 'I have it back', { style: 'filled' })];
  const since = left.given - (outcome.given ?? left.given);
  const answerFirst = [...(since > 0 ? [`${money(since)} was refunded on this order since they asked.`] : []), ...(refundAsked ? ['Answer the refund they asked for first.'] : [])];
  switch (state) {
    case 'asked':
      return { ...out, title: `${first} wants to send something back`, line: `Answer by ${day(request.due_at, zone)}.`, facts: [`Inside your ${order.return_terms?.days} days. ${byMail ? `Comes by mail; ${order.return_terms?.postage === 'shop' ? 'you pay' : `${first} pays`} the postage.` : `${first} brings it to you.`}`,
        ...answerFirst, 'You refund only once you have it back and have looked at it.', `If you don’t answer, ${first} can ask Pantopus to look at it.`],
      actions: [button('accept_return', byMail ? 'Yes, send it back' : 'Yes, bring it back', { style: 'filled' }), button('decline_return', 'Say no')] };
    case 'accepted':
      return { ...out, ...back(), title: 'You said yes', line: `${first} ${byMail ? 'mails' : 'brings'} it back by ${day(request.due_at, zone)}.`,
        facts: [...(byMail && order.return_terms?.postage === 'shop' ? [`You pay the postage: send ${first} a label by message.`] : []), ...answerFirst], actions: cameBack };
    case 'sent':
      return { ...out, ...back(), title: outcome.quiet_at ? 'Did it come back?' : `${first} sent it back`, line: `On ${day(outcome.sent.at, zone)}.`, facts: answerFirst, actions: cameBack };
    case 'refunding': {
      const { wait } = outcome;
      const why = !wait ? null : wait.why === 'balance' ? (finance && wait.short > 0 ? `${money(wait.short)} is missing in the wallet. The refund goes out by itself once it is there.` : 'The refund waits for the owner.')
        : wait.why === 'pantopus' ? 'Pantopus has to look at this refund.' : 'The refund hasn’t gone through yet. Pantopus tries again by itself.';
      return { ...out, title: wait ? `${money(outcome.back.cents)} isn’t refunded yet` : `Refunding ${money(outcome.back.cents)}`, line: why || 'It is on its way.', refund_words: outcome.back.note || null, refund_cents: outcome.back.cents, refund_text: money(outcome.back.cents) };
    }
    case 'refunded':
      return { ...out, title: `Returned. ${money(outcome.refunded.cents)} refunded`, line: outcome.refunded.cents < outcome.cents ? `Of ${money(outcome.cents)}.` : null, refund_words: outcome.back.note || null };
    case 'declined':
      return { ...out, title: 'You said no to a return', line: null, refund_words: outcome.note || null };
    case 'timed_out':
      return { ...out, title: outcome.sent ? 'Nobody said that this return came' : 'This return wasn’t answered in time', line: 'Pantopus looks at it if the customer asks.' };
    case 'expired':
      return { ...out, title: 'This return is over', line: 'It wasn’t marked as back in time, so nothing is refunded.' };
    default:
      // Kept after all, or its money went back another way.
      return null;
  }
}

/** What of a return can go on sale again: its lines whose item is still counted here: [{ item, quantity }]. */
async function stockOf(requests, itemsFor) {
  const lines = requests.flatMap((request) => request.outcome.items.map((one) => ({ order: request.outcome.order_id, ...one, item: (itemsFor.get(request.outcome.order_id) || []).find((row) => row.id === one.line) })))
    .filter((one) => one.item?.catalog_item_id && one.item.stock_decremented);
  const ids = [...new Set(lines.map((one) => one.item.catalog_item_id))];
  const rows = ids.length ? await shared.readByIds(ids, (some) => supabaseAdmin.from('BusinessCatalogItem').select('id, track_inventory, stock_quantity, external_provider, details').in('id', some)) : [];
  const counted = new Set(rows.filter((row) => row.track_inventory && row.stock_quantity !== null && !row.external_provider && !require('./batch').batchOf(row)).map((row) => row.id));
  const out = new Map();
  for (const one of lines.filter((line) => counted.has(line.item.catalog_item_id))) out.set(one.order, [...(out.get(one.order) || []), { item: one.item.catalog_item_id, quantity: one.quantity }]);
  return out;
}

/** What these orders get on the shop's view: order id → `order_return`, for somebody who may refund. Never throws. */
async function forShop(orders, customers, { finance = false, now = Date.now() } = {}) {
  const out = new Map();
  try {
    const requests = await requestsOf(orders.filter((order) => order.return_terms?.days > 0 && order.status === 'completed'));
    const asked = orders.filter((order) => requests.has(order.id));
    if (!asked.length) return out;
    const [itemsFor, cards] = await Promise.all([views.itemsOf(asked.map((order) => order.id)), views.businessCards(asked)]);
    const stock = await stockOf([...requests.values()], itemsFor);
    for (const order of asked) {
      const request = requests.get(order.id);
      const [left, refundAsked] = request.status === 'waiting' ? await Promise.all([steps().moneyLeft(order), refundOpen(order)]) : [{ all: 0, parts: 0, gift: 0, card: 0, payment: null }, false]; // eslint-disable-line no-await-in-loop -- few are open
      const view = shopView(order, { request, items: itemsFor.get(order.id) || [], left, first: customers.get(order.id)?.first_name || 'A customer', zone: cards.get(order.id)?.timezone || 'America/Los_Angeles',
        stock: stock.get(order.id) || [], finance, now, refundAsked });
      if (view) out.set(order.id, view);
    }
  } catch (err) {
    logger.warn('order_returns.shop_unread', { error: err.message });
  }
  return out;
}

// ─── Asking, answering, sending ────────────────────────────────────────────

/** Writes a return only while it is as it was read. False when somebody else was first. */
async function save(order, request, changes) {
  const at = new Date().toISOString();
  if (!request) {
    const { error } = await supabaseAdmin.from('AgentRequest').insert({ id: idOf(order.id), user_id: order.customer_user_id, origin: 'nudge', kind: KIND,
      subject: { type: 'business', id: order.business_user_id }, created_at: at, updated_at: at, ...changes });
    if (error && error.code !== '23505') throw unavailable();
    return !error;
  }
  const { data, error } = await supabaseAdmin.from('AgentRequest').update({ updated_at: at, ...changes }).eq('id', request.id).eq('updated_at', request.updated_at).eq('status', request.status).select('id');
  if (error) throw unavailable();
  return data.length > 0;
}

/** One change of a return that is open, tried again when somebody else was faster. `next(request, state)` answers the changes, or null for one that is there already. */
async function change(order, next) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const request = await requestOf(order); // eslint-disable-line no-await-in-loop -- again only after somebody else
    if (!request) throw MOVED_ON();
    const changes = await next(request, request.status === 'waiting' ? stateOf(request, Date.now()) : request.outcome.state); // eslint-disable-line no-await-in-loop
    if (!changes) return null;
    if (await save(order, request, changes)) { await changed(order); return changes; } // eslint-disable-line no-await-in-loop
  }
  throw unavailable();
}

const changed = (order) => require('./orderEvents').helpChanged(order).catch((err) => logger.warn('order_returns.screens_not_told', { orderId: order.id, error: err.message }));

/** `body`: { items: [{ id, quantity }], reason, words?, way }. The same asking again is the one that is there. */
async function ask(asked, body) {
  let order = asked;
  const chosen = Array.isArray(body?.items) ? body.items.slice(0, 50).map((one) => ({ line: String(one?.id || ''), quantity: Number(one?.quantity) })) : [];
  if (!chosen.length || new Set(chosen.map((one) => one.line)).size !== chosen.length) throw invalid('items', 'Choose what goes back.');
  const reason = REASONS.find((one) => one.key === body.reason);
  if (!reason) throw invalid('reason', 'Say why.');
  const own = textOf(body.words);
  if (!reason.words && !own) throw invalid('words', 'Say why, in a few words.');
  const words = reason.words ? [reason.words, own].filter(Boolean).join(' ') : own;
  if (!(body.way === 'mail' ? order.return_terms?.by_mail : body.way === 'in_person' && order.return_terms?.in_person)) throw invalid('way', 'Choose how it comes back.');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    /* eslint-disable no-await-in-loop -- again only after somebody else */
    const now = Date.now();
    // The return first, then the order anew: what came back with an earlier one stands on it. One that ends after this was read makes `save` try again.
    let request = await requestOf(order);
    if (request?.status === 'done' && toRestock(request)) {
      // This asking takes the place of the last one, so what that one still owes the stock goes first.
      await restock(order, request);
      request = await requestOf(order);
    }
    const uncounted = request?.status === 'done' && toRestock(request);
    order = await require('./orders').readOrder(asked.id);
    if (!order || order.customer_user_id !== asked.customer_user_id) throw MOVED_ON();
    const [items, left, cards, refundAsked] = await Promise.all([views.itemsOf([order.id]).then((found) => found.get(order.id) || []), steps().moneyLeft(order), views.businessCards([order]), refundOpen(order)]);
    const same = request?.status === 'waiting' && request.outcome.state === 'asked' && request.outcome.words === words && request.outcome.way === body.way
      && request.outcome.items.length === chosen.length && chosen.every((one) => request.outcome.items.some((row) => row.line === one.line && row.quantity === one.quantity));
    if (same) return;
    if (refundAsked) throw fail(409, 'ASKED_FIRST', 'You asked for a refund of this order. That is answered first.');
    const lines = askable(order, { items, request, left, until: untilOf(order, cards.get(order.id)?.timezone || 'America/Los_Angeles'), now, refundAsked });
    if (!lines) throw fail(409, 'CANT_RETURN', 'This can’t be sent back any more. The order has been brought up to date.');
    for (const one of chosen) {
      const line = lines.find((row) => row.line === one.line);
      if (!line || !Number.isSafeInteger(one.quantity) || one.quantity < 1 || one.quantity > line.quantity) throw invalid('items', 'Choose from what can be sent back.');
    }
    const { cents } = payable(order, left, worthOf(order, items, chosen).cents);
    if (!(cents > 0)) throw fail(409, 'NOTHING_TO_RETURN', 'Nothing was paid for that, so nothing would come back.');
    const asks = (request?.outcome.asks || 0) + 1;
    const at = new Date(now).toISOString();
    if (await save(order, request, { status: 'waiting', due_at: new Date(now + TO_ANSWER_MS).toISOString(), closed_at: null,
      outcome: { order_id: order.id, state: 'asked', asks, items: chosen, cents, given: left.given, reason: reason.key, words, way: body.way, asked_at: at } })) {
      await changed(order);
      if (uncounted) await tellUncounted(order, request);
      await tellShop(order, { title: 'A return was asked for', key: `asked:${asks}` });
      return;
    }
    /* eslint-enable no-await-in-loop */
  }
  throw unavailable();
}

/** The shop's yes or no to exactly this asking (`id`). A no needs a reason. */
async function answer(order, { id, yes, note = null, actorId }) {
  const words = textOf(note);
  if (typeof yes !== 'boolean') throw invalid('yes', 'Choose yes or no.');
  if (!yes && !words) throw invalid('note', 'Say why not. The customer reads it.');
  const zone = (await views.businessCards([order])).get(order.id)?.timezone || 'America/Los_Angeles';
  const made = await change(order, (request, state) => {
    const { outcome } = request;
    if (askIdOf(request) !== id) throw MOVED_ON();
    // The same answer again, after it was lost.
    if (outcome.answered_by === actorId && (yes ? ON_ITS_WAY.includes(state) : state === 'declined' && outcome.note === words)) return null;
    if (state !== 'asked') throw MOVED_ON();
    const at = new Date().toISOString();
    const answered = { ...outcome, state: yes ? 'accepted' : 'declined', answered_by: actorId, answered_at: at };
    return yes ? { outcome: answered, due_at: DateTime.now().setZone(zone).plus({ days: TO_SEND_DAYS }).endOf('day').toUTC().toISO() }
      : { status: 'done', closed_at: at, outcome: { ...answered, note: words } };
  });
  if (made) await tellCustomer(order, { key: `answer:${made.outcome.asks}` });
}

/** "I sent it", with the carrier and number where the customer has them; or the number put right. `body`: { carrier?, number? }. */
async function sent(order, body) {
  const number = body?.number ? require('./shippingSteps').numberFrom(body.number) : null;
  const carrier = body?.carrier || null;
  if (carrier && !Object.hasOwn(carriers(), carrier)) throw invalid('carrier', 'Choose who carries it.');
  if (number && !carrier) throw invalid('carrier', 'Choose who carries it.');
  const made = await change(order, (request, state) => {
    const { outcome } = request;
    if (!ON_ITS_WAY.includes(state) || outcome.way !== 'mail') throw MOVED_ON();
    if (state === 'sent' && outcome.sent.carrier === carrier && outcome.sent.number === number) return null;
    const at = outcome.sent?.at || new Date().toISOString();
    return { outcome: { ...outcome, state: 'sent', sent: { carrier, number, at } }, ...(state === 'sent' ? {} : { due_at: new Date(Date.parse(at) + QUIET_MS).toISOString() }) };
  });
  if (made && made.due_at) await tellShop(order, { title: 'A return is on its way', key: `sent:${made.outcome.asks}` });
}

/** "I'm keeping it", until the shop has it back. */
async function keepIt(order) {
  await change(order, (request, state) => {
    if (state === 'taken_back') return null;
    if (!['asked', ...ON_ITS_WAY].includes(state)) throw MOVED_ON();
    return { status: 'cancelled', closed_at: new Date().toISOString(), outcome: { ...request.outcome, state: 'taken_back' } };
  });
}

// ─── It came back ──────────────────────────────────────────────────────────

/** A photo of what came back, for the customer to see: without any data of its own, in the private bucket. Another one takes its place. */
async function addPhoto(order, { id, buffer }) {
  const clean = await proof.cleaned(buffer);
  const request = await requestOf(order);
  if (!request || askIdOf(request) !== id || request.status !== 'waiting' || !ON_ITS_WAY.includes(request.outcome.state)) throw MOVED_ON();
  const path = await proof.store(order.id, 'returned', clean, 'note_return_photo');
  if (!path) throw MOVED_ON();
  try {
    await change(order, (now) => {
      if (askIdOf(now) !== id || !ON_ITS_WAY.includes(now.outcome.state)) throw MOVED_ON();
      return { outcome: { ...now.outcome, photo: path } };
    });
  } catch (err) {
    // Kept or not isn't known after anything but a plain no: then it stays written down as due, or is the return's own.
    if (err.code === 'RETURN_MOVED_ON') await proof.drop(order.id, path);
    throw err;
  }
  const replaced = request.outcome.photo;
  // One that can't go now goes with the hourly worker.
  if (replaced) await proof.drop(order.id, replaced);
}

/** The photo, by a link that ends: for its customer and for the shop's own. */
async function photo(order) {
  const request = await requestOf(order);
  if (!request?.outcome.photo) throw fail(404, 'NOT_FOUND', 'There is no photo.');
  return { photo_url: await proof.linkOf(request.outcome.photo) };
}

/**
 * The shop has it back and refunds: all of it, or a part with a reason. `body`: { id, client_request_id, condition, restock, amount_cents (null for all), note }.
 * It stands on the return first; then the stock and the money follow, here or with the round.
 */
async function cameBack(order, body, { actorId }) {
  const key = String(body?.client_request_id || '').toLowerCase();
  if (!UUID.test(key)) throw invalid('client_request_id', 'This refund could not be started. Reload and try again.');
  if (!CONDITIONS.some((one) => one.key === body.condition)) throw invalid('condition', 'Say how it is.');
  const note = textOf(body.note);
  const [request, left] = await Promise.all([requestOf(order), steps().moneyLeft(order)]);
  if (!request || askIdOf(request) !== body.id) throw MOVED_ON();
  if (request.outcome.back?.key !== key) {
    if (request.status !== 'waiting' || !ON_ITS_WAY.includes(request.outcome.state)) throw MOVED_ON();
    if (withBank(left)) throw fail(409, 'WITH_BANK', 'Their bank is looking at this payment, so Pantopus settles it.');
    const most = payable(order, left, request.outcome.cents);
    if (!(most.cents > 0)) throw fail(409, 'NOTHING_LEFT', 'There is nothing left to refund on this order.');
    const part = body.amount_cents === null || body.amount_cents === undefined ? null : Number(body.amount_cents);
    if (part !== null && (!Number.isSafeInteger(part) || part < 1 || part > most.cents)) throw invalid('amount_cents', `You can refund up to ${money(most.cents)}.`);
    const pays = part === null || part === most.cents ? most : payable(order, left, part);
    // Less than a card takes back: said, never rounded up in silence.
    if (part !== null && pays.cents !== part) throw invalid('amount_cents', `A card can’t be refunded less than ${money(pays.cents)}.`);
    if (pays.cents < most.cents && !note) throw invalid('note', 'Say why it isn’t all of it. The customer reads it.');
    const { data, error } = await supabaseAdmin.rpc('begin_order_return_refund', { p_order_id: order.id, p_request_id: request.id, p_seen: request.updated_at,
      p_back: { key, by: actorId, at: new Date().toISOString(), condition: body.condition, restock: body.restock === true, cents: pays.cents, all: pays.all, seen: left.given, ...(note ? { note } : {}) } });
    if (error || !data) throw unavailable();
    if (data.error === 'ASKED_FIRST') throw fail(409, 'ASKED_FIRST', 'They asked for a refund under “Something was wrong”. Answer that first.');
    if (!data.ok) throw MOVED_ON();
  }
  await finish(order);
}

/** Puts what came back into stock, where the shop wanted it: once. What can't go in now goes in with the round, also after the refund (restockLater). */
async function restock(order, request) {
  const { data, error } = await supabaseAdmin.rpc('restock_order_return', { p_order_id: order.id, p_request_id: request.id });
  if (error || !data?.ok) logger.warn('order_returns.restock_later', { orderId: order.id, code: error?.code || data?.error });
  return !error && Boolean(data?.ok);
}
/** The shop hears that it has to look at its stock itself. */
const tellUncounted = (order, request) => tellShop(order, { title: 'Check your stock: a return wasn’t counted', key: `restock:${request.outcome.asks}` });
const toRestock = (request) => request.outcome.back?.restock === true && !request.outcome.back.restocked_at;

/** How this return's own refund stands: 'none' was begun yet, 'open', 'closed' (it failed for good or was called off), or 'through' (a card's part that went, or a gift card's that began). */
async function refundStands(order, payment, refundId) {
  if (payment) {
    const [row] = await read(supabaseAdmin.from('PaymentRefundRequest').select('id, status').eq('id', require('../businessMoney/refunds').requestIdFor(payment.id, refundId)));
    if (row) return ['failed', 'canceled'].includes(row.status) ? 'closed' : row.status === 'succeeded' ? 'through' : 'open';
  }
  return await steps().isKnownRefund(order, payment, refundId) ? 'through' : 'none';
}

// What only the next try can tell. Any other refusal is for a person.
const AGAIN = ['refund_in_progress', 'payment_changed', 'request_reused'];
const TRY_MS = 10 * 60 * 1000;

/**
 * The stock and the money of a return the shop has back: any number of times, once. What can't go now waits on the return with its reason, and the
 * round tries again.
 */
async function finish(order) {
  let request = await requestOf(order);
  if (request?.outcome.state !== 'refunding') return;
  if (toRestock(request)) {
    await restock(order, request);
    request = await requestOf(order);
    if (request?.outcome.state !== 'refunding') return;
  }
  const refundId = refundIdOf(request);
  const { back, hand } = request.outcome;
  let cents = back.cents;
  try {
    const left = await steps().moneyLeft(order);
    const stands = await refundStands(order, left.payment, refundId);
    if (hand) {
      // Settled by hand: nothing is begun any more. One that was on its way at that moment is waited for, and counts as given.
      if (stands === 'open' || Date.now() - (Date.parse(back.tried_at) || 0) < TRY_MS) return;
      cents = Math.min(back.cents, Math.max(0, left.given - back.seen));
    } else {
      if (['none', 'closed'].includes(stands) && left.all <= 0) return void await settle(order, request);
      // It failed for good, or something was given back beside it since the shop pressed, perhaps in its place: never once more by itself.
      if (stands === 'closed' || (stands === 'none' && left.given !== back.seen)) return void await waits(order, { why: 'pantopus' });
      const names = (await views.itemsOf([order.id])).get(order.id)?.filter((item) => request.outcome.items.some((one) => one.line === item.id)).map((item) => item.name_snapshot) || [];
      // From here it may be on its way. Settled by hand, or changed, in this very moment: then it isn't sent.
      if (!(await save(order, request, { outcome: { ...request.outcome, back: { ...back, tried_at: new Date().toISOString() } } }))) return;
      await require('./orders').refundIt(order, { amountCents: back.all ? null : back.cents, reason: 'requested_by_customer', note: `Returned: ${names.join(', ')}`.slice(0, 180), clientRequestId: refundId,
        actorId: back.by, giftCards: true, expectedRefundedCents: back.seen, afterPayout: request.id });
    }
  } catch (err) {
    logger.info('order_returns.refund_later', { orderId: order.id, code: err?.code });
    const why = err?.code === 'RETURN_WAITS' ? 'balance' : err?.statusCode >= 400 && err.statusCode < 500 && !AGAIN.includes(err.code) ? 'pantopus' : 'again';
    await waits(order, { why, ...(why === 'balance' ? { short: err.shortCents } : {}) });
    return;
  }
  const { data, error } = await supabaseAdmin.rpc('finish_order_return', { p_order_id: order.id, p_request_id: request.id, p_refund_id: refundId, p_cents: cents, p_hand: Boolean(hand) });
  if (error || !data?.ok) { logger.warn('order_returns.not_finished_yet', { orderId: order.id, code: error?.code || data?.error }); return; }
  if (!data.changed) return;
  await changed(order);
  // A refund says so itself. What staff settled may have sent nothing.
  if (hand) await tellCustomer(order, { key: `settled:${request.outcome.asks}` });
}

/** A return whose refund staff settled another way: from here nothing goes out for it, and it ends, with what was given back since the shop pressed. Who and how is kept by moneyCases.
 * Answers when the shop had it back: an order's returns share one row, one after the other, and what was said of an earlier one isn't said of this. */
async function settleByHand(requestId, { adminId }) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    /* eslint-disable no-await-in-loop -- again only after somebody else */
    const [request] = await read(supabaseAdmin.from('AgentRequest').select(FIELDS).eq('id', requestId).eq('kind', KIND));
    const order = request ? await require('./orders').readOrder(request.outcome.order_id) : null;
    if (!order) throw fail(404, 'NOT_FOUND', 'This could not be found.');
    if (request.outcome.hand) { await finish(order); return request.outcome.back.at; }
    if (request.outcome.state !== 'refunding') throw fail(409, 'GONE', 'This has cleared up by itself. It isn’t on the list any more.');
    const { payment } = await steps().moneyLeft(order);
    if (await refundStands(order, payment, refundIdOf(request)) === 'open') throw fail(409, 'REFUND_OPEN', 'Our own refund for this return is on its way. It is on this list by itself: close that one first.');
    if (await save(order, request, { outcome: { ...request.outcome, hand: { at: new Date().toISOString(), by: adminId } } })) { await finish(order); return request.outcome.back.at; }
    /* eslint-enable no-await-in-loop */
  }
  throw unavailable();
}

/** Why a refund hasn't gone out, kept with the return. The team hears once that it waits for money. */
async function waits(order, { why, short = null }) {
  const request = await requestOf(order);
  if (request?.outcome.state !== 'refunding') return;
  const before = request.outcome.wait;
  if (before?.why === why && (before.short ?? null) === short) return;
  if (!(await save(order, request, { outcome: { ...request.outcome, wait: { why, at: before?.at || new Date().toISOString(), ...(short ? { short } : {}) } } }))) return;
  await changed(order);
  if (why !== 'again' && before?.why !== why) await tellShop(order, { title: 'A return’s refund waits', key: `waits:${request.outcome.asks}:${why}` });
}

/** Its money went back another way, so nothing is left for it. */
async function settle(order, request) {
  if (await save(order, request, { status: 'done', closed_at: new Date().toISOString(), outcome: { ...request.outcome, state: 'ended' } })) await changed(order);
}

// ─── Telling ───────────────────────────────────────────────────────────────

/** To everyone on the team who runs the orders and may refund. It names nobody and nothing. */
async function tellShop(order, { title, key }) {
  try {
    const { getTeamMembersWithPermissions } = require('../../utils/businessPermissions');
    const [refunding, running] = await Promise.all(['finance.manage', 'orders.manage'].map((one) => getTeamMembersWithPermissions(order.business_user_id, [one])));
    await Promise.all(refunding.filter((userId) => running.includes(userId)).map((userId) => require('../notificationService').createNotification({
      userId, type: 'order_return_asked', title, body: `Order ${order.order_number}`, icon: '📦', context: 'personal',
      link: `/app/businesses/${order.business_user_id}/orders/${order.id}`,
      metadata: { order_id: order.id, business_id: order.business_user_id, order_number: order.order_number, deep_link: `pantopus://business/${order.business_user_id}/orders/${order.id}` },
      idempotencyKey: `order-return:${key}:${order.id}:${userId}`,
    })));
  } catch (err) {
    logger.warn('order_returns.shop_not_told', { orderId: order.id, error: err.message });
  }
}

/** That something about their return changed: what it is stands on the order. A refund says so itself (businessMoney/refunds.tellPayer). Never throws. */
async function tellCustomer(order, { key }) {
  try {
    const { quietHoursOf, inQuietHours } = require('../plans/planNotifications');
    const quiet = inQuietHours(await quietHoursOf(order.customer_user_id), new Date());
    await require('../notificationService').createNotification({
      userId: order.customer_user_id, type: 'order_return_answer', title: 'About your return', body: 'Open Pantopus to see what’s next.', icon: '📦', context: 'personal', link: `/order/${order.id}`,
      metadata: { order_id: order.id, business_id: order.business_user_id, order_number: order.order_number, deep_link: `pantopus://order/${order.id}` },
      idempotencyKey: `order_return_answer:${order.id}:${key}`, sendPush: !quiet,
    });
  } catch (err) {
    logger.warn('order_returns.customer_not_told', { orderId: order.id, error: err.message });
  }
}

// ─── What else reads it ────────────────────────────────────────────────────

/** How a return stands that keeps the order's own refund at rest: asked, accepted, sent or refunding. Null for none. */
async function openStateOf(order, now = Date.now()) {
  const request = order.return_terms ? await requestOf(order) : null;
  const state = request?.status === 'waiting' ? stateOf(request, now) : null;
  return ['asked', ...ON_ITS_WAY, 'refunding'].includes(state) ? state : null;
}

/** The returns this business has something to do for: an answer, or one that was sent: [{ request, order }], the first to end first. */
async function waitingAt(businessId, now = Date.now()) {
  const rows = await read(supabaseAdmin.from('AgentRequest').select(FIELDS).eq('subject->>id', businessId).eq('kind', KIND).eq('status', 'waiting').order('due_at').limit(200));
  const open = rows.filter((request) => ['asked', 'accepted', 'sent', 'refunding'].includes(stateOf(request, now)));
  const orders = open.length ? await shared.readByIds(open.map((request) => request.outcome.order_id), (some) => supabaseAdmin.from('BusinessOrder').select('*').in('id', some)) : [];
  return open.map((request) => ({ request, state: stateOf(request, now), order: orders.find((order) => order.id === request.outcome.order_id) })).filter((one) => one.order);
}
const NEEDS_SHOP = ['asked', 'sent'];
const countWords = (count) => `${count} ${count === 1 ? 'return' : 'returns'} to look at`;

/** The returns that are over and whose things still have to go back into stock. */
const owesStock = () => supabaseAdmin.from('AgentRequest').select(FIELDS).eq('kind', KIND).eq('status', 'done').eq('outcome->back->>restock', 'true').is('outcome->back->restocked_at', null);

/**
 * Before an account goes: its returns go with it. An open one ends, and what was refunded stays on the order without a name or a word (the database's trigger).
 * One that is being refunded stays, also when the shop pressed a moment ago: then the account does too. Throws.
 */
async function forget(userId) {
  for (const request of await read(owesStock().eq('user_id', userId))) {
    const order = await require('./orders').readOrder(request.outcome.order_id); // eslint-disable-line no-await-in-loop -- hardly ever one
    if (order && !(await restock(order, request))) await tellUncounted(order, request); // eslint-disable-line no-await-in-loop
  }
  const { error } = await supabaseAdmin.from('AgentRequest').delete().eq('user_id', userId).eq('kind', KIND).or('status.neq.waiting,outcome->>state.neq.refunding');
  if (error) throw new Error(error.message);
  if (await refundsOpen(userId)) throw new Error('A return is being refunded to them');
}
/** Whether a shop has something back that it hasn't refunded yet: the account stays until then, or the money would have nobody to go to. */
const refundsOpen = async (userId) => (await read(supabaseAdmin.from('AgentRequest').select('id').eq('user_id', userId).eq('kind', KIND).eq('status', 'waiting').eq('outcome->>state', 'refunding').limit(1))).length > 0;

// ─── The job, every five minutes ───────────────────────────────────────────

/** One open return: what its time asks for, each once. */
async function follow(order, request, now) {
  const { outcome } = request;
  if (outcome.state === 'refunding') {
    await finish(order);
    return tellStaff(order, now);
  }
  // All of the order's money went back another way.
  const left = await steps().moneyLeft(order);
  if (left.all <= 0) return settle(order, request);
  const due = Date.parse(request.due_at);
  const state = stateOf(request, now);
  const close = async (how) => {
    if (!(await save(order, request, { status: 'done', closed_at: new Date(now).toISOString(), outcome: { ...outcome, state: how } }))) return;
    await changed(order);
    await tellCustomer(order, { key: `${how}:${outcome.asks}` });
  };
  if (state === 'timed_out' || state === 'expired') return close(state);
  if (state === 'sent' && !outcome.quiet_at && now >= due) {
    if (await save(order, request, { due_at: new Date(Date.parse(outcome.sent.at) + OVER_MS).toISOString(), outcome: { ...outcome, quiet_at: new Date(now).toISOString() } })) {
      await changed(order);
      await Promise.all([tellShop(order, { title: 'Did a return come back?', key: `quiet:${outcome.asks}` }), tellCustomer(order, { key: `quiet:${outcome.asks}` })]);
    }
    return null;
  }
  const soon = state === 'asked' ? DAY_MS : 3 * DAY_MS;
  if (['asked', 'accepted'].includes(state) && outcome.reminded !== state && now >= due - soon) {
    if (!(await save(order, request, { outcome: { ...outcome, reminded: state } }))) return null;
    if (state === 'asked') await tellShop(order, { title: 'A return waits for your answer', key: `reminded:${outcome.asks}` });
    else await tellCustomer(order, { key: `reminded:${outcome.asks}` });
  }
  return null;
}

/** A refund that hasn't gone out three days after the shop had it back: staff hear of it, once, and have it on their list (moneyCases). */
async function tellStaff(order, now) {
  const request = await requestOf(order);
  const { state, staff_told: told, hand, back, wait } = request?.outcome || {};
  if (state !== 'refunding' || told || hand || !(Date.parse(request.due_at) <= now)) return;
  const { sendAlert, SEVERITY } = require('../alertingService');
  const { payment } = await steps().moneyLeft(order);
  const disputed = payment && require('../paymentRefundService').inDispute(payment);
  const [why, stopped] = payment?.dispute_id && !disputed ? ['The bank had a dispute on this payment, so it doesn’t go by itself. See at Stripe how it ended.', true]
    : disputed ? ['The bank has a dispute on this payment, so it can’t go by itself. See how that ends before anything is given back: the bank may take the same money.', true]
    : wait?.why === 'balance' ? ['The shop’s wallet doesn’t have enough for it.', false]
    : wait?.why === 'pantopus' ? ['It can’t go by itself: a refund of it failed, or something else was given back on this order since.', true] : ['It hasn’t gone through yet.', false];
  const [mail, alert] = await Promise.all([
    require('../adminAlerts').notifyReturnWaits({ id: request.id, cents: back.cents, why, stopped, orderNumber: order.order_number }),
    sendAlert({ severity: SEVERITY.WARNING, title: 'A return’s refund hasn’t gone out for three days', message: `${money(back.cents)}. ${why} It is on the admins’ list of open money.`,
      metadata: { orderId: order.id, returnId: request.id }, dedup_key: `return-waits:${askIdOf(request)}`, report: true }),
  ]);
  if (!mail && !['accepted', 'unknown'].some((outcome) => [alert?.slack, alert?.pagerDuty].includes(outcome))) return;
  await save(order, request, { outcome: { ...request.outcome, staff_told: new Date(now).toISOString() } });
}

/**
 * What a return should have put into stock and couldn't when its money went: tried again for a week, then the shop is asked to look itself. Answers how many.
 */
async function restockLater(now) {
  const rows = await read(owesStock().order('closed_at').limit(200));
  for (const request of rows) {
    /* eslint-disable no-await-in-loop -- hardly ever one */
    const order = await require('./orders').readOrder(request.outcome.order_id);
    if (order && await restock(order, request)) continue;
    if (order && now - Date.parse(request.closed_at) < 7 * DAY_MS) continue;
    const over = await save(order, request, { outcome: { ...request.outcome, back: { ...request.outcome.back, restocked_at: new Date(now).toISOString(), restock_failed: true } } });
    if (over && order) await tellUncounted(order, request);
    /* eslint-enable no-await-in-loop */
  }
  return rows.length;
}

async function runReturns({ now = Date.now(), size = 200 } = {}) {
  let [open, failed] = [0, 0];
  await restockLater(now).catch((err) => { failed += 1; logger.warn('order_returns.restock_round_failed', { error: err.message }); });
  for (let after = null; ;) {
    /* eslint-disable no-await-in-loop -- one page after another, a handful at a time */
    let query = supabaseAdmin.from('AgentRequest').select(FIELDS).eq('kind', KIND).eq('status', 'waiting');
    if (after) query = query.gt('id', after);
    const rows = await read(query.order('id').limit(size));
    const orders = rows.length ? await shared.readByIds(rows.map((row) => row.outcome.order_id), (some) => supabaseAdmin.from('BusinessOrder').select('*').in('id', some)) : [];
    for (const request of rows) {
      const order = orders.find((one) => one.id === request.outcome.order_id);
      try {
        if (order) await follow(order, request, now);
        else await supabaseAdmin.from('AgentRequest').update({ status: 'cancelled', closed_at: new Date(now).toISOString() }).eq('id', request.id).eq('status', 'waiting');
      } catch (err) {
        failed += 1;
        logger.warn('order_returns.follow_failed', { id: request.id, error: err.message });
      }
    }
    /* eslint-enable no-await-in-loop */
    open += rows.length;
    if (rows.length < size) return { open, failed };
    after = rows[rows.length - 1].id;
  }
}

module.exports = { KIND, NEEDS_SHOP, returnedOf, forBuyer, forShop, ask, answer, sent, keepIt, addPhoto, photo, cameBack, settleByHand, openStateOf, waitingAt, countWords, forget, refundsOpen, runReturns };
