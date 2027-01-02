const { isDeepStrictEqual } = require('util');
const db = require('../config/supabaseAdmin');
const snapshot = p => ({ id: p.id, payer_id: p.payer_id, payee_id: p.payee_id, gig_id: p.gig_id || null,
  payment_type: p.payment_type, amount_total: p.amount_total, amount_to_payee: p.amount_to_payee,
  currency: String(p.currency).toLowerCase(), intent_id: p.stripe_payment_intent_id || null,
  charge_id: p.stripe_charge_id || null, customer_id: p.stripe_customer_id || null, transfer_id: p.stripe_transfer_id || null });
const unavailable = () => Object.assign(new Error('Wallet settlement verification is unavailable.'), { statusCode: 503 });
// A captured poster-fault fee (metadata.gig_fee) settles only its worker share.
const { capturedFeeCents, feeWorkerShare } = require('../stripe/gigPaymentProof');
const publicReceipt = r => ({ id: r.id, paymentId: r.payment_id, status: r.status, amountCents: r.amount_cents,
  currency: r.currency, refundBasisCents: r.refund_basis_cents, createdAt: r.created_at });
/**
 * What a task's payment, a tip or a captured fee credits to its payee when `refundedCents` of it went back first: as settle_paid_gig_wallet_income and
 * settle_gig_fee_wallet_income reckon it. NaN when the terms don't fit together.
 */
function walletShare(payment, refundedCents = payment.refunded_amount || 0) {
  const feeCents = capturedFeeCents(payment);
  const goesBack = Number.isSafeInteger(refundedCents) && refundedCents >= 0
    ? Number(BigInt(refundedCents) * BigInt(payment.amount_to_payee) / BigInt(payment.amount_total)) : NaN;
  return feeCents === null ? payment.amount_to_payee - goesBack : refundedCents <= feeCents ? feeWorkerShare(payment, feeCents) - goesBack : NaN;
}
/** How much had gone back when the payee's share was last worked out anew (businessMoney/refunds, dispatch/payments, a Marketplace sale's payout): the share leaves that out. Of a row as shared.feesNow answers it. */
function refundedAtShare(payment) {
  const at = payment.metadata?.repriced_refunded_amount;
  return Number.isSafeInteger(at) && at > 0 ? Math.min(at, Number(payment.refunded_amount) || 0) : 0;
}
const partOf = (cents, part, whole) => Number((BigInt(Math.trunc(cents)) * BigInt(Math.trunc(part))) / BigInt(Math.trunc(whole)));
/**
 * The share for what has gone back now, which is less than when the stored one was worked out. Two ways to price a part are in use: the sale that is left, with
 * the tip, the tax and the delivery whole (businessMoney/refunds.repricedShare), and the same part of the first share (dispatch/payments.partRefundShare). The
 * one that gives the stored share is the one. share_after_late_win is the same in the database: what is owed is worked out by it.
 */
function afterLateWin(row, first) {
  const [then, now, was] = [row.metadata.repriced_refunded_amount, row.refunded_amount || 0, row.amount_to_payee];
  const bySale = (back) => {
    try { return require('./businessMoney/refunds').repricedShare({ ...row, refunded_amount: back }); } catch (_) { return null; }
  };
  const byPart = (back) => require('./dispatch/payments').partRefundShare({ ...row, refunded_amount: back });
  const priced = bySale(then)?.toPayeeCents === was ? bySale(now) : null;
  const cents = priced ? priced.toPayeeCents : byPart(then) === was ? byPart(now) : first - Math.ceil((now * (first - was)) / then);
  return { cents: Math.min(first, cents), priced };
}
/**
 * What the payee of a payment that was taken keeps of it, whatever went back and when: what their wallet is given for it less what it takes back
 * (settle_payment_refund_wallet), in cents. One rule for everything that says what somebody earned; payment_payee_keeps is the same in the database.
 * All of it back: nothing. Else the share, less the same part of it as of the money that was left when the share was worked out. A late or no-show fee keeps
 * its own rule, and so do a Crew Day visit with its own tax terms and a shop order whose tax Pantopus holds: theirs is priced again (`priced`). A Marketplace
 * item or a request that isn't paid out yet: what its payout gives (dispatch/payments.partRefundShare), to the nearest cent, and all that is left of a deposit.
 * A share worked out anew for what a bank had taken, and that came back since (a dispute won late): `afterLateWin`, also while staff still have to give the
 * payee the rest.
 */
function keptBy(row) {
  const payment = require('./businessMoney/shared').feesNow(row);
  const [total, share, back] = [payment.amount_total, payment.amount_to_payee, payment.refunded_amount].map((cents) => Number(cents) || 0);
  if (['refunded_full', 'refunded'].includes(payment.payment_status)) return { cents: 0, priced: null };
  // Its payer got the rest another way (dispatch/payments.js settleOutside): what goes back of it after that is Pantopus's part first.
  if (payment.metadata?.paid_outside) return { cents: Math.max(0, Math.min(total - back, payment.metadata.paid_outside.keeps_cents)), priced: null };
  const fee = capturedFeeCents(payment);
  if (fee !== null && total > 0) return { cents: Math.max(0, partOf(fee, share, total) - partOf(back, share, total)), priced: null };
  const before = refundedAtShare(payment);
  if (back <= before) return { cents: share, priced: null };
  if (back >= total) return { cents: 0, priced: null };
  const meta = payment.metadata || {};
  if (['listing_offer_checkout', 'dispatch'].includes(meta.type) && !payment.transfer_completed_at) return { cents: require('./dispatch/payments').partRefundShare(payment), priced: null };
  const refunds = require('./businessMoney/refunds');
  if ((refunds.hasVisitTerms(meta) || (payment.sold_type === 'catalog_order' && meta.tax_collected_by === 'pantopus'))
    && payment.fee_pct != null && (meta.card_fee_reported_at || !refunds.cardFeeOwedByBusiness(payment))) {
    try {
      const priced = refunds.repricedShare(payment);
      return { cents: priced.toPayeeCents, priced };
    } catch (_) { /* Its amounts don't fit together, and a person settles it: until then it is counted like any other. */ }
  }
  return payment === row ? { cents: share - partOf(back - before, share, total - before), priced: null } : afterLateWin(row, share);
}
const payeeKeeps = (payment) => keptBy(payment).cents;
/** What `payeeKeeps` reads of a payment. */
const KEPT_COLUMNS = 'gig_id, sold_type, tip_cents, fee_pct, amount_processing_fee, amount_total, amount_to_payee, refunded_amount, payment_status, transfer_completed_at, metadata';
async function readProjection(payment) {
  const unknown = { payee_release_status: 'unknown', wallet_settlement: null };
  // The late fee of a canceled task is looked at first (gigLateFee.js): its payer isn't offered to let the hold go meanwhile, and an app that knows the note says it.
  // (Whoever manages the task for them reads it too, so it doesn't say that somebody looks, or why.)
  if (payment?.metadata?.gig_fee?.state === 'open') return { ...unknown, release_note: 'The late fee isn’t settled yet. Once it is, the hold goes, or only the fee is charged.' };
  if (!payment) return unknown;
  const results = await Promise.all([
    db.from('PaymentWalletSettlement').select('*').eq('payment_id', payment.id).maybeSingle(),
    db.from('WalletTransaction').select('*').eq('payment_id', payment.id).in('type', ['gig_income', 'tip_income']).eq('direction', 'credit'),
    db.from('PaymentRefundReceipt').select('amount_cents,status').eq('payment_id', payment.id),
  ]);
  if (results.some(r => r.error)) throw unavailable();
  const settlement = results[0].data; const credits = results[1].data || [];
  const succeeded = (results[2].data || []).filter(r => r.status === 'succeeded');
  if (succeeded.some(r => !Number.isSafeInteger(r.amount_cents) || r.amount_cents <= 0)) return unknown;
  const refunds = succeeded.reduce((n, r) => n + r.amount_cents, 0);
  const termsValid = Number.isSafeInteger(payment.amount_total) && payment.amount_total >= 50
    && Number.isSafeInteger(payment.amount_to_payee) && payment.amount_to_payee >= 0
    && payment.amount_to_payee <= payment.amount_total && String(payment.currency).toLowerCase() === 'usd';
  if (!termsValid || refunds !== (payment.refunded_amount || 0) || refunds > payment.amount_total) return unknown;
  async function exactCredit(tx, amount) {
    if (!tx || tx.payment_id !== payment.id || tx.user_id !== payment.payee_id || tx.counterparty_id !== payment.payer_id
      || (tx.gig_id || null) !== (payment.gig_id || null) || tx.amount !== amount || tx.direction !== 'credit'
      || tx.type !== (payment.payment_type === 'tip' ? 'tip_income' : 'gig_income')) return false;
    const { data: wallet, error } = await db.from('Wallet').select('id,user_id,currency').eq('id', tx.wallet_id).maybeSingle();
    if (error) throw unavailable();
    return wallet?.user_id === payment.payee_id && String(wallet.currency).toLowerCase() === 'usd';
  }
  if (settlement) {
    const basis = settlement.refund_basis_cents;
    // A fee settlement credits the worker share of the fee less the share of any
    // part of the fee refunded before settlement (its refund basis).
    const expected = walletShare(payment, basis);
    if (!isDeepStrictEqual(settlement.frozen_payment, snapshot(payment)) || !Number.isSafeInteger(basis) || basis < 0 || basis > refunds
      || settlement.amount_cents !== expected
      || settlement.currency !== 'usd' || payment.stripe_transfer_id) return unknown;
    if (settlement.status === 'no_earnings') {
      return settlement.amount_cents === 0 && credits.length === 0 && !settlement.wallet_transaction_id
        ? { payee_release_status: 'no_earnings', wallet_settlement: publicReceipt(settlement) } : unknown;
    }
    if (settlement.status !== 'credited' || credits.length !== 1 || credits[0].id !== settlement.wallet_transaction_id
      || !(await exactCredit(credits[0], settlement.amount_cents))) return unknown;
    return { payee_release_status: 'wallet_credited', wallet_settlement: publicReceipt(settlement) };
  }
  // Historical exact full income is positive evidence of release, but GET
  // never manufactures a protected receipt or mutates that historical row.
  if (credits.length === 1 && !payment.stripe_transfer_id && await exactCredit(credits[0], payment.amount_to_payee)) {
    return { payee_release_status: 'wallet_credited', wallet_settlement: null };
  }
  if (credits.length || payment.transfer_status === 'wallet_credited') return unknown;
  if (payment.stripe_transfer_id) return { payee_release_status: 'external_transfer', wallet_settlement: null };
  if (payment.payment_status === 'transferred' || payment.payment_status === 'transfer_pending') return unknown;
  if (refunds === payment.amount_total) return { payee_release_status: 'no_earnings', wallet_settlement: null };
  if (!payment.stripe_payment_intent_id || !payment.stripe_customer_id) return unknown;
  return { payee_release_status: 'held', wallet_settlement: null };
}
async function settleWith(rpcName, payment) {
  const { data, error } = await db.rpc(rpcName, { p_payment_id: payment.id, p_expected: snapshot(payment) });
  if (error || !data) throw unavailable();
  if (data.error || !data.payment || !data.settlement) throw Object.assign(new Error('Wallet settlement needs verification.'), { code: data.error, statusCode: 409 });
  return data;
}
const settle = payment => settleWith('settle_paid_gig_wallet_income', payment);
// A cancelled task's poster-fault fee: the same fenced receipt and deliveries,
// crediting only the worker share of the captured fee.
const settleFee = payment => settleWith('settle_gig_fee_wallet_income', payment);
module.exports = { readProjection, settle, settleFee, snapshot, walletShare, refundedAtShare, keptBy, payeeKeeps, KEPT_COLUMNS };
