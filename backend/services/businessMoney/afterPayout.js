'use strict';

/**
 * A shop refunds a returned order after it was paid out for it: only from money that is there (S0 Money, January 2, 2027).
 *
 *  - What settle_payment_refund_wallet will take back from the shop's wallet is worked out here beforehand, by its own two rules, and nowhere else.
 *  - It is there when the wallet isn't frozen, nothing is owed, and what isn't held for a dispute or a tax ID covers it.
 *  - What a return waits for can't be withdrawn meanwhile (walletService.withdraw).
 */

const supabaseAdmin = require('../../config/supabaseAdmin');

const unavailable = () => Object.assign(new Error("We couldn't check this refund. Please try again."), { statusCode: 503, code: 'REFUND_CHECK_UNAVAILABLE' });
const one = async (query) => { const { data, error } = await query; if (error) throw unavailable(); return data; };

/** Whether this is a shop order's payment that was paid out to the shop's wallet, and can be refunded from it. */
const isPaidOut = (payment) => Boolean(payment?.transfer_completed_at) && payment.metadata?.type === 'catalog_order' && !payment.gig_id && !payment.dispute_id && !payment.stripe_transfer_id
  && ['transferred', 'refunded_partial'].includes(payment.payment_status) && payment.amount_total - (payment.refunded_amount || 0) > 0;

/** What a further refund of `cents` takes back from the shop's wallet. Null where it can't be said: then it isn't refunded here. */
async function takenBack(payment, cents) {
  const [credits, recovery] = await Promise.all([
    one(supabaseAdmin.from('WalletTransaction').select('amount, metadata').eq('payment_id', payment.id).eq('direction', 'credit').in('type', ['gig_income', 'tip_income'])),
    one(supabaseAdmin.from('PaymentRefundRecovery').select('recovered_amount, debt_amount').eq('payment_id', payment.id).maybeSingle()),
  ]);
  if (credits.length !== 1) return null;
  const before = recovery?.recovered_amount || 0;
  const refunded = (payment.refunded_amount || 0) + cents;
  if (payment.metadata?.tax_collected_by === 'pantopus') {
    const { data: share, error } = await supabaseAdmin.rpc('order_share_held_tax', { p_total: payment.amount_total, p_tip: payment.tip_cents, p_refunded: refunded,
      p_fee_pct: payment.fee_pct, p_processing: payment.amount_processing_fee, p_meta: payment.metadata });
    if (error) throw unavailable();
    return share === null ? null : Math.max(0, payment.amount_to_payee - Number(share) - before);
  }
  const leftOut = Number.isSafeInteger(credits[0].metadata?.refunded_cents) ? credits[0].metadata.refunded_cents : 0;
  if (leftOut >= payment.amount_total) return null;
  return Math.max(0, Math.floor(((refunded - leftOut) * payment.amount_to_payee) / (payment.amount_total - leftOut)) - before);
}

/** What is free in this wallet, after what is owed was paid from it. 0 while any is owed, or while it is frozen. */
async function freeBalance(userId) {
  const wallets = require('../walletService');
  if ((await wallets.collectDebts(userId)).remaining > 0) return 0;
  const [wallet, hold, rewards] = await Promise.all([wallets.getWallet(userId), wallets.getDisputeHold(userId), require('../campaignMoney/earn').rewardHold(userId, { fresh: true })]);
  return !wallet || wallet.frozen ? 0 : Math.max(0, Number(wallet.balance || 0) - hold.cents - rewards.cents);
}

/** Refuses a refund the shop's wallet doesn't cover (409 RETURN_WAITS, `shortCents`), or one that can't be worked out. */
async function assertCovered(payment, cents) {
  const needs = await takenBack(payment, cents).catch((err) => { throw err.statusCode ? err : unavailable(); });
  if (needs === null) throw Object.assign(new Error('Pantopus has to look at this refund.'), { statusCode: 409, code: 'REFUND_NEEDS_PANTOPUS' });
  const free = await freeBalance(payment.payee_id);
  if (free < needs) throw Object.assign(new Error('The refund waits for the balance.'), { statusCode: 409, code: 'RETURN_WAITS', shortCents: needs - free });
}

/** What the returns this person's shop has back still need from the wallet: not withdrawable until they are refunded. */
async function heldForReturns(userId) {
  const rows = await one(supabaseAdmin.from('AgentRequest').select('outcome').eq('kind', 'order_return').eq('status', 'waiting').eq('subject->>id', userId).eq('outcome->>state', 'refunding').limit(500));
  if (!rows.length) return { cents: 0, count: 0 };
  const orders = await one(supabaseAdmin.from('BusinessOrder').select('id, payment_id').in('id', rows.map((row) => row.outcome.order_id)));
  const paymentIds = orders.map((order) => order.payment_id).filter(Boolean);
  const payments = paymentIds.length ? await one(supabaseAdmin.from('Payment').select('*').in('id', paymentIds)) : [];
  let cents = 0;
  for (const { outcome } of rows) {
    const payment = payments.find((row) => row.id === orders.find((order) => order.id === outcome.order_id)?.payment_id);
    // Not known exactly: never too little, the whole refund.
    if (isPaidOut(payment)) cents += (await takenBack(payment, Math.min(outcome.back.cents, payment.amount_total - (payment.refunded_amount || 0)))) ?? outcome.back.cents; // eslint-disable-line no-await-in-loop -- few
  }
  return { cents, count: rows.length };
}

module.exports = { isPaidOut, takenBack, freeBalance, assertCovered, heldForReturns };
