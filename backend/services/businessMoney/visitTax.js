'use strict';

/**
 * Server-only Crew Day quotes, payment terms and adjustments. No tax resolver
 * is configured here. Never pass client fields as a determination.
 * Existing tax-inclusive prices keep their meaning. A price before tax
 * (`price_convention: 'tax_added'`) gets its tax on top.
 */
const { isDeepStrictEqual } = require('node:util');
const { createHash } = require('node:crypto');
const { DateTime } = require('luxon');
const { isUuid, isIsoTime } = require('../../utils/pagingValues');
const logger = require('../../utils/logger');
const { SERVICE_KEYS, COMMITTED } = require('../crewDay/rules');
const { splitVisit, visitShare } = require('./refunds');

const money = n => Number.isSafeInteger(n) && n >= 0 && n <= 99999999;
const date = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && DateTime.fromISO(s, { zone: 'UTC' }).isValid;
const text = s => typeof s === 'string' && s.length <= 100 && Boolean(s.trim());
const tax = (base, bp) => Math.floor((base * bp + 5000) / 10000);
/** The tax on top of a price before tax and the total with it, in cents, or null. Only an estimate where the place isn't known: what a home pays comes from quoteVisit. */
function addTax(pretaxCents, rateBp) {
  if (!money(pretaxCents) || !Number.isInteger(rateBp) || rateBp < 0 || rateBp > 10000) return null;
  const cents = tax(pretaxCents, rateBp);
  return money(pretaxCents + cents) ? { tax_cents: cents, total_cents: pretaxCents + cents } : null;
}
const collector = value => value === 'pantopus' || value === 'crew';

// Where an approved lookup is connected (./waTax.js is made for Washington). Until then it is null and every answer is NOT_SET_UP.
const source = { resolve: null };
// Why a tax isn't known, and when it makes sense to ask again. Without a tax nothing is paid: it is never 0 and never "the crew collects".
const RETRY = {
  NOT_SET_UP: 'no', SERVICE_UNDECIDED: 'no', ADDRESS_INEXACT: 'no', ADDRESS_CORRECTED: 'confirm', DATE_NOT_COVERED: 'later',
  COLLECTOR_UNDECIDED: 'no', SCOPE_UNSUPPORTED: 'no', CHANGED: 'read_again', UNAVAILABLE: 'now', PRICE_TOO_LOW: 'no',
};
const FIELD = {
  SERVICE_UNDECIDED: 'service', ADDRESS_INEXACT: 'address', ADDRESS_CORRECTED: 'address', DATE_NOT_COVERED: 'service_date', SCOPE_UNSUPPORTED: 'price', PRICE_TOO_LOW: 'price',
};
// What a lookup may say itself. Everything else it can't answer is UNAVAILABLE.
const SAID = ['SERVICE_UNDECIDED', 'ADDRESS_INEXACT', 'ADDRESS_CORRECTED', 'DATE_NOT_COVERED', 'COLLECTOR_UNDECIDED', 'SCOPE_UNSUPPORTED', 'UNAVAILABLE'];
const DAY_MS = 24 * 3600 * 1000;
const no = (code, field = FIELD[code] || null, corrected = null) => ({ ok: false, code, retry: RETRY[code], field, corrected_address: corrected });
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

/** What a home agrees to, and nothing else. A new version or check of the same tax keeps it. */
const termsRef = t => createHash('sha256').update(JSON.stringify(['crew-visit-terms:1', t.total_cents, t.pretax_cents, t.tax_cents, t.tax_rate_bp,
  t.treatment, t.tax_collected_by, t.jurisdiction_code, t.service_date])).digest('hex');

/** An address the lookup corrected, to be shown once. Null unless all of it is there. */
function correctedAddress(said) {
  const one = { line: said?.line, city: said?.city, state: said?.state, zip: said?.zip };
  return text(one.line) && text(one.city) && one.state === 'WA' && /^\d{5}(?:-\d{4})?$/.test(one.zip || '') ? one : null;
}

// What is asked about, and its price: { request, place, price } or why not. One listed service at one destination.
function visitOf({ day, booking, pretaxCents, stage }) {
  const item = booking?.line_items?.[0];
  const option = day?.price_options?.find(o => o.id === booking?.option_id);
  if (!isUuid(day?.id) || !isUuid(day.business_user_id) || !isUuid(booking?.id) || booking.crew_day_id !== day.id
    || !isIsoTime(booking.updated_at) || !isIsoTime(day.updated_at) || !date(booking.service_date)) return no('CHANGED');
  if (!SERVICE_KEYS.includes(day.service) || day.service === 'other') return no('SERVICE_UNDECIDED');
  if (booking.quote_scope || booking.extra || booking.add_on_ids?.length || option?.needs_look
    || !Array.isArray(booking.line_items) || booking.line_items.length !== 1 || item?.kind !== 'option') return no('SCOPE_UNSUPPORTED');
  if (day.timezone !== 'America/Los_Angeles') return no('SCOPE_UNSUPPORTED', 'address');
  if (!text(option?.id) || item.id !== option.id) return no('CHANGED', 'price');
  // A price that was given to this home stands until it runs out, and once agreed for good, also when the crew's list changes meanwhile. A new one is the list's.
  const stands = pretaxCents == null && stage !== 'price' && (booking.status === 'price_offered' ? Date.parse(booking.quote_expires_at) > Date.now() : COMMITTED.includes(booking.status) && Boolean(booking.quote_accepted_at));
  // A price without the word is tax_inside, for good.
  const added = (stands ? item : option).price_convention === 'tax_added';
  const key = added ? 'pretax_cents' : 'price_cents';
  if (!money(item[key]) || !item[key] || (!stands && (item[key] !== option[key] || (item.price_convention === 'tax_added') !== added))
    || (pretaxCents != null && (!added || pretaxCents !== item.pretax_cents))) return no('CHANGED', 'price');
  // A total that is being made for the first time needs none yet. One that stands is the line's.
  if (pretaxCents == null && (!money(booking.price_cents) || booking.price_cents !== item.price_cents || (added && item.price_cents < item.pretax_cents))) return no('CHANGED', 'price');
  if (!Number.isFinite(booking.latitude) || Math.abs(booking.latitude) > 90
    || !Number.isFinite(booking.longitude) || Math.abs(booking.longitude) > 180) return no('ADDRESS_INEXACT');
  return {
    price: added ? { pretax: item.pretax_cents } : { total: booking.price_cents }, convention: added ? 'tax_added' : 'tax_inside',
    request: {
      business_id: day.business_user_id, day_id: day.id, day_version: day.updated_at,
      booking_id: booking.id, booking_version: booking.updated_at, service_date: booking.service_date,
      service: day.service, package: option.package || null, option_id: option.id, latitude: booking.latitude, longitude: booking.longitude,
    },
    place: { line: booking.address_line, city: booking.address_city, state: booking.address_state, zip: booking.address_zip },
  };
}

// The lookup has to resolve the exact point, service, date, exemption status and
// collector. A day-wide rate, a ZIP or the fee basis cannot fill a gap. It gets no
// price: the amounts are worked out here. A move or revised scope asks anew.
async function decide(input, resolve) {
  if (typeof resolve !== 'function') return no('NOT_SET_UP');
  const visit = visitOf(input);
  if (!visit.request) return visit;
  const request = Object.freeze({ ...visit.request, ...input.binding });
  let decision;
  try {
    decision = await resolve(request, Object.freeze(visit.place));
  } catch (err) {
    // Its message can hold the address.
    logger.warn('visitTax.lookup_failed', { kind: err?.name || 'unknown' });
    return no('UNAVAILABLE');
  }
  if (decision?.failed) {
    const code = SAID.includes(decision.failed) ? decision.failed : 'UNAVAILABLE';
    return no(code, undefined, code === 'ADDRESS_CORRECTED' ? correctedAddress(decision.corrected_address) : null);
  }
  const checked = isIsoTime(decision?.checked_at) && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(decision.checked_at) ? Date.parse(decision.checked_at) : NaN;
  if (!decision || !Object.entries(request).every(([k, v]) => decision[k] === v) || !text(decision.version)
    || !(checked <= Date.now() && checked > Date.now() - DAY_MS)) return no('UNAVAILABLE');
  if (decision.state !== 'WA') return no('SCOPE_UNSUPPORTED', 'address');
  if (decision.exact !== true) return no('ADDRESS_INEXACT');
  if (!['taxable', 'exempt'].includes(decision.treatment)) return no('SERVICE_UNDECIDED');
  if (!collector(decision.tax_collected_by)) return no('COLLECTOR_UNDECIDED');
  const rate = decision.tax_rate_bp;
  if (!/^\d{4}$/.test(typeof decision.jurisdiction_code === 'string' ? decision.jurisdiction_code : '') || !text(decision.jurisdiction_name)
    || !date(decision.effective_from) || !date(decision.effective_through)
    || !Number.isInteger(rate) || rate < 0 || rate > 10000 || (rate === 0) !== (decision.treatment === 'exempt')) return no('UNAVAILABLE');
  if (decision.effective_from > request.service_date || decision.effective_through < request.service_date) return no('DATE_NOT_COVERED');

  const pretax = visit.price.pretax ?? splitVisit(visit.price.total, rate).work;
  const total = visit.price.total ?? pretax + tax(pretax, rate);
  if (!money(total) || !pretax) return no('PRICE_TOO_LOW');
  // Keep the accepted terms even after address removal. Never copy a point,
  // address, customer or raw provider response into the invoice.
  const terms = Object.freeze({
    version: decision.version, service: request.service, service_date: request.service_date,
    jurisdiction_code: decision.jurisdiction_code, jurisdiction_name: decision.jurisdiction_name,
    checked_at: decision.checked_at, effective_from: decision.effective_from, effective_through: decision.effective_through,
    tax_collected_by: decision.tax_collected_by, treatment: decision.treatment, tax_rate_bp: rate,
    pretax_cents: pretax, tax_cents: total - pretax, total_cents: total,
  });
  return { ok: true, terms, terms_ref: termsRef(terms), convention: visit.convention };
}

/** As Crew Day asks today: the terms, or null for every failure. It goes once Crew Day calls determineVisit. */
async function lookupVisitTax({ day, booking }, resolve) {
  return (await decide({ day, booking }, resolve)).terms || null;
}

// What the price is bound to. Without a fingerprint of the package only while the price is being made.
function bound({ booking, day, binding, stage }) {
  const option = day?.price_options?.find(o => o.id === booking?.option_id);
  return binding && Object.keys(binding).length === 4 && binding.quote_no === booking?.quote_no && sha(binding.location_revision)
    && binding.package === (option?.package || null) && (sha(binding.package_revision) || (stage === 'price' && binding.package_revision === null));
}

/**
 * The tax of one home: { ok: true, terms, terms_ref, binding } or { ok: false, code, retry, field, corrected_address, binding }. `binding` =
 * { quote_no, package, package_revision, location_revision } comes back unchanged. `stage: 'price'` while a price is being made; else it is for a yes
 * or a hold. The home agrees to `terms_ref`: another one means to show the price and ask again. A `tax_added` price keeps its sum before tax, so at
 * a new rate terms.total_cents isn't the total that stands in the booking.
 */
async function determineVisit(input, resolve = source.resolve) {
  const { binding } = input;
  const { convention: _convention, ...said } = typeof resolve === 'function' && !bound(input) ? no('CHANGED', 'quote') : await decide(input, resolve);
  return { ...said, binding };
}

/**
 * The price of one home with its tax and every share of it: { ok: true, position, terms, terms_ref, binding, price_convention }, `position` as
 * chargePosition.ofQuote has it, or what determineVisit says without a tax. `pretaxCents` makes a new price before tax; without it the price that stands
 * is read. Reuses the invoice rate, including any lower negotiated or founding terms. Who collects is known before any price is calculated.
 */
async function quoteVisit(input, resolve = source.resolve) {
  const { day, basis, binding } = input;
  if (!['own', 'pantopus'].includes(basis)) throw new TypeError('quoteVisit needs the basis of the fee');
  if (typeof resolve === 'function' && !bound(input)) return { ...no('CHANGED', 'quote'), binding };
  const said = await decide(input, resolve);
  if (!said.ok) return { ...said, binding };
  return inShares({ day, basis, binding, terms: said.terms, convention: said.convention });
}

/** Terms with every share of them, as quoteVisit answers them. */
async function inShares({ day, basis, binding, terms, convention }) {
  const stripe = require('../../stripe/stripeService');
  const priced = await stripe.priceSale({
    businessUserId: day.business_user_id, soldType: 'invoice', amountCents: terms.pretax_cents,
    taxCents: terms.tax_cents, basis, taxCollectedBy: terms.tax_collected_by,
  });
  if (priced.amountToPayeeCents < 0) return { ...no('PRICE_TOO_LOW'), binding };
  const position = require('./chargePosition').ofQuote({ terms, ...priced });
  if (!position) throw new Error('The shares of this price don\'t add up');
  return { ok: true, position, terms, terms_ref: termsRef(terms), binding, price_convention: convention };
}

/**
 * A lower price for a visit that was agreed to and isn't charged yet: what quoteVisit answers, from the same tax decision with smaller sums. Nothing is looked
 * up again: place, day and rate are the visit's own, and after a quarter a lookup may not know them any more. Name one of two: `totalCents`, the most that
 * its home pays now, or `pretaxCents`, for a price before tax. A price before tax has no total for every cent, so its total can be one cent below `totalCents`:
 * show `terms.total_cents`. `booking` has its next quote_no, and everything else as its home agreed to it.
 *
 *  - Only for a price that is really lower. Money that came another way (an extra paid before, a credit, what Pantopus pays for) is a payment: the taxed sum
 *    stays whole there, or too little tax is counted.
 *  - The caller holds the visit's claim and has made sure that no hold or charge for the old sum is open. The new terms_ref goes into the visit together with
 *    the new sums. For the tax a lower total needs no new yes; whether the card may be asked again without one is the caller's rule.
 */
async function lowerVisit({ day, booking, basis, binding, totalCents = null, pretaxCents = null }) {
  if (!['own', 'pantopus'].includes(basis)) throw new TypeError('lowerVisit needs the basis of the fee');
  const item = booking?.line_items?.[0];
  const saved = item?.tax_basis || {};
  const agreed = saved.tax;
  const added = item?.price_convention === 'tax_added';
  const fail = (code, field) => ({ ...no(code, field), binding });
  if (!agreed || booking.line_items.length !== 1 || booking.status === 'paid' || !COMMITTED.includes(booking.status) || !booking.quote_accepted_at
    || booking.crew_day_id !== day?.id || !(booking.quote_no > saved.quote_no) || !bound({ booking, day, binding, stage: 'price' })) return fail('CHANGED', 'quote');
  if (agreed.total_cents !== booking.price_cents || agreed.total_cents !== item.price_cents || agreed.tax_cents !== booking.tax_cents || agreed.pretax_cents + agreed.tax_cents !== agreed.total_cents
    || (added && agreed.pretax_cents !== item.pretax_cents) || agreed.service !== day.service || agreed.service_date !== booking.service_date || saved.location_revision !== binding.location_revision) return fail('CHANGED', 'price');
  const rate = agreed.tax_rate_bp;
  const given = pretaxCents ?? totalCents;
  if ((pretaxCents === null) === (totalCents === null) || (pretaxCents !== null && !added) || !money(given) || given >= (pretaxCents === null ? agreed.total_cents : agreed.pretax_cents)) return fail('CHANGED', 'price');
  let pretax = pretaxCents ?? splitVisit(totalCents, rate).work;
  if (added && totalCents !== null && pretax + tax(pretax, rate) > totalCents) pretax -= 1;
  if (pretax < 1) return fail('PRICE_TOO_LOW', 'price');
  const total = added ? pretax + tax(pretax, rate) : totalCents;
  return inShares({ day, basis, binding, convention: added ? 'tax_added' : 'tax_inside', terms: Object.freeze({ ...agreed, pretax_cents: pretax, tax_cents: total - pretax, total_cents: total }) });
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
  // What was agreed stays on the invoice when Pantopus corrects the fee afterwards (./feeCorrection.js).
  const sold = require('./feeCorrection').asSold(payment);
  if (error || t?.v !== 1 || t.booking_id !== meta.crew_day_booking_id || t.fee_pct !== sold.fee_pct
    || t.fee_basis !== sold.fee_basis || t.card_fee_by !== sold.metadata.card_fee_by || t.tax.total_cents !== payment.amount_total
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

module.exports = { source, RETRY, addTax, lookupVisitTax, determineVisit, quoteVisit, lowerVisit, remainingVisit, paymentTerms, paymentMetadata, mayCapturePayment, noOpenDispute, settleVisit };
