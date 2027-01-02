// Proof used at paid-gig boundaries. Client outcomes and local status alone do
// not establish that the exact payer authorized the agreed worker and amount.
function conflict(message = 'Payment does not match this gig') {
  return Object.assign(new Error(message), { statusCode: 409, code: 'payment_proof_required' });
}
// What Stripe says of an intent that nobody paid: nothing is held and nothing is on its way.
const NEVER_PAID = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action', 'canceled']);
function providerId(value) { return typeof value === 'object' ? value?.id : value; }
// Who a payment's intent names as its payer: the account, or a guest (services/guestCheckout.js) by their reference, which
// the intent keeps naming after the purchase is saved to an account.
function payerRefOf(payment) {
  return payment?.is_guest && payment.metadata?.guest_ref ? `guest:${payment.metadata.guest_ref}` : payment?.payer_id;
}
function assertPaymentTerms(payment, terms) {
  if (!payment || !terms || payment.payment_type !== 'gig_payment'
      || payment.gig_id !== terms.gigId || payment.payer_id !== terms.payerId
      || payment.payee_id !== terms.payeeId || payment.amount_total !== terms.amount
      || !Number.isSafeInteger(terms.amount) || terms.amount < 50
      || String(payment.currency).toLowerCase() !== 'usd'
      || !payment.stripe_customer_id || !payment.stripe_payment_intent_id
      || (payment.refunded_amount || 0) !== 0) throw conflict();
  return payment;
}
function assertIntentBinding(payment, intent) {
  if (!intent || intent.id !== payment.stripe_payment_intent_id
      || intent.capture_method !== 'manual'
      || intent.amount !== payment.amount_total
      || String(intent.currency).toLowerCase() !== String(payment.currency).toLowerCase()
      || providerId(intent.customer) !== payment.stripe_customer_id
      || intent.metadata?.payer_id !== payerRefOf(payment)
      || intent.metadata?.payee_id !== payment.payee_id
      || (payment.gig_id && intent.metadata?.gig_id !== payment.gig_id)
      || (payment.metadata?.acceptance_attempt_id
          && intent.metadata?.acceptance_attempt_id !== payment.metadata.acceptance_attempt_id)) throw conflict();
  return intent;
}
function assertAuthorizedIntent(payment, intent) {
  assertIntentBinding(payment, intent);
  if (intent.status !== 'requires_capture' || intent.amount_capturable !== payment.amount_total) {
    throw conflict('The agreed payment must be authorized before continuing');
  }
  return intent;
}
function assertCapturedIntent(payment, intent) {
  assertIntentBinding(payment, intent);
  if (intent.status !== 'succeeded' || intent.amount_received !== payment.amount_total
      || !providerId(intent.latest_charge)) throw conflict('The agreed payment has not been captured');
  const charge = typeof intent.latest_charge === 'object' ? intent.latest_charge : null;
  if (charge && (charge.captured !== true || charge.paid !== true
      || charge.amount !== payment.amount_total || providerId(charge.payment_intent) !== intent.id)) {
    throw conflict('The charge does not prove the agreed capture');
  }
  return intent;
}
// This private transaction field is never part of any existing client DTO. Neither is the tip relay's state
// (metadata.gig_tip_delivery_v1): its device receipts are the payee's push registrations, and the payer reads this row.
// What the bank said and what staff did about a dispute (services/disputeDesk.js) is for staff.
function publicPayment(payment) {
  if (!payment) return payment;
  const { gig_completion_original: _original, dispute: _dispute, ...visible } = payment;
  // That a late fee is looked at, or was waived for a private reason, is told to whoever canceled, in the answer to their own request, and to nobody by a payment.
  if (isFeeOpen(visible) || visible.metadata?.gig_fee?.reason === 'WAIVED') {
    const { gig_fee: _lateFee, ...metadata } = visible.metadata;
    visible.metadata = metadata;
  }
  if (visible.metadata?.gig_tip_delivery_v1) {
    const { gig_tip_delivery_v1: _delivery, ...metadata } = visible.metadata;
    visible.metadata = metadata;
  }
  // Who at Pantopus corrected a fee, and why, is for the business's own page alone (services/businessMoney/feeCorrection.js).
  if (visible.metadata?.fee_correction) {
    const { fee_correction: _corrected, ...metadata } = visible.metadata;
    visible.metadata = metadata;
  }
  // Nor what staff wrote down as paid another way, and who did (services/dispatch/payments.js): the request's own page says it in words.
  if (visible.metadata?.paid_by_hand || visible.metadata?.paid_outside) {
    const { paid_by_hand: _byHand, paid_outside: _outside, ...metadata } = visible.metadata;
    visible.metadata = metadata;
  }
  return visible;
}
// What a sale costs its seller is the seller's alone: the buyer of an item reads what they pay, and nothing of the fee.
const SELLER_PRIVATE_FIELDS = ['amount_platform_fee', 'amount_to_payee', 'amount_processing_fee', 'fee_pct'];
// Checkout, payment history and Ask share this boundary for seller-paid fees.
const isItemSale = (metadata) => metadata?.type === 'catalog_order'
  || metadata?.type === 'listing_offer_checkout'
  || (metadata?.type === 'dispatch' && metadata.item_sale === 'true');
function payerPayment(payment) {
  const visible = publicPayment(payment);
  if (!isItemSale(visible?.metadata)) return visible;
  const { fee_rate: _rate, ...metadata } = visible.metadata;
  return Object.fromEntries(Object.entries({ ...visible, metadata }).filter(([key]) => !SELLER_PRIVATE_FIELDS.includes(key)));
}
// The payer's instrument, provider identities and risk review belong to the payer (and anyone
// acting for them). The payee reads the same payment without them, and without the fee
// receipt (metadata.gig_fee: the fee's provider charge and request ids); publicGigFee is
// the payee's fee contract.
const PAYER_PRIVATE_FIELDS = ['stripe_customer_id', 'stripe_payment_intent_id', 'stripe_setup_intent_id',
  'stripe_charge_id', 'stripe_payment_method_id', 'tip_payment_intent_id', 'payment_method_brand',
  'payment_method_last4', 'risk_band', 'failure_code', 'failure_message'];
// While somebody looks at a late fee the hold stays (services/gigLateFee.js). That is its payer's to know: for the payee it is canceled, as after any cancellation.
const isFeeOpen = payment => payment?.metadata?.gig_fee?.state === 'open';
// What staff paid them by hand (services/dispatch/payments.js) is paid, though our own payout never was.
const statusForPayee = payment => (isFeeOpen(payment) ? 'canceled' : payment?.metadata?.paid_by_hand && payment.payment_status === 'captured_hold' ? 'transferred' : payment?.payment_status);
function payeePayment(payment) {
  const visible = publicPayment(payment);
  if (!visible) return visible;
  for (const field of PAYER_PRIVATE_FIELDS) delete visible[field];
  // That Pantopus held it by itself is between the buyer and Pantopus. A helper who was booked that way learns nothing of the home before its address is theirs to read.
  if (visible.metadata?.agent_attempt_id || visible.metadata?.was_automatic) {
    delete visible.home_id;
    const { agent_attempt_id: _attempt, was_automatic: _was, hold_stopped_at: _stopped, hold_stop_told_at: _told, leaving_until: _leaving, ...metadata } = visible.metadata;
    visible.metadata = metadata;
  }
  visible.payment_status = statusForPayee(payment);
  if (isFeeOpen(payment)) {
    if (visible.payee_release_status) visible.payee_release_status = 'held';
    delete visible.release_note;
  }
  if (visible.metadata?.gig_fee) {
    const { gig_fee: _feeReceipt, ...metadata } = visible.metadata;
    visible.metadata = metadata;
  }
  return visible;
}
// A poster-fault fee captured from the hold (metadata.gig_fee, recorded only by
// the fee transactions). Settlement credits the worker share of the fee alone.
function capturedFeeCents(p) {
  const fee = p?.metadata?.gig_fee;
  return fee?.state === 'captured' && Number.isSafeInteger(fee.fee_cents) && fee.fee_cents > 0 ? fee.fee_cents : null;
}
const feeWorkerShare = (p, feeCents) => Number(BigInt(feeCents) * BigInt(p.amount_to_payee) / BigInt(p.amount_total));
// Client contract for a charged fee; provider and request identities stay private.
function publicGigFee(p) {
  const feeCents = capturedFeeCents(p);
  if (feeCents === null || !Number.isSafeInteger(p.amount_total) || !Number.isSafeInteger(p.amount_to_payee)
    || p.amount_total < 50 || feeCents >= p.amount_total || p.amount_to_payee < 0 || p.amount_to_payee > p.amount_total) return null;
  const fee = p.metadata.gig_fee;
  if (!['poster_no_show', 'late_cancel'].includes(fee.kind) || fee.released_cents !== p.amount_total - feeCents) return null;
  return { kind: fee.kind, fee_cents: feeCents, released_cents: fee.released_cents, worker_share_cents: feeWorkerShare(p, feeCents) };
}
// The amounts a payment history row shows: a charged poster-fault fee moved only
// the fee (payer) and later its worker share (payee), never the authorized amount. Once
// a part went back, or what a bank had taken came back, the payee's row shows what they keep (`keeps`: walletSettlementService.payeeKeeps). Whoever needs only the payer's sum leaves `keeps` out.
function paymentRowAmounts(p, keeps) {
  const fee = publicGigFee(p);
  const part = (p?.refunded_amount > 0 || p?.metadata?.repriced_refunded_amount > 0) && p.amount_to_payee > 0 && p.refunded_amount < (fee?.fee_cents ?? p.amount_total) && p.payment_status !== 'refunded_full';
  if (keeps && part) return { payerCents: fee?.fee_cents ?? p.amount_total, payeeCents: Math.max(0, keeps(p)) };
  if (fee) return { payerCents: fee.fee_cents, payeeCents: fee.worker_share_cents };
  return { payerCents: Number(p?.amount_total || 0) || 0, payeeCents: Number(p?.amount_to_payee ?? p?.amount_total ?? 0) || 0 };
}
module.exports = { NEVER_PAID, statusForPayee, publicPayment, payerPayment, payeePayment, conflict, providerId, payerRefOf, assertPaymentTerms, assertIntentBinding, assertAuthorizedIntent, assertCapturedIntent,
  capturedFeeCents, feeWorkerShare, publicGigFee, paymentRowAmounts, isItemSale };
