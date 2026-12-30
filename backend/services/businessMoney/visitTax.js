'use strict';

/**
 * Server-only Crew Day quote and adjustment rehearsal. No configured resolver,
 * checkout, payment or tax filing. Never pass client fields as a determination.
 * Existing tax-inclusive prices keep their meaning. A reviewed pretax amount
 * must independently reconcile to the total the home saw.
 */
const { DateTime } = require('luxon');
const { isUuid, isIsoTime } = require('../../utils/pagingValues');
const { SERVICE_KEYS } = require('../crewDay/rules');
const { repricedShare } = require('./refunds');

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
    || !money(base) || base + tax(base, rate) !== request.total_cents) return null;

  // Keep the accepted terms even after address removal. Never copy a point,
  // address, customer or raw provider response into the invoice.
  return Object.freeze({
    version: decision.version, service: request.service, service_date: request.service_date,
    jurisdiction_code: decision.jurisdiction_code, jurisdiction_name: decision.jurisdiction_name,
    checked_at: decision.checked_at, effective_from: decision.effective_from, effective_through: decision.effective_through,
    tax_collected_by: decision.tax_collected_by, treatment: decision.treatment, tax_rate_bp: rate,
    pretax_cents: base, tax_cents: tax(base, rate), total_cents: request.total_cents,
  });
}

// Reuse the invoice rate, including any lower negotiated or founding terms.
// This stays separate from the live priceSale callers until a collector is approved.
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
    || terms.tax_cents !== tax(terms.pretax_cents, terms.tax_rate_bp)
    || terms.total_cents !== terms.pretax_cents + terms.tax_cents || !terms.total_cents
    || quote.chargeCents !== terms.total_cents || !money(remainingCents) || remainingCents > terms.pretax_cents
    || !Number.isFinite(quote.feePct) || quote.feePct < 0 || quote.feePct > 100
    || !['business', 'pantopus'].includes(quote.cardFeeBorneBy) || typeof captured !== 'boolean'
    || (captured ? !money(processingCents) : processingCents != null)) return null;
  const taxCents = tax(remainingCents, terms.tax_rate_bp);
  const total = remainingCents + taxCents;
  const card = captured ? processingCents : total ? require('../../stripe/stripeService').estimateCardFeeCents(total) : 0;
  const withheldTaxCents = terms.tax_collected_by === 'pantopus' ? taxCents : 0;
  const released = terms.total_cents - total;
  const share = repricedShare({
    amount_total: captured || !total ? terms.total_cents : total,
    refunded_amount: captured || !total ? released : 0,
    fee_pct: quote.feePct,
    metadata: { tax_cents: taxCents, card_fee_cents: card, card_fee_by: quote.cardFeeBorneBy },
  });
  if (share.toPayeeCents < withheldTaxCents) return null;
  return {
    chargeCents: total, taxCents, withheldTaxCents, wholeCardFeeCents: card,
    businessCardFeeCents: share.businessCardFeeCents, platformFeeCents: share.platformFeeCents,
    amountToPayeeCents: share.toPayeeCents - withheldTaxCents,
    retainedCents: share.platformFeeCents - card + share.businessCardFeeCents,
    taxReductionCents: terms.tax_cents - taxCents, reductionCents: released,
  };
}

module.exports = { lookupVisitTax, quoteVisit, remainingVisit };
