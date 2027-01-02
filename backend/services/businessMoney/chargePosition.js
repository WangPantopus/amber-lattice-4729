'use strict';

/**
 * Where the money of one charge stands: what was agreed, and what is left of it for each side. Server only, and read only.
 *
 * It counts nothing in a way of its own. A visit whose tax was determined is split by refunds.visitShare, as its wallet is
 * (settle_payment_refund_wallet), every other sale by businessStatement.lineOf. This puts them beside the refunds, what was taken back and
 * what a bank did, and gives each sum its name.
 *
 *  - Whole US cents. `null` is not known: never read it as 0, and never work it out from the other sums. Why stands in `unknown`.
 *  - In `original` and in `remaining`: gross = tax_withheld + commission + business_processing + payee. gross = work + other + tip + tax.
 *  - What a payee earns without tax: payee - (tax - tax_withheld), whoever collects the tax.
 *  - `refund.returned_cents` is what reached the customer from us, `dispute.taken_cents` what a bank took and still has. `remaining` is after both.
 *  - While a bank decides, `remaining` is null: nobody can have it yet. `if_won` says what would be left if the bank took nothing.
 *  - A hold that was let go, or that never came about, has nothing left: its `remaining` is all 0, so that positions can be added up.
 *  - A bank that gave back what it had taken, after the payee had paid for it: `recovery.payee_owed_cents` is what the payee still waits for. Until staff
 *    settle that, the payee has `remaining.payee_cents` less that much.
 *  - A fee that was corrected since (feeCorrection.js): `original`, `remaining` and `steps` stay at the fee it was sold at, and `correction.counting_cents` is what of the
 *    correction still counts. remaining.payee_cents + counting_cents is what the payee's wallet ends at, whether it came with the payout or as an entry of its own.
 *    `counting_cents` can be below zero: the card's cost stays whole in a refund, so of the little that is left the corrected terms can leave less.
 *  - NEEDS_RECONCILIATION: a person has to look, nothing still to come settles it. COST_OPEN: the bank's report of the card's cost settles it. A visit whose tax was
 *    determined needs that report itself, a standard rate isn't enough (settle_payment_refund_wallet asks the same).
 *  - An estimate is never `settled`. A visit isn't until that report is there, also where its payee's sum doesn't depend on it: its payout waits for it.
 *    Each charge has its own card fee: add positions up, never work a fee out on their sum.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const shared = require('./shared');
const refunds = require('./refunds');
const fees = require('./feeCorrection');
const { isHoldGoingBack } = require('../../stripe/paymentStateMachine');

const VERSION = 1;
const UNKNOWN = { settle: 'NEEDS_RECONCILIATION', dispute: 'DISPUTE_OPEN', history: 'HISTORY_INCOMPLETE', fee: 'PROCESSING_UNKNOWN', cost: 'COST_OPEN' };
const STATES = {
  authorized: 'held', capture_pending: 'held', captured_hold: 'taken', transfer_scheduled: 'taken', transfer_pending: 'taken', refund_pending: 'taken',
  refunded_partial: 'taken', transferred: 'paid_out', refunded_full: 'refunded', disputed: 'disputed', canceled: 'void', authorization_failed: 'void', failed: 'void',
};
// A hold that is being let go waits in the same state as money that goes back: only the second was ever charged.
const stateOf = (payment) => (isHoldGoingBack(payment) ? 'held' : STATES[payment.payment_status]);
const OPEN = ['pending', 'requires_action'];
// Paid out for their part of what is left (dispatch/payments.partRefundShare).
const PARTED = ['listing_offer_checkout', 'dispatch'];
const cents = (n) => Number.isSafeInteger(n) && n >= 0;
const sum = (rows, of) => rows.reduce((total, row) => total + of(row), 0);

/** The one shape of a split. Null unless every part is there and they add up. */
function block({ gross, tip = 0, other = 0, tax, held, commission, processing, card, payee }) {
  const work = gross - tax - tip - other;
  if (![gross, work, tip, other, tax, held, commission, card, payee].every(cents) || gross !== held + commission + card + payee) return null;
  return { gross_cents: gross, work_cents: work, tip_cents: tip, other_cents: other, tax_cents: tax, tax_withheld_cents: held, commission_cents: commission,
    processing_cents: cents(processing) ? processing : null, business_processing_cents: card, payee_cents: payee };
}

/** The whole card fee of a charge and how we know it. */
function processingOf(payment) {
  const meta = payment.metadata || {};
  const known = [meta.card_fee_cents, payment.amount_processing_fee].find((one) => one !== null && one !== undefined);
  const reported = Boolean(meta.card_fee_reported_at);
  return { cents: known === undefined ? null : Number(known), source: known === undefined ? null : !reported ? 'estimate' : meta.card_fee_source === 'standard_rate' ? 'standard_rate' : 'reported' };
}

/** The split once `back` cents of the charge are gone. Null where its stored sums don't allow one. */
function splitAt(payment, back, processing) {
  const meta = payment.metadata || {};
  const left = payment.amount_total - back;
  if (!cents(left)) return null;
  if (refunds.hasVisitTerms(meta)) {
    const share = payment.tip_cents || payment.sold_type !== 'invoice' ? null : refunds.visitShare({ total: payment.amount_total, remaining: left, pretax: meta.pretax_cents, taxCents: meta.tax_cents, rate: meta.tax_rate_bp,
      collector: meta.tax_collected_by, feePct: payment.fee_pct, card: processing.cents, cardBy: meta.card_fee_by });
    return share && block({ gross: left, tax: share.taxEndCents, held: share.withheldTaxCents, commission: share.platformFeeCents, processing: processing.cents, card: share.businessCardFeeCents, payee: share.toPayeeCents });
  }
  const { lineOf, asCaptured } = require('../businessStatement');
  // Of a task that ended in a late-cancel or no-show fee only that fee was taken.
  let row = asCaptured({ ...payment, refunded_amount: back, payment_status: back ? 'refunded_partial' : 'captured_hold' });
  const kept = row.amount_total - back;
  if (!cents(kept)) return null;
  if (!kept) return nothing(processing.cents);
  if (meta.card_fee_by === 'business' && !cents(processing.cents)) return null;
  // What went back by the time of its payout was priced then, and only later refunds are taken from what the payee had.
  const before = !isReleased(payment) || back <= Number(meta.repriced_refunded_amount ?? 0);
  if (back && before && PARTED.includes(meta.type)) {
    const first = shared.feesNow({ ...row, refunded_amount: 0 });
    const share = require('../dispatch/payments').partRefundShare({ ...first, refunded_amount: back });
    const line = lineOf({ ...first, refunded_amount: back });
    return block({ gross: kept, tip: line.tip, tax: line.tax, held: line.taxHeld || 0, commission: kept - (line.taxHeld || 0) - share, processing: processing.cents, card: 0, payee: share });
  }
  // Until it is paid out a business sale is priced anew for what is left, and only then are its stored sums those (repriceAfterPartialRefund).
  if (back && before && refunds.isBusinessRepriceablePayment(payment) && Number(meta.repriced_refunded_amount ?? 0) !== back) {
    try {
      const first = shared.feesNow({ ...row, refunded_amount: 0 });
      const priced = refunds.repricedShare({ ...first, refunded_amount: back });
      row = { ...row, amount_platform_fee: priced.platformFeeCents, amount_to_payee: priced.toPayeeCents, metadata: { ...meta, repriced_refunded_amount: back, business_card_fee_cents: priced.businessCardFeeCents } };
      delete row.metadata.original_platform_fee_cents;
    } catch {
      return null;
    }
  }
  let line;
  try { line = lineOf(row); } catch { return null; }
  // Refunds take the sale first, then the tax and the tip last, as on the statement.
  const tip = Math.min(line.tip, kept);
  return block({ gross: kept, tip, other: line.fulfillment || 0, tax: Math.min(line.tax, kept - tip), held: line.taxHeld || 0, commission: line.fee, processing: processing.cents, card: line.card, payee: line.share });
}

const nothing = (processing) => block({ gross: 0, tax: 0, held: 0, commission: 0, processing, card: 0, payee: 0 });
const isReleased = (payment) => payment.payment_status === 'transferred' || Boolean(payment.transfer_completed_at || payment.stripe_transfer_id);

/** What banks did with it, from the note beside the payment (disputeDesk.js), or from the payment alone where it is older than that note. */
function disputeOf(payment, given) {
  const none = { state: 'none', held_cents: 0, taken_cents: 0, returned_cents: 0, returns: [], fee_cents: null, at: null };
  const back = payment.refunded_amount || 0;
  if (!payment.dispute) {
    if (!payment.dispute_id && payment.payment_status !== 'disputed') return none;
    const over = ['won', 'warning_closed', 'prevented', 'charge_refunded'].includes(payment.dispute_status);
    const lost = payment.dispute_status === 'lost';
    return { ...none, state: over ? 'won' : lost ? 'lost' : 'open', held_cents: over || lost ? 0 : null, taken_cents: lost ? Math.max(0, back - given) : 0 };
  }
  const { entriesOf, isClosed } = require('../disputeDesk');
  const all = entriesOf(payment.dispute);
  const open = all.filter((one) => !isClosed(one.status));
  const lost = all.filter((one) => one.status === 'lost');
  const late = all.filter((one) => one.status !== 'lost' && one.lost_cents > 0);
  return { state: open.length ? 'open' : lost.length ? 'lost' : 'won', held_cents: sum(open, (one) => one.amount_cents || 0), taken_cents: Math.min(payment.amount_total, sum(lost, (one) => one.amount_cents || 0)),
    // Lost first and won later: the bank gave this much back. What of it the payee still waits for is staff's to settle (disputeDesk.givenBack).
    returned_cents: sum(late, (one) => one.lost_cents), returns: late.map((one) => ({ at: one.closed_at || null, cents: one.lost_cents })), fee_cents: null, at: all.map((one) => one.closed_at || one.opened_at).filter(Boolean).sort().pop() || null, lost };
}

/**
 * Each confirmed movement and what was left after it, the oldest first: [{ at, kind: 'refund' | 'dispute', refund_id (a refund's, at Stripe), returned_cents, remaining }]. Null where
 * they don't add up to what the payment says went back: refunds from before they had receipts.
 */
function stepsOf(payment, receipts, dispute, processing, sold = payment) {
  const moved = [...receipts.map((one) => ({ at: one.provider_created_at, kind: 'refund', refund_id: one.provider_refund_id, returned_cents: one.amount_cents })),
    ...(dispute.lost || []).map((one) => ({ at: one.closed_at, kind: 'dispute', returned_cents: one.amount_cents || 0 }))].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  if (moved.some((one) => Number.isNaN(Date.parse(one.at)))) return null;
  let back = 0;
  const steps = moved.map((one) => {
    const now = Math.min(payment.amount_total, back + one.returned_cents);
    const step = { ...one, returned_cents: now - back, remaining: splitAt(sold, now, processing) };
    back = now;
    return step;
  });
  return back === (payment.refunded_amount || 0) ? steps : null;
}

/**
 * Pure, over the rows read: the payment, its PaymentRefundRecovery, its PaymentRefundRequests, its PaymentRefundReceipts and, for a task, its
 * PaymentWalletSettlement: only there stands what had gone back when a task was paid out.
 * `missing`: paymentRefundService.missingByRequest of these requests.
 */
function positionOf({ payment, recovery = null, requests = [], receipts = [], settlement = null, missing = new Map() }) {
  const meta = payment.metadata || {};
  const visit = refunds.hasVisitTerms(meta);
  const back = payment.refunded_amount || 0;
  const processing = processingOf(payment);
  const done = receipts.filter((one) => one.status === 'succeeded');
  const { lost, ...dispute } = disputeOf(payment, sum(done, (one) => one.amount_cents));
  const released = isReleased(payment);
  const unknown = new Set();
  const fixed = fees.correctionOf(payment);
  const sold = fees.asSold(payment);
  const original = splitAt(sold, 0, processing);
  const gone = stateOf(payment) === 'void';
  let remaining = gone ? nothing(0) : splitAt(sold, back, processing);
  if (!cents(processing.cents) && !gone) unknown.add(UNKNOWN.fee);
  const reported = Boolean(meta.card_fee_reported_at) && meta.card_fee_source === 'reported';
  // Only the card's cost doesn't fit, and it is still an estimate that its bank will replace, as refunds.repricedShare has it.
  const waits = visit && !reported && !released && !payment.stripe_transfer_id && require('./visitTax').noOpenDispute(payment) && [0, back].every((one) => splitAt(sold, one, { ...processing, cents: 0 }));
  if (!original || !remaining) unknown.add(waits ? UNKNOWN.cost : UNKNOWN.settle);
  // The payment's own share has to be the one these terms give for what had gone back when it was written. Otherwise a person looks.
  const task = Boolean(payment.gig_id);
  const basis = Number((task ? settlement?.refund_basis_cents : meta.repriced_refunded_amount) ?? 0);
  const noShare = waits && !original;
  const stored = visit && original ? splitAt(payment, basis, processing) : null;
  if (visit && !noShare && (!stored || stored.payee_cents !== payment.amount_to_payee || stored.commission_cents !== payment.amount_platform_fee)) { unknown.add(UNKNOWN.settle); remaining = null; }
  // Gone back after its payout: the wallet takes back only by the reported cost, also of all of it. And nobody asks any more for the cost of one whose
  // payout is on its way (visitTax.settleVisit).
  if (visit && back > basis && !reported && dispute.state !== 'open' && (released || (payment.stripe_transfer_id && back < payment.amount_total))) { unknown.add(UNKNOWN.settle); remaining = null; }

  const asked = requests.filter((one) => one.operation === 'refund' && OPEN.includes(one.status));
  // Of one that the bank paid a part of in a dispute, only what is still missing goes out.
  const open = [...asked.map((one) => missing.get(one.id)?.missingCents ?? one.amount_cents), ...receipts.filter((one) => OPEN.includes(one.status) && !asked.some((ask) => ask.id === one.request_id)).map((one) => one.amount_cents)];
  const { waitsForPerson } = require('../paymentRefundService');
  // By its receipts: where a bank took more than was left, both don't fit into what the payment says went back.
  const returned = Math.max(sum(done, (one) => one.amount_cents), back - dispute.taken_cents);
  const steps = stepsOf(payment, done, { ...dispute, lost }, processing, sold);
  if (!steps) unknown.add(UNKNOWN.history);

  // Corrected before the payout, the payment has an own sale's terms since: the rest at those, less the rest as it was sold.
  const counting = !fixed || !remaining ? null : fees.toWallet(payment) ? fees.correctedCents(payment) : (splitAt(payment, back, processing)?.payee_cents ?? NaN) - remaining.payee_cents;
  if (fixed && remaining && !(Number.isSafeInteger(counting) && remaining.payee_cents + counting >= 0)) { unknown.add(UNKNOWN.settle); remaining = null; }

  // What the payee gives back of what it has had, a correction that came apart included. A debt isn't money that came back.
  const partOf = (sum) => Math.floor((sum * payment.amount_to_payee) / payment.amount_total);
  const wanted = !released || !remaining || (visit && !stored) ? null : !task ? Math.max(0, payment.amount_to_payee + fees.walletCents(payment) - remaining.payee_cents - (counting || 0)) : settlement || !back ? partOf(back) - partOf(basis) : null;
  if (released && task && back && !settlement && !recovery) unknown.add(UNKNOWN.history);
  const payeeOwed = payment.dispute ? Number(payment.dispute.owed_cents || 0) : 0;
  const due = recovery ? recovery.target_amount : wanted;
  if (recovery && wanted !== null && !payment.dispute && recovery.target_amount !== wanted) { unknown.add(UNKNOWN.settle); remaining = null; }
  const taken = { state: payeeOwed ? 'payee_owed' : !released || (!recovery && !(wanted > 0)) ? 'not_needed' : !recovery ? 'pending' : recovery.debt_amount > 0 ? 'owed' : 'recovered', target_cents: !released ? 0 : recovery || wanted !== null ? due : back ? null : 0,
    recovered_cents: recovery?.recovered_amount ?? 0, owed_cents: recovery?.debt_amount ?? (released && back ? wanted : 0), payee_owed_cents: payeeOwed };

  const undecided = dispute.state === 'open';
  if (undecided) unknown.add(UNKNOWN.dispute);
  const cardMoves = meta.card_fee_by === 'business' || (meta.tip_card_fee_by === 'business' && payment.tip_cents > 0);
  // Part of it went back, and the payee bears a card cost that isn't reported yet: `remaining` is an estimate, and no page shows it as what is paid.
  if (back && cardMoves && !gone && (visit ? !reported : processing.source === 'estimate') && !unknown.has(UNKNOWN.settle) && remaining?.gross_cents !== 0) unknown.add(UNKNOWN.cost);
  const kept = ['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial', 'refunded_full'].includes(payment.payment_status);
  return {
    v: VERSION, payment_id: payment.id, currency: payment.currency || 'usd', state: undecided ? 'disputed' : released && payment.payment_status !== 'refunded_full' ? 'paid_out' : stateOf(payment) || 'asked',
    terms: visit ? 'visit' : 'legacy', fee_basis: sold.fee_basis || null, fee_pct: sold.fee_pct ?? null, card_fee_by: sold.metadata?.card_fee_by || (payment.sold_type ? 'pantopus' : null),
    tax_collected_by: meta.tax_collected_by || null, processing: processing.source, settled: (kept || gone) && !undecided && !payeeOwed && !open.length && !unknown.size && (visit ? reported || gone || remaining.gross_cents === 0 : !cardMoves || processing.source !== 'estimate'),
    original, remaining: undecided ? null : remaining, ...(undecided ? { if_won: remaining } : {}),
    refund: { state: open.length ? (asked.some(waitsForPerson) ? 'needs_person' : 'open') : returned ? 'returned' : 'none', returned_cents: returned, open_cents: sum(open, (one) => one) },
    recovery: taken, dispute,
    // `paid_cents`: what of it came as an entry of its own in the wallet, 0 where it came with the payout.
    correction: fixed && { decided_cents: Number(fixed.cents), counting_cents: undecided || !remaining ? null : counting, paid_cents: fees.walletCents(payment), at: fixed.at },
    release: { state: released ? 'released' : 'waiting', at: payment.transfer_completed_at || null, in_wallet: released ? payment.in_wallet ?? null : false },
    steps, unknown: [...unknown],
  };
}

/** The same shape for a visitTax.quoteVisit, before anybody said yes. The card's cost is an estimate. */
function ofQuote(quote) {
  if (!quote?.terms) return null;
  const own = block({ gross: quote.chargeCents, tax: quote.terms.tax_cents, held: quote.withheldTaxCents, commission: quote.platformFeeCents, processing: quote.wholeCardFeeCents, card: quote.businessCardFeeCents, payee: quote.amountToPayeeCents });
  return own && { v: VERSION, payment_id: null, currency: 'usd', state: 'quote', terms: 'visit', fee_basis: quote.feeBasis, fee_pct: quote.feePct, card_fee_by: quote.cardFeeBorneBy, tax_collected_by: quote.taxCollectedBy,
    processing: 'estimate', settled: false, original: own, remaining: own, unknown: [] };
}

/**
 * What the customer gets back, with its tax, when `workCents` less work is owed: { ok: true, refund_cents, after } or { ok: false, code }. It
 * moves nothing. Give it the payment's PaymentRefundRequests and PaymentRefundReceipts: after a payout its status doesn't say that a refund is open.
 * The rest of the work has its own tax, to the nearest cent, so reductions one after the other end at nothing left.
 */
function afterReduction(payment, workCents, { requests = [], receipts = [] } = {}) {
  const no = (code) => ({ ok: false, code });
  const meta = payment.metadata || {};
  if (!refunds.hasVisitTerms(meta)) return no('NO_TERMS');
  if (!cents(workCents) || !workCents) return no('INVALID');
  if (payment.payment_status === 'refund_pending' && !isHoldGoingBack(payment)) return no('REFUND_OPEN');
  if (!['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial'].includes(payment.payment_status)) return no(payment.payment_status === 'disputed' ? 'DISPUTED' : 'NOT_TAKEN');
  const now = positionOf({ payment, requests, receipts });
  if (['open', 'needs_person'].includes(now.refund.state)) return no('REFUND_OPEN');
  if (now.dispute.state === 'open') return no('DISPUTED');
  if (!now.remaining) return no(UNKNOWN.settle);
  const work = now.remaining.work_cents - workCents;
  if (work < 0) return no('TOO_MUCH');
  // The tax of a smaller sum is never more than the tax of the larger one.
  const tax = Math.min(now.remaining.tax_cents, Math.floor((work * meta.tax_rate_bp + 5000) / 10000));
  const refund = now.remaining.gross_cents - work - tax;
  const after = splitAt(fees.asSold(payment), (payment.refunded_amount || 0) + refund, processingOf(payment));
  return after && after.work_cents === work ? { ok: true, refund_cents: refund, after } : no(UNKNOWN.settle);
}

/** The positions of these payments: Map(payment id => position). Throws when any of it can't be read: a part would look like all of it. */
async function ofPayments(ids) {
  const read = (table, columns = '*', key = 'payment_id') => shared.readByIds(ids, (some) => supabaseAdmin.from(table).select(columns).in(key, some).limit(1000), 50);
  const [payments, recoveries, settlements, requests, receipts] = await Promise.all([read('Payment', '*', 'id'), read('PaymentRefundRecovery'), read('PaymentWalletSettlement', 'payment_id, refund_basis_cents'),
    read('PaymentRefundRequest', 'id, payment_id, amount_cents, operation, status, provider_status, created_at'), read('PaymentRefundReceipt', 'provider_refund_id, payment_id, request_id, amount_cents, status, provider_created_at')]);
  const { markInWallet } = require('../businessStatement');
  await Promise.all([...new Set(payments.map((one) => one.payee_id).filter(Boolean))].map(async (payee) => {
    const mine = payments.filter((one) => one.payee_id === payee && isReleased(one));
    if (!mine.length) return;
    await markInWallet(payee, mine);
    for (const one of mine) one.in_wallet = Boolean(one.in_wallet);
  }));
  const byId = new Map(payments.map((one) => [one.id, one]));
  const missing = await require('../paymentRefundService').missingByRequest(requests.map((one) => ({ ...one, payment: byId.get(one.payment_id) })));
  const of = (rows, id) => rows.filter((one) => one.payment_id === id);
  return new Map(payments.map((payment) => [payment.id, positionOf({ payment, recovery: of(recoveries, payment.id)[0] || null, settlement: of(settlements, payment.id)[0] || null, requests: of(requests, payment.id), receipts: of(receipts, payment.id), missing })]));
}

module.exports = { VERSION, UNKNOWN, ofPayments, positionOf, ofQuote, afterReduction };
