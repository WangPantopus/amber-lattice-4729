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
const FEE_REFUND_MESSAGE = "Cancellation and no-show fees can't be refunded in the app. Contact support.";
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
async function rpc(name, args) {
  const { data, error } = await db.rpc(name, args);
  if (error || !data) throw fail('Refund progress could not be saved. Retry the same request.', 503, 'refund_save_pending');
  if (data.error) {
    const status = data.error === 'NOT_FOUND' ? 404 : ['FORBIDDEN', 'SUPPORT_REQUIRED'].includes(data.error) ? 403 : 409;
    const err = fail(data.error === 'SUPPORT_REQUIRED' ? (data.reason === 'GIG_FEE' ? FEE_REFUND_MESSAGE
      : 'Payment has been released to the worker. Contact support for a refund.') :
      `Refund could not continue (${data.error}).`, status, data.error);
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
  const retryActor = actor ? r.actor_id === actor.id && (r.actor_mode === 'payer' || (r.actor_mode === 'admin' && actor.mode === 'admin')) : false;
  return { requestId: r.id, paymentId: r.payment_id, operation: r.operation, amountCents: r.amount_cents,
    currency: r.currency, status: r.status, providerRefundId: r.provider_refund_id || null,
    canRetry: retryActor && (r.requested_amount === null || r.requested_amount >= 50)
      && ['pending', 'requires_action'].includes(r.status), reversalStatus: r.reversal_status,
    // Retain the original input so cold retries do not change an omitted amount
    // into a different explicit-amount operation.
    requestedAmountCents: r.requested_amount, reason: r.reason, description: r.description || null };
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
  return { requests: records.requests.map(r => publicRequest(r, { id: actorId, mode: actorMode })), refunds: records.receipts.map(legacyReceipt), payment: { ...publicPayment(payment), ...await readProjection(payment) } };
}
async function response(paymentId, requestId) {
  const payment = await paymentById(paymentId);
  const records = await localRecords(payment);
  const request = records.requests.find(r => r.id === requestId);
  if (!request) throw fail('Refund request recovery is unavailable.', 503);
  const receipt = records.receipts.find(r => r.request_id === requestId);
  return { success: request.status === 'succeeded', refundRequest: publicRequest(request, { id: request.actor_id, mode: request.actor_mode }),
    refund: receipt ? legacyReceipt(receipt) : null, refundId: receipt?.provider_refund_id || null, payment: { ...publicPayment(payment), ...await readProjection(payment) } };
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
// finishes it: every step can be done again.
async function settleInvoiceAfterRefund(payment) {
  const invoiceId = payment?.metadata?.invoice_id;
  if (payment?.metadata?.type !== 'invoice_payment' || !invoiceId) return;
  const full = payment.payment_status === 'refunded_full';
  if (!full && !(payment.refunded_amount > 0)) return;
  const { data: invoice, error } = await db.from('BusinessInvoice')
    .select('id, status, paid_at, refunded_cents, business_user_id, recipient_user_id, total_cents, way_in, pay_link_token, quote_id, guest_name, crew_day_link_id, customer_label')
    .eq('id', invoiceId).eq('payment_id', payment.id).maybeSingle();
  if (error) logger.warn('Refunded invoice could not be read', { paymentId: payment.id, invoiceId, error: error.message });
  if (!invoice) return;
  if (['sent', 'viewed', 'overdue'].includes(invoice.status) && !invoice.paid_at) {
    // Its follow-ups run the steps after a refund again (invoicePayments.afterPaid).
    // eslint-disable-next-line global-require
    await require('./businessMoney/invoicePayments').finalize(invoiceId, { paymentId: payment.id, source: 'refund' })
      .catch((err) => logger.warn('Refunded invoice could not be saved as paid', { paymentId: payment.id, invoiceId, error: err.message }));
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
      logger.warn('Refunded invoice could not be saved', { paymentId: payment.id, invoiceId, error: saveError.message });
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
// A mail coupon the payment was made with (an invoice, a pay-link, the counter, a booking) comes back with all of the
// money, while it is still good (coupons/offerRedemptions giveBackFor). Run wherever a refund is recorded, the webhook
// included; it changes a coupon once and never fails the refund.
async function giveCouponBack(payment) {
  if (payment?.payment_status !== 'refunded_full' || !payment.metadata?.offer_redemption_id) return;
  // eslint-disable-next-line global-require
  await require('./coupons/offerRedemptions').giveBackFor(payment);
}
// What follows a refund once it is recorded, wherever it was made and whenever Stripe settled it: run after every save
// of receipts (a refund made here, a webhook, the recovery job), so each step changes or says a thing once and can be
// done again. The money has moved by now, so nothing here fails the refund; a step that failed is done by the next run.
async function afterRecorded(payment) {
  // eslint-disable-next-line global-require
  const steps = [settleInvoiceAfterRefund, giveCouponBack, (p) => require('./businessMoney/refunds').onRefundRecorded(p)];
  for (const step of steps) {
    try {
      await step(payment);
    } catch (err) {
      logger.warn('A step after a refund was skipped', { paymentId: payment?.id, error: err.message });
    }
  }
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
    const { loadChatPeople } = require('./chatPeople');
    const people = await loadChatPeople([invoice.recipient_user_id]);
    payerName = people.get(String(invoice.recipient_user_id))?.displayName || 'A customer';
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
  await require('./notificationService').createNotification({
    userId: ownerId,
    type: 'invoice_refunded',
    title: named ? `Invoice refunded: ${total}` : `Payment refunded: ${total}`,
    body,
    link: `/app/businesses/${invoice.business_user_id}/dashboard?tab=invoices`,
    metadata: { invoice_id: invoice.id, business_id: invoice.business_user_id, amount_cents: invoice.total_cents },
    context: 'personal',
    idempotencyKey: `invoice-refunded:${invoice.id}`,
  });
}
// A business payment's share is re-priced after each partial refund (a plan spot or bill: planPaid; an invoice,
// pay-link, booking or package: businessMoney/refunds), which changes the payment's snapshot that an earlier refund
// request froze. Its final receipts already recorded exactly are left out of a later reconciliation, so the next
// refund on it can go ahead; anything new or different is still sent and proven. A task's payment (gig_id set) and
// every other kind are reconciled as before.
const REPRICEABLE_SOLD_TYPES = new Set(['plan_spot', 'plan_bill', 'invoice', 'pay_link', 'booking', 'package', 'catalog_order']);
function isBusinessRepriceablePayment(payment) {
  return Boolean(payment) && !payment.gig_id && REPRICEABLE_SOLD_TYPES.has(payment.sold_type);
}
function alreadyRecorded(payment, receipt, recorded) {
  if (payment.payment_type !== 'plan_payment' && !isBusinessRepriceablePayment(payment)) return false;
  const row = recorded.find(r => r.provider_refund_id === receipt.id);
  return Boolean(row && ['succeeded', 'failed', 'canceled'].includes(row.status) && row.status === receipt.status
    && row.amount_cents === receipt.amountCents && (row.request_id || null) === (receipt.requestId || null)
    && row.payment_id === payment.id);
}
// A refund can come undone: up to 30 days after Stripe called it paid, the customer's bank may send it back, and the
// money is in Pantopus's own Stripe balance again. What was recorded stands, and nothing is worked out again: the payee
// gave that money back, and it is still owed to the customer, who has to get it another way. So the refund's own row
// ("Refund".metadata.returned: { at, status, again?, told? }) says it came back, and the admins are told.
// Someone may repay it by hand at Stripe, as one new refund of the same amount: `again` says which and how it stands. It
// takes the first one's place, so it is no second refund of the payee's. Any other amount is a refund of its own.
const TELLING_MS = 90 * 1000;
const unpaid = status => ['failed', 'canceled'].includes(status);
const cameBack = (receipt, recorded) => unpaid(receipt.status)
  && recorded.some(row => row.provider_refund_id === receipt.id && row.status === 'succeeded');
async function refundRows(receipts) {
  if (!receipts.length) return new Map();
  const { data, error } = await db.from('Refund').select('id, stripe_refund_id, metadata').in('stripe_refund_id', receipts.map(r => r.id));
  if (error) throw fail('Refund recovery is unavailable.', 503);
  return new Map((data || []).map(row => [row.stripe_refund_id, row]));
}
// The refund made by hand in place of one that came back, or null: the one noted already while it stands, else the oldest
// that hasn't failed. Never one that was recorded before, or that already stands in for another.
function madeAgain(one, rows, found, recorded) {
  const againOf = id => rows.get(id)?.metadata?.returned?.again?.id;
  const others = [...rows.keys()].filter(id => id !== one.id).map(againOf);
  const all = found.filter(r => !r.requestId && r.id !== one.id && r.amountCents === one.amountCents
    && Date.parse(r.createdAt) > Date.parse(one.createdAt) && !others.includes(r.id)
    && !recorded.some(row => row.provider_refund_id === r.id)).sort((x, y) => Date.parse(x.createdAt) - Date.parse(y.createdAt));
  const noted = all.find(r => r.id === againOf(one.id));
  if (noted && !unpaid(noted.status)) return noted;
  return all.find(r => !unpaid(r.status)) || noted || null;
}
// Several events say it at the same moment: only the one that finds the note as it was read saves it, and goes on.
async function saveReturned(row, was, returned) {
  const save = db.from('Refund').update({ metadata: { ...row.metadata, returned } }).eq('id', row.id);
  const { data, error } = await (was ? save.eq('metadata->returned', JSON.stringify(was)) : save.is('metadata->>returned', null)).select('id');
  if (error) throw fail('A returned refund could not be saved.', 503, 'refund_save_pending');
  return data.length > 0;
}
async function noteReturned(payment, one, row, again) {
  if (!row) {
    logger.error('A returned refund has no row of its own', { paymentId: payment.id, refundId: one.id });
    return;
  }
  const latest = again && { id: again.id, status: again.status };
  let note = row.metadata?.returned || null;
  if (!note || (latest && (note.again?.id !== latest.id || note.again?.status !== latest.status))) {
    const { telling_at: _before, ...kept } = note || {};
    const next = { ...kept, at: note?.at || new Date().toISOString(), status: one.status, ...(latest ? { again: latest } : {}) };
    if (!(await saveReturned(row, note, next))) return;
    note = next;
  }
  // Told once that it is owed, and once more if what was made in its place, and noted, didn't go through either. An email
  // that couldn't be sent leaves `telling_at`, and is tried again: by the next event, and by the recovery job
  // (jobs/reconcilePaymentRefunds).
  const about = latest?.id || one.id;
  if ((latest && !unpaid(latest.status)) || note.told === about || Date.parse(note.telling_at) > Date.now() - TELLING_MS) return;
  const telling = { ...note, telling_at: new Date().toISOString() };
  if (!(await saveReturned(row, note, telling))) return;
  logger.error('A refund that had gone through was sent back by the bank', { paymentId: payment.id, refundId: one.id, amountCents: one.amountCents });
  // eslint-disable-next-line global-require
  const told = await require('./adminAlerts').notifyRefundSentBack({ paymentId: payment.id, refundId: one.id, againId: latest?.id || null, amountCents: one.amountCents })
    .catch(() => false);
  if (!told) {
    logger.error('The admins were not told of a returned refund', { paymentId: payment.id, refundId: one.id });
    return;
  }
  const { telling_at: _over, ...rest } = telling;
  await saveReturned(row, telling, { ...rest, told: about });
}
// For the recovery job: the payments with a returned refund whose email didn't go out, for a week.
async function returnedUntold(limit = 20) {
  const { data, error } = await db.from('Refund').select('payment_id').not('metadata->>returned', 'is', null)
    .gte('metadata->returned->>at', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString())
    .or('metadata->returned->>telling_at.not.is.null,and(metadata->returned->>told.is.null,metadata->returned->>again.is.null)')
    .order('created_at', { ascending: false }).limit(limit);
  if (error) throw new Error(`Returned refunds read failed: ${error.message}`);
  return [...new Set((data || []).map(row => row.payment_id))];
}
async function reconcile(paymentId) {
  let payment = await paymentById(paymentId);
  await verifyProvider(payment);
  const records = await localRecords(payment);
  const found = await discover(payment, records.requests);
  const returned = found.filter(r => cameBack(r, records.receipts));
  const rows = await refundRows(returned);
  const apart = new Set();
  for (const one of returned) {
    const again = madeAgain(one, rows, found.filter(r => !apart.has(r.id)), records.receipts);
    await noteReturned(payment, one, rows.get(one.id), again);
    apart.add(one.id);
    if (again) apart.add(again.id);
  }
  const receipts = found.filter(r => !apart.has(r.id) && !alreadyRecorded(payment, r, records.receipts));
  const result = await rpc('record_payment_refund_receipts', { p_payment_id: payment.id,
    p_expected: snapshot(payment), p_receipts: receipts });
  payment = result.payment;
  await afterRecorded(payment);
  return { payment, receipts };
}
function legacyRequestId(paymentId, amount, reason, actorId, actorMode) {
  const h = createHash('sha256').update(JSON.stringify(['refund-v1', paymentId, amount ?? null, reason, actorId, actorMode])).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
async function create({ paymentId, amount = null, reason, description = null, actorId, actorMode = 'payer', requestId, selfService = false,
  businessPartial = false, beforePayout = false }) {
  let request;
  try {
    if (amount !== null && (!Number.isSafeInteger(amount) || amount <= 0)) throw fail('Refund amount must be a positive integer.', 400);
    if (!REASONS.has(reason)) throw fail('Invalid refund reason.', 400);
    if (!actorId || actorId === 'system') actorId = null;
    description = description || null;
    const id = String(requestId || legacyRequestId(paymentId, amount, reason, actorId, actorMode)).toLowerCase();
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
    if (!request && !release) { await reconcile(paymentId); payment = await paymentById(paymentId); }
    else await verifyProvider(payment, release);
    // A business's own refund (Wave A) is reserved only while the payment is still held, under its row lock, so it can
    // never race the payout (reserve_business_payment_refund); every other refund reserves as before.
    const reserved = await rpc(beforePayout ? 'reserve_business_payment_refund' : 'reserve_payment_refund', { p_payment_id: paymentId, p_request_key: id,
      p_actor_id: actorId, p_actor_mode: actorMode, p_amount: amount, p_reason: reason, p_description: description,
      p_expected: snapshot(payment), p_operation: release ? 'release' : 'refund' });
    request = reserved.request; payment = reserved.payment;
    if (!['pending', 'requires_action'].includes(request.status)) return response(paymentId, request.id);
    if (!release) {
      const recovered = await reconcile(paymentId);
      records = await localRecords(recovered.payment);
      request = records.requests.find(r => r.id === request.id);
      if (request.provider_refund_id || request.status !== 'pending') return response(paymentId, request.id);
    }
    const { intent } = await verifyProvider(payment, release);
    if (release && intent.status === 'canceled') {
      await rpc('record_payment_refund_release', { p_request_id: request.id, p_expected: snapshot(payment),
        p_intent_id: intent.id, p_provider_status: intent.status });
      return response(paymentId, request.id);
    }
    // A lease protects simultaneous HTTP/job retries. Discovery above always
    // runs, including after the conservative provider idempotency window.
    const claim = await rpc('claim_payment_refund', { p_request_id: request.id, p_actor_id: actorId,
      p_actor_mode: actorMode, p_lease_token: randomUUID() });
    request = claim.request;
    if (!claim.claimed) return response(paymentId, request.id);
    if (Date.now() - Date.parse(request.provider_started_at) > 10 * 60 * 1000) {
      throw fail('The previous provider outcome is unknown. The same request is retained for reconciliation.', 409, 'refund_reconciliation_required');
    }
    if (release) {
      const canceled = assertIntent(payment, await stripe.paymentIntents.cancel(intent.id, {}, { idempotencyKey: `refund-release:${request.id}` }));
      if (canceled.status !== 'canceled' || (canceled.amount_received || 0) !== 0) throw fail('Hold release is awaiting provider confirmation.', 503);
      await rpc('record_payment_refund_release', { p_request_id: request.id, p_expected: snapshot(payment),
        p_intent_id: canceled.id, p_provider_status: canceled.status });
    } else {
      const refund = await stripe.refunds.create({ payment_intent: payment.stripe_payment_intent_id, amount: request.amount_cents,
        reason: ['duplicate', 'fraudulent'].includes(reason) ? reason : 'requested_by_customer',
        metadata: { payment_id: payment.id, refund_request_id: request.id } }, { idempotencyKey: `pantopus-refund:${request.id}` });
      const receipt = verifiedReceipt(payment, refund, [request]);
      const recorded = await rpc('record_payment_refund_receipts', { p_payment_id: payment.id, p_expected: snapshot(payment), p_receipts: [receipt] });
      await afterRecorded(recorded.payment);
    }
    return response(paymentId, request.id);
  } catch (error) {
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
  return reconcile(data.id);
}
async function recoverRequest(request) {
  const payment = await paymentById(request.payment_id);
  if (request.operation === 'release') {
    const { intent } = await verifyProvider(payment, true);
    if (intent.status === 'canceled') {
      await rpc('record_payment_refund_release', { p_request_id: request.id, p_expected: snapshot(payment),
        p_intent_id: intent.id, p_provider_status: intent.status });
      return response(payment.id, request.id);
    }
  } else {
    await reconcile(payment.id);
    const current = await response(payment.id, request.id);
    if (current.refundRequest.providerRefundId || !['pending', 'requires_action'].includes(current.refundRequest.status)) return current;
  }
  return create({ paymentId: request.payment_id, requestId: request.id, actorId: request.actor_id,
    actorMode: request.actor_mode, amount: request.requested_amount, reason: request.reason, description: request.description });
}
module.exports = { create, history, reconcile, reconcileEvent, recoverRequest, returnedUntold, snapshot, publicRequest, settleInvoiceAfterRefund, afterRecorded,
  isBusinessRepriceablePayment,
  _test: { assertIntent, verifiedReceipt, discover, legacyRequestId } };
