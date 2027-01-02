'use strict';

/**
 * Money that goes back after a visit was paid: a lower price the household accepted, or what Pantopus support gives back.
 *
 * The decision is written down first, as the sum that should have gone back in the end (`proposal.case.refund`). Every try
 * reads what went back so far and gives only the rest, so a visit paid in parts (its own card hold and each extra's) never
 * gives a part twice. Each payment has one request for each decision, whatever the try, so an answer that was lost is found
 * again. Until all of it is back the case stays open, both sides read how much is still on its way, and the clock goes on.
 *
 * refund: { id, by: offer | support, from_cents, to_cents, resolution, offer_id?, note?, operator_id?, at, tries, looked_at, done_at }
 * `looked_at`: nothing more is sent by itself since then, and somebody at Pantopus looks at it (paymentRefundService.waitsForPerson).
 */

const logger = require('../../utils/logger');
const supabaseAdmin = require('../../config/supabaseAdmin');
const rules = require('./rules');
const store = require('./store');
const money = require('./money');
const bookings = require('./bookings');
const notices = require('./notices');

const { CrewDayError } = rules;
const nowIso = () => new Date().toISOString();
const PAID = ['paid', 'refunded'];
// A refund the bank refused for good is asked for again under the next of these; anything else keeps its first one.
const REQUESTS = 3;
const BY_HAND = 'BY_HAND';
// A person looks after this many runs of the clock without all of it back.
const ALERT_AFTER = 3;

const caseOf = (booking) => booking.proposal?.case || {};
const refundOf = (booking) => caseOf(booking).refund || null;
/** Decided, and not all of it back yet. */
const pending = (booking) => Boolean(refundOf(booking)) && !refundOf(booking).done_at;
/** Nothing more of it is sent by itself: somebody at Pantopus looks at it. `by_hand`, { payment, cents }: a lost dispute ended its refund and we won later, so staff give that back at Stripe. */
const looked = (booking) => pending(booking) && Boolean(refundOf(booking).looked_at);
const backSoFar = (payments) => payments.reduce((sum, payment) => sum + (payment.refunded_amount || 0), 0);

/**
 * What a decision writes: from what is back now to what should be back in the end. Its id, and with it the bank's key for each payment, comes from the visit, what
 * was back before and the sum: the same decision twice is one refund at the bank too, and a second one of the same size has its own.
 */
function decided(booking, amount, fields) {
  const from = booking.refunded_cents || 0;
  const to = from + amount;
  return { id: require('../businessMoney/invoicePayments').uuidFrom(`crew-day-refund-decided:${booking.id}:${from}:${to}`), from_cents: from, to_cents: to, at: nowIso(), tries: 0, done_at: null, ...fields };
}

// The decision has the server's time and its request the database's: so far apart they may be.
const CLOCKS_MS = 60 * 1000;
/**
 * One request for this decision on this payment, the same on every try. One that a lost dispute ended stays the one: if we win later, a person gives it back. But only for the decision it was made for: the same
 * sum, decided again since (`at`) with nothing back once more, has the same id, and takes the next one.
 */
async function requestId(refundId, paymentId, at) {
  const { uuidFrom } = require('../businessMoney/invoicePayments');
  const ids = Array.from({ length: REQUESTS }, (_, n) => uuidFrom(`crew-day-refund:v2:${refundId}:${paymentId}:${n}`));
  const { data, error } = await supabaseAdmin.from('PaymentRefundRequest').select('id, status, provider_status, created_at').in('id', ids);
  if (error) throw store.unavailable('refund_requests', error);
  const stays = (r) => require('../paymentRefundService').endedByBank(r) && !(Date.parse(r.created_at) < Date.parse(at) - CLOCKS_MS);
  const refused = new Set(data.filter((r) => ['failed', 'canceled'].includes(r.status) && !stays(r)).map((r) => r.id));
  const id = ids.find((one) => !refused.has(one));
  if (!id) throw new CrewDayError(409, 'REFUND_REFUSED', 'The bank refused this refund several times.');
  return { requestId: id, byHand: data.some((r) => r.id === id && stays(r)) };
}

const paymentsNow = async (booking) => (await money.paymentsOf([booking])).get(String(booking.id)) || [];

/** A refund of this visit's payments that is still going without a decision written down here: one an older server began. */
async function begun(booking) {
  const payments = await paymentsNow(booking);
  if (!payments.length) return false;
  const { data, error } = await supabaseAdmin.from('PaymentRefundRequest').select('id').in('payment_id', payments.map((p) => p.id)).in('status', ['pending', 'requires_action']).limit(1);
  if (error) throw store.unavailable('refund_requests', error);
  return data.length > 0;
}

/** What was given back for this visit and the household's bank sent back to us, in cents: it still hasn't reached them. */
async function notArrived(booking) {
  const stands = await require('../returnedRefunds').ofPayments(await paymentsNow(booking));
  return [...stands.values()].reduce((sum, one) => sum + one.owed, 0);
}

/** Asks for the rest, the latest extra first and the visit's own payment last. Answers whether all of it is back. */
async function push(booking) {
  const { id, at, to_cents: target, by, operator_id: operatorId = null } = refundOf(booking);
  const payments = [...await paymentsNow(booking)].reverse();
  if (!payments.length) throw new CrewDayError(409, 'NO_PAYMENT', "We couldn't find this visit's payment.");
  let left = target - backSoFar(payments);
  let share = target;
  for (const payment of payments) {
    /* eslint-disable no-await-in-loop -- a payment or two */
    // What should be back of this payment in the end; what a payment has back beyond its share counts for the others.
    const goal = Math.min(share, payment.amount_total);
    share -= goal;
    const back = payment.refunded_amount || 0;
    const part = Math.min(left, goal - back);
    if (part <= 0) continue;
    const { requestId: request, byHand } = await requestId(id, payment.id, at);
    // What a person does about it is said only while it is won: not while its bank looks at it again.
    if (byHand) throw Object.assign(new CrewDayError(409, BY_HAND, 'A lost dispute ended this refund: a person looks at it.'), payment.dispute_status !== 'won' ? {} : { by_hand: { payment: payment.stripe_payment_intent_id, cents: part } });
    const result = await require('../paymentRefundService').create({ paymentId: payment.id, amount: part === payment.amount_total - back ? null : part, reason: 'other', actorId: operatorId, actorMode: 'policy', businessPartial: true,
      requestId: request, description: by === 'offer' ? 'Crew Day price lowered by agreement' : 'Crew Day support refund' });
    if (!result?.success) return false;
    left -= part;
    /* eslint-enable no-await-in-loop */
  }
  return backSoFar(await paymentsNow(booking)) >= target;
}

/**
 * Goes on with a decided refund, and closes the case once all of it is back, as whoever decided ends it
 * (cases.agreed, problems.gaveBack). Safe to call from anywhere at once. Answers the visit as it stands.
 */
async function goOn(bookingId) {
  const booking = await bookings.loadBooking(bookingId);
  if (!booking || !pending(booking)) return booking;
  const { id } = refundOf(booking);
  let all = false;
  try {
    all = await push(booking);
  } catch (err) {
    logger.warn('crewDay.refund_goes_on', { bookingId, refundId: id, error: err.message });
    const waits = ['refund_reconciliation_required', BY_HAND].includes(err.code);
    const { looked_at: since, by_hand: hand, ...refund } = refundOf(booking);
    if ((waits !== Boolean(since) || hand?.cents !== err.by_hand?.cents) && (waits || err.code === 'refund_refused')) {
      await money.patch(bookingId, { proposal: { ...booking.proposal, case: { ...caseOf(booking), refund: { ...refund, looked_at: waits ? since || nowIso() : null, ...(err.by_hand ? { by_hand: err.by_hand } : {}) } } } }, (q) => q.eq('updated_at', booking.updated_at));
    }
  }
  for (let attempt = 0; all && attempt < 5; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only when something else changed the visit in between */
    const now = await bookings.loadBooking(bookingId);
    if (!pending(now) || refundOf(now).id !== id || !PAID.includes(now.status)) return now;
    const settled = { ...now, proposal: { ...now.proposal, case: { ...caseOf(now), refund: { ...refundOf(now), done_at: nowIso() } } } };
    try {
      return await (refundOf(now).by === 'offer' ? require('./cases').agreed(settled) : require('./problems').gaveBack(settled));
    } catch (err) {
      if (err.code !== 'CHANGED') throw err;
    }
    /* eslint-enable no-await-in-loop */
  }
  return bookings.loadBooking(bookingId);
}

/** The clock's run: refunds that aren't all back yet. Counted, and a person is told once it keeps failing. */
async function run() {
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('id').in('status', PAID).not('proposal->case->refund->>id', 'is', null).is('proposal->case->refund->>done_at', null).order('updated_at').limit(100);
  if (error) throw store.unavailable('refunds_open', error);
  const result = { refunds_finished: 0, refunds_waiting: 0 };
  for (const { id } of data) {
    /* eslint-disable no-await-in-loop -- one visit's money at a time */
    const after = await goOn(id).catch((err) => { logger.warn('crewDay.refund_later', { bookingId: id, error: err.message }); return null; });
    if (after && !pending(after)) { result.refunds_finished += 1; continue; }
    result.refunds_waiting += 1;
    const now = await bookings.loadBooking(id);
    if (!pending(now)) continue;
    const tries = (refundOf(now).tries || 0) + 1;
    const counted = await money.patch(id, { proposal: { ...now.proposal, case: { ...caseOf(now), refund: { ...refundOf(now), tries } } } }, (q) => q.eq('updated_at', now.updated_at));
    // The admins have an email of its own about one that somebody has to look at.
    if (counted && tries === ALERT_AFTER && !refundOf(now).looked_at) await notices.refundStuck(await store.getDay(now.crew_day_id), now, text(now, 'operator')).catch(() => {});
    /* eslint-enable no-await-in-loop */
  }
  return result;
}

/** How far it is, in true words. Null when nothing is on its way. */
function text(booking, side) {
  if (!pending(booking)) return null;
  const { from_cents: from, to_cents: to } = refundOf(booking);
  const back = Math.max(0, Math.min(to, booking.refunded_cents || 0) - from);
  const rest = to - from - back;
  const whose = `${side === 'household' ? 'your' : 'the household\'s'} ${rules.backTo(booking)}`;
  if (rest <= 0) return `${rules.formatReceipt(back)} went back to ${whose}.`;
  const hand = side === 'operator' && refundOf(booking).by_hand;
  if (hand) return `${rules.formatReceipt(rest)} hasn't gone back to ${whose} yet. We won the dispute about it, so nothing goes out by itself. Give ${rules.formatReceipt(hand.cents)} back once at Stripe, on payment ${hand.payment}, never as a new payment.`;
  if (looked(booking)) return back ? `${rules.formatReceipt(back)} went back to ${whose}. The other ${rules.formatReceipt(rest)} hasn't gone back yet. Pantopus is looking at it.` : `${rules.formatReceipt(rest)} hasn't gone back to ${whose} yet. Pantopus is looking at it.`;
  return back ? `${rules.formatReceipt(back)} went back to ${whose}. We're still sending the other ${rules.formatReceipt(rest)}, and keep trying.` : `${rules.formatReceipt(rest)} is on its way back to ${whose}. We keep trying until it is there.`;
}

module.exports = { notArrived, decided, pending, looked, begun, refundOf, goOn, run, text };
