'use strict';

/**
 * What the paper of a visit whose sales tax was determined says beyond any other receipt: the rate, each refund with the tax in it and its own
 * credit memo, and what is left. Only for such a visit (refunds.hasVisitTerms): of any other sale nobody wrote down what of a refund was tax.
 *
 * The receipt itself stays as it was charged. A credit memo is worked out from the charge and the refunds that were confirmed before it
 * ("Refund".refund_succeeded_at, which keeps the first time), and from nothing else: whatever comes later, its number and its sums stay. Only whether
 * the bank sent the money back is said as it stands. What a bank took in a dispute, which can still be won, is no credit of the seller: it stands on
 * the receipt without a memo, and then only the sum that is left is said, as what of it is tax isn't this paper's to decide.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const { money, readByIds } = require('../businessMoney/shared');
const { hasVisitTerms, splitVisit } = require('../businessMoney/refunds');
const returnedRefunds = require('../returnedRefunds');

const taxLabel = (rate) => `Sales tax, ${rate / 100}%`;
/** The memo's number: the receipt's, and a mark of this very refund, so that it stays the same whatever comes later. */
const numberOf = (reference, refundId) => `${reference}-${crypto.createHash('sha256').update(String(refundId)).digest('hex').slice(0, 6).toUpperCase()}`;

/** Work, its tax and both together, as the lines of a paper. `sign` -1 for what went back. */
function linesOf({ work, tax }, rate, label, { sign = 1, total }) {
  return [{ label, text: money(sign * work) }, ...(rate ? [{ label: taxLabel(rate), text: money(sign * tax) }] : []), { label: total, text: money(sign * (work + tax)), strong: true }];
}

/** What of a refund that the customer's bank sent back isn't with them, or null. */
function awayText(stand) {
  if (!stand) return null;
  return stand.owed >= stand.cents ? 'The bank sent this refund back.' : stand.owed > 0 ? `The bank sent ${money(stand.owed)} of it back.` : stand.again > 0 ? `The bank sent it back, and ${money(stand.again)} is being refunded again.`
    : stand.settled > 0 ? `The bank sent it back, and ${money(stand.settled)} was settled another way.` : null;
}

/**
 * { tax_label, tax_collected, moves, left, credits } for this payment, or null for one without such terms. Throws when its refunds can't be read.
 * `payment` is the one the receipt is written from, `reference` the receipt's own, `day` writes a time as a day.
 */
async function partsOf(payment, reference, day) {
  const meta = payment?.metadata || {};
  if (!hasVisitTerms(meta) || payment.tip_cents || meta.pretax_cents + meta.tax_cents !== payment.amount_total) return null;
  const rate = meta.tax_rate_bp;
  const parts = { tax_label: taxLabel(rate), tax_collected: meta.tax_collected_by === 'pantopus' && meta.tax_cents > 0, moves: [], left: [], credits: [] };
  if (!(payment.refunded_amount > 0) && !payment.returned) return parts;

  const position = (await require('../businessMoney/chargePosition').ofPayments([payment.id])).get(payment.id);
  // Refunds from before they had receipts: the total says what went back, and nobody knows in which parts.
  const steps = position?.steps;
  if (!steps?.length) return parts;
  const ids = steps.filter((one) => one.kind === 'refund').map((one) => one.refund_id);
  const refunds = await readByIds(ids, (some) => supabaseAdmin.from('Refund').select(returnedRefunds.FIELDS).in('stripe_refund_id', some));
  const byId = new Map(refunds.map((one) => [one.stripe_refund_id, one]));
  const given = refunds.reduce((total, one) => total + one.amount, 0);
  if (ids.some((id) => !Number.isFinite(Date.parse(byId.get(id)?.refund_succeeded_at))) || given > payment.amount_total) return parts;

  const memos = new Map();
  let left = payment.amount_total;
  for (const refund of [...refunds].sort((a, b) => Date.parse(a.refund_succeeded_at) - Date.parse(b.refund_succeeded_at) || (a.stripe_refund_id < b.stripe_refund_id ? -1 : 1))) {
    const before = splitVisit(left, rate);
    left -= refund.amount;
    const after = splitVisit(left, rate);
    const split = { work: before.work - after.work, tax: before.tax - after.tax };
    memos.set(refund.stripe_refund_id, { number: numberOf(reference, refund.stripe_refund_id), receipt: reference, total_cents: refund.amount, work_cents: split.work, tax_cents: split.tax,
      lines: linesOf(split, rate, 'Taken off the work', { sign: -1, total: 'Refunded' }), away_text: awayText(returnedRefunds.standOf(refund)) });
  }
  for (const step of steps) {
    const date = day(step.at);
    if (step.kind === 'dispute') parts.moves.push({ label: `Returned by your bank, ${date}`, text: money(-step.returned_cents) });
    else {
      // Its own sum, also where a bank had taken a part of the same money already.
      const memo = { ...memos.get(step.refund_id), at: step.at, date_text: date };
      parts.moves.push({ label: `Credit memo ${memo.number}, ${date}${memo.away_text ? ', sent back by the bank' : ''}`, text: money(-memo.total_cents) });
      parts.credits.push(memo);
    }
  }
  // While some of it isn't with them, what they paid in the end isn't settled.
  const byBank = steps.some((one) => one.kind === 'dispute');
  if (!payment.returned) parts.left = linesOf(splitVisit(payment.amount_total - payment.refunded_amount, rate), rate, 'Work after refunds', { total: 'Paid after refunds' }).slice(byBank ? -1 : 0);
  return parts;
}

module.exports = { partsOf };
