'use strict';

/**
 * The money said before it moves (money loop, December 3): what the sender of an invoice or a person's request will
 * get, from the same pricing the payment uses (stripeService.priceSale), so the lines on the send form are the
 * payment's own:
 *
 *   Customer pays                               $160.00
 *   Pantopus keeps (your own customer, 2%)      −$3.20
 *   Card fee, estimated                         −$4.94
 *   You get                                     $151.86
 *   Paid out 48 hours after they pay.
 *
 * Who brought the customer sets the rate (shared.feeBasisFor): a business's own customer pays Pantopus 2% plus the
 * card fee (0% in a founding business's first year); a customer Pantopus brought (a task, or a new customer who found the
 * business on the Business Map, in Search, in a Business Moment or a Pulse reply and was quoted) pays the business's
 * full rate with the card fee included. A person's request is always the "own" rate: 2% plus the card fee. A tip is never in
 * the quote (it all goes to the business). The payer never pays a fee on top.
 */

const shared = require('./shared');

const stripeService = () => require('../../stripe/stripeService');

const PAYOUT_TEXT = 'Paid out 48 hours after they pay.';

function line(key, label, cents, { negative = false } = {}) {
  const signed = negative ? -cents : cents;
  return { key, label, cents: signed, text: shared.money(signed) };
}

/**
 * The quote for a sale of `amountCents` (before tax) with `taxCents` of pass-through tax, received by `payeeUserId`
 * (the business, or the person asking). `person` for a person's request; `payLink` for a link anyone can pay, which is
 * priced as the link's payment is unless it collects a booking deposit's balance. Throws on a pricing error.
 */
async function senderQuote({ payeeUserId, amountCents, taxCents = 0, basis = 'own', person = false, payLink = false, soldType }) {
  const sale = soldType ?? (payLink ? 'pay_link' : 'invoice');
  const priced = await stripeService().priceSale({ businessUserId: payeeUserId, soldType: sale, amountCents, basis, taxCents });
  const pct = Number(priced.feePct);
  const pctText = `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`;
  const cardFee = priced.cardFeeBorneBy === 'business' ? priced.businessCardFeeCents : 0;
  let reason;
  if (person) reason = `Pantopus keeps ${pctText}`;
  else if (sale === 'pay_link' && pct > 0) reason = `Payment link: ${pctText}`;
  else if (priced.feeBasis === 'own') reason = pct === 0 ? 'Founding business, first year: 0%' : `Your own customer: ${pctText}`;
  else reason = `A customer Pantopus brought: ${pctText}`;
  const keepsLabel = person ? `Pantopus keeps (${pctText})`
    : sale === 'pay_link' && pct > 0 ? `Pantopus keeps (payment link, ${pctText})`
    : priced.feeBasis === 'own' ? (pct === 0 ? 'Pantopus keeps (founding year, 0%)' : `Pantopus keeps (your own customer, ${pctText})`)
      : `Pantopus keeps (a customer Pantopus brought, ${pctText})`;
  const lines = [
    line('customer_pays', person ? 'They pay' : 'Customer pays', priced.chargeCents),
    line('pantopus_fee', keepsLabel, priced.platformFeeCents, { negative: true }),
    cardFee > 0
      ? line('card_fee', 'Card fee, estimated', cardFee, { negative: true })
      : { key: 'card_fee', label: 'Card fee: Pantopus pays it', cents: 0, text: shared.money(0) },
    line('you_get', 'You get', priced.amountToPayeeCents),
  ];
  return {
    customer_pays_cents: priced.chargeCents,
    customer_pays_text: shared.money(priced.chargeCents),
    fee_basis: priced.feeBasis,
    fee_pct: pct,
    fee_reason: reason,
    pantopus_fee_cents: priced.platformFeeCents,
    pantopus_fee_text: shared.money(priced.platformFeeCents),
    card_fee_cents: cardFee,
    card_fee_text: shared.money(cardFee),
    card_fee_note: cardFee > 0 ? 'Card fee, estimated (2.9% + 30¢)' : 'Pantopus pays the card fee',
    you_get_cents: priced.amountToPayeeCents,
    you_get_text: shared.money(priced.amountToPayeeCents),
    payout_text: PAYOUT_TEXT,
    lines,
  };
}

/**
 * The business's fee rule, for the Money screen and the founding banner: what its own customers and a customer
 * Pantopus brought cost it, in words. Throws on a read error.
 */
async function feeRule(businessUserId) {
  const svc = stripeService();
  const [rate, founding] = await Promise.all([svc.getEffectiveFeeRate(businessUserId), svc._inFoundingYear(businessUserId)]);
  const ownRate = (soldType) => svc.saleRate({ soldType, basis: 'own', businessRate: Number(rate), founding }).feePct;
  const ownPct = ownRate('invoice');
  const pantopusPct = Number(rate);
  const own = `For your own customers${founding ? ' in your founding year' : ''}, you pay ${ownPct}% on invoices, `
    + `${ownRate('pay_link')}% on payment links and at your counter, ${ownRate('booking')}% on paid bookings, `
    + `${ownRate('package')}% on session packages and ${ownRate('plan_spot')}% on plan spots, plus the card fee.`
    + (founding ? ` After your first year, the standard invoice rate is ${svc.saleRate({ soldType: 'invoice', basis: 'own', businessRate: svc.standardRatePct }).feePct}% plus the card fee.` : '');
  const { FOUNDING_FEE_CAP_PCT } = require('../../utils/businessConstants');
  return {
    own_pct: ownPct,
    pantopus_pct: pantopusPct,
    founding_year: Boolean(founding),
    text: `${own} A customer Pantopus brought: ${pantopusPct}%, card fee included. ${PAYOUT_TEXT}`,
    // What founding gives, for a business that isn't founding yet (the founding banner).
    founding_text: `For their first year, founding businesses pay 0% on their own customers and at most ${FOUNDING_FEE_CAP_PCT}% on customers Pantopus brings.`,
  };
}

module.exports = { senderQuote, feeRule, PAYOUT_TEXT };
