'use strict';

/**
 * A sale whose fee was corrected: it was charged as one that Pantopus brought, and Pantopus agreed that it was the business's own customer
 * (feeCases.js; the database's fee_case_decide made the correction and wrote metadata.fee_correction, once for ever).
 *
 *   paid 'payment'  it wasn't paid out yet: the payment itself has the terms of an own sale since, and its payout follows them.
 *   paid 'wallet'   it was paid out: the payment stays as it was, and the difference went to the same wallet as an entry of its own.
 *
 * One rule for every page that shows money: the sale stands at the fee it was sold at, in the month it was sold, and what came back is an amount of its
 * own on the day it was decided. So a month that is over never changes, and both together are what an own sale would have left.
 *
 * After a refund the amount is what is still corrected: a refund takes back its part of it, and all of a sale's money back leaves none
 * (fee_correction_kept in the database has the same steps).
 */

const logger = require('../../utils/logger');

const correctionOf = (payment) => payment?.metadata?.fee_correction || null;
const toWallet = (payment) => correctionOf(payment)?.paid === 'wallet';
const isFull = (p) => p.payment_status === 'refunded_full' || (p.refunded_amount || 0) >= p.amount_total;

/** The same payment at other terms, as if `back` had been refunded before its payout: refunds.repricedShare. */
function shareAt(p, terms, back) {
  const metadata = { ...p.metadata, card_fee_by: terms.card_fee_by, tip_card_fee_by: terms.tip_card_fee_by, card_fee_cents: correctionOf(p).card_fee_cents };
  for (const key of ['card_fee_by', 'tip_card_fee_by']) if (!metadata[key]) delete metadata[key];
  const priced = require('./refunds').repricedShare({ ...p, refunded_amount: back, fee_pct: terms.fee_pct, metadata });
  return { metadata, fee: priced.platformFeeCents, card: priced.businessCardFeeCents, net: priced.toPayeeCents };
}

/** The payment at the fee it was sold at. Any payment without a correction, and one that was corrected after its payout, is answered as it is. */
function asSold(p) {
  const fixed = correctionOf(p);
  if (!fixed || fixed.paid !== 'payment') return p;
  let was = { metadata: { ...p.metadata, card_fee_by: fixed.from.card_fee_by || undefined, tip_card_fee_by: fixed.from.tip_card_fee_by || undefined },
    fee: fixed.from.fee_cents, card: fixed.from.card_fee_cents, net: fixed.from.to_payee_cents };
  // A refund before the payout priced it again: at the old terms too. What isn't the business's (tax that Pantopus sends in) is the same at both.
  try {
    const { metadata, fee, card } = shareAt(p, fixed.from, Number(p.metadata.repriced_refunded_amount) || 0);
    // What the whole sale left, which counts again where a bank's take came back after the payout (shared.feesNow).
    if (metadata.original_to_payee_cents != null) {
      const whole = shareAt(p, fixed.from, 0);
      Object.assign(metadata, { original_platform_fee_cents: whole.fee, original_to_payee_cents: whole.net });
    }
    was = { metadata, fee, card, net: p.amount_to_payee + p.amount_platform_fee - fee + Number(p.metadata.business_card_fee_cents) - card };
  } catch (err) {
    logger.error('feeCorrection.sold_terms_unclear', { paymentId: p.id, error: err.message });
  }
  return { ...p, fee_basis: 'pantopus', fee_pct: fixed.from.fee_pct, amount_platform_fee: was.fee, amount_to_payee: was.net,
    metadata: { ...was.metadata, business_card_fee_cents: was.card } };
}

/** What is corrected of a payment now, in cents: 0 without a correction, and once all of it went back. */
function correctedCents(p) {
  const fixed = correctionOf(p);
  if (!fixed || isFull(p)) return 0;
  // Of what the business has at both terms now: also after a refund that came once it was paid out.
  const { lineOf } = require('../businessStatement');
  if (fixed.paid === 'payment') return lineOf(p).share - lineOf(asSold(p)).share;
  const { left_out_cents: leftOut, own_share_cents: own, from: { to_payee_cents: paid } } = fixed;
  const back = p.refunded_amount || 0;
  if (back === leftOut) return own - paid;
  // Less has gone back than at the payout: a bank's take came back.
  if (back < leftOut) {
    try { return shareAt(p, fixed.to, back).net - require('../walletSettlementService').payeeKeeps(p); } catch { return own - paid; }
  }
  const meta = p.metadata;
  const again = require('./refunds').hasVisitTerms(meta) || (p.sold_type === 'catalog_order' && meta.tax_collected_by === 'pantopus');
  const keeps = (share, terms) => {
    if (!again) return share - Math.floor(((back - leftOut) * share) / (p.amount_total - leftOut));
    try { return shareAt(p, terms, back).net; } catch { return 0; }
  };
  return keeps(own, fixed.to) - keeps(paid, fixed.from);
}

/** What the wallet got for it besides the payment's own share, before anything was taken back: for whoever adds up the wallet's entries. */
const walletCents = (p) => (toWallet(p) ? Number(correctionOf(p).cents) || 0 : 0);

module.exports = { correctionOf, toWallet, asSold, correctedCents, walletCents };
