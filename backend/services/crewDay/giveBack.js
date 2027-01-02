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
// A person looks after this many runs of the clock without all of it back.
const ALERT_AFTER = 3;

const caseOf = (booking) => booking.proposal?.case || {};
const refundOf = (booking) => caseOf(booking).refund || null;
/** Decided, and not all of it back yet. */
const pending = (booking) => Boolean(refundOf(booking)) && !refundOf(booking).done_at;
/** Nothing more of it is sent by itself: somebody at Pantopus looks at it. */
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
  return id;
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

/** What has to go back of each payment until `target` is back in all: [{ payment, part }], the latest extra first and the visit's own payment last. */
function partsOf(payments, target) {
  let left = target - backSoFar(payments);
  let share = target;
  const out = [];
  for (const payment of [...payments].reverse()) {
    // What should be back of this payment in the end; what a payment has back beyond its share counts for the others.
    const goal = Math.min(share, payment.amount_total);
    share -= goal;
    const part = Math.min(left, goal - (payment.refunded_amount || 0));
    if (part <= 0) continue;
    out.push({ payment, part });
    left -= part;
  }
  return out;
}

/** What of a payment would be left for everybody if `part` went back, as the money side says it: null where it works, or its code. Only for a visit whose tax was looked up: of another one nobody has to divide it. */
function notPossible(payment, part, on) {
  const { hasVisitTerms, splitVisit } = require('../businessMoney/refunds');
  const now = payment.amount_total - (payment.refunded_amount || 0);
  if (!hasVisitTerms(payment.metadata)) return null;
  const { tax_rate_bp: rate } = payment.metadata;
  // All of it, or a cent that is tax alone, takes nothing off the work that something is left to pay from.
  const work = part === now ? splitVisit(now, rate).work : splitVisit(now, rate).work - splitVisit(now - part, rate).work;
  if (!work) return null;
  const said = require('../businessMoney/chargePosition').afterReduction(payment, work, on);
  return said.ok ? null : said.code;
}

// What is left couldn't pay the card's cost, or can't be told apart any more.
const TOO_LITTLE = ['TOO_MUCH', 'NEEDS_RECONCILIATION'];
/**
 * Whether `amount` more can go back of a paid visit, asked before anybody decides it: null, or { code, up_to_cents, or_cents }. Too little left to pay the card's cost is `TOO_LITTLE`: then the
 * highest sum below it that works, 0 where none does, and the next one above it, which gives that payment back whole. Any other code is the money side's: a dispute, a refund that is still open.
 */
async function cannot(booking, amount) {
  const payments = await paymentsNow(booking);
  if (!payments.some((payment) => require('../businessMoney/refunds').hasVisitTerms(payment.metadata))) return null;
  const ids = payments.map((payment) => payment.id);
  const [requests, receipts] = await Promise.all([['PaymentRefundRequest', 'refund_requests'], ['PaymentRefundReceipt', 'refund_receipts']].map(async ([table, what]) => {
    const { data, error } = await supabaseAdmin.from(table).select('*').in('payment_id', ids).limit(1000);
    if (error) throw store.unavailable(what, error);
    return data;
  }));
  let before = 0;
  for (const { payment, part } of partsOf(payments, backSoFar(payments) + amount)) {
    const on = { requests: requests.filter((one) => one.payment_id === payment.id), receipts: receipts.filter((one) => one.payment_id === payment.id) };
    const code = notPossible(payment, part, on);
    if (code && !TOO_LITTLE.includes(code)) return { code };
    if (code) {
      let [works, fails] = [0, part];
      while (fails - works > 1) { const half = Math.floor((works + fails) / 2); if (notPossible(payment, half, on)) fails = half; else works = half; }
      return { code: 'TOO_LITTLE', up_to_cents: before + works, or_cents: before + payment.amount_total - (payment.refunded_amount || 0) };
    }
    before += part;
  }
  return null;
}

/** Asks for the rest, the latest extra first and the visit's own payment last. Answers whether all of it is back. */
async function push(booking) {
  const { id, at, to_cents: target, by, operator_id: operatorId = null } = refundOf(booking);
  const payments = await paymentsNow(booking);
  if (!payments.length) throw new CrewDayError(409, 'NO_PAYMENT', "We couldn't find this visit's payment.");
  for (const { payment, part } of partsOf(payments, target)) {
    /* eslint-disable no-await-in-loop -- a payment or two */
    const result = await require('../paymentRefundService').create({ paymentId: payment.id, amount: part === payment.amount_total - (payment.refunded_amount || 0) ? null : part, reason: 'other', actorId: operatorId, actorMode: 'policy', businessPartial: true,
      requestId: await requestId(id, payment.id, at), description: by === 'offer' ? 'Crew Day price lowered by agreement' : 'Crew Day support refund' });
    if (!result?.success) return false;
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
    const waits = err.code === 'refund_reconciliation_required';
    if (waits !== Boolean(refundOf(booking).looked_at) && (waits || err.code === 'refund_refused')) {
      await money.patch(bookingId, { proposal: { ...booking.proposal, case: { ...caseOf(booking), refund: { ...refundOf(booking), looked_at: waits ? nowIso() : null } } } }, (q) => q.eq('updated_at', booking.updated_at));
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
  if (looked(booking)) return back ? `${rules.formatReceipt(back)} went back to ${whose}. The other ${rules.formatReceipt(rest)} hasn't gone back yet. Pantopus is looking at it.` : `${rules.formatReceipt(rest)} hasn't gone back to ${whose} yet. Pantopus is looking at it.`;
  return back ? `${rules.formatReceipt(back)} went back to ${whose}. We're still sending the other ${rules.formatReceipt(rest)}, and keep trying.` : `${rules.formatReceipt(rest)} is on its way back to ${whose}. We keep trying until it is there.`;
}

module.exports = { notArrived, cannot, decided, pending, looked, begun, refundOf, goOn, run, text };
