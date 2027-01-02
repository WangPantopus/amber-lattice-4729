'use strict';

/**
 * Server-only Crew Day quotes, payment terms and adjustments. No tax resolver
 * is configured here. Never pass client fields as a determination.
 * Existing tax-inclusive prices keep their meaning. A reviewed pretax amount
 * must independently reconcile to the total the home saw.
 */
const { isDeepStrictEqual } = require('node:util');
const { DateTime } = require('luxon');
const { isUuid, isIsoTime } = require('../../utils/pagingValues');
const { SERVICE_KEYS } = require('../crewDay/rules');
const { splitVisit, visitShare } = require('./refunds');

const money = n => Number.isSafeInteger(n) && n >= 0 && n <= 99999999;
const date = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && DateTime.fromISO(s, { zone: 'UTC' }).isValid;
const text = s => typeof s === 'string' && s.length <= 100 && Boolean(s.trim());
const tax = (base, bp) => Math.floor((base * bp + 5000) / 10000);
const collector = value => value === 'pantopus' || value === 'crew';

// One listed service at one destination. The provider must resolve the exact point,
// service, date, exemption status and collector. A day-wide rate, a ZIP or the fee
// basis cannot fill a gap. A move or revised scope needs a new determination.
async function lookupVisitTax({ day, booking }, resolve) {
  const item = booking?.line_items?.[0];
  const option = day?.price_options?.find(o => o.id === booking?.option_id);
  if (!text(option?.id) || typeof resolve !== 'function' || !isUuid(day?.id) || !isUuid(day.business_user_id)
    || !isUuid(booking?.id) || booking.crew_day_id !== day.id
    || !isIsoTime(booking.updated_at) || !isIsoTime(day.updated_at)
    || day.timezone !== 'America/Los_Angeles' || !date(booking.service_date)
    || !SERVICE_KEYS.includes(day.service) || day.service === 'other'
    || !Number.isFinite(booking.latitude) || Math.abs(booking.latitude) > 90
    || !Number.isFinite(booking.longitude) || Math.abs(booking.longitude) > 180
    || !option || option.needs_look || booking.quote_scope || booking.extra
    || booking.add_on_ids?.length || !Array.isArray(booking.line_items) || booking.line_items.length !== 1
    || item?.kind !== 'option' || item.id !== option.id || item.price_cents !== option.price_cents
    || !money(booking.price_cents) || !booking.price_cents || booking.price_cents !== item.price_cents) return null;

  const request = Object.freeze({
    business_id: day.business_user_id, day_id: day.id, day_version: day.updated_at,
    booking_id: booking.id, booking_version: booking.updated_at, service_date: booking.service_date,
    service: day.service, option_id: option.id, total_cents: booking.price_cents,
    latitude: booking.latitude, longitude: booking.longitude,
  });
  let decision;
  try {
    decision = await resolve(request);
  } catch {
    return null;
  }
  if (!decision || !Object.entries(request).every(([k, v]) => decision[k] === v)
    || decision.state !== 'WA' || decision.exact !== true || !text(decision.version)
    || !text(decision.jurisdiction_code) || !text(decision.jurisdiction_name)
    || !collector(decision.tax_collected_by) || !['taxable', 'exempt'].includes(decision.treatment)
    || !isIsoTime(decision.checked_at) || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(decision.checked_at)
    || Date.parse(decision.checked_at) > Date.now()
    || !date(decision.effective_from) || !date(decision.effective_through)
    || decision.effective_from > request.service_date || decision.effective_through < request.service_date) return null;
  const rate = decision.tax_rate_bp;
  const base = decision.pretax_cents;
  if (!Number.isInteger(rate) || rate < 0 || rate > 10000 || (rate === 0) !== (decision.treatment === 'exempt')
    || !money(base) || base !== splitVisit(request.total_cents, rate).work) return null;

  // Keep the accepted terms even after address removal. Never copy a point,
  // address, customer or raw provider response into the invoice.
  return Object.freeze({
    version: decision.version, service: request.service, service_date: request.service_date,
    jurisdiction_code: decision.jurisdiction_code, jurisdiction_name: decision.jurisdiction_name,
    checked_at: decision.checked_at, effective_from: decision.effective_from, effective_through: decision.effective_through,
    tax_collected_by: decision.tax_collected_by, treatment: decision.treatment, tax_rate_bp: rate,
    pretax_cents: base, tax_cents: request.total_cents - base, total_cents: request.total_cents,
  });
}

// Reuse the invoice rate, including any lower negotiated or founding terms.
// The resolver must confirm who collects before any price is calculated.
async function quoteVisit(input, resolve) {
  const { day, basis } = input;
  const businessUserId = day?.business_user_id;
  if (!['own', 'pantopus'].includes(basis)) return null;
  const terms = await lookupVisitTax(input, resolve);
  if (!terms) return null;
  const stripe = require('../../stripe/stripeService');
  const priced = await stripe.priceSale({
    businessUserId, soldType: 'invoice', amountCents: terms.pretax_cents,
    taxCents: terms.tax_cents, basis, taxCollectedBy: terms.tax_collected_by,
  });
  if (priced.amountToPayeeCents < 0) return null;
  return {
    terms, ...priced, retainedCents: priced.platformFeeCents - priced.wholeCardFeeCents + priced.businessCardFeeCents,
  };
}

// Cumulative remaining service, in cents. Use the accepted terms and the original
// reported processing cost after capture. Never look up today's tax or fees for
// a refund. Before capture the smaller charge gets its own processing estimate.
function remainingVisit(quote, remainingCents, { captured, processingCents } = {}) {
  const terms = quote?.terms;
  if (!terms || !collector(terms.tax_collected_by) || quote.taxCollectedBy !== terms.tax_collected_by || !money(terms.pretax_cents) || !money(terms.total_cents)
    || !Number.isInteger(terms.tax_rate_bp) || terms.tax_rate_bp < 0 || terms.tax_rate_bp > 10000
    || terms.pretax_cents !== splitVisit(terms.total_cents, terms.tax_rate_bp).work
    || terms.total_cents !== terms.pretax_cents + terms.tax_cents || !terms.total_cents
    || quote.chargeCents !== terms.total_cents || !money(remainingCents) || remainingCents > terms.pretax_cents
    || !Number.isFinite(quote.feePct) || quote.feePct < 0 || quote.feePct > 100
    || !['business', 'pantopus'].includes(quote.cardFeeBorneBy) || typeof captured !== 'boolean'
    || (captured ? !money(processingCents) : processingCents != null)) return null;
  // All of the work has the tax that was agreed. Less work has its own, which is never more.
  const taxCents = remainingCents === terms.pretax_cents ? terms.tax_cents : tax(remainingCents, terms.tax_rate_bp);
  const total = remainingCents + taxCents;
  const card = captured ? processingCents : total ? require('../../stripe/stripeService').estimateCardFeeCents(total) : 0;
  const released = terms.total_cents - total;
  const share = visitShare({
    total: terms.total_cents, remaining: total, pretax: terms.pretax_cents, taxCents: terms.tax_cents,
    rate: terms.tax_rate_bp, collector: terms.tax_collected_by, feePct: quote.feePct,
    card, cardBy: quote.cardFeeBorneBy,
  });
  if (!share) return null;
  return {
    chargeCents: total, taxCents, withheldTaxCents: share.withheldTaxCents, wholeCardFeeCents: card,
    businessCardFeeCents: share.businessCardFeeCents, platformFeeCents: share.platformFeeCents,
    amountToPayeeCents: share.toPayeeCents,
    retainedCents: share.platformFeeCents - card + share.businessCardFeeCents,
    taxReductionCents: terms.tax_cents - taxCents, reductionCents: released,
  };
}

// The invoice owns the quote. Read it again instead of accepting prices or
// a determination from the payment caller. Only the single agreed option is
// supported. The Crew Day verifier has no live resolver by default.
async function paymentTerms(input, expected) {
  const { sale, metadata, feeRateSubjectId, amount, paymentMethodId, payerId, guest } = input;
  if (sale?.soldType !== 'invoice' || !isUuid(sale.soldId) || sale.soldId !== metadata?.invoice_id
    || metadata.type !== 'invoice_payment' || metadata.way_in !== 'crew_day'
    || !isUuid(metadata.crew_day_booking_id) || input.gigId || input.itemRate || sale.tipCents
    || input.existingPaymentId || metadata.offer_redemption_id) return null;
  const admin = require('../../config/supabaseAdmin');
  const { data: invoice, error } = await admin.from('BusinessInvoice').select('*')
    .eq('id', sale.soldId).eq('business_user_id', feeRateSubjectId)
    .eq('crew_day_booking_id', metadata.crew_day_booking_id).is('payment_id', null)
    .is('stripe_payment_intent_id', null).in('status', ['sent', 'viewed']).maybeSingle();
  const t = invoice?.crew_visit_terms;
  if (error || t?.v !== 1 || (expected && !isDeepStrictEqual(t, expected)) || t.booking_id !== invoice.crew_day_booking_id || !isUuid(t.day_id)
    || metadata.business_user_id !== invoice.business_user_id || invoice.total_cents !== amount
    || sale.basis !== t.fee_basis || sale.basis !== invoice.fee_basis || sale.taxCents !== invoice.tax_cents
    || invoice.currency !== 'usd' || invoice.tips_on || invoice.tip_cents || invoice.discount_cents
    || (guest ? !guest.ref || invoice.guest_token_hash?.slice(0, 32) !== guest.ref || payerId != null || invoice.recipient_user_id
      : !payerId || invoice.recipient_user_id !== payerId || invoice.guest_token_hash)) return null;
  const [day, booking] = await Promise.all([
    require('../crewDay/store').getDay(t.day_id, { kind: 'offer' }),
    require('../crewDay/bookings').loadBooking(t.booking_id),
  ]);
  if (!day || !booking || day.business_user_id !== feeRateSubjectId || booking.crew_day_id !== day.id
    || day.updated_at !== t.day_version || booking.updated_at !== t.booking_version || booking.option_id !== t.option_id
    || booking.price_cents !== amount || booking.tax_cents !== sale.taxCents || booking.payment_method_id !== paymentMethodId
    || (guest ? !guest.customerId || booking.card_customer_id !== guest.customerId : booking.household_user_id !== payerId)) return null;

  // An older Crew writer cannot verify the destination and consent.
  const { invoiceTerms } = require('../crewDay/money');
  if (typeof invoiceTerms !== 'function' || !t.tax?.checked_at) return null;
  const { terms, share } = await invoiceTerms(day, booking);
  if (!terms?.tax || !isDeepStrictEqual({ ...terms, tax: { ...terms.tax, checked_at: t.tax.checked_at } }, t)
    || share.fee_cents - share.card_fee_cents !== invoice.fee_cents
    || t.tax.pretax_cents !== invoice.subtotal_cents || t.tax.tax_cents !== sale.taxCents
    || t.tax.total_cents !== amount || !collector(t.tax.tax_collected_by)) return null;
  // The first invoice already exists. Reading its saved basis alone would
  // miss a completed sale or a refund between quoting and authorization.
  // Use the original guest identity even if the guest has since signed up.
  const viewer = guest ? { guest: { email: await require('../crewDay/links').firstAddress(booking) } } : { id: payerId };
  if (guest && (typeof viewer.guest.email !== 'string' || !viewer.guest.email.trim())) return null;
  const prior = await require('./crewDayLinks').paidBefore({
    business_user_id: day.business_user_id, crew_day_link_id: 'none', crew_day_booking_id: booking.id,
  }, viewer);
  if (t.fee_basis !== (prior ? 'own' : 'pantopus')) return null;
  return t;
}

// Only settlement amounts are needed on the payment. The private booking
// revisions and the rest of the determination stay on the original invoice.
function paymentMetadata(t, priced) {
  if (priced.feePct !== t.fee_pct || priced.feeBasis !== t.fee_basis || priced.cardFeeBorneBy !== t.card_fee_by
    || priced.taxCollectedBy !== t.tax.tax_collected_by || priced.chargeCents !== t.tax.total_cents
    || priced.amountToPayeeCents < 0) return null;
  return {
    visit_fee_check: 1, card_fee_source: 'estimate', card_fee_cents: priced.wholeCardFeeCents,
    business_card_fee_cents: priced.businessCardFeeCents,
    pretax_cents: t.tax.pretax_cents, tax_cents: t.tax.tax_cents, tax_rate_bp: t.tax.tax_rate_bp,
    tax_collected_by: t.tax.tax_collected_by, card_fee_by: t.card_fee_by,
  };
}

// A retry may come directly from the processor webhook, without the invoice
// checkout's earlier check. Read the current invoice and its one live hold.
// Already captured money is reconciled separately, even if terms later change.
async function mayCapturePayment(payment) {
  const meta = payment.metadata;
  if (meta.type !== 'invoice_payment' || meta.way_in !== 'crew_day' || !isUuid(meta.crew_day_booking_id)
    || !isUuid(meta.invoice_id) || payment.sold_id !== meta.invoice_id || payment.sold_type !== 'invoice'
    || payment.gig_id || payment.tip_cents || payment.refunded_amount || payment.dispute_id) return false;
  const { data: invoice, error } = await require('../../config/supabaseAdmin').from('BusinessInvoice').select('*')
    .eq('id', payment.sold_id).eq('payment_id', payment.id).eq('stripe_payment_intent_id', payment.stripe_payment_intent_id)
    .eq('crew_day_booking_id', meta.crew_day_booking_id).eq('business_user_id', meta.business_user_id)
    .in('status', ['sent', 'viewed', 'overdue']).maybeSingle();
  if (error || !invoice || invoice.total_cents !== payment.amount_total) return false;

  const crew = require('../crewDay/money');
  const t = invoice.crew_visit_terms;
  if (t == null) return meta.tax_collected_by == null && await crew.mayCapture(invoice) === true;
  if (t.v !== 1 || meta.visit_fee_check !== 1 || typeof crew.mayCaptureVisit !== 'function' || t.booking_id !== invoice.crew_day_booking_id
    || payment.payee_id !== invoice.business_user_id || payment.amount_platform_fee !== invoice.fee_cents
    || (invoice.guest_token_hash ? payment.payer_id != null || meta.guest_ref !== invoice.guest_token_hash.slice(0, 32)
      : !payment.payer_id || payment.payer_id !== invoice.recipient_user_id || meta.guest_ref != null)
    || t.fee_basis !== payment.fee_basis || t.fee_pct !== payment.fee_pct || t.card_fee_by !== meta.card_fee_by
    || !t.tax || t.tax.total_cents !== payment.amount_total || !collector(t.tax.tax_collected_by)
    || ['pretax_cents', 'tax_cents', 'tax_rate_bp', 'tax_collected_by'].some(k => meta[k] !== t.tax[k])) return false;
  return await crew.mayCaptureVisit(invoice) === true;
}

// No dispute, or one that is over and leaves the crew something: the same ones the payout takes (processPendingTransfers, NO_OPEN_DISPUTE).
const noOpenDispute = p => !p.dispute_id || p.dispute_status === 'won'
  || (p.dispute_status === 'lost' && p.payment_status === 'refunded_partial');

// A visit cannot substitute a processing estimate. Even when Pantopus pays
// the card cost, a later partial refund needs that original reported amount.
async function settleVisit(payment, charges) {
  const meta = payment.metadata;
  const admin = require('../../config/supabaseAdmin');
  const { providerId } = require('../../stripe/gigPaymentProof');
  const { matchPaymentSnapshot } = require('../../stripe/paymentStateMachine');
  if (payment.sold_type !== 'invoice' || payment.sold_id !== meta.invoice_id || payment.tip_cents
    || !payment.stripe_charge_id || !payment.stripe_payment_intent_id || !payment.stripe_customer_id
    || payment.transfer_completed_at || payment.stripe_transfer_id || !noOpenDispute(payment)
    || !['captured_hold', 'refunded_partial'].includes(payment.payment_status)) return null;
  const { data: invoice, error } = await admin.from('BusinessInvoice')
    .select('crew_visit_terms, fee_cents').eq('id', payment.sold_id).eq('payment_id', payment.id)
    .eq('business_user_id', meta.business_user_id).eq('stripe_payment_intent_id', payment.stripe_payment_intent_id).maybeSingle();
  const t = invoice?.crew_visit_terms;
  if (error || t?.v !== 1 || t.booking_id !== meta.crew_day_booking_id || t.fee_pct !== payment.fee_pct
    || t.fee_basis !== payment.fee_basis || t.card_fee_by !== meta.card_fee_by || t.tax.total_cents !== payment.amount_total
    || ['pretax_cents', 'tax_cents', 'tax_rate_bp', 'tax_collected_by'].some(k => meta[k] !== t.tax[k])) return null;
  if (meta.card_fee_reported_at) {
    return meta.card_fee_source === 'reported' && money(meta.card_fee_cents)
      && meta.card_fee_cents === payment.amount_processing_fee ? payment : null;
  }
  const charge = await charges.retrieve(payment.stripe_charge_id, { expand: ['balance_transaction'] });
  const balance = charge?.balance_transaction;
  const fee = balance?.fee;
  if (charge?.id !== payment.stripe_charge_id || charge.captured !== true || charge.paid !== true
    || charge.amount !== payment.amount_total || charge.amount_captured !== payment.amount_total
    || providerId(charge.payment_intent) !== payment.stripe_payment_intent_id || providerId(charge.customer) !== payment.stripe_customer_id
    || charge.currency !== 'usd' || balance?.currency !== 'usd' || providerId(balance.source) !== charge.id
    || balance.amount !== payment.amount_total || !money(fee) || !fee) return null;
  const share = visitShare({
    total: payment.amount_total, remaining: payment.amount_total, pretax: meta.pretax_cents, taxCents: meta.tax_cents,
    rate: meta.tax_rate_bp, collector: meta.tax_collected_by, feePct: payment.fee_pct, card: fee, cardBy: meta.card_fee_by,
  });
  if (!share || share.platformFeeCents !== invoice.fee_cents || payment.amount_platform_fee !== invoice.fee_cents
    || meta.repriced_refunded_amount != null) return null;
  let write = admin.from('Payment').update({
    amount_processing_fee: fee, amount_to_payee: share.toPayeeCents,
    metadata: { ...meta, card_fee_cents: fee, business_card_fee_cents: share.businessCardFeeCents,
      tip_card_fee_cents: 0, card_fee_source: 'reported', card_fee_reported_at: new Date().toISOString() },
  }).eq('updated_at', payment.updated_at).eq('sold_id', payment.sold_id).eq('stripe_charge_id', charge.id)
    .is('metadata->>card_fee_reported_at', null).is('transfer_completed_at', null).is('stripe_transfer_id', null);
  // A dispute that opens or is decided otherwise meanwhile wins.
  for (const field of ['dispute_id', 'dispute_status']) write = payment[field] == null ? write.is(field, null) : write.eq(field, payment[field]);
  const saved = await matchPaymentSnapshot(write, payment).select().maybeSingle();
  if (saved.error) throw saved.error;
  // A competing writer won. Require a fresh read before deciding what remains.
  return saved.data;
}

module.exports = { lookupVisitTax, quoteVisit, remainingVisit, paymentTerms, paymentMetadata, mayCapturePayment, settleVisit };
