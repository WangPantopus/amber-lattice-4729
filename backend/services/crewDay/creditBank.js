'use strict';

/**
 * How a funded credit gets to a home's card and a bonus to a crew (docs/product/crew-day/credits-and-ways-to-pay.md, ./funds.js).
 *
 *  - A credit never changes what a card is asked for: the visit is held and charged as agreed, and the credit goes back to that card afterwards.
 *  - It is money that somebody else pays. The crew's share, the fee and the tax of the visit stay as they were agreed.
 *  - Before anything is asked a second time the bank is asked what it has: a lost answer, a repeated run and two servers never pay twice.
 *
 * `agreed` is false until the owner of payments has agreed how such a refund is told apart from one of the price: today every refund of a visit's
 * payment lowers the crew's share. Until then nothing here is asked, and no fund can promise anything.
 */

const RULES = { agreed: false };
const PURPOSE = 'crew_day_credit';
const TRIED = 100;
/** So often a card may refuse the same credit. */
const TRIES = 3;

const bank = () => {
  if (!RULES.agreed) throw Object.assign(new Error('Funded credits are not agreed with payments yet'), { code: 'CREDITS_NOT_READY' });
  return require('../../stripe/getStripeClient').getStripeClient();
};
/** The bank said no, as opposed to saying nothing. */
const refused = (err) => ['StripeInvalidRequestError', 'StripeCardError'].includes(err?.type);
const mine = (one, credit) => one.metadata?.purpose === PURPOSE && one.metadata?.credit_id === credit.id;
const about = (credit) => ({ purpose: PURPOSE, credit_id: credit.id, fund_id: credit.fund_id });
const group = (credit) => `${PURPOSE}_${credit.id}`;

/** What the bank has of a credit, also where its answer never came: { home, crew }, each an id or null. */
async function look(credit, payment) {
  const stripe = bank();
  const [refunds, transfers] = await Promise.all([payment ? stripe.refunds.list({ payment_intent: payment.stripe_payment_intent_id, limit: TRIED }) : { data: [] }, stripe.transfers.list({ transfer_group: group(credit), limit: TRIED })]);
  return { home: refunds.data.find((one) => mine(one, credit) && !['failed', 'canceled'].includes(one.status))?.id || null, crew: transfers.data.find((one) => mine(one, credit))?.id || null };
}

/** Back to the card that paid the visit: the refund's id. One that failed at the bank counts as none, and is asked for under the next number; null once the card refused it too often. */
async function toHome(credit, payment) {
  const stripe = bank();
  const { data } = await stripe.refunds.list({ payment_intent: payment.stripe_payment_intent_id, limit: TRIED });
  const asked = data.filter((one) => mine(one, credit));
  const there = asked.find((one) => !['failed', 'canceled'].includes(one.status));
  if (there) return there.id;
  if (asked.length >= TRIES) return null;
  const made = await stripe.refunds.create({ payment_intent: payment.stripe_payment_intent_id, amount: credit.home_cents, metadata: about(credit) }, { idempotencyKey: `${group(credit)}_home_${asked.length}` });
  if (['failed', 'canceled'].includes(made.status)) throw Object.assign(new Error('The bank refused the credit'), { type: 'StripeInvalidRequestError' });
  return made.id;
}

/** How a refund that was asked for stands: 'arrived', 'waits' (to a bank account it takes days), or false where the bank refused it, which it can do days after a yes. */
async function stands(refundId) {
  const { status } = await bank().refunds.retrieve(refundId);
  if (['failed', 'canceled'].includes(status)) return false;
  return status === 'succeeded' ? 'arrived' : 'waits';
}

/** To the crew's payout account: the transfer's id. */
async function toCrew(credit, accountId) {
  const stripe = bank();
  const { data } = await stripe.transfers.list({ transfer_group: group(credit), limit: TRIED });
  const there = data.find((one) => mine(one, credit));
  if (there) return there.id;
  return (await stripe.transfers.create({ amount: credit.crew_cents, currency: 'usd', destination: accountId, transfer_group: group(credit), metadata: about(credit) }, { idempotencyKey: `${group(credit)}_crew` })).id;
}

/** Takes a bonus back. Answers how much of it is back: nothing where the crew's account doesn't have it. The bank would take it all the same and leave the crew below zero, so its balance is read first. */
async function fromCrew(credit) {
  const stripe = bank();
  const sent = await stripe.transfers.retrieve(credit.crew_ref);
  if (sent.amount_reversed > 0) return Math.min(sent.amount_reversed, credit.crew_cents);
  const has = await stripe.balance.retrieve({}, { stripeAccount: typeof sent.destination === 'string' ? sent.destination : sent.destination.id });
  if ((has.available || []).filter((one) => one.currency === 'usd').reduce((sum, one) => sum + one.amount, 0) < credit.crew_cents) return 0;
  try {
    return (await stripe.transfers.createReversal(credit.crew_ref, { amount: credit.crew_cents, metadata: about(credit) }, { idempotencyKey: `${group(credit)}_crew_back` })).amount;
  } catch (err) {
    if (refused(err)) return 0;
    throw err;
  }
}

module.exports = { RULES, PURPOSE, refused, look, toHome, stands, toCrew, fromCrew };
