// Durable refunds: provider effects have one frozen operation and local success
// is recorded only from exact provider evidence. GET history never calls Stripe.
const { randomUUID, createHash } = require('crypto');
const db = require('../config/supabaseAdmin');
const { getStripeClient } = require('../stripe/getStripeClient');
const { providerId, payerRefOf, capturedFeeCents, publicGigFee } = require('../stripe/gigPaymentProof');
const stripe = getStripeClient();
const STATUSES = new Set(['pending', 'requires_action', 'succeeded', 'failed', 'canceled']);
const REASONS = new Set(['duplicate', 'fraudulent', 'requested_by_customer', 'work_not_completed', 'other']);
const fail = (message, statusCode = 409, code = 'refund_conflict') => Object.assign(new Error(message), { statusCode, code });
const { snapshot, readProjection } = require('./walletSettlementService');
const logger = require('../utils/logger');
const returnedRefunds = require('./returnedRefunds');
const FEE_REFUND_MESSAGE = "Cancellation and no-show fees can't be refunded in the app. Contact support.";
const FEE_OPEN_MESSAGE = 'The late fee isn’t settled yet. Once it is, the hold goes, or only the fee is charged.';
const NON_GIG_REFUND_MESSAGE = "This payment can't be refunded directly here. Use its cancellation flow or contact support.";
// 'dispatch': a dispatch's own payment (services/dispatch/payments.js) is given back by the dispatch's own flow only.
const NON_SELF_REFUNDABLE_META_TYPES = new Set(['invoice_payment', 'listing_offer_checkout', 'support_train_gift_fund', 'catalog_order', 'dispatch']);
function isPayerSelfRefundable(payment) {
  return Boolean(
    payment
    && payment.payment_type === 'gig_payment'
    && payment.gig_id
    && (!payment.sold_type || payment.sold_type === 'task')
    && !NON_SELF_REFUNDABLE_META_TYPES.has(payment.metadata?.type),
  );
}
/** Staff wrote down that they paid its payee themselves (dispatch/payments.js writePaidByHand): only what is still the payer's goes back. Asked where a refund begins, with the payment locked. */
const paidByHandWords = (owedCents) => (owedCents > 0
  ? `The Pantopus team paid the payee their part by hand, as they wrote down. Only ${require('./businessMoney/shared').money(owedCents)} of this payment still has to go back. A bigger refund would pay the rest out a second time, so none was sent.`
  : 'The Pantopus team paid this money to its payee by hand, as they wrote down. A refund would pay it out a second time, so none was sent.');
async function rpc(name, args) {
  const { data, error } = await db.rpc(name, args);
  if (error || !data) throw Object.assign(fail('Refund progress could not be saved. Retry the same request.', 503, 'refund_save_pending'), { dbCode: error?.code || null });
  if (data.error) {
    const status = data.error === 'NOT_FOUND' ? 404 : ['FORBIDDEN', 'SUPPORT_REQUIRED'].includes(data.error) ? 403 : 409;
    const err = fail(data.error === 'SUPPORT_REQUIRED' ? (data.reason === 'GIG_FEE_OPEN' ? FEE_OPEN_MESSAGE : data.reason === 'GIG_FEE' ? FEE_REFUND_MESSAGE
      : 'Payment has been released to the worker. Contact support for a refund.') :
      data.error === 'PAID_BY_HAND' ? paidByHandWords(data.owed_cents) : `Refund could not continue (${data.error}).`, status, data.error);
    if (data.request) { err.refundRequest = publicRequest(data.request); err.refundRow = data.request; }
    throw err;
  }
  return data;
}
async function paymentById(id) {
  const { data, error } = await db.from('Payment').select('*').eq('id', id).maybeSingle();
  if (error) throw fail('Payment recovery is unavailable.', 503);
  if (!data) throw fail('Payment not found.', 404);
  return data;
}
async function assertActor(payment, actorId, actorMode) {
  if (actorMode === 'payer' && actorId === payment.payer_id) return;
  if (actorMode === 'policy') return; // only internal cancellation callers select this mode
  if (actorMode === 'admin') {
    const { data, error } = await db.from('User').select('role').eq('id', actorId).maybeSingle();
    if (error) throw fail('Refund authorization is unavailable.', 503);
    if (data?.role === 'admin') return;
  }
  throw fail('Access denied.', 403);
}
function publicRequest(r, actor = null) {
  // A business's note is stored on a policy request. Only the author of a
  // payer or support request needs their original text for a cold retry.
  const retryActor = Boolean(actor?.id) && r.actor_id === actor.id && r.actor_mode === actor.mode
    && (actor.mode === 'payer' || actor.mode === 'admin');
  return { requestId: r.id, paymentId: r.payment_id, operation: r.operation, amountCents: r.amount_cents,
    currency: r.currency, status: r.status, providerRefundId: r.provider_refund_id || null,
    canRetry: retryActor && (r.requested_amount === null || r.requested_amount >= 50)
      && ['pending', 'requires_action'].includes(r.status), reversalStatus: r.reversal_status,
    // Retain the original input so cold retries do not change an omitted amount
    // into a different explicit-amount operation.
    requestedAmountCents: r.requested_amount, reason: r.reason, description: retryActor ? r.description || null : null,
    // Nothing more is sent by itself: somebody at Pantopus looks at it.
    waitsForPerson: waitsForPerson(r) };
}
// The hold of a task that somebody has taken is there for their work: it isn't let go on its own. Before the start the
// way back is calling the task off, with its terms; after the start it is charged once the work is confirmed, by the
// poster or three days after "done" without an answer (services/gigConfirm.js). Support (actor mode 'admin') and the task's own steps
// ('policy') aren't held back.
// Once the poster has confirmed the work it is charged, and a refund goes through support (the founder, December 27,
// 2026): support gives back all or part (POST /api/payments/:paymentId/admin-refund).
const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL || 'support@pantopus.com';
const WENT_WRONG = `If something went wrong, write to support: ${SUPPORT_EMAIL}.`;
const HELD_FOR_TASK = {
  assigned: 'This money is held for the helper you picked. To get it back before the work starts, call off the task.',
  in_progress: `This money is held for work that has started. It’s charged when you confirm the work, or three days after it’s marked done if you don’t answer. ${WENT_WRONG}`,
  completed: `This money is held for work your helper has marked as done. It’s charged once the work is confirmed. If something is wrong, report a problem on the task or write to support: ${SUPPORT_EMAIL}.`,
};
/** After an automatic booking nobody picked, and silence counts only once its poster has opened it (21-hiring-hold-contract.md, sections 7.2 and 7.4). */
async function heldWords(payment, gig) {
  const attemptId = payment.metadata?.agent_attempt_id;
  if (!attemptId) return HELD_FOR_TASK[gig.status];
  if (gig.status === 'assigned') return HELD_FOR_TASK.assigned.replace('the helper you picked', 'the helper I booked for you');
  const { data } = await db.from('AgentAttempt').select('events').eq('id', attemptId).maybeSingle();
  const seen = data?.events.some((one) => one.did === 'seen');
  return seen ? HELD_FOR_TASK[gig.status] : HELD_FOR_TASK[gig.status]?.replace(', or three days after it’s marked done if you don’t answer', ', or support decides');
}
const CONFIRMED_TASK = `You’ve confirmed this work, so a refund goes through support. Tell us what went wrong: ${SUPPORT_EMAIL}.`;
const NOT_CHARGED = ['authorized', 'authorize_pending'];
const CHARGED = ['captured_hold', 'transfer_scheduled', 'refunded_partial'];
/**
 * Why a task's payer can't take its money back alone now, or null: `code` and `statusCode` for a refusal, and `shown`, what
 * their screens read in place of `held` (walletSettlementService readProjection). An app that doesn't know the sentence
 * offers nothing either. `support_asks`: whether support is the way, for a screen that can write to it.
 */
async function notByPayerAlone(payment) {
  if (payment?.payment_type !== 'gig_payment' || !payment.gig_id || ![...NOT_CHARGED, ...CHARGED].includes(payment.payment_status)) return null;
  const { data: gig, error } = await db.from('Gig').select('id, status, accepted_by, payment_id').eq('id', payment.gig_id).maybeSingle();
  if (error) throw fail('The task of this payment could not be read. Please retry.', 503, 'refund_save_pending');
  if (!gig || gig.payment_id !== payment.id || !gig.accepted_by) return null;
  // A task is charged by its confirmation alone; a late or no-show fee has rules of its own.
  const confirmed = CHARGED.includes(payment.payment_status) && gig.status === 'completed';
  const why = confirmed ? CONFIRMED_TASK : NOT_CHARGED.includes(payment.payment_status) ? await heldWords(payment, gig) : null;
  return why ? { code: confirmed ? 'SUPPORT_REQUIRED' : 'HELD_FOR_TASK', statusCode: confirmed ? 403 : 409,
    shown: { payee_release_status: 'unknown', release_note: why, support_asks: gig.status !== 'assigned', problem_asks: gig.status === 'completed' } } : null;
}
/** What a payment's payer reads of it: where the money stands, and why it can't be taken back alone. */
async function payerReads(payment, projection = null) {
  const stands = projection || await readProjection(payment);
  if (stands?.payee_release_status !== 'held') return stands;
  return { ...stands, ...(await notByPayerAlone(payment))?.shown };
}
function publicPayment(p) {
  return { id: p.id, payment_status: p.payment_status, amount_total: p.amount_total,
    refunded_amount: p.refunded_amount || 0, currency: p.currency, captured_at: p.captured_at || null,
    // A charged poster-fault fee is not self-refundable; readers see it here.
    gig_fee: publicGigFee(p) };
}
async function localRecords(payment) {
  const results = await Promise.all([
    db.from('PaymentRefundRequest').select('*').eq('payment_id', payment.id).order('created_at', { ascending: false }),
    db.from('PaymentRefundReceipt').select('*').eq('payment_id', payment.id).order('provider_created_at', { ascending: false }),
  ]);
  if (results.some(r => r.error)) throw fail('Refund recovery is unavailable.', 503);
  return { requests: results[0].data || [], receipts: results[1].data || [] };
}
function legacyReceipt(r) {
  return { stripe_refund_id: r.provider_refund_id, payment_id: r.payment_id, amount: r.amount_cents,
    currency: r.currency, refund_status: r.status, refund_succeeded_at: r.status === 'succeeded' ? r.verified_at : null };
}
async function history(paymentId, actorId, actorMode = 'payer') {
  const payment = await paymentById(paymentId);
  await assertActor(payment, actorId, actorMode);
  const records = await localRecords(payment);
  const returned = payment.refunded_amount > 0 ? (await returnedRefunds.ofPayments([payment])).get(payment.id) : null;
  const note = returned ? returnedRefunds.payerReads(payment.refunded_amount, returned).note : null;
  return { requests: records.requests.map(r => publicRequest(r, { id: actorId, mode: actorMode })), refunds: records.receipts.map(legacyReceipt), payment: { ...publicPayment(payment), ...await payerReads(payment) }, refund_note: note && `${note}.` };
}
async function response(paymentId, requestId, actor = null) {
  const payment = await paymentById(paymentId);
  const records = await localRecords(payment);
  const request = records.requests.find(r => r.id === requestId);
  if (!request) throw fail('Refund request recovery is unavailable.', 503);
  const receipt = records.receipts.find(r => r.request_id === requestId);
  return { success: request.status === 'succeeded', refundRequest: publicRequest(request, actor),
    refund: receipt ? legacyReceipt(receipt) : null, refundId: receipt?.provider_refund_id || null, payment: { ...publicPayment(payment), ...await payerReads(payment) } };
}
function assertIntent(payment, intent) {
  if (!intent || !payment.stripe_customer_id || !payment.stripe_payment_intent_id
    || !Number.isSafeInteger(payment.amount_total) || payment.amount_total < 50
    || !Number.isSafeInteger(payment.amount_to_payee) || payment.amount_to_payee < 0 || payment.amount_to_payee > payment.amount_total
    || intent.id !== payment.stripe_payment_intent_id || intent.amount !== payment.amount_total
    || String(intent.currency).toLowerCase() !== String(payment.currency).toLowerCase()
    || String(intent.currency).toLowerCase() !== 'usd' || providerId(intent.customer) !== payment.stripe_customer_id
    || intent.metadata?.payer_id !== payerRefOf(payment) || intent.metadata?.payee_id !== payment.payee_id
    || (payment.gig_id && intent.metadata?.gig_id !== payment.gig_id)
    || (payment.metadata?.acceptance_attempt_id && intent.metadata?.acceptance_attempt_id !== payment.metadata.acceptance_attempt_id)
    || (payment.payment_type !== 'tip' && intent.capture_method !== 'manual')) throw fail('Provider payment proof does not match.');
  return intent;
}
async function verifyProvider(payment, release = false) {
  const intent = assertIntent(payment, await stripe.paymentIntents.retrieve(payment.stripe_payment_intent_id));
  if (release) {
    if (!['requires_capture', 'requires_payment_method', 'requires_confirmation', 'requires_action', 'canceled'].includes(intent.status)
      || (intent.amount_received || 0) !== 0) throw fail('This payment can no longer be released as an authorization hold.');
    return { intent };
  }
  // A recorded poster-fault fee captured only the fee from the authorized hold.
  const feeCents = capturedFeeCents(payment);
  const captured = feeCents ?? payment.amount_total;
  if (intent.status !== 'succeeded' || intent.amount_received !== captured
    || !payment.stripe_charge_id || providerId(intent.latest_charge) !== payment.stripe_charge_id) throw fail('The exact payment capture must be reconciled before refunding.');
  const charge = await stripe.charges.retrieve(payment.stripe_charge_id);
  if (!charge || charge.id !== payment.stripe_charge_id || charge.paid !== true || charge.captured !== true
    || charge.amount !== payment.amount_total || providerId(charge.payment_intent) !== intent.id
    || (feeCents !== null && charge.amount_captured !== feeCents)
    || providerId(charge.customer) !== payment.stripe_customer_id || String(charge.currency).toLowerCase() !== 'usd') throw fail('Provider charge proof does not match.');
  return { intent, charge };
}
function verifiedReceipt(payment, refund, requests) {
  if (!refund?.id || providerId(refund.payment_intent) !== payment.stripe_payment_intent_id
    || providerId(refund.charge) !== payment.stripe_charge_id || !Number.isSafeInteger(refund.amount)
    || refund.amount <= 0 || refund.amount > (capturedFeeCents(payment) ?? payment.amount_total) || String(refund.currency).toLowerCase() !== 'usd'
    || !STATUSES.has(refund.status) || !Number.isSafeInteger(refund.created)) throw fail('Provider refund proof does not match.');
  const requestId = refund.metadata?.refund_request_id || null;
  if (refund.metadata?.payment_id && refund.metadata.payment_id !== payment.id) throw fail('Provider refund belongs to another payment.');
  if (requestId) {
    const request = requests.find(r => r.id === requestId);
    if (!request || request.operation !== 'refund' || request.amount_cents !== refund.amount
      || (request.provider_refund_id && request.provider_refund_id !== refund.id)) throw fail('Provider refund does not match the frozen request.');
  }
  return { id: refund.id, intentId: payment.stripe_payment_intent_id, chargeId: payment.stripe_charge_id,
    amountCents: refund.amount, currency: 'usd', status: refund.status, requestId,
    createdAt: new Date(refund.created * 1000).toISOString() };
}
async function discover(payment, requests) {
  const refunds = []; const seen = new Set(); const requestIds = new Set(); let cursor;
  for (let page = 0; page < 100; page++) {
    const result = await stripe.refunds.list({ payment_intent: payment.stripe_payment_intent_id, limit: 100,
      ...(cursor ? { starting_after: cursor } : {}) });
    if (!Array.isArray(result?.data)) throw fail('Provider refund discovery is unavailable.', 503);
    for (const refund of result.data) {
      if (seen.has(refund.id)) throw fail('Provider refund discovery repeated a receipt.', 503);
      seen.add(refund.id);
      const receipt = verifiedReceipt(payment, refund, requests);
      if (receipt.requestId && requestIds.has(receipt.requestId)) throw fail('Provider returned multiple refunds for the same request.');
      if (receipt.requestId) requestIds.add(receipt.requestId);
      refunds.push(receipt);
    }
    if (!result.has_more) return refunds;
    cursor = result.data.at(-1)?.id;
    if (!cursor) break;
  }
  throw fail('Provider refund history requires reconciliation.', 503);
}
// An invoice says what came back of its payment, however the refund was made (here, at Stripe, or settled days later).
// `refunded_cents` follows the payment's refunded amount and only ever grows, so two calls at once can't set it back;
// all of it back makes the invoice void (the status a refunded invoice can honestly have), with the whole total
// refunded. An invoice nobody paid (voided, then a payment that landed late was returned) is left as it is; one whose
// payment was taken and never saved as paid (the process stopped in between) is saved as paid first, which settles it.
// The refund itself is already done at the provider, so a failure here is logged, not raised, and the next call
// finishes it: every step can be done again. `strict`: for a dispute no next call comes but Stripe's message again, so what the database
// didn't take is raised.
async function settleInvoiceAfterRefund(payment, { strict = false } = {}) {
  const notSaved = (message, error) => {
    logger.warn(message, { paymentId: payment.id, invoiceId: payment.metadata.invoice_id, error: error.message });
    if (strict && !(error.statusCode < 500)) throw fail('The invoice of a dispute could not be saved.', 503);
  };
  const invoiceId = payment?.metadata?.invoice_id;
  if (payment?.metadata?.type !== 'invoice_payment' || !invoiceId) return;
  const full = payment.payment_status === 'refunded_full';
  if (!full && !(payment.refunded_amount > 0)) return;
  const { data: invoice, error } = await db.from('BusinessInvoice')
    .select('id, status, paid_at, refunded_cents, business_user_id, recipient_user_id, total_cents, way_in, pay_link_token, quote_id, guest_name, crew_day_link_id, customer_label')
    .eq('id', invoiceId).eq('payment_id', payment.id).maybeSingle();
  if (error) notSaved('Refunded invoice could not be read', error);
  if (!invoice) return;
  if (['sent', 'viewed', 'overdue'].includes(invoice.status) && !invoice.paid_at) {
    // Its follow-ups run the steps after a refund again (invoicePayments.afterPaid).
    // eslint-disable-next-line global-require
    await require('./businessMoney/invoicePayments').finalize(invoiceId, { paymentId: payment.id, source: 'refund' })
      .catch((err) => notSaved('Refunded invoice could not be saved as paid', err));
    return;
  }
  if (invoice.status !== 'paid' && !invoice.paid_at) return;
  const back = full ? invoice.total_cents : Math.min(payment.refunded_amount, invoice.total_cents);
  if ((invoice.refunded_cents || 0) < back || (full && invoice.status === 'paid')) {
    let save = db.from('BusinessInvoice').update({ refunded_cents: back, ...(full ? { status: 'void' } : {}) })
      .eq('id', invoiceId).eq('payment_id', payment.id);
    save = full ? save.in('status', ['paid', 'void']) : save.lt('refunded_cents', back);
    const { data: saved, error: saveError } = await save.select('id');
    if (saveError) {
      notSaved('Refunded invoice could not be saved', saveError);
      return;
    }
    // A quote's deposit or final bill (Wave C): its card says so.
    // eslint-disable-next-line global-require
    if (saved?.length) require('./quotes/quoteCards').wakeCard(invoice.quote_id);
  }
  // The refunded sale leaves the customer record's count (shared piece 3); never fails the refund.
  // eslint-disable-next-line global-require
  await require('./businessCustomers').recountBusinessCustomer(invoice.business_user_id, invoice.recipient_user_id);
  // The payer's filed bill (their receipt) says what came back (Mail tab, SRV-7).
  // eslint-disable-next-line global-require
  await require('./invoiceBills').onInvoiceRefunded(invoiceId);
  if (!full) return;
  // A paid job with its visit still ahead is open again.
  // eslint-disable-next-line global-require
  if (invoice.quote_id) await require('./quotes/quotes').onInvoiceRefunded(invoice.quote_id);
  // One notice an invoice, by its key.
  await notifyInvoiceRefunded(invoice, payment).catch((err) => {
    logger.warn('Invoice refund notice skipped', { invoiceId, error: err.message });
  });
}
// A dispute that was lost voided the invoice, or counted what the bank took. Won later: it is paid again, less what was refunded.
async function reopenInvoiceAfterLateWin(payment) {
  const invoiceId = payment.metadata?.type === 'invoice_payment' && payment.metadata.invoice_id;
  if (!invoiceId || payment.payment_status === 'refunded_full') return;
  const back = payment.refunded_amount || 0;
  const { data: saved, error } = await db.from('BusinessInvoice').update({ refunded_cents: back, status: 'paid' })
    .eq('id', invoiceId).eq('payment_id', payment.id).not('paid_at', 'is', null).in('status', ['paid', 'void']).gt('refunded_cents', back)
    .select('id, business_user_id, recipient_user_id, quote_id');
  if (error) throw fail('The invoice of a dispute could not be saved.', 503);
  if (!saved?.length) return;
  await require('./businessCustomers').recountBusinessCustomer(saved[0].business_user_id, saved[0].recipient_user_id);
  await require('./invoiceBills').onInvoiceRefunded(invoiceId);
  require('./quotes/quoteCards').wakeCard(saved[0].quote_id);
}
// A mail coupon the payment was made with (an invoice, a pay-link, the counter, a booking) comes back with all of the
// money, while it is still good (coupons/offerRedemptions giveBackFor). Run wherever a refund is recorded, the webhook
// included; it changes a coupon once and never fails the refund.
async function giveCouponBack(payment) {
  if (payment?.payment_status !== 'refunded_full' || !payment.metadata?.offer_redemption_id) return;
  // eslint-disable-next-line global-require
  await require('./coupons/offerRedemptions').giveBackFor(payment);
}
// A mail campaign's sales are what its coupons brought in after refunds: a part given back counts too.
async function countCampaignSale(payment) {
  if (!payment?.metadata?.offer_redemption_id && !payment?.metadata?.invoice_id) return;
  // eslint-disable-next-line global-require
  await require('./coupons/offerRedemptions').saleChanged(payment);
}
// What follows a refund once it is recorded, wherever it was made and whenever Stripe settled it: run after every save
// of receipts (a refund made here, a webhook, the recovery job), so each step changes or says a thing once and can be
// done again. The money has moved by now, so nothing here fails the refund; a step that failed is done by the next run.
async function afterRecorded(payment) {
  // eslint-disable-next-line global-require
  const steps = [settleInvoiceAfterRefund, giveCouponBack, countCampaignSale, (p) => require('./businessMoney/refunds').onRefundRecorded(p),
    (p) => require('./dispatch/payments').onRefundRecorded(p), (p) => tellReturned(p?.id), tellHelper,
    // Last, so that the screens read what the steps before it did.
    (p) => require('./businessCommerce/orderEvents').refundChanged(p)];
  for (const step of steps) {
    try {
      await step(payment);
    } catch (err) {
      logger.warn('A step after a refund was skipped', { paymentId: payment?.id, error: err.message });
    }
  }
}
// The helper of a task hears when money for their work went back to its poster, whoever sent it back: the last they
// read was that the work is confirmed. One notice for each amount it has come to. A task that was called off has its
// own notice.
async function tellHelper(payment) {
  const back = payment?.refunded_amount || 0;
  if (payment?.payment_type !== 'gig_payment' || !payment.gig_id || !payment.payee_id || !(back > 0)
    || !['refunded_partial', 'refunded_full'].includes(payment.payment_status)) return;
  const { data: gig, error } = await db.from('Gig').select('id, title, status').eq('id', payment.gig_id).maybeSingle();
  if (error || !gig) throw error || new Error('The task could not be read.');
  if (gig.status === 'cancelled') return;
  // eslint-disable-next-line global-require
  const poster = await require('../utils/listingCreatorIdentity').loadTaskPersonName(payment.payer_id, 'the poster', payment.payee_id);
  const dollars = (value) => `$${(value / 100).toFixed(2)}`;
  // Their share of what is left, as the wallet counts it (settle_paid_gig_wallet_income). What is in their wallet already isn't said again.
  const share = payment.amount_to_payee - Math.floor((back * payment.amount_to_payee) / payment.amount_total);
  const left = payment.transfer_completed_at ? '' : share > 0 ? ` You get ${dollars(share)} for this task.` : ' You won’t be paid for this task.';
  // eslint-disable-next-line global-require
  await require('./notificationService').createNotification({
    userId: payment.payee_id,
    type: 'gig_payment_refunded',
    title: `Money for "${gig.title}" went back`,
    body: `${back < payment.amount_total ? `${dollars(back)} of ${dollars(payment.amount_total)}` : `All ${dollars(back)}`} went back to ${poster}.${left} If that isn’t right, contact support.`,
    icon: '💳',
    link: `/gigs/${gig.id}`,
    metadata: { gig_id: gig.id, payment_id: payment.id, refunded_cents: back },
    idempotencyKey: `gig-payment-refunded:${payment.id}:${back}`,
  });
}
// The crew learns of a refund (the payer's own, or one Pantopus made) from its owner's notices, as it learned of the
// payment: otherwise the invoice just turns void, after "will reach your wallet after a short review". The payer of a
// named invoice goes by their Local Profile, as in the invoice list (the business chose them by that name). Someone
// who paid a pay-link or at the counter is a first name and last initial, as everywhere else the business sees them
// (money invariant 8), and what was refunded is a payment, not an invoice.
async function notifyInvoiceRefunded(invoice, payment) {
  const { getBusinessPrimaryOwnerId } = require('../utils/businessPermissions');
  const ownerId = await getBusinessPrimaryOwnerId(invoice.business_user_id);
  if (!ownerId) return;
  const named = (invoice.way_in || (invoice.pay_link_token ? 'pay_link' : 'invoice')) === 'invoice';
  let payerName;
  if (named) {
    payerName = await require('./chatPeople').nameFor(ownerId, invoice.recipient_user_id, 'A customer', { because: 'madeWithABusiness' });
  } else {
    // eslint-disable-next-line global-require
    const { payerShortName, withHouse } = require('./businessMoney/shared');
    // eslint-disable-next-line global-require
    payerName = withHouse(invoice, invoice.recipient_user_id ? await payerShortName(invoice.recipient_user_id) : require('./guestCheckout').guestShortName(invoice.guest_name));
  }
  const total = `$${(invoice.total_cents / 100).toFixed(2)}`;
  const paidOut = Boolean(payment.transfer_completed_at);
  const voidWords = named ? ', so the invoice is now void' : '';
  const body = paidOut
    ? `${payerName}'s ${total} payment was refunded in full${voidWords}.`
    : `${payerName}'s ${total} payment was refunded in full${voidWords}${named ? ' and' : ', so'} nothing will be paid out for it.`;
  // Somebody with several businesses hears which one it is.
  let which = '';
  // eslint-disable-next-line global-require
  if ((await require('../utils/businessPermissions').onSeveralTeams([ownerId])).size) {
    const { loadChatPeople } = require('./chatPeople');
    const name = (await loadChatPeople([invoice.business_user_id])).get(String(invoice.business_user_id))?.displayName;
    if (name) which = `${name}. `;
  }
  await require('./notificationService').createNotification({
    userId: ownerId,
    type: 'invoice_refunded',
    title: named ? `Invoice refunded: ${total}` : `Payment refunded: ${total}`,
    body: `${which}${body}`,
    link: `/app/businesses/${invoice.business_user_id}/dashboard?tab=invoices`,
    metadata: { invoice_id: invoice.id, business_id: invoice.business_user_id, amount_cents: invoice.total_cents },
    context: 'personal',
    idempotencyKey: `invoice-refunded:${invoice.id}`,
  });
}
// A business payment's share is re-priced after each partial refund (a plan spot or bill: planPaid; an invoice,
// pay-link, booking or package: businessMoney/refunds), and so is that of a Marketplace item or a request refunded in part, as it is paid out
// (processPendingTransfers). That changes the payment's snapshot that an earlier refund request froze. Its final receipts already recorded exactly are left out of a later reconciliation, so the next
// refund on it can go ahead; anything new or different is still sent and proven. A task's payment (gig_id set) and
// every other kind are reconciled as before.
const REPRICEABLE_SOLD_TYPES = new Set(['plan_spot', 'plan_bill', 'invoice', 'pay_link', 'booking', 'package', 'catalog_order', 'gift_card']);
function isBusinessRepriceablePayment(payment) {
  return Boolean(payment) && !payment.gig_id && REPRICEABLE_SOLD_TYPES.has(payment.sold_type);
}
const isRepricedAtPayout = payment => !payment.gig_id && ['listing_offer_checkout', 'dispatch'].includes(payment.metadata?.type);
function alreadyRecorded(payment, receipt, recorded) {
  if (payment.payment_type !== 'plan_payment' && !isBusinessRepriceablePayment(payment) && !isRepricedAtPayout(payment)) return false;
  const row = recorded.find(r => r.provider_refund_id === receipt.id);
  return Boolean(row && ['succeeded', 'failed', 'canceled'].includes(row.status) && row.status === receipt.status
    && row.amount_cents === receipt.amountCents && (row.request_id || null) === (receipt.requestId || null)
    && row.payment_id === payment.id);
}
// A refund can come undone: up to 30 days after Stripe called it paid, the customer's bank may send it back, and the
// money is in Pantopus's own Stripe balance again. What was recorded stands, and nothing is worked out again: the payee
// gave that money back, and it is still owed to the customer, who has to get it another way. So the refund's own row
// says it came back (services/returnedRefunds.js has the note's shape), and the admins are told.
// Someone may repay it by hand at Stripe, in one refund or in parts. Whatever was refunded there after it, up to what is
// still owed, takes the place of what came back: it is no second refund of the payee's. One larger than what is owed is a
// refund of its own; and if that is more than the payment has left, only what was owed counts, the rest is noted as
// `extra`, and the admins are told. How somebody repaid must never make Stripe's messages fail.
const TELLING_MS = 90 * 1000;
const unpaid = status => ['failed', 'canceled'].includes(status);
const cameBack = (receipt, recorded) => unpaid(receipt.status)
  && recorded.some(row => row.provider_refund_id === receipt.id && row.status === 'succeeded');
const noteOf = row => row?.metadata?.returned || null;
const cents = (list, of = one => one.amountCents) => list.reduce((total, one) => total + of(one), 0);
async function refundRows(receipts) {
  if (!receipts.length) return new Map();
  const { data, error } = await db.from('Refund').select(returnedRefunds.FIELDS).in('stripe_refund_id', receipts.map(r => r.id));
  if (error) throw fail('Refund recovery is unavailable.', 503);
  return new Map((data || []).map(row => [row.stripe_refund_id, row]));
}
// Which refunds made by hand stand in for the ones that came back: Map(returned id → { repaid, extra }), and `apart`, the
// ids that are therefore no refunds of their own. Pure. What was noted before stays where it was, with its status of now.
function repayments(captured, returned, rows, found, recorded) {
  if (!returned.length) return { plan: new Map(), apart: new Set() };
  const nowOf = new Map(found.map(r => [r.id, r]));
  // A look at Stripe can be older than what was noted meanwhile: a refund never goes back to an earlier step.
  const step = status => (unpaid(status) ? 2 : status === 'succeeded' ? 1 : 0);
  const later = (noted, read) => (read && step(read) >= step(noted) ? read : noted);
  const now = r => ({ ...r, status: later(r.status, nowOf.get(r.id)?.status), at: r.at || nowOf.get(r.id)?.createdAt || null });
  const plan = new Map(returned.map(one => {
    const note = noteOf(rows.get(one.id)) || {};
    return [one.id, { repaid: (note.repaid || []).map(now), extra: (note.extra || []).map(now) }];
  }));
  const noted = new Map();
  for (const { repaid, extra } of plan.values()) for (const r of [...repaid, ...extra]) noted.set(r.id, (noted.get(r.id) || 0) + r.cents);
  const apart = new Set([...returned.map(one => one.id), ...noted.keys()]);
  // Also of one that an admin called settled: whatever is refunded by hand after all is still no refund of the payee's.
  const owedOn = one => Math.max(0, one.amountCents - cents(plan.get(one.id).repaid.filter(r => !unpaid(r.status)), r => r.cents));
  const byAge = (x, y) => Date.parse(x.createdAt) - Date.parse(y.createdAt);
  // Never one recorded before: it was a refund of its own while nothing had come back.
  const byHand = found.filter(r => !r.requestId && !apart.has(r.id) && !unpaid(r.status) && !recorded.some(row => row.provider_refund_id === r.id)).sort(byAge);
  // One for several that came back is noted on each of them, one after the other. When that stopped halfway, the rest of it is noted now.
  const halfway = found.filter(r => noted.has(r.id) && noted.get(r.id) < r.amountCents && !unpaid(r.status)).sort(byAge);
  let standing = cents(returned) + cents(found.filter(r => !apart.has(r.id) && !byHand.includes(r) && !unpaid(r.status)));
  for (const made of [...halfway, ...byHand]) {
    const already = noted.get(made.id) || 0;
    const open = [...returned].sort(byAge).filter(one => Date.parse(one.createdAt) < Date.parse(made.createdAt) && owedOn(one) > 0);
    const owed = cents(open, owedOn);
    const own = !already && made.amountCents > owed && standing + made.amountCents <= captured;
    if (own) { standing += made.amountCents; continue; }
    apart.add(made.id);
    let left = made.amountCents - already;
    const part = amount => ({ id: made.id, status: made.status, cents: amount, at: made.createdAt });
    const exact = open.find(one => owedOn(one) === left);
    for (const one of exact ? [exact] : open) {
      const mine = Math.min(left, owedOn(one));
      if (mine > 0) plan.get(one.id).repaid.push(part(mine));
      left -= mine;
    }
    if (left > 0) plan.get((open.at(-1) || [...returned].sort(byAge).at(-1)).id).extra.push(part(left));
  }
  return { plan, apart };
}
// Several events say it at the same moment: only the one that finds the note as it was read saves it. Answers whether it did.
async function saveReturned(row, was, next) {
  const returned = { ...next, rev: (was?.rev || 0) + 1 };
  const save = db.from('Refund').update({ metadata: { ...row.metadata, returned } }).eq('id', row.id);
  const { data, error } = await (!was ? save.is('metadata->>returned', null) : was.rev ? save.eq('metadata->returned->>rev', String(was.rev))
    : save.not('metadata->>returned', 'is', null).is('metadata->returned->>rev', null)).select('id');
  if (error) throw fail('A returned refund could not be saved.', 503, 'refund_save_pending');
  return data.length > 0;
}
// Notes on one that came back what stands at Stripe now. Answers false when somebody else changed the note meanwhile.
async function noteReturned(payment, one, row, { repaid, extra }) {
  if (!row) {
    logger.error('A returned refund has no row of its own', { paymentId: payment.id, refundId: one.id });
    return true;
  }
  const was = noteOf(row);
  const same = was && JSON.stringify([was.repaid || [], was.extra || []]) === JSON.stringify([repaid, extra]);
  if (same) return true;
  const next = { ...was, at: was?.at || new Date().toISOString(), status: one.status, ...(repaid.length ? { repaid } : {}), ...(extra.length ? { extra } : {}) };
  const saved = await saveReturned(row, was, next);
  if (saved && !was) logger.error('A refund that had gone through was sent back by the bank', { paymentId: payment.id, refundId: one.id, amountCents: one.amountCents });
  return saved;
}
// The same for all of a payment's, together: which refunds made by hand stand in for which. Read again when a note changed
// meanwhile, and in the end refused, so that Stripe sends its message again: nothing that was refunded may go unnoticed.
async function noteAllReturned(payment, returned, found, recorded) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const rows = await refundRows(returned);
    const { plan, apart } = repayments(capturedFeeCents(payment) ?? payment.amount_total, returned, rows, found, recorded);
    let saved = true;
    for (const one of returned) saved = saved && await noteReturned(payment, one, rows.get(one.id), plan.get(one.id));
    if (saved) return { rows, apart, waiting: [...plan.values()].some(({ repaid, extra }) => [...repaid, ...extra].some(one => returnedRefunds.PENDING.includes(one.status))) };
  }
  throw fail('A returned refund could not be saved.', 503, 'refund_save_pending');
}
// A lost dispute can give the payer what a returned refund didn't: when the bank took more than was left to give back, so
// much of what is owed was paid by it. Kept like anything else that was settled another way, once, whichever came first.
const BY_DISPUTE = 'The bank decided the dispute for the customer and took this money back for them.';
// Always in the same order and one step at a time, each from what stands now: several of Stripe's messages do this at once, and the
// same money must never count for two refunds. When it did after all, the last one gives it back. Answers whether anything changed.
async function coveredByDispute(payment, read) {
  const excess = payment.dispute_status === 'lost' ? payment.metadata?.dispute_excess_cents || 0 : 0;
  if (!excess) return false;
  const byDispute = row => noteOf(row).settled?.dispute || 0;
  const by = (note, part, stand) => {
    const step = { at: new Date().toISOString(), by: null, note: BY_DISPUTE, cents: Math.abs(part) };
    const { settled: _before, ...rest } = note;
    const dispute = (note.settled?.dispute || 0) + part;
    const inAll = (note.settled?.cents ?? stand.settled) + part;
    return { ...rest, ...(inAll > 0 ? { settled: { ...(note.settled || step), cents: inAll, dispute } } : {}), log: [...(note.log || []), { ...step, did: part > 0 ? 'settled' : 'undone' }] };
  };
  let changed = false;
  for (let round = 0; round < 12; round += 1) {
    const back = (await read()).filter(noteOf).sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at) || String(x.id).localeCompare(String(y.id)));
    const left = excess - cents(back, byDispute);
    const row = left < 0 ? back.findLast(one => byDispute(one) > 0) : back.find(one => returnedRefunds.standOf(one).owed > 0);
    if (!row || !left) return changed;
    const stand = returnedRefunds.standOf(row);
    const part = left < 0 ? -Math.min(-left, byDispute(row)) : Math.min(left, stand.owed);
    if (await saveReturned(row, noteOf(row), by(noteOf(row), part, stand))) changed = true;
  }
  throw fail('What a dispute paid of a returned refund could not be saved.', 503, 'refund_save_pending');
}
// The admins hear of each once, and again whenever what they should do has changed: a part was repaid, what was made in
// its place didn't go through either, more was refunded than was owed, or the same payment was refunded again since (the
// customer would be paid twice). An email that couldn't be sent leaves `telling_at`, and is tried again: by the next
// event, and by the recovery job (jobs/reconcilePaymentRefunds).
async function tellReturned(paymentId) {
  const read = async () => {
    const { data, error } = await db.from('Refund').select(returnedRefunds.FIELDS).eq('payment_id', paymentId);
    if (error) throw fail('Refund recovery is unavailable.', 503);
    return data || [];
  };
  let data = await read();
  if (!data.some(noteOf)) return;
  const payment = await paymentById(paymentId);
  if (await coveredByDispute(payment, read)) {
    data = await read();
    // The bill in Mail keeps what it says, and an open order reads itself again.
    if (payment.metadata?.type === 'invoice_payment' && payment.metadata.invoice_id) await require('./invoiceBills').onInvoiceRefunded(payment.metadata.invoice_id);
    await require('./businessCommerce/orderEvents').refundChanged(payment);
  }
  // What the bank took for the customer beyond everything that was still theirs: they had that much already.
  const twice = payment.dispute_status !== 'lost' ? 0 : Math.max(0, (payment.metadata?.dispute_excess_cents || 0) - cents(data.filter(noteOf), row => noteOf(row).settled?.dispute || 0));
  const firstBack = data.filter(noteOf).sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at))[0];
  const dispute = !payment.dispute_id ? null : payment.dispute_status === 'lost' ? 'lost' : ['won', 'warning_closed', 'charge_refunded', 'prevented'].includes(payment.dispute_status) ? null : 'open';
  for (const row of data.filter(noteOf)) {
    const note = noteOf(row);
    const stand = returnedRefunds.standOf(row);
    // Whatever else was refunded after this one, also before the bank's answer came: somebody may have meant to make it good.
    const since = data.filter(r => !noteOf(r) && !unpaid(r.refund_status) && Date.parse(r.created_at) > Date.parse(row.created_at))
      .map(r => ({ id: r.stripe_refund_id, cents: r.amount, at: r.created_at })).sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
    const failed = (note.repaid || []).filter(r => unpaid(r.status)).map(r => r.id);
    const extra = (note.extra || []).filter(r => r.status === 'succeeded');
    const paidTwice = row.id === firstBack.id ? twice : 0;
    const beyond = [...extra.map(r => r.id), ...(stand.over > 0 ? [`over ${stand.over}`] : []), ...(paidTwice ? [`twice ${paidTwice}`] : []), ...(note.stuck ? ['stuck'] : [])];
    // Once it is made up, only what was paid beyond it is still worth a word.
    const open = stand.owed > 0 || stand.again > 0;
    const before = String(note.told || '');
    // They were told of something that has come right since.
    const cleared = [/\bstuck\b/.test(before) && !note.stuck && 'stuck', /\bover \d/.test(before) && !stand.over && 'over',
      before && before !== 'cleared' && !stand.owed && note.settled?.dispute && 'dispute'].filter(Boolean);
    const about = open ? [stand.owed, ...failed, ...since.map(r => r.id), ...(dispute ? [`dispute ${dispute}`] : []), ...beyond].join('|') : beyond.join('|') || (cleared.length ? 'cleared' : '');
    if (!about || (open && !stand.owed && !since.length && !beyond.length) || note.told === about || Date.parse(note.telling_at) > Date.now() - TELLING_MS) continue;
    const telling = { ...note, telling_at: new Date().toISOString() };
    if (!(await saveReturned(row, note, telling))) continue;
    // eslint-disable-next-line global-require
    const told = await require('./adminAlerts').notifyRefundSentBack({ payment, refundId: row.stripe_refund_id, refundRowId: row.id, returnedAt: note.at, stand, failed,
      since: open ? since : [], extra, twice: paidTwice, dispute: open ? dispute : null, stuck: Boolean(note.stuck), cleared, first: !note.told }).catch(() => false);
    if (!told) {
      logger.error('The admins were not told of a returned refund', { paymentId, refundId: row.stripe_refund_id });
      continue;
    }
    const { telling_at: _over, ...rest } = telling;
    await saveReturned({ ...row, metadata: { ...row.metadata, returned: telling } }, { ...telling, rev: (note.rev || 0) + 1 }, { ...rest, told: about });
  }
}
// What stands at Stripe doesn't add up with what is recorded: the admins hear that too, once. After a lost dispute it never
// does (what the bank took is counted as refunded, and is no refund at Stripe), and nothing is wrong.
async function noteStuck(payment, refundId, error) {
  const row = error.dbCode === 'PT409' && payment.dispute_status !== 'lost' ? (await refundRows([{ id: refundId }])).get(refundId) : null;
  if (noteOf(row) && !noteOf(row).stuck) await saveReturned(row, noteOf(row), { ...noteOf(row), stuck: true });
  await afterRecorded(payment);
}
async function clearStuck(returned) {
  for (const row of (await refundRows(returned)).values()) {
    const { stuck, ...rest } = noteOf(row) || {};
    if (stuck) await saveReturned(row, noteOf(row), rest);
  }
}
// For the recovery job: the payments with a returned refund whose email didn't go out, or that came back within a week.
async function returnedUntold(limit = 50) {
  const { data, error } = await db.from('Refund').select('payment_id').not('metadata->>returned', 'is', null)
    .or(`metadata->returned->>telling_at.not.is.null,metadata->returned->>at.gte.${new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()}`)
    .order('created_at', { ascending: false }).limit(limit);
  if (error) throw new Error(`Returned refunds read failed: ${error.message}`);
  return [...new Set((data || []).map(row => row.payment_id))];
}
// Everything refunded of a payment at Stripe, with what stands in for a refund that came back (`apart`: no refund of its own).
async function readStripe(payment) {
  const records = await localRecords(payment);
  let found = await discover(payment, records.requests);
  const returned = found.filter(r => cameBack(r, records.receipts));
  let { rows, apart, waiting } = await noteAllReturned(payment, returned, found, records.receipts);
  if (waiting) {
    // Its last message may have come and gone between the look at Stripe and the note: what is noted as pending is looked at again.
    found = await discover(payment, records.requests);
    ({ rows, apart, waiting } = await noteAllReturned(payment, returned, found, records.receipts));
  }
  return { records, found, returned, rows, apart };
}
async function reconcile(paymentId) {
  let payment = await paymentById(paymentId);
  await verifyProvider(payment);
  const { records, found, returned, rows, apart } = await readStripe(payment);
  const receipts = found.filter(r => !apart.has(r.id) && !alreadyRecorded(payment, r, records.receipts));
  await noteLate(payment, found, records.requests);
  let result;
  try {
    result = await rpc('record_payment_refund_receipts', { p_payment_id: payment.id,
      p_expected: snapshot(payment), p_receipts: receipts });
  } catch (error) {
    if (returned.length) await noteStuck(payment, returned[0].id, error).catch(err => logger.warn('A returned refund was not told of', { paymentId, error: err.message }));
    throw error;
  }
  payment = result.payment;
  // It adds up again.
  if ([...rows.values()].some(row => noteOf(row)?.stuck)) await clearStuck(returned);
  await afterRecorded(payment);
  return { payment, receipts };
}
function legacyRequestId(paymentId, amount, reason, actorId, actorMode) {
  const h = createHash('sha256').update(JSON.stringify(['refund-v1', paymentId, amount ?? null, reason, actorId, actorMode])).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
// What staff gives back (support, or a business for a check at a plan). A part names its sum only, so the same press arriving
// again after the first was done would give it a second time. It is asked together with what had been given back before
// (`refundedBefore`), and that is its id: at each such point a payment has room for one of them, whoever asks and however often.
// Who doesn't say what went before (an app from before this rule) has seen nothing given back, as far as we know.
// A refund the bank turned down gives room again, for a part and for all that is left.
const turnedDown = r => ['failed', 'canceled'].includes(r?.status);
function staffId(base, requests) {
  for (let attempt = 0; ; attempt += 1) {
    const id = base(attempt);
    if (!turnedDown(requests.find(r => r.id === id))) return id;
  }
}
const staffPartId = (paymentId, before, requests) => staffId(n => legacyRequestId(paymentId, before, `staff-part:${n}`, null, 'admin'), requests);
const staffRestId = (paymentId, first, requests) => staffId(n => (n ? legacyRequestId(paymentId, null, `staff-rest:${first}:${n}`, null, 'admin') : first), requests);
// How long the same part, from somebody who doesn't say what went before, can be the first press arriving again.
const SAME_PRESS_MS = 60 * 1000;
// Stripe keeps its answer to an idempotency key for a day, a refusal and its own 500 included, so a request that got one
// would hear it again on every press. A try that ended for certain without a refund is counted on the request (in
// provider_status, which is otherwise empty until there is a refund), and the next one has the next key:
//   refused:N  Stripe refused try N, and its list showed no refund for this request.
//   unknown:N  Stripe answered try N with its own error. It may still make that refund later, so the next key is used only
//              after a pause, and only for all that is left: Stripe never gives back more than was charged, so of the two it
//              can make one. A part keeps its key, and waits for a person once that key no longer helps.
// Anything else (no answer, a timeout, too many requests, a conflict) keeps its key: sent again with it, the same try is
// done once.
// After the number comes when it ended, and "unsure" once any try of this request was unknown: a refusal since doesn't undo that.
// "person" at the end, or alone: nothing more is sent by itself, the admins were told, and everyone who asks reads that Pantopus is
// looking at it. It goes again when a next try may be sent after all.
const TRY_ENDED = /^(refused|unknown):(\d+)( unsure)? (\S+)( the bank took a part in a dispute,)?( person)?$/;
// The database leaves these two when a dispute is lost while a refund is open (settle_payment_dispute). The bank gave the customer as much as the
// refund was for: it is over. Or a part: the mark stands at the end, and it is never sent by itself again. Staff give the rest back at Stripe.
const BANK_TOOK_IT = 'the bank took the money in a dispute';
const BANK_TOOK_PART = 'the bank took a part in a dispute, person';
const tookPart = request => request?.status === 'pending' && (request.provider_status || '').endsWith(BANK_TOOK_PART);
function waitsForPerson(request) { return request?.status === 'pending' && /(^| )person$/.test(request.provider_status || ''); }
const UNKNOWN_PAUSE_MS = 2 * 60 * 1000;
// After so many tries the admins are told, and by itself (the recovery job, a flow that goes on with its refund) it goes out once a day.
const OFTEN_TRIES = 5;
/** What `provider_status` looks like once the admins were told of a request (a Postgres pattern): it waits for a person, or that many tries failed. */
const ADMINS_TOLD = `(^| )person$|^(refused|unknown):(${OFTEN_TRIES - 1}|[${OFTEN_TRIES}-9]|[1-9][0-9]+) `;
const A_DAY_MS = 24 * 60 * 60 * 1000;
const tryNumber = (request) => { const ended = TRY_ENDED.exec(request.provider_status || ''); return ended ? Number(ended[2]) + 1 : 0; };
const lastTryAt = request => Date.parse(TRY_ENDED.exec(request.provider_status || '')?.[4]);
/** How an open refund goes on by itself: 'soon', 'daily' (it failed so often that it is tried once a day), 'unknown' (an earlier try has no known outcome yet, so Stripe is looked at first). Null for one that isn't open or waits for a person. */
function goesOn(request) {
  if (!['pending', 'requires_action'].includes(request?.status) || waitsForPerson(request)) return null;
  if (request.provider_refund_id) return 'soon';
  return isUnsure(request) || request.provider_started_at ? 'unknown' : tryNumber(request) >= OFTEN_TRIES ? 'daily' : 'soon';
}
const isUnsure = request => / unsure /.test(request.provider_status || '');
const tryKey = (name, request) => `${name}:${request.id}${tryNumber(request) ? `:${tryNumber(request)}` : ''}`;
function howItEnded(error) {
  if ([400, 402, 404].includes(error.statusCode) && ['StripeInvalidRequestError', 'StripeCardError'].includes(error.type)) return 'refused';
  // A gateway's 502, 503 or 504 can leave the try running; it has ended once Stripe repeats it as the kept answer.
  const kept = error.statusCode > 500 && error.headers?.['idempotent-replayed'] === 'true';
  return error.type?.startsWith('Stripe') && (error.statusCode === 500 || kept) ? 'unknown' : null;
}
const forAPerson = message => fail(message, 409, 'refund_reconciliation_required');
const TEN_MINUTES = 10 * 60 * 1000;
const OUTCOME_UNKNOWN = "Pantopus is looking at this refund: Stripe didn't say what became of it. Nothing more is sent until somebody knows.";
// A refund of this payment that isn't this request's and was made since it began, in Stripe's own pages for one. Stripe's times are whole seconds.
const madeSince = (found, request) => found.some(r => r.requestId !== request.id && !unpaid(r.status) && Date.parse(r.createdAt) >= Math.floor(Date.parse(request.created_at) / 1000) * 1000);
// The request stays open and is tried again, so this is no final answer: whoever asked keeps their request (a 4xx would end it).
const refusedForNow = message => fail(message, 503, 'refund_refused');
const MADE_SINCE = 'Pantopus is looking at this refund: another one of the same payment was made at Stripe after this one was asked for, so nothing more was sent.';
/** A refund that a lost dispute ended. Nothing asks for it again by itself, under another key either, also when that dispute is won later: the admins read then that it is theirs to give (disputeDesk, late win). */
const endedByBank = request => request?.status === 'canceled' && request.provider_status === BANK_TOOK_IT;
/** A refund that ended because the customer's bank gave them as much. Not once that dispute was won: then they have nothing of it. */
const bankGave = (request, payment) => endedByBank(request) && tookOf(payment, request).since >= request.amount_cents;
const BY_THE_BANK = "Pantopus is looking at this refund: the customer's bank gave them a part of it after a dispute, so nothing more is sent by itself.";
const isAllThatIsLeft = (found, request, intent) => cents(found.filter(r => !unpaid(r.status))) + request.amount_cents === intent.amount_received;
// Whether it is the refund of a task being called off (the two requests have the same id). Such a task ends only with our own refund of
// it (finish_gig_stop), so one that staff makes in Stripe's pages instead would leave it open for good.
// By hand it is finished with a refund through Stripe's API whose metadata has our payment_id and refund_request_id: that one counts as ours.
async function endsATask(request) {
  const { data, error } = await db.from('GigStopRequest').select('id').eq('id', request.id).maybeSingle();
  if (error) throw fail('Refund recovery is unavailable.', 503);
  return Boolean(data);
}
async function tellNotThrough(about) {
  return require('./adminAlerts').notifyRefundNotThrough({ ...about, task: await endsATask(about.request) });
}
// This request isn't sent any more: kept on it, and the admins are told once. Answers the row as it is now.
async function waitForPerson(request, payment, why) {
  const { data: now, error } = await db.from('PaymentRefundRequest').select('*').eq('id', request.id).maybeSingle();
  if (error) throw error;
  if (!now || now.status !== 'pending' || waitsForPerson(now)) return now || request;
  const save = db.from('PaymentRefundRequest').update({ provider_status: [now.provider_status, 'person'].filter(Boolean).join(' ') }).eq('id', now.id).eq('status', 'pending');
  const { data: marked, error: notSaved } = await (now.provider_status ? save.eq('provider_status', now.provider_status) : save.is('provider_status', null)).select('*');
  if (notSaved) throw notSaved;
  if (!marked.length) return now;
  logger.error('A refund waits for a person', { requestId: now.id, paymentId: payment.id, why });
  // After so many tries they know of it already, and what to do.
  if (tryNumber(now) < OFTEN_TRIES) {
    void tellNotThrough({ request: now, payment, why })
      .catch(err => logger.error('The admins were not told of a refund that waits for them', { requestId: now.id, error: err.message }));
  }
  return marked[0];
}
// Counts a try that ended, and answers what whoever asked should read instead of Stripe's error, if anything is certain.
async function countTry(payment, request, lease, intent, error) {
  const ended = howItEnded(error);
  if (!ended) return null;
  const found = request.operation === 'refund' ? await discover(payment, (await localRecords(payment)).requests) : [];
  if (found.some(r => r.requestId === request.id)) return null; // the next look records it
  if (ended === 'unknown' && request.operation === 'refund' && !isAllThatIsLeft(found, request, intent)) return null;
  // Only while this try still holds the lease: a later one counts for itself.
  const unsure = ended === 'unknown' || isUnsure(request);
  const { data: counted, error: notSaved } = await db.from('PaymentRefundRequest').update({ provider_status: `${ended}:${tryNumber(request)}${unsure ? ' unsure' : ''} ${new Date().toISOString()}`, provider_started_at: null,
    lease_token: null, lease_until: ended === 'unknown' ? new Date(Date.now() + UNKNOWN_PAUSE_MS).toISOString() : null, updated_at: new Date().toISOString() })
    .eq('id', request.id).eq('status', 'pending').eq('lease_token', lease).select('id');
  if (notSaved) throw notSaved;
  if (counted?.length && tryNumber(request) + 1 === OFTEN_TRIES) {
    logger.error('A refund did not go through in several tries', { requestId: request.id, paymentId: payment.id, ended });
    void tellNotThrough({ request, payment, tries: OFTEN_TRIES, refused: ended === 'refused' })
      .catch(err => logger.error('The admins were not told of a refund that does not go through', { requestId: request.id, error: err.message }));
  }
  if (ended === 'unknown') return null;
  if (request.operation === 'release') return refusedForNow('Stripe refused to let go of this hold. It can be tried again.');
  return madeSince(found, request) ? forAPerson(MADE_SINCE) : refusedForNow('Stripe refused this refund. Nothing of it went back, and it can be tried again.');
}
const ALREADY_BACK = new Set(['REFUNDED_SINCE', 'REQUEST_CONFLICT', 'REFUND_ACTIVE']);
async function alreadyBack(paymentId, amount) {
  const { money } = require('./businessMoney/shared');
  const payment = await paymentById(paymentId);
  const before = payment.refunded_amount || 0;
  const active = (await localRecords(payment)).requests.find(r => ['pending', 'requires_action'].includes(r.status));
  const waits = waitsForPerson(active);
  // Refused, and no other try of it has begun since.
  const refused = active?.provider_status?.startsWith('refused:') && !active.provider_started_at;
  const message = waits ? `A refund of ${money(active.amount_cents)} for this payment hasn't gone through, and Pantopus is looking at it. Nothing more was given back.`
    : refused ? `Stripe refused a refund of ${money(active.amount_cents)} for this payment. Nothing of it went back. Whoever asked for it can try the same one again.`
    : active ? `A refund of ${money(active.amount_cents)} for this payment is still on its way. Nothing more was given back. Look at it again in a few minutes.`
    : `${money(before)} of this payment was already given back. Nothing more was given back now.${amount && before + amount <= payment.amount_total ? ` To give back ${money(amount)} on top of it, send already_refunded_cents: ${before}.` : ''}`;
  return Object.assign(fail(message, 409, active ? 'REFUND_ACTIVE' : 'ALREADY_REFUNDED'), { refundedCents: before });
}
async function create({ paymentId, amount = null, reason, description = null, actorId, actorMode = 'payer', requestId, selfService = false,
  businessPartial = false, beforePayout = false, refundedBefore = null, staff = false, pressed = null }) {
  let request;
  const staffPart = staff && amount !== null;
  try {
    if (amount !== null && (!Number.isSafeInteger(amount) || amount <= 0)) throw fail('Refund amount must be a positive integer.', 400);
    if (!REASONS.has(reason)) throw fail('Invalid refund reason.', 400);
    if (!actorId || actorId === 'system') actorId = null;
    description = description || null;
    let id = String(requestId || legacyRequestId(paymentId, amount, reason, actorId, actorMode)).toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) throw fail('Invalid refund request ID.', 400);
    let payment = await paymentById(paymentId);
    await assertActor(payment, actorId, actorMode);
    // A payer asking through POST /api/payments/:paymentId/refund (`selfService`) gets back a task payment only.
    // Invoices, plans, bookings, packages, tips and marketplace orders are returned by their own flows, which
    // decide what is owed: a plan guest leaving inside the refund window (planPaid.onLeave) is refunded as the
    // payer too, so the refusal can't sit on the actor mode alone, or in reserve_payment_refund.
    if (selfService && actorMode === 'payer' && !isPayerSelfRefundable(payment)) {
      throw fail(NON_GIG_REFUND_MESSAGE, 403, 'SUPPORT_REQUIRED');
    }
    let records = await localRecords(payment);
    request = records.requests.find(r => r.id === id);
    // Staff wrote down that the payer got what was owed to them another way (dispatch/payments.js settleOutside). One that is open began before that.
    if (payment.metadata?.paid_outside && !['pending', 'requires_action'].includes(request?.status)) {
      throw fail('The customer got this money back another way, as the Pantopus team wrote down. A refund would give it to them twice, so none was sent.', 409, 'PAID_OUTSIDE');
    }
    // What was given back before decides; a request by its old id counts only for who doesn't say it.
    if (staffPart && (refundedBefore !== null || !request || turnedDown(request))) id = staffPartId(payment.id, refundedBefore ?? 0, records.requests);
    else if (staff && !staffPart) id = staffRestId(payment.id, id, records.requests);
    request = records.requests.find(r => r.id === id);
    // Kept since before, for one through a dispute that was won: somebody may have given it back at Stripe while it waited, though it was never sent.
    const waited = Boolean(request);
    if (staffPart && request?.status === 'succeeded' && request.actor_id === actorId && request.requested_amount === amount
      && request.reason === reason && request.description === description) {
      if (refundedBefore === null && Date.now() - Date.parse(request.created_at) > SAME_PRESS_MS) throw await alreadyBack(payment.id, amount);
      return { ...await response(paymentId, id, { id: actorId, mode: actorMode }), repeated: true };
    }
    // An invoice is refunded in full (which voids it) everywhere but the business's own refund (Wave A,
    // businessMoney/refunds, `businessPartial`), which re-prices the share it leaves and has its own payout
    // (business_payment_release_after_partial_refund); elsewhere a part would leave the rest stuck in the hold.
    // A request already reserved passed this rule when it was made: resuming it (the recovery job's recoverRequest,
    // which knows nothing of who first asked) must finish that same refund, or the payment would stay refund_pending
    // for good, neither refunded nor paid out.
    if (!request && payment.metadata?.type === 'invoice_payment' && amount !== null
      && !(businessPartial && actorMode === 'policy' && isBusinessRepriceablePayment(payment))
      && amount < (payment.amount_total || 0) - (payment.refunded_amount || 0)) {
      throw fail('An invoice payment is refunded in full. To change the amount, refund it and send a new invoice.', 400, 'INVOICE_REFUND_IN_FULL');
    }
    // A charged poster-fault fee belongs to the worker by policy; its payer
    // cannot refund it in the app. The SQL reservation refuses it as well.
    if (actorMode === 'payer' && capturedFeeCents(payment) !== null) throw fail(FEE_REFUND_MESSAGE, 403, 'SUPPORT_REQUIRED');
    // Reconciliation can enroll earlier external/legacy refunds. This is a read
    // at Stripe; exact SQL proof updates accounting before computing remaining.
    const release = request ? request.operation === 'release' : ['authorized', 'authorize_pending'].includes(payment.payment_status);
    // A request reserved before the task got here is finished as it began.
    const refusal = !request && actorMode === 'payer' ? await notByPayerAlone(payment) : null;
    if (refusal) throw fail(refusal.shown.release_note, refusal.statusCode, refusal.code);
    if (!request && !release) { await reconcile(paymentId); payment = await paymentById(paymentId); }
    else await verifyProvider(payment, release);
    // A business's own refund (Wave A) is reserved only while the payment is still held, under its row lock, so it can
    // never race the payout (reserve_business_payment_refund); every other refund reserves as before.
    const compares = staffPart || refundedBefore !== null;
    const locked = beforePayout || compares;
    const reserved = await rpc(locked ? 'reserve_business_payment_refund' : 'reserve_payment_refund', { p_payment_id: paymentId, p_request_key: id,
      p_actor_id: actorId, p_actor_mode: actorMode, p_amount: amount, p_reason: reason, p_description: description,
      // What was refunded when whoever asks looked at it, for a part by staff and for anybody else who says it: compared under the same
      // lock. Only a business's own refund (`beforePayout`) is refused once the payment was paid out.
      p_expected: { ...snapshot(payment), ...(compares ? { refunded_before: refundedBefore ?? 0 } : {}), ...(compares && !beforePayout ? { after_payout: true } : {}) },
      p_operation: release ? 'release' : 'refund' })
      .catch(async (err) => { throw staff && ALREADY_BACK.has(err.code) ? await alreadyBack(paymentId, amount) : err; });
    request = reserved.request; payment = reserved.payment;
    if (!['pending', 'requires_action'].includes(request.status)) return response(paymentId, request.id, { id: actorId, mode: actorMode });
    if (!release) {
      const recovered = await reconcile(paymentId).catch(async (err) => {
        // All of it was given back at Stripe meanwhile: that can't be recorded while this request is open.
        if (err.dbCode !== 'PT409') throw err;
        throw madeSince(await discover(payment, (await localRecords(payment)).requests), request) ? forAPerson(MADE_SINCE) : err;
      });
      records = await localRecords(recovered.payment);
      request = records.requests.find(r => r.id === request.id);
      if (request.provider_refund_id || request.status !== 'pending') return response(paymentId, request.id, { id: actorId, mode: actorMode });
      if (tookPart(request)) {
        // To the end of the recovery job's queue.
        await db.from('PaymentRefundRequest').update({ updated_at: new Date().toISOString() }).eq('id', request.id).eq('status', 'pending');
        throw forAPerson(BY_THE_BANK);
      }
    }
    const { intent } = await verifyProvider(payment, release);
    if (release && intent.status === 'canceled') {
      await rpc('record_payment_refund_release', { p_request_id: request.id, p_expected: snapshot(payment),
        p_intent_id: intent.id, p_provider_status: intent.status });
      return response(paymentId, request.id, { id: actorId, mode: actorMode });
    }
    const byHand = pressed ?? (staff || selfService || actorMode === 'admin' || (beforePayout && Boolean(actorId)));
    if (tryNumber(request) >= OFTEN_TRIES && !byHand && Date.now() - lastTryAt(request) < A_DAY_MS) {
      // To the end of the recovery job's queue.
      await db.from('PaymentRefundRequest').update({ updated_at: new Date().toISOString() }).eq('id', request.id).eq('status', 'pending');
      const words = `${tryNumber(request)} times. It is tried again once a day, and Pantopus knows of it.`;
      throw request.provider_status.startsWith('refused:') ? refusedForNow(`Stripe refused this ${words}`) : fail(`Stripe did not finish this ${words}`, 503, 'refund_provider_pending');
    }
    const begunBefore = request.provider_started_at;
    // A lease protects simultaneous HTTP/job retries. Discovery above always
    // runs, including after the conservative provider idempotency window.
    const lease = randomUUID();
    const claim = await rpc('claim_payment_refund', { p_request_id: request.id, p_actor_id: actorId,
      p_actor_mode: actorMode, p_lease_token: lease });
    request = claim.request;
    if (!claim.claimed) return response(paymentId, request.id, { id: actorId, mode: actorMode });
    // A hold is let go again however long ago the last try was: nobody is paid by it twice, and what it reads at Stripe was asked just now.
    if (!release && Date.now() - Date.parse(request.provider_started_at) > TEN_MINUTES) {
      throw forAPerson(OUTCOME_UNKNOWN);
    }
    const sent = (promise) => promise.catch(async (error) => {
      throw await countTry(payment, request, lease, intent, error).catch(err => logger.warn('A refund try was not counted', { requestId: request.id, error: err.message })) || error;
    });
    // Any try but the first, and a first one that waited: Stripe's whole list once more, right before it is sent. Somebody may have given it back there meanwhile.
    // What somebody gives back there between this answer and our own try can't be seen: Stripe itself then stops only what is more than the charge.
    if (!release && (waited || begunBefore || request.provider_status)) {
      try {
        const found = await discover(payment, (await localRecords(payment)).requests);
        if (found.some(r => r.requestId === request.id)) {
          await reconcile(paymentId);
          return await response(paymentId, request.id, { id: actorId, mode: actorMode });
        }
        if (madeSince(found, request)) throw forAPerson(MADE_SINCE);
        if (isUnsure(request) && !isAllThatIsLeft(found, request, intent)) throw forAPerson(OUTCOME_UNKNOWN);
        // What it waited for is gone (the refund made at Stripe didn't go through): it goes on as before.
        if (waitsForPerson(request)) {
          const { data: on, error } = await db.from('PaymentRefundRequest').update({ provider_status: request.provider_status.replace(/ ?person$/, '') || null }).eq('id', request.id).eq('lease_token', lease).select('*');
          if (error) throw error;
          request = on[0] || request;
        }
      } catch (error) {
        // Nothing was sent this time, so the ten minutes don't begin with it, and the turn is free again.
        await db.from('PaymentRefundRequest').update({ provider_started_at: begunBefore || null, lease_token: null, lease_until: null }).eq('id', request.id).eq('lease_token', lease);
        throw error;
      }
    }
    if (release) {
      const canceled = assertIntent(payment, await sent(stripe.paymentIntents.cancel(intent.id, {}, { idempotencyKey: tryKey('refund-release', request) })));
      if (canceled.status !== 'canceled' || (canceled.amount_received || 0) !== 0) throw fail('Hold release is awaiting provider confirmation.', 503);
      await rpc('record_payment_refund_release', { p_request_id: request.id, p_expected: snapshot(payment),
        p_intent_id: canceled.id, p_provider_status: canceled.status });
    } else {
      const refund = await sent(stripe.refunds.create({ payment_intent: payment.stripe_payment_intent_id, amount: request.amount_cents,
        reason: ['duplicate', 'fraudulent'].includes(reason) ? reason : 'requested_by_customer',
        metadata: { payment_id: payment.id, refund_request_id: request.id } }, { idempotencyKey: tryKey('pantopus-refund', request) }));
      const receipt = verifiedReceipt(payment, refund, [request]);
      const recorded = await rpc('record_payment_refund_receipts', { p_payment_id: payment.id, p_expected: snapshot(payment), p_receipts: [receipt] });
      await afterRecorded(recorded.payment);
    }
    return response(paymentId, request.id, { id: actorId, mode: actorMode });
  } catch (error) {
    // Letting a hold go waits for nobody: only a refund is told of here.
    if (error.code === 'refund_reconciliation_required' && request?.operation === 'refund') {
      request = await paymentById(paymentId).then(payment => waitForPerson(request, payment, error.message === MADE_SINCE ? 'made_since' : 'unknown'))
        .catch((err) => { logger.warn('A refund that waits for a person was not noted', { requestId: request.id, error: err.message }); return request; });
    }
    if (error.refundRow || request) error.refundRequest = publicRequest(error.refundRow || request, { id: actorId, mode: actorMode });
    if (error.refundRequest && ['FORBIDDEN', 'DISPUTED', 'SUPPORT_REQUIRED'].includes(error.code)) error.refundRequest.canRetry = false;
    if (!error.statusCode) { error.statusCode = 503; error.code = 'refund_provider_pending'; error.message = 'Refund confirmation is unavailable. Retry the same request.'; }
    throw error;
  }
}
async function reconcileEvent({ paymentIntentId, chargeId }) {
  if (!paymentIntentId && !chargeId) throw fail('Refund event has no payment reference.');
  let query = db.from('Payment').select('*');
  query = paymentIntentId ? query.eq('stripe_payment_intent_id', paymentIntentId) : query.eq('stripe_charge_id', chargeId);
  const { data, error } = await query.maybeSingle();
  if (error) throw fail('Refund event lookup is unavailable.', 503);
  if (!data) return; // unrelated provider account event
  if (chargeId && data.stripe_charge_id !== chargeId) throw fail('Refund event charge does not match.');
  try {
    return await reconcile(data.id);
  } catch (err) {
    // What stands at Stripe can't be recorded (PT409: it doesn't add up) for a payment with a refund that came back: sending
    // the message again would never help. It is noted, and the admins know of it. Everything else is tried again.
    if (err.dbCode !== 'PT409' || !(await returnedRefunds.ofPayments([data])).size) throw err;
    logger.error('A refund at Stripe could not be recorded beside one that came back', { paymentId: data.id });
    return undefined;
  }
}
// An admin says that what came back was settled another way (paid by hand, by their bank, or not wanted), or takes that
// back. Kept on the refund itself, with who said it and when; every step stays in `log`. It moves no money.
async function settleReturned(refundRowId, { settled, owedCents = null, note = null, adminId }) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const { data: row, error } = await db.from('Refund').select(returnedRefunds.FIELDS).eq('id', refundRowId).maybeSingle();
    if (error) throw fail('Refund recovery is unavailable.', 503);
    const was = noteOf(row);
    if (!was) throw fail('This refund was not sent back.', 404, 'NOT_FOUND');
    const stand = returnedRefunds.standOf(row);
    if (settled ? was.settled && stand.owed <= 0 : !was.settled) return row;
    // What a dispute paid is the bank's doing: only what an admin said can be taken back.
    const byDispute = was.settled?.dispute || 0;
    if (!settled && stand.settled <= byDispute) throw fail("The bank paid this back in the dispute, so there is nothing to undo.", 409, 'PAID_BY_DISPUTE');
    if (settled && stand.owed <= 0) throw fail('Nothing is owed on this refund any more.', 409, 'NOTHING_OWED');
    // So much was settled as they saw to be owed. What comes back after that, or what is owed beyond it, is owed.
    if (settled && owedCents !== stand.owed) throw fail(`What is owed has changed: it is ${require('./businessMoney/shared').money(stand.owed)} now. Look at it again.`, 409, 'OWED_CHANGED');
    const step = { at: new Date().toISOString(), by: adminId, note: note || null, cents: settled ? stand.owed : stand.settled - byDispute };
    const { settled: _before, ...rest } = was;
    const inAll = settled ? stand.settled + stand.owed : byDispute;
    const next = { ...rest, ...(inAll > 0 ? { settled: { ...step, cents: inAll, ...(byDispute ? { dispute: byDispute } : {}) } } : {}), log: [...(was.log || []), { ...step, did: settled ? 'settled' : 'undone' }] };
    if (await saveReturned(row, was, next)) {
      const payment = await paymentById(row.payment_id).catch(() => null);
      await tellReturned(row.payment_id).catch(err => logger.warn('A returned refund was not told of', { paymentId: row.payment_id, error: err.message }));
      // The payer's bill in Mail keeps what it says.
      if (payment?.metadata?.type === 'invoice_payment' && payment.metadata.invoice_id) await require('./invoiceBills').onInvoiceRefunded(payment.metadata.invoice_id);
      await require('./businessCommerce/orderEvents').refundChanged(payment);
      return { ...row, metadata: { ...row.metadata, returned: next } };
    }
  }
  throw fail('This refund changed meanwhile. Look at it again.', 409, 'refund_conflict');
}
// `pressed`: somebody asked for it just now ("try again" on a cancelled booking), and it isn't the recovery job.
async function recoverRequest(request, { pressed = false } = {}) {
  const payment = await paymentById(request.payment_id);
  if (request.operation === 'release') {
    const { intent } = await verifyProvider(payment, true);
    if (intent.status === 'canceled') {
      await rpc('record_payment_refund_release', { p_request_id: request.id, p_expected: snapshot(payment),
        p_intent_id: intent.id, p_provider_status: intent.status });
      return response(payment.id, request.id);
    }
  } else {
    // What can't be recorded beside this open request is looked at below (create).
    await reconcile(payment.id).catch((err) => { if (err.dbCode !== 'PT409') throw err; });
    const current = await response(payment.id, request.id);
    if (current.refundRequest.providerRefundId || !['pending', 'requires_action'].includes(current.refundRequest.status)) return current;
  }
  return create({ pressed, paymentId: request.payment_id, requestId: request.id, actorId: request.actor_id,
    actorMode: request.actor_mode, amount: request.requested_amount, reason: request.reason, description: request.description });
}
/**
 * Ends a refund that Stripe refused for certain and that isn't wanted any more: it isn't tried again, and the payment reads what it did
 * before it was asked for. Answers { ended: true, already, payment, refundRequest } or { ended: false, why }, and then nothing is changed:
 *   NOT_FOUND, NOT_A_REFUND (a hold), MADE (Stripe has it, or it went through), MADE_SINCE (another was made there since),
 *   NOT_REFUSED (never answered, unsure, or tried again meanwhile), AT_WORK, ANOTHER_ON_ITS_WAY, PART_OF_A_STOP, PAYMENT_STATE.
 * Throws when Stripe or the database can't be read: not known is not ended.
 */
async function endRefused(requestId) {
  const { data: request, error } = await db.from('PaymentRefundRequest').select('*').eq('id', requestId).maybeSingle();
  if (error) throw fail('This refund can’t be read right now.', 503);
  if (!request) return { ended: false, why: 'NOT_FOUND' };
  const payment = await paymentById(request.payment_id);
  if (!turnedDown(request)) {
    if (request.operation !== 'refund') return { ended: false, why: 'NOT_A_REFUND' };
    if (!/^refused:/.test(request.provider_status || '')) return { ended: false, why: request.status === 'succeeded' || request.provider_refund_id ? 'MADE' : 'NOT_REFUSED' };
    await verifyProvider(payment);
    const found = await discover(payment, (await localRecords(payment)).requests);
    if (found.some(r => r.requestId === request.id)) return { ended: false, why: 'MADE' };
    if (madeSince(found, request)) return { ended: false, why: 'MADE_SINCE' };
  }
  const { data, error: refused } = await db.rpc('end_refused_refund', { p_request_id: request.id, p_refused: request.provider_status });
  if (refused) throw fail('This refund can’t be ended right now.', 503);
  if (data.error) return { ended: false, why: data.error };
  if (!data.already) logger.info('A refused refund was ended', { requestId: request.id, paymentId: payment.id });
  return { ended: true, already: data.already, payment: publicPayment(data.payment), refundRequest: publicRequest(data.request) };
}
// ── A refund of ours that staff settled at Stripe ──────────────
// They gave the money back in Stripe's own pages, so this request isn't needed any more, and while it is open nobody is paid what is
// left. It is closed as done (the customer has what it was for) only on what Stripe's own list shows, never on a typed amount.
// Kept on the request: when, who, and what Stripe showed: "settled <time> <admin> <cents>", and "late" once Stripe made ours after all.
const SETTLED = /^settled (\S+) (\S+) (\d+)( late)?$/;
const settledBy = (request) => { const [, at, by, given] = (request?.status === 'succeeded' && SETTLED.exec(request.provider_status || '')) || []; return at ? { at, by, givenCents: Number(given) } : null; };
/**
 * Stripe promises no end for an answer that never came: it can still make a refund that staff closed. Then the customer may have got it
 * twice, and the admins are told, once. Before it is recorded, which can fail (it may not add up) or takes the mark off the request.
 */
async function noteLate(payment, found, requests) {
  for (const receipt of found.filter(r => r.requestId && !unpaid(r.status))) {
    const request = requests.find(r => r.id === receipt.requestId);
    const closed = settledBy(request);
    if (!closed || request.provider_status.endsWith(' late')) continue;
    const { data: mine, error } = await db.from('PaymentRefundRequest').update({ provider_status: `${request.provider_status} late` })
      .eq('id', request.id).eq('provider_status', request.provider_status).select('id');
    if (error) throw fail('Refund recovery is unavailable.', 503);
    if (!mine.length) continue;
    logger.error('A refund that staff had closed was made by Stripe after all', { requestId: request.id, paymentId: payment.id, refundId: receipt.id });
    void require('./adminAlerts').notifyClosedRefundCame({ request, payment, refundId: receipt.id, givenCents: closed.givenCents })
      .catch(err => logger.error('The admins were not told of a closed refund that came after all', { requestId: request.id, error: err.message }));
  }
}
const requestById = async (id) => {
  const { data, error } = await db.from('PaymentRefundRequest').select('*').eq('id', id).maybeSingle();
  if (error) throw fail('Refund recovery is unavailable.', 503);
  if (!data) throw fail('This refund could not be found.', 404, 'NOT_FOUND');
  return data;
};
/** What the bank took of a payment in disputes that stand as lost, in cents: since this request was made, and in all. */
function tookOf(payment, request) {
  const lost = require('./disputeDesk').entriesOf(payment.dispute).filter(one => one.status === 'lost');
  // Stripe's times are whole seconds.
  const from = Math.floor(Date.parse(request.created_at) / 1000) * 1000;
  const sum = list => list.reduce((all, one) => all + (one.amount_cents || 0), 0);
  return { since: sum(lost.filter(one => !one.closed_at || Date.parse(one.closed_at) >= from)), all: sum(lost) };
}
/**
 * What has to be given back for a request by hand (`needCents`), and what of it is missing. What the bank gave the customer since it was asked for
 * counts, and it is never more than what was left of the charge. `live`: all refunds of the payment, `given`: those made for this one.
 */
function missingOf(payment, request, { charged, live, given }) {
  const took = tookOf(payment, request);
  const needCents = Math.max(0, Math.min(request.amount_cents - took.since, charged - took.all - (live - given)));
  return { tookCents: took.since, needCents, missingCents: Math.max(0, needCents - given) };
}
/** The same for the staff's list, from our own receipts: by request id, only for those of which the bank took a part. */
async function missingByRequest(list) {
  const parts = list.filter(one => one.payment && tookPart(one));
  const out = new Map();
  for (let i = 0; i < parts.length; i += 100) {
    const some = parts.slice(i, i + 100);
    const { data, error } = await db.from('PaymentRefundReceipt').select('payment_id, request_id, amount_cents, provider_created_at').eq('status', 'succeeded').in('payment_id', some.map(one => one.payment.id));
    if (error) throw fail('Refund recovery is unavailable.', 503);
    for (const one of some) {
      const receipts = data.filter(row => row.payment_id === one.payment.id);
      const given = givenSince(receipts, one);
      const live = Math.max(given, receipts.reduce((sum, row) => sum + row.amount_cents, 0), one.payment.dispute?.refunded_before || 0);
      out.set(one.id, missingOf(one.payment, one, { charged: capturedFeeCents(one.payment) ?? one.payment.amount_total, live, given }));
    }
  }
  return out;
}
/** What was given back in Stripe's own pages since a request was made, by our receipts. */
const givenSince = (receipts, request) => receipts.filter(row => !row.request_id && Date.parse(row.provider_created_at) >= Math.floor(Date.parse(request.created_at) / 1000) * 1000)
  .reduce((sum, row) => sum + row.amount_cents, 0);
/** The open refund of a payment of which the bank took a part, or null. */
async function partOpen(paymentId) {
  const { data, error } = await db.from('PaymentRefundRequest').select('*').eq('payment_id', paymentId).eq('operation', 'refund').eq('status', 'pending');
  if (error) throw fail('Refund recovery is unavailable.', 503);
  return data.find(tookPart) || null;
}
/** What the admins read of that refund (disputeDesk, once for each): { request, payment, part }, or null once it is settled. */
async function partToTell(paymentId, requestId) {
  const request = await partOpen(paymentId);
  if (request?.id !== requestId) return null;
  const payment = await paymentById(paymentId);
  return { request, payment, part: (await missingByRequest([{ ...request, payment }])).get(request.id) };
}
/**
 * A dispute that we had lost was won: the refunds that the loss had ended, had made smaller, or that wait because of it, where the customer doesn't
 * have all of it now, and one that belongs to calling off a task (`task`), which a loss doesn't end. [{ id, amountCents, hasCents, open, task, goesOut }]: `goesOut`, how the recovery job sends that one by itself (goesOn).
 */
async function missingAfterWin(payment) {
  const { requests, receipts } = await localRecords(payment);
  const open = requests.find(one => one.operation === 'refund' && one.status === 'pending' && !one.provider_refund_id && !tookPart(one));
  const task = open && await endsATask(open) ? open.id : null;
  return requests.filter(one => one.operation === 'refund' && (endedByBank(one) || settledBy(one) || tookPart(one) || one.id === task)).map((one) => {
    const given = Math.max(settledBy(one)?.givenCents || 0, givenSince(receipts.filter(row => row.status === 'succeeded'), one));
    return { id: one.id, amountCents: one.amount_cents, hasCents: Math.min(one.amount_cents, given + tookOf(payment, one).since), open: one.status === 'pending', ...(one.id === task ? { task: true, goesOut: payment.dispute_status === 'won' ? goesOn(one) : null } : {}) };
  }).filter(one => one.hasCents < one.amountCents);
}
/**
 * What Stripe shows for one request, asked at this moment: `own`: its refund is there. `givenCents`: what was given back in Stripe's own
 * pages since it was asked for. `tookCents`, `needCents`, `missingCents`: missingOf. `onTheirWay`: one of those isn't through yet. `sureAt`: from when on nothing of this request can come any
 * more, null when that is so already. A try that Stripe never answered, or answered with its own error, may still be finished by Stripe,
 * which keeps each try for a day; after that day, or once too little is left to refund, it can't be.
 */
async function atStripe(request, payment) {
  const { intent } = await verifyProvider(payment);
  const { found, apart } = await readStripe(payment);
  const live = found.filter(r => !unpaid(r.status));
  const since = live.filter(r => !r.requestId && !apart.has(r.id) && madeSince([r], request));
  const open = [request.provider_started_at && Date.parse(request.provider_started_at) + TEN_MINUTES, isUnsure(request) && lastTryAt(request)].filter(Boolean);
  const canCome = open.length > 0 && intent.amount_received - cents(live) >= request.amount_cents;
  const sureAt = canCome ? Math.max(...open) + A_DAY_MS : 0;
  return { own: found.some(r => r.requestId === request.id), givenCents: cents(since),
    ...missingOf(payment, request, { charged: intent.amount_received, live: cents(live), given: cents(since) }), onTheirWay: since.some(r => r.status !== 'succeeded'), sureAt: sureAt > Date.now() ? new Date(sureAt).toISOString() : null };
}
/** What staff reads of it before they close it. Null for a request that isn't open, or that lets a hold go. */
async function openAtStripe(requestId) {
  const request = await requestById(requestId);
  return request.status === 'pending' && request.operation === 'refund' ? { ...await atStripe(request, await paymentById(request.payment_id)), amountCents: request.amount_cents } : null;
}
// One that is over keeps its number. Won, or an inquiry that ended, took nothing; what a lost one took is counted beside the refunds (apply_payment_dispute).
// (Lost before disputes had a note: what the bank took isn't known here.)
const inDispute = payment => payment.payment_status === 'disputed' || Boolean(payment.dispute_id && !(payment.dispute_status === 'won' || (payment.dispute_status === 'lost' && payment.dispute)));
/** Records what stands at Stripe now that the request is closed: what is left is paid out again. Done again by the recovery job. */
const finishClosing = request => reconcile(request.payment_id);
/**
 * Closes it. Answers the request, closed now or before (settledBy). Two who press at once, or a try that begins at the
 * same moment: only one change goes through on the request as it was read.
 */
async function closeByHand(requestId, adminId) {
  const { money } = require('./businessMoney/shared');
  let request = await requestById(requestId);
  if (settledBy(request)) {
    if ((await paymentById(request.payment_id)).payment_status === 'refund_pending') await finishClosing(request);
    return request;
  }
  if (request.operation !== 'refund') throw fail('This lets a card hold go. Let it go at Stripe, and it ends here by itself.', 409, 'NOT_A_REFUND');
  if (await endsATask(request)) throw fail('This refund is part of calling off a task, so it can’t be closed here. Whoever looks after Pantopus’s code finishes it together with the task.', 409, 'TASK_CALLED_OFF');
  // First whatever can be recorded beside it: its own refund may have come, and whoever reads what went back reads it all.
  await reconcile(request.payment_id).catch((err) => { if (err.dbCode !== 'PT409') throw err; });
  request = await requestById(requestId);
  const payment = await paymentById(request.payment_id);
  if (inDispute(payment)) throw fail('The bank has a dispute on this payment. It is settled there first.', 409, 'DISPUTED');
  if (request.status !== 'pending') throw fail(request.status === 'succeeded' ? 'This refund went through by itself meanwhile.' : 'Stripe has this refund, and it isn’t over yet. Look at it there.', 409, 'CHANGED');
  const stands = await atStripe(request, payment);
  if (stands.own) throw fail('Stripe has this refund itself. It ends here by itself.', 409, 'CHANGED');
  if (stands.onTheirWay) throw fail('The refund made at Stripe isn’t through yet. Close this one once it is.', 409, 'NOT_THROUGH');
  if (stands.missingCents) {
    const [given, asked, need, missing] = [stands.givenCents, request.amount_cents, stands.needCents, stands.missingCents].map(cents => money(cents));
    const isFor = need === asked ? `it is for ${asked}` : stands.tookCents ? `it is for ${asked}, of which the bank gave the customer ${money(stands.tookCents)} after a dispute` : `it is for ${asked}, of which ${need} could still go back`;
    throw fail(stands.givenCents ? `Stripe shows ${given} given back since this was asked for, and ${isFor}. Give the other ${missing} back there first. If the ${given} was for something else, give back all ${need}.`
      : need === asked ? `Stripe shows nothing given back since this was asked for. Give the ${asked} back there first.`
        : `Stripe shows nothing given back since this was asked for, and ${isFor}. Give the other ${missing} back there first.`, 409, 'NOT_GIVEN_BACK');
  }
  if (stands.sureAt) {
    const at = new Date(stands.sureAt).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    throw fail(`Stripe never said what became of our own try, and may still finish it. Close this after ${at} Pacific time.`, 409, 'MAY_STILL_COME');
  }
  const now = new Date().toISOString();
  const mark = `settled ${now} ${adminId} ${stands.givenCents}`;
  const { data: closed, error: notSaved } = await db.from('PaymentRefundRequest').update({ status: 'succeeded', provider_status: mark, lease_token: null, lease_until: null, updated_at: now })
    .eq('id', request.id).eq('status', 'pending').eq('updated_at', request.updated_at).or(`lease_until.is.null,lease_until.lt."${now}"`).select('*');
  if (notSaved) throw fail('Refund recovery is unavailable.', 503);
  if (!closed.length) {
    const other = await requestById(requestId);
    if (settledBy(other)) return other;
    throw fail('This refund was being tried at the same moment. Look at it again.', 409, 'CHANGED');
  }
  try {
    await finishClosing(closed[0]);
  } catch (err) {
    if (err.dbCode !== 'PT409') throw err; // closed; the recovery job, or the same press again, finishes it
    // It doesn't add up after all: open again, as it was.
    await db.from('PaymentRefundRequest').update({ status: 'pending', provider_status: request.provider_status, updated_at: new Date().toISOString() }).eq('id', request.id).in('provider_status', [mark, `${mark} late`]);
    throw fail('What Stripe shows doesn’t add up with our records, so this stays open.', 409, 'DOES_NOT_ADD_UP');
  }
  logger.info('A refund that was settled at Stripe was closed', { requestId, paymentId: request.payment_id, adminId, givenCents: stands.givenCents });
  return closed[0];
}
// For the recovery job: closed ones whose payment still waits, because the last step was cut off.
async function halfClosed(limit = 50) {
  const { data, error } = await db.from('PaymentRefundRequest').select('id, payment_id, payment:payment_id!inner(payment_status)').eq('status', 'succeeded').like('provider_status', 'settled %')
    .eq('payment.payment_status', 'refund_pending').order('updated_at', { ascending: false }).limit(limit);
  if (error) throw new Error(`Closed refunds read failed: ${error.message}`);
  return data || [];
}
module.exports = { ADMINS_TOLD, inDispute, tookPart, tookOf, missingByRequest, missingAfterWin, endedByBank, bankGave, partOpen, partToTell, create, endRefused, closeByHand, openAtStripe, settledBy, halfClosed, finishClosing, waitsForPerson, goesOn, history, payerReads, reconcile, reconcileEvent, recoverRequest, returnedUntold, tellReturned, settleReturned, snapshot, publicRequest, settleInvoiceAfterRefund, reopenInvoiceAfterLateWin, afterRecorded,
  isBusinessRepriceablePayment,
  _test: { assertIntent, verifiedReceipt, discover, legacyRequestId, repayments } };
