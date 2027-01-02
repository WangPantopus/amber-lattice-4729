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
/** A no that is about this moment and not about the card: asked again later. */
const LATER = ['balance_insufficient', 'insufficient_funds', 'lock_timeout'];

const bank = () => {
  if (!RULES.agreed) throw Object.assign(new Error('Funded credits are not agreed with payments yet'), { code: 'CREDITS_NOT_READY' });
  return require('../../stripe/getStripeClient').getStripeClient();
};
/** The bank said no, as opposed to saying nothing. */
const refused = (err) => ['StripeInvalidRequestError', 'StripeCardError'].includes(err?.type) && !require('../../stripe/noAnswer').isNoAnswer(err);
const mine = (one, credit) => one.metadata?.purpose === PURPOSE && one.metadata?.credit_id === credit.id;
const about = (credit) => ({ purpose: PURPOSE, credit_id: credit.id, fund_id: credit.fund_id });
const group = (credit) => `${PURPOSE}_${credit.id}`;

const uncertain = () => Object.assign(new Error('The credit needs another check before anything can be sent.'), { code: 'CREDIT_UNCERTAIN' });
// Its refund is on the way: neither sent nor not sent, until its bank answers.
const onItsWay = () => Object.assign(new Error('The refund of this credit is still on its way.'), { code: 'CREDIT_PENDING' });
// Nothing was sent, and no payment of the visit has as much left.
const noRoom = () => Object.assign(new Error('No payment has enough left for this credit.'), { code: 'CREDIT_NO_ROOM' });
const idOf = value => typeof value === 'string' ? value : value?.id;

// An incomplete page, a mismatched result or two results never mean "nothing
// sent". Reject these before either sending again or crediting a return.
function history(page, credit, part, destination) {
  if (page?.has_more !== false || !Array.isArray(page.data)) throw uncertain();
  const rows = page.data.filter(row => row?.metadata?.credit_id === credit.id || row?.id === credit[part + '_ref']);
  if (rows.length > 1) throw uncertain();
  return rows.length ? checked(rows[0], credit, part, destination) : null;
}
function checked(row, credit, part, destination) {
  if (!row?.id || !mine(row, credit) || row.metadata.fund_id !== credit.fund_id || row.currency !== 'usd' ||
      row.amount !== credit[part + '_cents'] || (credit[part + '_ref'] && row.id !== credit[part + '_ref'])) throw uncertain();
  if (part === 'home') {
    if (destination && idOf(row.payment_intent) !== destination) throw uncertain();
    if (!['failed', 'canceled', 'pending', 'requires_action', 'succeeded'].includes(row.status)) throw uncertain();
  } else if (row.transfer_group !== group(credit) || !idOf(row.destination) ||
      (destination && idOf(row.destination) !== destination)) throw uncertain();
  return row;
}
const failed = row => ['failed', 'canceled'].includes(row.status);

// A different invoice can have the largest remaining amount after a refund.
// Reconcile every original payment before choosing one again.
async function priorRefund(credit, payments) {
  if (!payments.length || payments.some(p => !p.stripe_payment_intent_id)) throw uncertain();
  const rows = await Promise.all(payments.map(async p => {
    const intent = p.stripe_payment_intent_id;
    return history(await bank().refunds.list({ payment_intent: intent, limit: TRIED }), credit, 'home', intent);
  }));
  const matches = rows.filter(Boolean);
  if (matches.length > 1 || (!matches.length && credit.home_ref)) throw uncertain();
  return matches[0] || null;
}

async function priorTransfer(credit, accountId) {
  const page = await bank().transfers.list({ transfer_group: group(credit), limit: TRIED });
  const row = history(page, credit, 'crew', accountId);
  if (!row && credit.crew_ref) throw uncertain();
  return row;
}

/** Only a completed refund counts when reversing a credit. */
async function look(credit, payments) {
  const [home, crew] = await Promise.all([priorRefund(credit, payments), credit.crew_cents ? priorTransfer(credit) : null]);
  if (home && !failed(home) && home.status !== 'succeeded') throw onItsWay();
  return { home: home?.status === 'succeeded' ? home.id : null, crew: crew?.id || null };
}

async function toHome(credit, payment, payments) {
  const there = await priorRefund(credit, payments);
  if (there) return failed(there) ? null : there.id;
  if (!payment) throw noRoom();
  const intent = payment.stripe_payment_intent_id;
  try {
    const result = await bank().refunds.create({ payment_intent: intent, amount: credit.home_cents, metadata: about(credit) }, { idempotencyKey: `${group(credit)}_home` });
    const made = checked(result, credit, 'home', intent);
    return failed(made) ? null : made.id;
  } catch (err) {
    if (refused(err) && !LATER.includes(err.code)) return null;
    throw err;
  }
}

async function stands(credit, refundId) {
  const result = await bank().refunds.retrieve(refundId);
  const row = checked(result, credit, 'home');
  if (row.id !== refundId) throw uncertain();
  if (failed(row)) return false;
  return row.status === 'succeeded' ? 'arrived' : 'waits';
}

async function toCrew(credit, accountId) {
  const there = await priorTransfer(credit, accountId);
  if (there) {
    if (there.reversed || there.amount_reversed) throw uncertain();
    return there.id;
  }
  const made = await bank().transfers.create({ amount: credit.crew_cents, currency: 'usd', destination: accountId, transfer_group: group(credit), metadata: about(credit) }, { idempotencyKey: `${group(credit)}_crew` });
  return checked(made, credit, 'crew', accountId).id;
}

/** Takes a bonus back. Answers how much of it is back: nothing where the crew's account doesn't have it. The bank would take it all the same and leave the crew below zero, so its balance is read first. */
async function fromCrew(credit) {
  const stripe = bank();
  const sent = checked(await stripe.transfers.retrieve(credit.crew_ref), credit, 'crew');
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

module.exports = { RULES, PURPOSE, refused, history, look, toHome, stands, toCrew, fromCrew };
