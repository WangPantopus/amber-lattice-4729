'use strict';

/**
 * Crew Day money. A home's price is held on its card 24 to 48 hours before the visit, and charged once the household
 * says the work looks good, or 24 hours after the crew reports it done with nothing wrong reported.
 *
 *  - Each hold is one invoice of the home (BusinessInvoice.crew_day_booking_id) with one payment on the invoice rail
 *    (services/businessMoney/invoicePayments), so payouts, refunds, disputes, receipts and the business's own books need
 *    nothing of their own. The rail asks `mayCapture` before it takes a held payment, so a webhook or a sweep never takes
 *    it before the work is done and reviewed.
 *  - A home has one live hold for what it first agreed to. A new date makes a new one and lets the old one go.
 *  - Extra work it approves is an invoice and a hold of its own, for the added amount alone (`extra.holds`); the first hold
 *    is never touched. Both are charged after the work, the extras first, and the home is paid once all of them are.
 *  - A hold that ran out (a long case with support) is charged again on the saved card, never lost and never twice: the
 *    old payment is closed at Stripe first.
 *  - A card that fails leaves the home off the route until it is fixed, by a stated time.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');
const store = require('./store');
const clock = require('./clock');
const notices = require('./notices');
const cards = require('./cards');
const again = require('./again');
const tries = require('./tries');
const worthwhile = require('./worthwhile');

const { CrewDayError } = rules;
// A claim older than this belongs to a run that died; the next run may take the home again.
const CLAIM_STALE_MS = 15 * 60 * 1000;
const TAKEN = ['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial', 'refunded_full'];

const rail = () => require('../businessMoney/invoicePayments');
const guestCheckout = () => require('../guestCheckout');
const stripeService = () => require('../../stripe/stripeService');
const nowIso = () => new Date().toISOString();

async function readBooking(id) {
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('*').eq('id', id).maybeSingle();
  if (error) throw store.unavailable('money_booking', error);
  return data || null;
}

async function patch(bookingId, given, guard = (q) => q) {
  // A tap with a number writes only while the visit still notes it (./tries.js).
  const { fields, still, wrote } = tries.fenced(bookingId, given);
  const { data, error } = await still(guard(supabaseAdmin.from('CrewDayBooking').update({ ...fields, updated_at: nowIso() }).eq('id', bookingId)))
    .select('*').maybeSingle();
  // Its new time was taken meanwhile, on a day that mixes lengths: the database let nothing move.
  if (/CREW_DAY_FULL/.test(error?.message)) throw new CrewDayError(409, 'DAY_FULL', 'That time just filled up. The visit stays as it is.');
  if (error) throw store.unavailable('money_write', error);
  wrote(data);
  return data || null;
}

// ── What the crew keeps ────────────────────────────────────────

/** Who brought this household to the crew: Pantopus, unless it had paid the crew before (as on a street's payment link). */
async function basisFor(day, booking, strict) {
  const viewer = cards.paysAsGuest(booking) ? { id: null, guest: { email: await require('./links').firstAddress(booking) } } : { id: booking.household_user_id };
  const links = require('../businessMoney/crewDayLinks');
  const row = { business_user_id: day.business_user_id, crew_day_link_id: 'none' };
  if (!strict) return links.basisFor(row, viewer);
  try {
    return await links.paidBefore({ ...row, crew_day_booking_id: booking.id }, viewer) ? 'own' : 'pantopus';
  } catch {
    throw settlementUnknown();
  }
}

/** Pantopus's fee and the crew's share of one home's total, at the rate a new customer pays. */
async function shareOf(day, totalCents, taxCents = 0, basis = 'pantopus', visit = null) {
  if (visit && (visit.quote?.feeBasis !== basis || visit.quote.chargeCents !== totalCents || visit.tax?.tax_cents !== taxCents ||
      visit.quote.taxCollectedBy !== visit.tax.tax_collected_by)) throw settlementUnknown();
  const priced = visit ? visit.quote : await stripeService().priceSale({ businessUserId: day.business_user_id, soldType: 'invoice', amountCents: totalCents - taxCents, taxCents, basis });
  return { fee_cents: totalCents - priced.amountToPayeeCents - (priced.withheldTaxCents || 0), net_cents: priced.amountToPayeeCents, fee_pct: priced.feePct, card_fee_cents: priced.businessCardFeeCents };
}

/** Every invoice a home points at: its own, then each extra's. */
const invoicesOf = (b) => [b.invoice_id, ...rules.extraHolds(b).map((h) => h.invoice_id)].filter(Boolean);

/** The payments of these homes' invoices, by booking id: the visit's own first, then each extra's. */
async function paymentsOf(rows, { decision = null } = {}) {
  const ids = rows.flatMap(invoicesOf);
  if (!ids.length) return new Map();
  // In parts: a crew's whole history doesn't fit into one address.
  const fields = decision
    ? 'id,business_user_id,crew_day_booking_id,recipient_user_id,guest_token_hash,guest_email,stripe_payment_intent_id,status,paid_at,total_cents,currency,payment:payment_id(*)'
    : 'id, payment:payment_id(*)';
  const { data: invoices, error } = await store.inParts(ids, 100, (some) => supabaseAdmin.from('BusinessInvoice').select(fields).in('id', some));
  if (error) throw store.unavailable('money_payments', error);
  if (decision) {
    const byInvoice = new Map((invoices || []).map(i => [i.id, i]));
    if (rows.some(b => !samePayer(decision, b, byInvoice.get(b.invoice_id)))) return new Map();
  }
  const paymentOf = new Map((invoices || []).map((i) => [i.id, i.payment]));
  return new Map(rows.map((b) => [String(b.id), invoicesOf(b).map((id) => paymentOf.get(id)).filter(Boolean)]));
}

/** Why a home pays the rate it does, for its crew. */
const settlementUnknown = () => new CrewDayError(409, 'SETTLEMENT_UNKNOWN', 'We need to verify this payment before showing the amount the crew keeps.');
const rateText = (basis, pct, cardFee) => (basis === 'own' ? `Paid you before: ${pct}%${cardFee ? ' and the card\'s fee' : ''}` : `New to you through Pantopus: ${pct}%${cardFee ? ' and the card\'s fee' : '. Pantopus pays the card\'s fee.'}`);
/**
 * What the crew has of one payment that was taken, after everything that went back: { left, net, platform }. A share worked out
 * anew for exactly this refund is what is paid out. Money that went back after the payout is owed by the crew, as the wallet
 * counts it (PaymentRefundRecovery). In the moment before the share is worked out anew, what it will be (refunds.repricedShare).
 */
function keptOf(payment, recovery) {
  const { amount_total: total, amount_to_payee: payee, amount_platform_fee: fee } = payment;
  const back = payment.refunded_amount || 0;
  const left = total - back;
  // A Crew Day payment with any destination term needs the complete, reported
  // settlement. Reprice the cumulative balance even before recovery is recorded.
  const terms = payment.metadata;
  if (terms && (terms.crew_day_booking_id || payment.sold_type === 'invoice') &&
      ['tax_collected_by', 'tax_rate_bp', 'pretax_cents'].some(key => Object.hasOwn(terms, key))) {
    const { hasVisitTerms, repricedShare } = require('../businessMoney/refunds');
    const atPayout = Object.hasOwn(terms, 'repriced_refunded_amount') ? terms.repriced_refunded_amount : 0;
    if (!hasVisitTerms?.(terms) || !Number.isSafeInteger(atPayout) || atPayout < 0 || atPayout > back || atPayout >= total) throw settlementUnknown();
    let original;
    let next;
    try {
      original = repricedShare({ ...payment, refunded_amount: atPayout });
      next = repricedShare(payment);
    } catch {
      throw settlementUnknown();
    }
    if (payee !== original.toPayeeCents || fee !== original.platformFeeCents ||
        (recovery && payee - recovery.target_amount !== next.toPayeeCents)) throw settlementUnknown();
    return { left, net: next.toPayeeCents, platform: next.platformFeeCents, withheld: next.withheldTaxCents };
  }
  if (!back || String(payment.metadata?.repriced_refunded_amount ?? '') === String(back)) return { left, net: Math.min(payee, left), platform: Math.min(fee || 0, left) };
  if (!payment.transfer_completed_at) {
    const next = require('../businessMoney/refunds').repricedShare(payment);
    return { left, net: next.toPayeeCents, platform: next.platformFeeCents };
  }
  const part = (cents) => cents - Math.floor((back * cents) / total);
  return { left, net: Math.min(left, recovery ? payee - recovery.target_amount : part(payee)), platform: part(fee || 0) };
}
/**
 * What one home brings its crew: what is left of what was taken once it paid, and before that what will be, at the rate its
 * first invoice was agreed at or that it would be agreed at today: { basis, fee_pct, pays_cents, fee_cents, card_fee_cents, net_cents, text, taken }.
 */
async function shareOfHome(day, b, paid, recoveries) {
  const taken = b.status === 'paid' && paid.length > 0 && paid.every((payment) => TAKEN.includes(payment.payment_status));
  const basis = taken ? paid[0].fee_basis || 'pantopus' : await agreedBasis(day, b);
  let share;
  if (taken) {
    const kept = paid.map((payment) => {
      if (payment.metadata?.crew_day_booking_id && payment.metadata.crew_day_booking_id !== b.id) throw settlementUnknown();
      return keptOf(payment, recoveries.get(payment.id));
    });
    const sum = (key) => kept.reduce((total, one) => total + (one[key] ?? 0), 0);
    share = { pays_cents: sum('left'), net_cents: sum('net'), fee_cents: sum('left') - sum('net') - sum('withheld'), card_fee_cents: Math.max(0, sum('left') - sum('net') - sum('platform') - sum('withheld')), fee_pct: Number(paid[0].fee_pct) };
  } else {
    const visit = b.quote_accepted_at ? await require('./packages').recheck(b, day) : null;
    share = { ...await shareOf(day, b.price_cents, b.tax_cents, basis, visit), pays_cents: b.price_cents };
  }
  return { ...share, basis, taken, text: rateText(basis, share.fee_pct, share.card_fee_cents > 0) };
}
/** The same for every home of these that has a price, by booking id, with what it was read from. */
async function sharesOf(day, rows) {
  const payments = await paymentsOf(rows);
  const owed = [...payments.values()].flat().filter((payment) => payment.refunded_amount > 0 && payment.transfer_completed_at).map((payment) => payment.id);
  const { data, error } = owed.length ? await supabaseAdmin.from('PaymentRefundRecovery').select('payment_id, target_amount').in('payment_id', owed) : { data: [] };
  if (error) throw store.unavailable('money_recoveries', error);
  const recoveries = new Map(data.map((row) => [row.payment_id, row]));
  const homes = rows.filter((b) => b.price_cents && !rules.ENDED.includes(b.status));
  return { payments, recoveries, shares: new Map(await Promise.all(homes.map(async (b) => [String(b.id), await shareOfHome(day, b, payments.get(String(b.id)) || [], recoveries)]))) };
}

/** A day's money, projected and real kept apart. A home whose card was refused is in no projection until it is fixed: it stands in `card_problem_cents` alone. One that moved to another date stands in `moved` (./moved.js). `rates`: one line for each rate its homes pay. */
async function summary(day, rows, known = null) {
  const moved = require('./moved');
  const homes = rows.filter((b) => rules.COMMITTED.includes(b.status) && b.price_cents && !moved.later(b, day));
  const { payments, recoveries, shares } = known || await sharesOf(day, rows);
  const out = { homes: homes.length, fee_pct: null, fee_mixed: false, customer_total_cents: 0, fee_cents: 0, commission_cents: 0, card_fee_cents: 0, projected_net_cents: 0, collected_cents: 0,
    awaiting_payout_cents: 0, paid_out_cents: 0, in_review_cents: 0, paused_cents: 0, refunded_cents: 0, card_problem_cents: 0, stopped_homes: 0, rates: [] };
  for (const b of homes) {
    // Stopped work has no price until one is agreed or support decides: it is counted as a home, and in no sum.
    if (b.started_at && b.proposal?.case?.stopped && b.problem_status === 'open') { out.stopped_homes += 1; continue; }
    if (rules.cardRefused(b)) { out.homes -= 1; out.card_problem_cents += b.price_cents; continue; }
    const paid = payments.get(String(b.id)) || [];
    const sum = (of) => paid.reduce((total, payment) => total + (of(payment) || 0), 0);
    const share = shares.get(String(b.id));
    const { taken } = share;
    // The first home's. When another home pays another rate, `fee_mixed` says that one percent isn't true for all.
    if (out.fee_pct !== null && out.fee_pct !== share.fee_pct) out.fee_mixed = true;
    out.fee_pct ??= share.fee_pct;
    // What they pay now: money that went back is no part of the fee, and has its own line.
    out.customer_total_cents += share.pays_cents;
    out.fee_cents += share.fee_cents;
    // The same sum, apart: what Pantopus takes, and the card's fee where the crew bears it.
    out.card_fee_cents += share.card_fee_cents;
    out.commission_cents += share.fee_cents - share.card_fee_cents;
    out.projected_net_cents += share.net_cents;
    const line = out.rates.find((one) => one.basis === share.basis && one.fee_pct === share.fee_pct);
    if (line) for (const [key, cents] of [['homes', 1], ['customer_total_cents', share.pays_cents], ['fee_cents', share.fee_cents], ['commission_cents', share.fee_cents - share.card_fee_cents], ['card_fee_cents', share.card_fee_cents], ['net_cents', share.net_cents]]) line[key] += cents;
    else out.rates.push({ basis: share.basis, fee_pct: share.fee_pct, text: share.text, homes: 1, customer_total_cents: share.pays_cents, fee_cents: share.fee_cents, commission_cents: share.fee_cents - share.card_fee_cents, card_fee_cents: share.card_fee_cents, net_cents: share.net_cents });
    if (taken) {
      out.collected_cents += sum((payment) => payment.amount_total - (payment.refunded_amount || 0));
      const gone = sum((payment) => (payment.payment_status === 'transferred' || payment.transfer_completed_at ? keptOf(payment, recoveries.get(payment.id)).net : 0));
      out.paid_out_cents += gone;
      out.awaiting_payout_cents += share.net_cents - gone;
    }
    // One that waits for its household's yes isn't charged yet either. That is all the crew reads of it.
    if (['done', 'payment_failed'].includes(b.status)) out[b.problem_status === 'open' ? 'paused_cents' : 'in_review_cents'] += b.price_cents;
  }
  out.moved = moved.moneyOf(day, rows, shares);
  out.refunded_cents = rows.reduce((sum, b) => sum + (b.refunded_cents || 0), 0);
  if (out.fee_pct === null) out.fee_pct = (await shareOf(day, 10000)).fee_pct;
  return out;
}

// ── The invoice behind a hold ──────────────────────────────────

/** Its lines before tax, adding up to the subtotal exactly. */
function linesBeforeTax(items, totalCents, taxCents) {
  const subtotal = totalCents - taxCents;
  const lines = items.map((item) => ({ description: item.label.slice(0, 255), quantity: 1,
    amount_cents: Math.round((item.price_cents * subtotal) / totalCents) }));
  lines[lines.length - 1].amount_cents += subtotal - lines.reduce((sum, line) => sum + line.amount_cents, 0);
  return lines;
}

/** The rate a home's money is priced at, settled by its first invoice: an extra, or a hold made again, never changes it. */
async function agreedBasis(day, booking, { strict = false } = {}) {
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('fee_basis').eq('crew_day_booking_id', booking.id).order('created_at').limit(1).maybeSingle();
  if (error) throw store.unavailable('agreed_basis', error);
  if (strict && data && !['own', 'pantopus'].includes(data.fee_basis)) throw settlementUnknown();
  return data?.fee_basis || basisFor(day, booking, strict);
}

/** What the crew keeps of another total for this home, at the rate it was agreed at. */
async function keeps(day, booking, totalCents, taxCents) {
  const visit = await require('./packages').recheck(booking, day);
  return (await shareOf(day, totalCents, taxCents, await agreedBasis(day, booking), visit)).net_cents;
}

/**
 * The id of the bill for a card check, worked out from what it is for: `extra`, the extra work and the mark of its claim; `hold` and `charge`, this very reservation and the number of the
 * attempt. It is on record before any bank is asked, so whoever counts can tell whose a hold is without going by its sum (unsettledHolds, ./paidRoutes.js). Null where nothing says it.
 */
function billOf(booking, what, mark = booking.extra?.claim?.mark) {
  const why = what === 'extra' ? booking.extra?.id && mark && [booking.extra.id, mark] : booking.quote_accepted_at && [Date.parse(booking.quote_accepted_at), booking[`${what}_attempts`] || 0];
  return why ? rail().uuidFrom(['crew-day-bill', booking.id, what, ...why].join(':')) : null;
}

// Only the positive server allowlist leaves the visit. Previous obligations
// without a verified destination stay on their original invoice. Never guess a
// replacement invoice from a street rate or from a new determination alone.
async function invoiceTerms(day, booking) {
  const visit = await require('./packages').recheck(booking, day);
  if (!visit) throw new CrewDayError(409, 'PRIOR_TERMS_REQUIRED', 'We need to check the original agreement before making another invoice.');
  const { quote, tax, package_revision, quote_no, location_revision } = visit;
  const basis = quote.feeBasis;
  const share = await shareOf(day, booking.price_cents, booking.tax_cents, basis, visit);
  const terms = {
    v: 1, day_id: day.id, day_version: day.updated_at, booking_id: booking.id, booking_version: booking.updated_at,
    option_id: booking.option_id, package_revision, quote_no, location_revision,
    fee_basis: basis, fee_pct: quote.feePct, card_fee_by: quote.cardFeeBorneBy, tax,
  };
  return { basis, share, terms };
}

/** An invoice for `booking`'s price and lines: a home's first agreement (rules.basePart), or one extra of it. */
async function makeInvoice(day, booking, { part = false, id: given = null } = {}) {
  const whose = !part ? (claimLive(booking.charge_claimed_at) ? 'charge' : 'hold') : booking.line_items[0]?.id === booking.extra?.id ? 'extra' : null;
  const id = given || (whose && billOf(booking, whose)) || crypto.randomUUID();
  const asGuest = cards.paysAsGuest(booking);
  const { basis, share, terms } = await invoiceTerms(day, booking);
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').insert({
    id, crew_visit_terms: terms,
    business_user_id: day.business_user_id,
    recipient_user_id: asGuest ? null : booking.household_user_id,
    ...(asGuest ? { guest_email: booking.contact_email, guest_name: booking.contact_name,
      guest_token_hash: guestCheckout().receiptToken('invoice', id, booking.id).hash } : {}),
    line_items: linesBeforeTax(booking.line_items, booking.price_cents, booking.tax_cents),
    subtotal_cents: booking.price_cents - booking.tax_cents,
    tax_cents: booking.tax_cents,
    tips_on: false,
    fee_cents: share.fee_cents - share.card_fee_cents,
    fee_basis: basis,
    total_cents: booking.price_cents,
    currency: 'usd',
    status: 'sent',
    way_in: 'invoice',
    started_by: 'business',
    memo: `Crew Day: ${day.title}, ${rules.formatDay(booking.service_date)}${booking.line_items.every((item) => item.kind === 'extra') ? ', extra work' : ''}`.slice(0, 200),
    crew_day_booking_id: booking.id,
  }).select('*').single();
  // The same attempt asks once more (an approval after a refusal): a bill of its own, which its visit names.
  if (error?.code === '23505') return makeInvoice(day, booking, { part, id: crypto.randomUUID() });
  if (error) {
    logger.error('crewDay.invoice_not_made');
    throw new CrewDayError(503, 'UNAVAILABLE', 'We could not verify the invoice. Try again later.');
  }
  // Beside it, for staff: who brought this home. No price waits for it or goes by it.
  require('./brought').record(day, booking, basis);
  return data;
}

/** Whoever pays this home's invoice, for the rail. */
function payerOf(booking, invoice) {
  if (!cards.paysAsGuest(booking)) return { id: booking.household_user_id };
  return { id: null, guest: { email: booking.contact_email, name: booking.contact_name, hash: invoice.guest_token_hash,
    ref: invoice.guest_token_hash.slice(0, 32), customerId: booking.card_customer_id } };
}

/**
 * Closes an invoice nobody will pay: its hold is let go (or, taken by a race, given back). Safe to repeat. One that was
 * paid can't be closed: it is answered, and whoever asked must take the home as paid.
 */
async function closeInvoice(invoiceId) {
  if (!invoiceId) return null;
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').update({ status: 'void' }).eq('id', invoiceId).neq('status', 'paid')
    .select('id, payment_id').maybeSingle();
  if (error) throw store.unavailable('invoice_close', error);
  if (data?.payment_id) await rail().undoPayment(data.payment_id, 'void');
  if (data) return null;
  const now = await rail().readInvoice(invoiceId);
  return now?.status === 'paid' ? now : null;
}

const staleBefore = () => new Date(Date.now() - CLAIM_STALE_MS).toISOString();
/** Nobody is asking this home's card, or charging it, right now. */
const unclaimed = (column) => (q) => q.or(`${column}.is.null,${column}.lt.${staleBefore()}`);
/**
 * A write only on the row that was read. `hold_attempts` goes up by one with each yes that takes its turn (./paymentYes.js), each word on another date (./askDate.js), each move and each claim to hold, and never comes down: two servers whose
 * clocks differ, or two writes in one millisecond, can leave the same `updated_at`, but never the same number. Whoever writes that number asks for the old one in the same write.
 */
const asRead = (row) => (q) => q.eq('updated_at', row.updated_at).eq('hold_attempts', row.hold_attempts || 0);
const claimLive = (at) => Boolean(at) && Date.parse(at) >= Date.parse(staleBefore());
/** No other card while nobody knows whether the earlier hold stands or was even taken: never two for one visit. */
const holdStays = (b) => new CrewDayError(409, 'HOLD_STAYS', `The crew is on its way, so the hold on ${cards.label(b)} stays as it is. You can change your card for the payment after the work if this one doesn't go through.`);
const asksBank = (b) => new CrewDayError(409, 'HOLD_CHANGING', again.lookedInto(b) ? 'Pantopus is looking into the earlier hold on your card, so we didn\'t ask another one. You don\'t have to do anything. This page says when it\'s settled.'
  : 'We\'re still asking your bank about the earlier hold on your card, so we didn\'t ask another one. Please try again in a few minutes.');
const busyNow = () => new CrewDayError(409, 'CHANGED', 'Your card is being checked right now. Refresh in a moment to see where it stands.');

/**
 * Something other than the card went wrong while it was asked: Stripe may have placed a hold this server never wrote
 * down. Any such payment of this invoice is cancelled at Stripe before the invoice closes. Throws when it can't be told.
 */
async function releaseUnrecorded(invoice, booking) {
  // Whom it asked stands on the invoice. Only read: a customer made now would have no holds, and one that isn't there proves nothing.
  let customerId = invoice.recipient_user_id ? null : booking.card_customer_id;
  if (invoice.recipient_user_id) {
    const { data, error } = await supabaseAdmin.from('User').select('stripe_customer_id').eq('id', invoice.recipient_user_id).maybeSingle();
    if (error) throw store.unavailable('hold_customer', error);
    customerId = data?.stripe_customer_id;
  }
  if (!customerId) throw store.unavailable('hold_customer', new Error('no customer to ask about'));
  await stripeService().cancelUnrecordedIntents({ customerId, invoiceId: invoice.id, since: invoice.created_at });
}

function cardFailure(err) {
  if (!err) return null;
  const code = err.code || err.raw?.code;
  if (code === 'authentication_required') return 'authentication_required';
  if (err.type === 'StripeCardError' || err.rawType === 'card_error') return err.decline_code || code || 'card_declined';
  // The card was taken off the customer since: only a new one helps.
  if (code === 'resource_missing' && /payment_method/.test(String(err.param || err.message))) return 'card_removed';
  return null;
}

const unsure = () => new CrewDayError(503, 'HOLD_UNSURE', 'Your bank hasn\'t confirmed yet that the earlier hold is gone, so we didn\'t ask for a second one. Nothing was charged. Please try again in a few minutes.');
/** Lets go of what this visit still has, and whether nothing of it stands with the bank now. False when nobody can say. Whoever calls has the visit's claim, to hold or to charge. */
async function noneStands(booking) {
  // An invoice without a payment written down proves nothing: the bank is asked for it as well (invoiceSettled).
  if (booking.invoice_id && !(await invoiceSettled(booking.invoice_id, booking))) return false;
  return allKnown(booking, { mine: claimLive(booking.charge_claimed_at) ? booking.charge_claimed_at : booking.hold_claimed_at });
}

/**
 * Asks the card for `whole`'s first agreement on a fresh invoice, or with `part` for exactly what it is given (extraPart).
 * Answers { invoice, payment } once it is held; { failure } when the card refused; { sheet, invoice } when `onSession` and the bank wants the household to approve it. Throws otherwise,
 * with the invoice closed.
 */
async function authorize(day, whole, { onSession = false, part = false } = {}) {
  // The one door to every new hold of a visit: never while an earlier one may still stand, whatever the reason. Extra work is held apart.
  if (!part && !(await noneStands(whole))) throw unsure();
  const booking = part ? whole : rules.basePart(whole);
  const invoice = await makeInvoice(day, booking, { part });
  try {
    // Before its bank is asked: this bill is what the tap that is running did (./tries.js).
    await tries.tell(whole.id, (line) => ({ bills: [...(line.bills || []), invoice.id] }));
    const sheet = await rail().startPayment(invoice, payerOf(booking, invoice), {
      paymentMethodId: booking.payment_method_id, offSession: !onSession, attemptKey: invoice.id, expectedTotalCents: booking.price_cents,
    });
    if (onSession) return { sheet, invoice };
    let payment = await rail().readPayment(sheet.payment_id);
    if (payment.payment_status !== 'authorized') {
      await stripeService().syncPaymentAuthorizationStatus(payment.id);
      payment = await rail().readPayment(sheet.payment_id);
    }
    if (payment.payment_status === 'authorized') return { invoice, payment };
    await closeInvoice(invoice.id);
    return { failure: 'authentication_required' };
  } catch (err) {
    const failure = cardFailure(err);
    const close = async () => {
      if (!failure) await releaseUnrecorded(invoice, booking);
      await closeInvoice(invoice.id);
    };
    // Left open when this can't be done now: the sweep does both again.
    await close().catch((again) => logger.warn('crewDay.invoice_left_open', { invoiceId: invoice.id, error: again.message }));
    if (failure) return { failure };
    logger.error('crewDay.hold_not_asked', { bookingId: booking.id, error: err.message, code: err.code });
    throw err;
  }
}

// ── Holds ──────────────────────────────────────────────────────

/** Whether a hold still stands through the visit, a report that comes late and the 24 hours to look at it. */
function covers(booking, day, { spare = 0 } = {}) {
  if (booking.hold_state !== 'placed' || !booking.hold_expires_at) return false;
  const end = rules.localInstant(booking.service_date, booking.window_end, day.timezone);
  return Date.parse(booking.hold_expires_at) >= end.plus({ hours: rules.LATE_REPORT_HOURS + rules.CHARGE_DELAY_HOURS + spare }).toMillis();
}

/**
 * Whether the hold goes along when its visit has another time (`next`: the visit with it). One rule for what the page says and for what is done (./paymentYes.js, moves). Never one that its bank is
 * asked to let go, however long it would last, and never beside extra work with a hold of its own.
 */
const goesAlong = (next, day) => !rules.extraHolds(next).length && !(next.proposal?.letting_go && next.proposal.letting_go.invoice_id === next.invoice_id) && covers(next, day, { spare: rules.MOVED_SPARE_HOURS });

/** When a failed card has to be fixed: in good time before the visit, and never sooner than an hour from now. */
function fixBy(booking, day, now = new Date()) {
  // Before a day is decided there is one time for everybody: the decision.
  if (!day.confirmed_at && rules.byHeldCards(day)) return day.decide_by;
  const start = rules.localInstant(booking.service_date, booking.window_start, day.timezone);
  const at = DateTime.min(DateTime.fromJSDate(now).plus({ hours: 12 }), start.minus({ hours: 3 }));
  return DateTime.max(at, DateTime.fromJSDate(now).plus({ hours: 1 })).toUTC().toISO();
}

/** Only while this very claim stands. Whoever lets go of something takes the claim first, so a server that hung meanwhile can't write what it once asked for. */
const own = (booking) => (q) => q.eq('hold_claimed_at', booking.hold_claimed_at);
const unclaim = (booking) => patch(booking.id, { hold_claimed_at: null }, own(booking));
/** The claim to let go of something of this visit, whatever its status: the visit as it is now, or null while somebody asks one of its cards. */
const claimToLetGo = (bookingId) => quietPatch(bookingId, { hold_claimed_at: nowIso() }, (q) => unclaimed('charge_claimed_at')(unclaimed('hold_claimed_at')(q)));
/** Such a claim changes nothing of the visit, so its time stamp stays: whoever read it before may still write what it was about to. */
async function quietPatch(bookingId, given, guard) {
  const { fields, still, wrote } = tries.fenced(bookingId, given);
  const { data, error } = await still(guard(supabaseAdmin.from('CrewDayBooking').update(fields).eq('id', bookingId))).select('*').maybeSingle();
  if (error) throw store.unavailable('money_claim', error);
  wrote(data);
  return data || null;
}
const unclaimQuietly = (booking) => quietPatch(booking.id, { hold_claimed_at: null }, own(booking));
async function claimHold(booking) {
  return patch(booking.id, { hold_claimed_at: nowIso(), hold_attempts: (booking.hold_attempts || 0) + 1 },
    (q) => unclaimed('hold_claimed_at')(q.in('status', rules.ON_ROUTE).eq('hold_attempts', booking.hold_attempts || 0)));
}

const stillGood = (b) => b.hold_state === 'placed' && (Boolean(b.started_at) || Date.parse(b.hold_expires_at) > Date.now());
/**
 * Holds a home's total for its visit. Answers the booking as it stands after: held, or marked as needing its card fixed.
 * `quiet`: the caller tells the household itself (it is waiting for the answer on its screen). `first`: it is only just
 * reserving, so a refusal is told to nobody else and leaves nothing on its timeline. `aloud`: it throws where nobody knows whether an earlier hold is gone.
 * `yes`: its household gave or confirmed the card just now; with { total_cents, payment_method_id } (./paymentYes.js) no other sum and no other card is asked.
 */
async function placeHold(row, day, { quiet = false, first = false, yes = false, aloud = first } = {}) {
  // A card that was refused, or whose hold is gone, is never asked again by itself: only once its household gave or confirmed one (`yes`).
  if (row.hold_state === 'failed' && !yes) return row;
  // Its hold is being let go, and the bank hasn't said that it is gone.
  if (row.proposal?.letting_go || row.proposal?.late_holds) return row;
  if (covers(row, day)) return row;
  // No card is held for a date that isn't sure (./duty.js).
  if (!row.started_at && require('./pilot').unsure(day, row.service_date)) return row;
  // One that stands is kept, however long it lasts, and one that ended isn't replaced by itself: its household gives a card again.
  // Once the work began its card is never in the way: it is reported, and only the payment waits (./again.js).
  if (stillGood(row)) return row;
  if (row.hold_state === 'placed') return endLost(row);
  // Never two holds for one visit: one that was let go, for a new date or a missed visit, may still stand while the bank hasn't said that it is gone.
  // Then nothing is asked now, and the clock comes back to it.
  // Claimed before anything is looked at: whoever read the visit a moment earlier would take a hold that is being asked right now for one that was left behind.
  const booking = await claimHold(row);
  if (!booking && aloud && !first) throw busyNow();
  if (!booking) return readBooking(row.id);
  // Its hold came meanwhile, or is being let go.
  if (booking.hold_state === 'placed' || booking.proposal?.letting_go || booking.proposal?.late_holds || (booking.hold_state === 'failed' && !yes)) return await unclaim(booking) || readBooking(booking.id);
  // The visit under its claim is what is asked for. Changed since the yes: that yes was for something else, and the clock doesn't ask the card for the rest either.
  if (yes?.payment_method_id && (rules.basePart(booking).price_cents !== yes.total_cents || booking.payment_method_id !== yes.payment_method_id)) {
    const asks = await patch(booking.id, { hold_claimed_at: null, ...(booking.hold_state === 'failed' ? {} : { hold_state: 'failed', hold_failure: again.CONFIRM, hold_fix_by: fixBy(booking, day) }) }, own(booking));
    if (asks && booking.hold_state !== 'failed') {
      await store.addEvent({ day, booking: asks, actorRole: 'system', kind: 'hold_failed', data: { fix_by: asks.hold_fix_by, confirm: true }, visibleTo: 'both' });
      await notices.homeNeedsCard(day, asks).catch(() => {});
    }
    throw new CrewDayError(409, 'QUOTE_CHANGED', 'The amount or the card changed. Check both and try again.');
  }
  if (!first && !booking.hold_state && !(await allKnown(booking, { mine: booking.hold_claimed_at }).catch(async (err) => { await unclaim(booking); throw err; }))) return await unclaim(booking) || readBooking(booking.id);
  const before = booking.invoice_id;
  let asked;
  try {
    asked = await authorize(day, booking);
  } catch (err) {
    const after = await unclaim(booking);
    // Nobody knows yet whether an earlier hold is gone. Only the home that waits for an answer reads that; the clock comes back to the visit.
    if (err.code === 'HOLD_UNSURE' && !aloud) return after || readBooking(booking.id);
    throw err;
  }
  if (asked.failure) {
    const fields = { hold_state: 'failed', hold_failure: asked.failure, hold_expires_at: null, hold_claimed_at: null,
      hold_fix_by: booking.hold_state === 'failed' && booking.hold_fix_by ? booking.hold_fix_by : fixBy(booking, day), invoice_id: null };
    const failed = await patch(booking.id, fields, (q) => own(booking)(q.in('status', rules.ON_ROUTE)));
    // Refused: somebody else has this visit now, and what stood before is theirs to end.
    if (failed && before) await letGoBefore(failed, before);
    if (failed && booking.hold_state !== 'failed' && !first) {
      await store.addEvent({ day, booking: failed, actorRole: 'system', kind: 'hold_failed', data: { fix_by: failed.hold_fix_by }, visibleTo: 'both' });
      if (!quiet) await notices.holdFailed(day, failed).catch(() => {});
      // A card its home is giving right now, and whose bank only wants the home's approval, was refused by nobody: that is no news for the crew.
      if (!quiet || asked.failure !== 'authentication_required') await notices.homeNeedsCard(day, failed).catch(() => {});
    }
    return (before ? null : failed) || readBooking(booking.id);
  }
  const kept = await keepHold(day, booking, asked, before);
  // Its bank said yes, and the visit can't take the hold any more: it's let go again. The home that waits hears that the visit changed, never that its card was refused.
  if (aloud && !first && kept?.invoice_id !== asked.invoice.id) throw new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
  return kept;
}

/** What of a visit's bank is still asked, for whoever writes `proposal` anew: it goes on, whatever becomes of the visit. */
const marksOf = (booking) => Object.fromEntries(['letting_go', 'late_holds', 'new_card', 'try'].filter((key) => booking.proposal?.[key]).map((key) => [key, booking.proposal[key]]));
/** Another hold beside the one that `letting_go` is about, once each. */
const besides = (booking, one) => [...(booking.proposal?.late_holds || []).filter((other) => other.invoice_id !== one.invoice_id), one];

/**
 * Writes on the visit that the bank is asked to let go of these holds, before anybody asks it: the row then, or null when it kept changing. While another one is being let go they
 * stand beside that, in `proposal.late_holds`: a server from before this knows only the mark, and leaves the rest where it is. `claim`: the claim that ends with it.
 */
async function remember(bookingId, invoices, claim = {}) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only when this one lost a race */
    const now = await readBooking(bookingId);
    if (!now || await shortDay(now)) return null;
    const known = [now.proposal?.letting_go?.invoice_id, ...(now.proposal?.late_holds || []).map((one) => one.invoice_id)];
    const late = invoices.filter((invoice) => !known.includes(invoice.id)).map((invoice) => ({ invoice_id: invoice.id, since: nowIso(), cents: invoice.total_cents }));
    const [first, ...rest] = now.proposal?.letting_go ? [null, ...late] : late;
    const beside = [...(now.proposal?.late_holds || []), ...rest];
    const marks = { ...(first ? { letting_go: { ...first, lost: true } } : {}), ...(beside.length ? { late_holds: beside } : {}) };
    const ends = Object.fromEntries(Object.entries(claim).filter(([key, at]) => at && now[key] === at).map(([key]) => [key, null]));
    const kept = await patch(now.id, { proposal: { ...(now.proposal || {}), ...marks }, ...(invoices.some((invoice) => invoice.id === now.invoice_id) ? { invoice_id: null } : {}), ...ends }, asRead(now));
    if (kept) return kept;
    /* eslint-enable no-await-in-loop */
  }
  return null;
}

/**
 * The bank gave a hold, and meanwhile its visit can't take it any more: missed, cancelled, moved or priced anew. It has to go, and the bank may be silent just
 * then. So the visit remembers it first (`letting_go`, with `lost`), and only then is the bank asked: until it has answered the hold counts with what is
 * promised, no other card is asked, and the clock asks again, also after a restart. When that can't be written, nothing is let go and nothing is cleared: the claim
 * under which the card was asked stays, its open bill or payment counts (unsettledHolds), and the clock takes the visit up from there (takeUpClaims).
 */
async function cameTooLate(booking, invoice) {
  const kept = await remember(booking.id, [invoice], { hold_claimed_at: booking.hold_claimed_at });
  if (!kept) {
    logger.error('crewDay.hold_not_remembered', { bookingId: booking.id, invoiceId: invoice.id });
    throw store.unavailable('hold_late', new Error('its visit kept changing'));
  }
  await finishLost(kept);
  return readBooking(booking.id);
}

/** What a visit's card was asked for before this one was refused, an approval as a rule: remembered first, then let go, like any other. */
async function letGoBefore(booking, invoiceId) {
  const { data: invoice, error } = await supabaseAdmin.from('BusinessInvoice').select('id, status, total_cents').eq('id', invoiceId).maybeSingle();
  if (error) throw store.unavailable('hold_before', error);
  if (!invoice || ['void', 'paid'].includes(invoice.status)) return;
  const kept = await remember(booking.id, [invoice]);
  // It can't be written now: it counts by its own payment, and the clock lets it go (releaseStrays).
  if (kept) await finishLost(kept);
}

/**
 * Visits whose card was being asked when that came to a stop: a server that went away, or one that couldn't write down what came of it. Whatever the visit doesn't name is
 * remembered first and let go then. A card that is being asked right now is left alone; extra work and a reservation under way have a claim of their own (./claims.js).
 */
async function takeUpClaims() {
  const since = staleBefore();
  const rows = await clock.everyRow(() => supabaseAdmin.from('CrewDayBooking').select('id,crew_day_id,status,cancel_reason,cancelled_by').or(`hold_claimed_at.lt.${since},charge_claimed_at.lt.${since}`)
    .is('proposal->claim', null).is('extra->claim', null), 'claims_left');
  await clock.through('claims_left', rows, async (row) => {
    if (await shortDay(row)) return;
    const booking = await claimToLetGo(row.id);
    if (!booking) return;
    const written = await writtenFor(booking);
    const invoices = await clock.everyRow(() => supabaseAdmin.from('BusinessInvoice').select(ASKED).eq('crew_day_booking_id', booking.id), 'claims_left_holds');
    // One that is over holds nothing any more, whatever it still names.
    const named = rules.ENDED.includes(booking.status) ? [] : invoicesOf(booking);
    const left = invoices.filter((one) => one.status !== 'paid' && !named.includes(one.id) && !isClosed(one, written));
    const claim = { hold_claimed_at: booking.hold_claimed_at, charge_claimed_at: booking.charge_claimed_at };
    // It stays claimed when this can't be written either: the next run comes back to it.
    const kept = left.length ? await remember(booking.id, left, claim) : null;
    if (kept) await finishLost(kept);
    else if (!left.length) {
      await quietPatch(booking.id, { hold_claimed_at: null, charge_claimed_at: null }, own(booking));
      // Approved with its bank meanwhile, and nobody could write it down: looked at once more (checkCard).
      if (rules.ON_ROUTE.includes(booking.status) && booking.invoice_id && booking.hold_state !== 'placed') await checkCard(booking.id);
    }
  }, { ms: RUN_MS, later: later.claims });
}

/**
 * The card said yes: the home points at the new hold, and any earlier one is let go. Only a hold for exactly the total
 * agreed is kept; the price changed while the card was asked, and this one is let go for a new one.
 */
async function keepHold(day, booking, { invoice, payment }, before, fields = {}) {
  const right = invoice.total_cents === rules.basePart(booking).price_cents;
  // Only on the visit the card was asked for: the same date, and not missed since.
  const asAsked = (q) => (booking.missed_at ? q : q.is('missed_at', null)).eq('service_date', booking.service_date);
  let full = null;
  const held = right && await patch(booking.id, { ...fields, invoice_id: invoice.id, hold_state: 'placed', hold_expires_at: payment.authorization_expires_at,
    hold_failure: null, hold_fix_by: null, hold_claimed_at: null }, (q) => (fields.service_date ? asRead(booking)(q.eq('status', 'booked').is('started_at', null)) : asAsked(q.in('status', rules.ON_ROUTE)).eq('hold_attempts', booking.hold_attempts || 0)).eq('price_cents', booking.price_cents).eq('hold_claimed_at', booking.hold_claimed_at).is('proposal->letting_go', null))
    .catch((err) => { if (err.code !== 'DAY_FULL') throw err; full = err; return null; });
  if (!held) {
    // Cancelled, moved or priced anew while the card was being asked, or its first hold is being let go for another reason: this hold is nobody's.
    const now = await cameTooLate(booking, invoice);
    if (full) throw full;
    return now;
  }
  if (before && before !== invoice.id) await closeInvoice(before);
  await store.addEvent({ day, booking: held, actorRole: 'system', kind: 'hold_placed', data: { amount_cents: invoice.total_cents }, visibleTo: 'both' });
  return held;
}

/**
 * A hold that is lost, because it ran out or for any other reason: the one way for all of them. The bank is asked first whether really nothing stands or was
 * taken; until it has answered the visit waits (`letting_go`, with `lost`), nobody sets off to it, and the clock asks again. Then its household confirms
 * its card: no card is ever asked anew by itself. `all`: a hold for extra work is among them, so all go and the whole is held as one.
 */
async function endLost(booking, { all = false } = {}) {
  return (await letGoForSure(booking, { lost: true, all }))?.booking || readBooking(booking.id);
}
/** Holds for extra work that nobody has charged. */
const heldApart = (booking) => rules.extraHolds(booking).filter((hold) => !hold.paid);
// Three runs of the clock without an answer: that isn't a slow bank any more. And longer than telling staff takes: after that whoever began it has stopped.
const lostHolds = require('./lostHolds');

const { SILENT_MS, TELLING_MS } = lostHolds;
/**
 * Somebody at Pantopus hears of a hold whose bank has taken the money, at once, or hasn't answered for half an hour: once each, with the visit and the sum.
 * Nothing goes back by itself. The visit goes on waiting, and ends by itself once the bank says that nothing is left of it, also after all of it went back.
 */
async function askAbout(booking, open, privateRelease = false) {
  if (!booking.proposal?.letting_go) return booking;
  let { proposal } = booking;
  // Each hold by itself, for what its own bank has said of it: one that was taken never hides another that is silent, nor one of the same sum.
  for (const { invoice_id: id, taken_cents: found = null } of open.length ? open : [{ invoice_id: proposal.letting_go.invoice_id }]) {
    const { told_at: told, taken_cents: known = null, told_cents: heard, since } = lostHolds.wordOf(proposal, id);
    /* eslint-disable no-await-in-loop -- a few at most, each told for itself */
    try {
      // Silent now, but it has said before that it took the money for this very hold: that stays, and staff never hear beside it that it doesn't answer.
      const taken = found || await saidTaken(booking, id) || known;
      // Staff heard of this very sum. That they heard of its silence before is another matter.
      if (taken ? known === taken && heard === taken : told || Date.now() - Date.parse(since) < SILENT_MS) continue; // eslint-disable-line no-continue
      // Staff first, then the page: it never says that somebody looks into it before somebody was told. What the bank has taken is kept either way.
      if (privateRelease) {
        // A different worker may already have completed this release.
        const current = await readBooking(booking.id);
        if (!current || !sameRelease(booking, current)) return current || booking;
      }
      const reached = await tellStaff(booking, id, taken);
      if (reached || known !== taken) proposal = lostHolds.withWord(proposal, id, { ...(taken ? { taken_cents: taken } : {}), ...(reached ? { told_at: nowIso(), ...(taken ? { told_cents: taken } : {}) } : {}) });
    } catch (err) {
      logger.warn('crewDay.hold_word_unread', { bookingId: booking.id, error: err.message });
    }
    /* eslint-enable no-await-in-loop */
  }
  const guard = privateRelease ? (q) => deadlineRelease(booking, q, true) : asRead(booking);
  return (proposal !== booking.proposal && await patch(booking.id, { proposal }, guard)) || booking;
}
/** What the bank has said it took for this hold, by the record that staff are told from; null when it never said so. */
async function saidTaken(booking, invoiceId) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('data, created_at').eq('booking_id', booking.id).eq('kind', 'hold_unknown').eq('data->>invoice_id', String(invoiceId));
  if (error) throw error;
  return lostHolds.takenBy(data);
}
/**
 * Staff hear once for each hold and for what is known of it. Whether they were told, for sure. A server may stop between any two steps, and the next run goes on:
 *  1. the record, under an id of its own, so that two runs never make two;
 *  2. the message, under a key of its own, so that it never arrives twice, and looked for afterwards;
 *  3. the record says that it went out, written only by the run that still owns it: one that took too long finds another in its place, and says nothing more.
 *     Only then the email, which has no such key: where the server stops right there, the message in Pantopus stands alone.
 * Without an account on staff nobody was told, whatever email went out: the record stays open, in staff's list and as a reason in the people's gate (./lostHolds.js).
 */
async function tellStaff(booking, invoiceId, taken) {
  try {
    const key = `crew-day-hold-unknown:${booking.id}:${invoiceId || 'none'}:${taken || 'silent'}`;
    const id = rail().uuidFrom(key);
    const events = () => supabaseAdmin.from('CrewDayEvent');
    const wasTold = async () => { const { data: now, error } = await events().select('data').eq('id', id).maybeSingle(); if (error) throw error; return Boolean(now?.data.told_at); };
    const { data: before, error: unread } = await events().select('data').eq('id', id).maybeSingle();
    if (unread) throw unread;
    if (before?.data.told_at) return true;
    const data = { taken_cents: taken, invoice_id: invoiceId, telling_at: nowIso() };
    if (!before) {
      const { error } = await events().insert({ id, crew_day_id: booking.crew_day_id, booking_id: booking.id, actor_role: 'system', kind: 'hold_unknown', visible_to: 'operator', data });
      if (error) throw error;
    } else {
      // Another run is at it right now, or was and stopped.
      if (Date.now() - Date.parse(before.data.telling_at) < TELLING_MS) return false;
      const { data: mine, error } = await events().update({ data }).eq('id', id).eq('data->>telling_at', before.data.telling_at).is('data->>told_at', null).select('id');
      if (error) throw error;
      // It finished after all, or another run was quicker: its record says whether staff were told.
      if (!mine.length) return await wasTold();
    }
    const visit = { id: booking.id, service_date: booking.service_date, price_cents: booking.price_cents };
    const email = await notices.holdUnknown(await store.getDay(booking.crew_day_id), visit, taken, key, { first: !before }).catch(async (err) => {
      // Not a slow server but nobody there: the people's gate closes for that at once (./lostHolds.js).
      if (err.nobody) await events().update({ data: { ...data, nobody: true } }).eq('id', id).eq('data->>telling_at', data.telling_at).is('data->>told_at', null);
      throw err;
    });
    const { data: said, error } = await events().update({ data: { ...data, told_at: nowIso() } }).eq('id', id).eq('data->>telling_at', data.telling_at).is('data->>told_at', null).select('id');
    if (error) throw error;
    if (said.length) {
      email();
      return true;
    }
    // Another run took over meanwhile. Whether staff were told is for its record to say.
    return await wasTold();
  } catch (err) {
    logger.error('crewDay.staff_not_told', { bookingId: booking.id, error: err.message });
    return false;
  }
}
/**
 * All that the bank is asked about for this visit: { gone, ended, open }. `ended`: the bills of which nothing is left. `open`: the others, each { invoice_id, taken_cents }, with what the bank
 * has taken of it where it says so.
 */
async function allEnded(booking, held = null) {
  const [ended, open] = [new Set(), []];
  // Each of them, also where one has to wait for a person: money that was taken for the first never keeps another hold on the card.
  for (const { invoice_id: id } of lostHolds.remembered(booking.proposal)) {
    // eslint-disable-next-line no-await-in-loop -- one, as a rule
    const gone = await (held ? cancelPrivateHold(id, held, booking.proposal.letting_go.since) : endedAtBank(id, booking)).catch((err) => {
      logger.warn('crewDay.hold_letting_go', held ? { bookingId: booking.id } : { bookingId: booking.id, invoiceId: id, error: err.message });
      open.push({ invoice_id: id, taken_cents: err.taken_cents || null });
      return null;
    });
    if (gone) ended.add(id); else if (gone === false) open.push({ invoice_id: id, taken_cents: null });
  }
  return { gone: !open.length, ended, open };
}
/** The visit without the holds whose bank has said that nothing is left of them: each stops counting at once, whatever the others do. */
async function withoutEnded(booking, ended) {
  const proposal = lostHolds.without(booking.proposal, ended, { first: booking.hold_state !== 'placed' });
  return (proposal !== booking.proposal && await patch(booking.id, { proposal }, asRead(booking))) || booking;
}

/**
 * A visit that let a lost hold go (`letGo`) because it was cancelled or gets another date: only its bank still has to say that nothing stands or was taken.
 * { booking, gone }, or null when the visit changed meanwhile.
 */
async function finishLost(booking, day = null) {
  day = day || await shortDay(booking);
  // Older rails ignore unknown options. Never send them a private cancellation.
  if (day && stripeService().crewHoldCancellationVersion !== 1) return { booking, gone: false };
  const held = day && await releasePayment(day, booking);
  if (day && !held) return { booking, gone: false };
  // A card the home gave meanwhile is its card from now on. It is never asked by this: a new hold needs its own yes.
  const { letting_go: _mark, late_holds: _late, new_card: other, ...proposal } = booking.proposal;
  const { gone, ended, open } = await allEnded(booking, held);
  if (!gone) return { booking: await askAbout(await withoutEnded(booking, ended), open, Boolean(day)), gone };
  const guard = day ? (q) => deadlineRelease(booking, q, true) : asRead(booking);
  const free = await patch(booking.id, { ...(other || {}), proposal: Object.keys(proposal).length ? proposal : null }, guard);
  // A rejected guarded update leaves the instruction pending, even when
  // the shared service confirmed its side of the transaction.
  if (day && (!free || free.proposal?.letting_go)) return { booking: free || booking, gone: false };
  return free && { booking: free, gone };
}
/**
 * Lets a visit's hold go and waits for the bank to say so: { booking, gone }, or null when the visit changed meanwhile. Until it is gone the hold stays on record
 * with `proposal.letting_go`, so that nobody asks for a second one; the clock asks again (./askDate.js, finishMoves). `card`: the one that takes its place. It waits in
 * `proposal.new_card` and is the visit's own once the first hold is gone.
 */
async function letGoForSure(given, { card = null, lost = false, all = false } = {}) {
  // A private deadline authorizes one marked cancellation only. Never
  // promote a late hold or a replacement to that instruction.
  const deadline = await shortDay(given);
  if (deadline) return finishLost(given, deadline);
  let booking = given;
  // A server from before `late_holds` finished the mark and left what stood beside it: that is the mark now.
  if (!booking.proposal?.letting_go && booking.proposal?.late_holds?.length) {
    const [one, ...rest] = booking.proposal.late_holds;
    const { late_holds: _late, ...proposal } = booking.proposal;
    booking = await patch(booking.id, { proposal: { ...proposal, letting_go: { ...one, lost: true }, ...(rest.length ? { late_holds: rest } : {}) } }, asRead(given));
    if (!booking) return null;
  }
  // Its hold is off the visit already, and only the mark is left: also one that wasn't lost, or no card would ever be asked again.
  if (booking.hold_state !== 'placed' && booking.proposal?.letting_go) return finishLost(booking);
  // The mark is about an earlier hold, and the one that stands is another: only the mark is finished, whatever became of the visit, and this hold isn't touched.
  if (booking.proposal?.letting_go && booking.proposal.letting_go.invoice_id !== booking.invoice_id) {
    const rest = await finishLost(booking);
    return rest && { ...rest, gone: false };
  }
  if (booking.hold_state !== 'placed' || (!booking.invoice_id && !lost && !booking.proposal?.letting_go?.lost)) return { booking, gone: await allKnown(booking) };
  const invoice = booking.invoice_id;
  let now = booking;
  if (!now.proposal?.letting_go || now.proposal.letting_go.invoice_id !== invoice) {
    now = await patch(booking.id, { proposal: { ...(booking.proposal || {}), letting_go: { invoice_id: invoice, since: nowIso(), ...(lost ? { lost } : {}), ...(all ? { also: heldApart(booking).map((hold) => hold.invoice_id) } : {}) }, ...(card ? { new_card: card } : {}) } }, (q) => asRead(booking)(unclaimed('charge_claimed_at')(unclaimed('hold_claimed_at')((lost ? q.in('status', rules.ON_ROUTE) : q.eq('status', 'booked')).is('started_at', null)))));
    if (!now) return null;
  }
  // Of every hold only the bank can tell whether it is gone, whatever our own record says. Money that was taken instead is told to staff at once (askAbout).
  const { gone, ended, open } = await allEnded(now);
  if (!gone || !await allKnown(now)) return { booking: await askAbout(await withoutEnded(now, ended), open), gone: false };
  const { letting_go: { lost: wasLost, also = [] }, late_holds: _late, new_card: other, ...proposal } = now.proposal;
  // The home gave another card and waited in vain for its bank: it says yes once more, and nothing is asked by itself (the owner of payments, December 30).
  const confirms = wasLost || Boolean(other && !card);
  const day = confirms ? await store.getDay(now.crew_day_id) : null;
  // One that was let go leaves its place to the next. One that was lost leads to its household, which confirms its card again.
  const then = confirms ? { hold_state: 'failed', hold_failure: other ? again.CONFIRM : again.LOST, hold_fix_by: fixBy(now, day),
    ...(also.length ? { extra: { ...now.extra, holds: rules.extraHolds(now).filter((hold) => !also.includes(hold.invoice_id)) } } : {}) } : { hold_state: null, hold_failure: null, hold_fix_by: null };
  const free = await patch(now.id, { ...(other || {}), invoice_id: null, hold_expires_at: null, ...then, proposal: Object.keys(proposal).length ? proposal : null }, (q) => asRead(now)(invoice ? q.eq('invoice_id', invoice) : q.is('invoice_id', null)));
  if (free && confirms) {
    await store.addEvent({ day, booking: free, actorRole: 'system', kind: 'hold_failed', data: { fix_by: free.hold_fix_by, ...(wasLost ? { lost: true } : { confirm: true }) }, visibleTo: 'both' });
    await notices.holdFailed(day, free).catch(() => {});
    await notices.homeNeedsCard(day, free).catch(() => {});
  }
  return free ? { booking: free, gone: true } : null;
}

/**
 * Moves a reserved visit to another date under terms its household agreed to (./askDate.js): { booking } or { failure }.
 * A hold that covers the new date too is kept. Else there are never two: when the new date is near enough to be held now, the old hold goes first, and only
 * once the bank has said so the visit moves and the card is asked again; one that is refused then is repaired as after any refused hold. While the bank is silent
 * nothing moves (`bank`), and the clock goes on with it. With no hold yet the new one is asked first: refused, nothing has changed. With extra work held
 * apart, all holds go after the move and the whole is held as one.
 *
 * `booking` is as it was read. Whatever is written to the visit while the bank is asked wins (the ask taken back, a no, a stop):
 * then nothing moves, and the new hold is let go.
 * `covered(visit)`: whether a yes from before still allows it (./paymentYes.js, stillCovers); else `failure` is 'yes', and nothing has moved.
 */
async function moveVisit(booking, day, fields, { agreed = null, covered = null } = {}) {
  const next = { ...booking, ...fields };
  await require('./packages').recheck(booking, day, next);
  const apart = rules.extraHolds(booking).length > 0;
  const keeps = goesAlong(next, day);
  // Too few homes yet, or nobody there for that date: nothing is asked now, as for a date that is far ahead.
  const soon = await holdsNow(next, day);
  if (claimLive(booking.hold_claimed_at) || claimLive(booking.charge_claimed_at)) return { failure: 'busy' };
  if (keeps || apart || !soon) {
    if (covered && !keeps && !await covered(booking)) return { failure: 'yes', booking };
    // Moving takes a turn too: whoever read the visit on its old day can't write on it any more.
    const turned = { ...fields, hold_attempts: (booking.hold_attempts || 0) + 1 };
    const moved = await patch(booking.id, keeps ? turned : withoutHold(booking, turned), (q) => asRead(booking)(unclaimed('hold_claimed_at')(q.eq('status', 'booked').is('started_at', null))));
    if (!moved) return { failure: 'busy' };
    if (!keeps && booking.hold_state) await finishRelease(booking, moved);
    const now = keeps ? moved : await readBooking(moved.id);
    return { booking: apart && soon ? (await placeHold(now, day, { yes: agreed }).catch(() => null)) || now : now };
  }
  // Never two holds: the one that stands goes first, and nothing moves before the bank has said that it is gone.
  const free = await letGoForSure(booking);
  if (!free) return { failure: 'busy' };
  if (!free.gone) return { failure: 'bank', booking: free.booking };
  // The bank took its time: whether the home's yes from then still allows this is asked now, right before anything moves or a card is asked.
  if (covered && !await covered(free.booking)) return { failure: 'yes', booking: free.booking };
  if (booking.hold_state === 'placed') {
    const { letting_go: _gone, late_holds: _late, new_card: _card, ...kept } = fields.proposal || {};
    const moved = await patch(booking.id, { ...fields, proposal: kept, hold_attempts: (free.booking.hold_attempts || 0) + 1 }, (q) => asRead(free.booking)(q.eq('status', 'booked').is('started_at', null)));
    // It has its new time from here on, whatever its card says: one that is refused is repaired as after any refused hold.
    // Changed by then: the visit has its new time all the same, and its home confirms the card.
    return moved ? { booking: await placeHold(moved, day, { yes: agreed }).catch((err) => { if (err.code !== 'QUOTE_CHANGED') throw err; return readBooking(moved.id); }) || moved } : { failure: 'busy' };
  }
  const claimed = await patch(booking.id, { hold_claimed_at: nowIso(), hold_attempts: (booking.hold_attempts || 0) + 1 }, (q) => asRead(booking)(unclaimed('hold_claimed_at')(q.eq('status', 'booked').is('started_at', null))));
  if (!claimed) return { failure: 'busy' };
  let asked;
  try {
    asked = await authorize(day, { ...claimed, ...fields });
  } catch (err) {
    await unclaim(claimed);
    throw new CrewDayError(503, 'UNAVAILABLE', "We couldn't check the card just now, so nothing changed. Please try again in a few minutes.");
  }
  if (asked.failure) {
    await unclaim(claimed);
    return { failure: asked.failure };
  }
  const held = await keepHold(day, claimed, asked, booking.invoice_id, fields);
  return held?.invoice_id === asked.invoice.id ? { booking: held } : { failure: 'busy' };
}

/** Whether a visit's holds can be given up in one write. One whose extra work was charged already can't: that money goes back first (letGo), and nobody is told meanwhile that its hold stays (goesAlong). */
const givesUp = (booking) => booking.hold_state === 'placed' && !rules.extraHolds(booking).some((hold) => hold.paid);
/**
 * `fields` of a write that ends a visit's holds while the visit goes on (moved, offered other dates, missed), with the holds given up in that very write. Nobody can come in between with a yes to a
 * hold that is about to go, and a server that stops right after it leaves no visit that still names one. The write asks for the row as it was read (asRead). After it: finishRelease.
 */
function withoutHold(booking, fields) {
  if (!givesUp(booking)) return fields;
  const holds = rules.extraHolds(booking);
  const without = (extra) => ({ ...extra, holds: (extra?.holds || []).filter((hold) => !holds.some((one) => one.invoice_id === hold.invoice_id)) });
  return { ...fields, ...givenUp({ ...booking, ...fields }, booking, { also: holds.map((hold) => hold.invoice_id), without }) };
}
/** After such a write its bank is asked: `booking` as it was read, `written` as it is since. Never throws: the clock goes on with it (askDate.js, finishMoves). */
async function finishRelease(booking, written) {
  if (givesUp(booking)) await finishLost(written).catch((err) => logger.warn('crewDay.hold_left_for_sweep', { bookingId: written.id, error: err.message }));
  else await letGo(written);
}

/**
 * Lets the holds go in full of a visit that is over (cancelled, waived), and whatever is left of one that goes on (finishRelease). An extra it approved stays part of what it agreed
 * to, and of the next hold. Never throws: the sweep tries again.
 */
async function letGo(booking) {
  try {
    if (await shortDay(booking) && deadlineBusy(booking)) return;
    const settled = ['paid', 'refunded'].includes(booking.status);
    const apart = settled ? [] : rules.extraHolds(booking);
    const held = apart.filter((hold) => !hold.paid).map((hold) => hold.invoice_id);
    const without = (extra) => ({ ...extra, holds: (extra?.holds || []).filter((h) => !apart.some((one) => one.invoice_id === h.invoice_id)) });
    // An extra already charged (the visit's own card was refused after it) is given back in full, once.
    const end = async (invoiceId) => {
      const paid = await closeInvoice(invoiceId);
      if (paid) await require('../paymentRefundService').create({ paymentId: paid.payment_id, amount: null, reason: 'other', actorId: null, actorMode: 'policy', requestId: rail().uuidFrom(`crew-day-extra-back:${paid.id}`), description: 'Crew Day extra work given back' });
    };
    for (const hold of apart.filter((one) => one.paid)) await end(hold.invoice_id); // eslint-disable-line no-await-in-loop -- a few
    const stands = !settled && booking.hold_state === 'placed' && Boolean(booking.invoice_id || booking.proposal?.letting_go?.lost);
    // Paid for its work, and the visit doesn't know yet: that is no hold any more, and the charge finds it.
    const charged = stands && booking.invoice_id && !unworked(booking) && (await rail().readInvoice(booking.invoice_id))?.status === 'paid';
    // The visit first, then the bank: it never says that its card holds once that isn't so. It remembers every hold, its own and those for extra work, until the
    // bank itself has said that nothing stands or was taken: the money may have gone through with the answer lost.
    if (!charged && (stands || held.length) && await dropLost(booking, { also: held, without })) return;
    if (apart.length) await patchExtra(booking.id, without);
    for (const id of held) await end(id); // eslint-disable-line no-await-in-loop -- a few
    if (charged) return;
    if (booking.invoice_id && !settled) {
      await patch(booking.id, FREE, (q) => q.eq('invoice_id', booking.invoice_id));
      await closeInvoice(booking.invoice_id);
    } else if (booking.hold_state) {
      // Only what was read: its home may have given a card since, and that hold is the visit's.
      await patch(booking.id, { hold_state: null, hold_expires_at: null, hold_failure: null, hold_fix_by: null }, (q) => q.is('invoice_id', null).eq('hold_state', booking.hold_state).eq('hold_attempts', booking.hold_attempts || 0));
    }
  } catch (err) {
    logger.warn('crewDay.hold_left_for_sweep', { bookingId: booking.id, error: err.message });
  }
}

/** A visit that names no hold. */
const FREE = { invoice_id: null, hold_state: null, hold_expires_at: null, hold_failure: null, hold_fix_by: null };
/**
 * What is written to a visit, as it is `now`, when the holds that `booking` names are let go: it names none any more, and remembers each until its bank has said that nothing of it stands or
 * was taken. `also`: those for extra work, which `without` takes off the visit.
 */
function givenUp(now, booking, { also = [], without = null } = {}) {
  // What an earlier mark still asks its bank about stays asked, and the holds for extra work go on beside this one: the visit doesn't name them any more.
  const before = now.proposal?.letting_go;
  const extras = new Map(rules.extraHolds(booking).map((hold) => [hold.invoice_id, hold.amount_cents]));
  // What its bank said of each, and whether staff were told, goes along with it.
  const words = new Map(lostHolds.remembered(now.proposal).map((one) => [one.invoice_id, one]));
  const said = (id) => Object.fromEntries(['told_at', 'taken_cents', 'told_cents'].filter((key) => words.get(id)?.[key]).map((key) => [key, words.get(id)[key]]));
  const more = [...(before?.invoice_id && before.invoice_id !== booking.invoice_id ? [{ invoice_id: before.invoice_id, since: before.since, cents: before.cents ?? rules.basePart(now).price_cents, ...said(before.invoice_id) }] : []),
    ...[...(before?.also || []), ...also].map((id) => ({ invoice_id: id, since: nowIso(), cents: extras.get(id) ?? rules.basePart(now).price_cents, ...said(id) }))];
  const list = [...(now.proposal?.late_holds || []), ...more].filter((one, at, those) => one.invoice_id !== booking.invoice_id && those.findIndex((other) => other.invoice_id === one.invoice_id) === at);
  const own = booking.invoice_id ? { invoice_id: booking.invoice_id, ...said(booking.invoice_id) } : list.shift() || { invoice_id: null };
  const { late_holds: _late, ...rest } = now.proposal || {};
  const marks = { letting_go: { ...own, since: nowIso(), lost: true }, ...(list.length ? { late_holds: list } : {}) };
  return { ...FREE, ...(also.length ? { extra: without(now.extra) } : {}), proposal: { ...rest, ...marks } };
}
/**
 * The same for a hold that was lost: our own record says already that it ended, so nothing would find it again. The visit remembers it, whatever becomes of
 * the visit, until its bank has answered (finishLost; the clock asks again). `also`: holds for extra work that go with it, off the visit in the same write
 * (`without`). False when the visit points at another hold by now.
 */
async function dropLost(booking, { also = [], without = null } = {}) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only when this one lost a race */
    const now = await readBooking(booking.id);
    if (now?.invoice_id !== booking.invoice_id) return false;
    // The extra work that the visit has now: some may have been agreed since `booking` was read, and it never stays held without the visit's own hold.
    const since = without ? rules.extraHolds(now).filter((hold) => !hold.paid && !also.includes(hold.invoice_id)).map((hold) => hold.invoice_id) : [];
    const off = (extra) => { const rest = without(extra); return { ...rest, holds: (rest.holds || []).filter((hold) => !since.includes(hold.invoice_id)) }; };
    const kept = await patch(now.id, givenUp(now, { ...now, invoice_id: booking.invoice_id }, { also: [...also, ...since], without: without && off }), asRead(now));
    if (kept) { await finishLost(kept); return true; }
    /* eslint-enable no-await-in-loop */
  }
  throw store.unavailable('hold_lost', new Error('it kept changing'));
}

/** Changes a home's `extra` from what it is now, again when something else changed it in between. `change` answers null to leave it. */
async function patchExtra(bookingId, change) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only when this one lost a race */
    const now = await readBooking(bookingId);
    const extra = now && change(now.extra || {});
    if (!extra) return null;
    const done = await patch(bookingId, { extra }, asRead(now));
    if (done) return done;
    /* eslint-enable no-await-in-loop */
  }
  throw store.unavailable('extra_write', new Error('it kept changing'));
}

/** One extra as money: the home, with only this extra to pay. */
const extraPart = (booking, hold) => ({ ...booking, ...(hold.card || {}), price_cents: hold.amount_cents, tax_cents: hold.tax_cents, line_items: [{ kind: 'extra', id: hold.id, label: hold.label, price_cents: hold.amount_cents }] });

/**
 * The household approved extra work: its card is asked for the added amount alone, on an invoice of its own. The first
 * hold isn't touched. `card`: another card, for this extra only. The new total is written only once the money is held;
 * null when the proposal was taken back or answered meanwhile (nothing stays held then).
 */
async function holdExtra(booking, day, { hold, card, fields, guard }) {
  const claimed = await claimHold(booking);
  if (!claimed) return null;
  const wanted = { ...hold, ...(card ? { card } : {}) };
  let asked;
  try {
    asked = await authorize(day, extraPart(claimed, wanted), { part: true });
  } catch (err) {
    await unclaim(claimed);
    throw new CrewDayError(503, 'UNAVAILABLE', "We couldn't check your card just now, so nothing changed. Please try again.");
  }
  if (asked.failure) {
    await unclaim(claimed);
    throw new CrewDayError(402, 'EXTRA_CARD_FAILED',
      `${cards.label(card || booking)} didn't cover the extra ${rules.formatMoney(hold.amount_cents)}. Nothing was added, and your ${rules.formatMoney(booking.price_cents)} agreement stands. Try another card, or keep the original work.`);
  }
  const holds = [...rules.extraHolds(claimed), { ...wanted, invoice_id: asked.invoice.id, expires_at: asked.payment.authorization_expires_at }];
  // Beside the very hold it was agreed beside: the visit let go of that one meanwhile, or is letting go, and this one is nobody's and is closed.
  const asAgreed = (q) => (claimed.invoice_id ? q.eq('invoice_id', claimed.invoice_id) : q.is('invoice_id', null)).is('proposal->letting_go', null);
  const held = await patch(booking.id, { ...fields, extra: { ...fields.extra, holds }, hold_claimed_at: null }, (q) => asAgreed(own(claimed)(guard(q.in('status', rules.ON_ROUTE).eq('price_cents', booking.price_cents)))));
  if (held) {
    await store.addEvent({ day, booking: held, actorRole: 'system', kind: 'extra_held', data: { id: hold.id, amount_cents: hold.amount_cents }, visibleTo: 'both' });
    return held;
  }
  await cameTooLate(claimed, asked.invoice);
  return null;
}

/**
 * The household saved another card, or approved one with its bank. Tries what the card is needed for now: the hold, or the
 * charge that failed. Answers { booking, approve }: `approve` opens the bank's own approval when it asks for one.
 */
async function useCard(given, day, card, { checked = false, agreed = true } = {}) {
  let booking = given;
  if (claimLive(booking.hold_claimed_at) || claimLive(booking.charge_claimed_at)) throw busyNow();
  // Lost, and nobody has seen it yet: found now, so that this card can take its place at once.
  if (rules.ON_ROUTE.includes(booking.status) && (await heldByNothing([booking])).length) booking = await correctHold(booking, { asRead: true });
  if (!booking) throw busyNow();
  // An earlier hold was lost, and its bank hasn't said that nothing stands or was taken: it is asked once more, and before that no other card is.
  if (booking.proposal?.letting_go?.lost || booking.proposal?.late_holds) {
    const free = await letGoForSure(booking);
    if (!free?.gone) throw asksBank(free?.booking || booking);
    ({ booking } = free);
  }
  if (rules.ON_ROUTE.includes(booking.status) && booking.hold_state === 'placed') return swapCard(booking, day, card, checked, agreed);
  // Finished work: this card, given now, is the yes to be charged what is due. It stays on record until the bank has answered.
  const yes = booking.status === 'payment_failed' ? { proposal: again.withPay(booking, { approved: { total_cents: rules.dueCents(booking), payment_method_id: card.payment_method_id, at: nowIso() } }) } : {};
  // Only on the visit as it was when its home said yes: another card may have taken its place since (./paymentYes.js, take).
  // A card that can't be held yet is no refused one any more: it is saved, under the yes it was given with.
  const waits = rules.ON_ROUTE.includes(booking.status) && booking.hold_state === 'failed' && !await holdsNow(booking, day) ? { hold_state: null, hold_failure: null, hold_fix_by: null } : {};
  const current = await patch(booking.id, { ...card, ...yes, ...waits }, (q) => asRead({ ...booking, hold_attempts: given.hold_attempts })(unclaimed('charge_claimed_at')(unclaimed('hold_claimed_at')(q.eq('status', booking.status).eq('price_cents', booking.price_cents)))));
  if (!current) {
    const now = await readBooking(booking.id);
    // Nobody is asking its card: something else was written on the visit, a word on another date for instance.
    throw claimLive(now?.hold_claimed_at) || claimLive(now?.charge_claimed_at) ? busyNow() : new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
  }
  const needsCharge = current.status === 'payment_failed';
  const needsHold = rules.ON_ROUTE.includes(current.status) && current.hold_state === 'failed';
  if (!needsCharge && !needsHold) return { booking: current, approve: null };
  if (needsCharge) return afterCharge(await charge(current, { reason: 'new_card', quiet: true }), day);
  return holdNow(current, day, { agreed });
}
/** Whether a card given this moment is held at once. Else it is saved, and the clock holds it when its time comes (runHolds): too early, too few homes, or nobody there for that date yet. */
async function holdsNow(booking, day) {
  if (booking.started_at || booking.status === 'on_the_way') return true;
  return !require('./pilot').unsure(day, booking.service_date) && rules.hoursUntil(booking.service_date, booking.window_start, day.timezone) <= rules.holdHours(day) && enoughHomes(day);
}
/** Asks the visit's card now: { booking, approve }, or a refusal in the home's words. `gone`: an earlier hold was let go for it. */
async function holdNow(booking, day, { gone = false, agreed = true } = {}) {
  const current = await placeHold(booking, day, { quiet: true, aloud: true, yes: agreed });
  if (current.hold_state !== 'failed') return { booking: current, approve: null };
  if (claimLive(current.hold_claimed_at) || claimLive(current.charge_claimed_at)) throw busyNow();
  // Its bank is being asked about an earlier hold: this card wasn't, so nobody reads that it was refused.
  if (current.proposal?.letting_go || current.proposal?.late_holds) throw asksBank(current);
  if (current.hold_failure !== 'authentication_required') {
    throw new CrewDayError(402, 'CARD_DECLINED', `${cards.label(current)} was declined. Nothing was charged. ${gone ? 'The earlier hold is gone too, so this visit needs a card that works. ' : ''}Try another card.`);
  }
  return approval(current, day);
}

/**
 * Another card while a hold stands: { booking, approve }. Never two holds: the new card is checked without one, the first hold goes, and only once the bank has said so the new card is asked. While the bank
 * is silent the first card stays the visit's and the new one waits; the clock asks the bank again (./askDate.js, finishMoves), and once it has answered the home confirms the new card: it is never
 * asked by itself. A new card that is refused is repaired as after any refused hold: the visit keeps its place meanwhile.
 */
async function swapCard(booking, day, card, checked, agreed) {
  if (card.payment_method_id === booking.payment_method_id && !booking.proposal?.letting_go) return { booking, approve: null };
  // Without a hold at the door the crew couldn't begin.
  if (booking.status !== 'booked' || booking.started_at) throw holdStays(booking);
  // Its hold is being let go already, for another card or another date: one thing after the other.
  if (booking.proposal?.letting_go || booking.proposal?.late_holds) throw asksBank(booking);
  // A good hold isn't given up for a card that doesn't work. This asks the bank without holding anything.
  if (!checked) await cards.check(booking, card);
  const free = await letGoForSure(booking, { card });
  if (!free) throw busyNow();
  // One far ahead waits for its own time.
  if (!free.gone || !await holdsNow(free.booking, day)) return { booking: free.booking, approve: null };
  return holdNow(free.booking, day, { gone: true, agreed });
}

/**
 * The bank wants the household itself to approve this one: a payment sheet for the same total. Answers { booking, approve }.
 * The home points at the new payment only while nothing else is asking or charging its card; otherwise this one is let go,
 * so two payments never stand for one visit.
 */
async function approval(current, day) {
  if (claimLive(current.charge_claimed_at)) throw busyNow();
  if (current.invoice_id) {
    // The bank may have said yes to the last one, with nobody told: then there is nothing to ask.
    const now = await checkCard(current.id);
    if (now.hold_state === 'placed' || now.status === 'paid') return { booking: now, approve: null };
  }
  const claimed = await claimToLetGo(current.id);
  if (!claimed) throw busyNow();
  // As it is now: paid or cancelled meanwhile, there is nothing to approve.
  if (claimed.status !== current.status || ![...rules.ON_ROUTE, 'payment_failed'].includes(claimed.status)) {
    await unclaimQuietly(claimed);
    throw busyNow();
  }
  const { sheet, invoice } = await authorize(day, { ...current, hold_claimed_at: claimed.hold_claimed_at }, { onSession: true }).catch(async (err) => { await unclaimQuietly(claimed); throw err; });
  const waiting = await patch(current.id, { invoice_id: invoice.id, hold_claimed_at: null }, (q) => {
    const same = own(claimed)(unclaimed('charge_claimed_at')(q).eq('status', current.status).eq('price_cents', current.price_cents));
    return current.invoice_id ? same.eq('invoice_id', current.invoice_id) : same.is('invoice_id', null);
  });
  if (!waiting) {
    await closeInvoice(invoice.id);
    await unclaimQuietly(claimed);
    throw busyNow();
  }
  const paid = current.invoice_id && current.invoice_id !== invoice.id ? await closeInvoice(current.invoice_id) : null;
  if (paid) return { booking: (await onInvoicePaid(paid)) || await readBooking(current.id), approve: null };
  return { booking: waiting, approve: { client_secret: sheet.client_secret, payment_intent_id: sheet.payment_intent_id, customer_id: sheet.customer_id,
    ephemeral_key: sheet.ephemeral_key, publishable_key: sheet.publishable_key, payment_method_id: current.payment_method_id } };
}

/** After the household approved a payment with its bank (its app says so, or the webhook does): what Stripe says now. */
async function checkCard(bookingId, seen = null) {
  const booking = await readBooking(bookingId);
  // It isn't the visit any more that was compared a moment ago (./paymentYes.js, mustBeSame).
  if (seen && !await stillMeant(seen, booking)) throw require('./paymentYes').goneOn(booking);
  if (!booking?.invoice_id) return booking;
  const invoice = await rail().readInvoice(booking.invoice_id);
  if (!invoice?.payment_id || invoice.status === 'void') return booking;
  if (invoice.status === 'paid') return (await onInvoicePaid(invoice)) || booking;
  await stripeService().syncPaymentAuthorizationStatus(invoice.payment_id);
  const payment = await rail().readPayment(invoice.payment_id);
  if (payment.payment_status !== 'authorized') return booking;
  const day = await store.getDay(booking.crew_day_id);
  if (rules.ON_ROUTE.includes(booking.status) && booking.hold_state !== 'placed') {
    // Written down under a claim like every other hold, and only while the visit still points at this very payment.
    const claimed = await claimToLetGo(booking.id);
    if (!claimed) return readBooking(booking.id);
    const still = await stillMeant(booking, claimed).catch(async (err) => { await unclaimQuietly(claimed); throw err; }) && claimed.invoice_id === invoice.id && rules.ON_ROUTE.includes(claimed.status) && claimed.hold_state !== 'placed'
      && (await rail().readPayment(payment.id).catch(async (err) => { await unclaimQuietly(claimed); throw err; }))?.payment_status === 'authorized';
    return still ? keepHold(day, claimed, { invoice, payment }, null) : await unclaimQuietly(claimed) || readBooking(booking.id);
  }
  if (booking.status === 'payment_failed') return charge(booking, { reason: 'approved' });
  return booking;
}

// ── The charge ─────────────────────────────────────────────────

/** Asked by the rail before it takes a home's held payment: only for finished work, reviewed or due, with no open problem. */
async function mayCapture(invoice) {
  const booking = await readBooking(invoice.crew_day_booking_id);
  if (!booking || !['done', 'payment_failed'].includes(booking.status)) return false;
  if (booking.problem_status === 'open') return false;
  const extra = rules.extraHolds(booking).find((h) => h.invoice_id === invoice.id);
  if (!extra) {
    // The visit's own hold, after every extra's: the home is paid with it. Never an earlier total: the charge lets such a
    // hold go and asks for the one agreed.
    if (booking.invoice_id !== invoice.id || invoice.total_cents !== rules.basePart(booking).price_cents || rules.extraHolds(booking).some((h) => !h.paid)) return false;
  } else if (invoice.total_cents !== extra.amount_cents) return false;
  return reviewed(booking);
}

/** The household said yes, or had its 24 hours. */
const reviewed = (booking) => Boolean(booking.household_confirmed_at) || Date.parse(booking.charge_due_at) <= Date.now();

/** Never beside a card check of the same visit: while the bank's approval is being opened, or something is let go, a charge waits for its next turn. Nor before the bank has answered about a hold that was lost. */
// The columns by which a visit is known as the one that was meant: its card, sum and bill, and that no card, hold or charge has begun since.
const MEANT = ['payment_method_id', 'invoice_id', 'price_cents', 'hold_attempts', 'charge_attempts'];
/** A write only on the visit that `row` is. No clock is in it, and whatever else was written to the visit in between, a note say, does no harm. */
const asMeant = (row) => (q) => MEANT.reduce((all, key) => (row[key] === null || row[key] === undefined ? all.is(key, null) : all.eq(key, row[key])), q);
const isMeant = (row, now) => MEANT.every((key) => (row[key] ?? null) === (now?.[key] ?? null));
/** The same for what a home has approved with its bank: a word on another date raises the number too, and overtakes nothing. Only a yes that has had its turn since does (./paymentYes.js, turnsAfter). */
const stillMeant = async (row, now) => isMeant(row, now) || (isMeant({ ...row, hold_attempts: now?.hold_attempts }, now) && !(await require('./paymentYes').turnsAfter(now.id, row.hold_attempts || 0)).length);
async function claimCharge(booking) {
  return patch(booking.id, { charge_claimed_at: nowIso(), charge_attempts: (booking.charge_attempts || 0) + 1 },
    (q) => asMeant(booking)(unclaimed('hold_claimed_at')(unclaimed('charge_claimed_at')(q.in('status', ['done', 'payment_failed']).is('proposal->letting_go->lost', null)))));
}

// Their own tap, on a card given or approved this moment.
// A bank's yes (`approved`) is for the one payment it was asked about, and no permission to ask for another.
const JUST_GIVEN = ['new_card'];
/** What the household agreed to when it reserved is exactly what is due. */
async function reservedFor(booking) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('booking_id', booking.id).eq('kind', 'quote_accepted').order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw store.unavailable('reserved_for', error);
  return data?.data?.total_cents === booking.price_cents;
}
/** Still being taken when we last looked: finished as that before anything else is asked. */
const beingTaken = async (invoice) => Boolean(invoice?.payment_id) && (await rail().readPayment(invoice.payment_id))?.payment_status === 'capture_pending';

/**
 * Charges a finished home now: its hold, or its saved card when that was never held and the sum is the one it reserved for. A card that was held once is asked anew
 * only with its household's yes (./again.js); without it the visit waits. Answers the booking as it is after.
 */
async function charge(row, { reason = 'due', quiet = false } = {}) {
  const booking = await claimCharge(row);
  if (!booking) return readBooking(row.id);
  const day = await store.getDay(booking.crew_day_id);
  const freed = () => patch(booking.id, { charge_claimed_at: null });
  // The clock read it a while ago: a problem or a later time since then goes first.
  if (booking.problem_status === 'open' || (reason === 'due' && !reviewed(booking))) return freed();
  const mayAsk = JUST_GIVEN.includes(reason) || again.approved(booking) || (booking.status === 'done' && again.asReserved(booking) && await reservedFor(booking));
  const held = again.heldCents(booking);
  try {
    for (const hold of rules.extraHolds(booking).filter((h) => !h.paid)) {
      const refused = await chargeExtra(day, booking, hold, mayAsk); // eslint-disable-line no-await-in-loop -- one card at a time
      if (refused) {
        // What is left to pay becomes one charge, for the next card: this extra joins the visit's own part again.
        await closeInvoice(booking.invoice_id);
        await mustBeGone(booking, booking.invoice_id);
        await patchExtra(booking.id, (extra) => ({ ...extra, holds: extra.holds.filter((h) => h.id !== hold.id) }));
        if (refused === again.WHY.ended) return await waitForYes(day, booking, held);
        return await chargeFailed(day, booking, refused, { reason, quiet });
      }
    }
    const ranOut = booking.hold_expires_at && Date.parse(booking.hold_expires_at) <= Date.now();
    const invoice = booking.invoice_id ? await rail().readInvoice(booking.invoice_id) : null;
    // Paid already (the server stopped before the home said so) is found here first, whatever the hold's date says. A hold
    // for another total than the one agreed is never taken.
    const right = invoice?.total_cents === rules.basePart(booking).price_cents;
    const takeable = invoice && (invoice.status === 'paid' || (right && (!ranOut || await beingTaken(invoice))));
    let result = takeable ? await rail().finalize(invoice.id, { source: 'crew_day' }) : { outcome: 'none' };
    if (result.outcome === 'not_paid' && ['authorized', 'capture_pending'].includes(result.paymentStatus)) return await stuck(day, booking, `payment ${result.paymentStatus}`);
    if (result.outcome !== 'paid') {
      // No hold to take (it ran out, or was never placed): the old payment is closed, and only then the card is asked, or its household.
      const paid = await closeInvoice(booking.invoice_id);
      if (paid) return (await onInvoicePaid(paid)) || readBooking(booking.id);
      await mustBeGone(booking, booking.invoice_id);
      if (!mayAsk) return await waitForYes(day, booking, held);
      const asked = await authorize(day, booking);
      if (asked.failure) return await chargeFailed(day, booking, asked.failure, { reason, quiet });
      if (!await patch(booking.id, { invoice_id: asked.invoice.id, hold_state: 'placed', hold_expires_at: asked.payment.authorization_expires_at },
        // Still this very work at this price: waived, or let go for another reason meanwhile, nothing new is taken.
        (q) => q.eq('charge_claimed_at', booking.charge_claimed_at).in('status', ['done', 'payment_failed']).eq('price_cents', booking.price_cents).is('proposal->letting_go->lost', null))) {
        return await cameTooLate(booking, asked.invoice);
      }
      result = await rail().finalize(asked.invoice.id, { source: 'crew_day' });
    }
    if (result.outcome === 'paid') return (await onInvoicePaid(result.invoice)) || readBooking(booking.id);
    return await stuck(day, booking, `payment ${result.outcome}`);
  } catch (err) {
    logger.error('crewDay.charge_not_finished', { bookingId: booking.id, reason, error: err.message });
    return stuck(day, booking, err.message);
  }
}

/**
 * After the work, before a card is asked anew or its household for a yes: the bank itself says that the earlier hold is gone and wasn't taken, whatever our
 * own record says. Throws otherwise; then the charge is tried again later, and staff hear of it (stuck). Never paid twice.
 */
async function mustBeGone(booking, invoiceId) {
  if (!invoiceId) return;
  const gone = await endedAtBank(invoiceId, booking).catch(async (err) => {
    // Money was taken already: that can't wait for the third try.
    if (err.taken_cents) await tellStaff(booking, invoiceId, err.taken_cents);
    throw err;
  });
  if (!gone) throw new Error('the bank has not said that the earlier hold is gone');
}
/** Takes one extra's own hold, or asks its card again when that is gone. Answers why the card refused, or null once paid. */
async function chargeExtra(day, booking, hold, mayAsk) {
  const invoice = await rail().readInvoice(hold.invoice_id);
  const live = invoice && (invoice.status === 'paid' || Date.parse(hold.expires_at) > Date.now() || await beingTaken(invoice));
  let result = live ? await rail().finalize(invoice.id, { source: 'crew_day' }) : { outcome: 'none' };
  if (result.outcome === 'not_paid' && ['authorized', 'capture_pending'].includes(result.paymentStatus)) throw new Error(`extra ${result.paymentStatus}`);
  if (result.outcome !== 'paid') {
    const paid = await closeInvoice(hold.invoice_id);
    if (!paid) await mustBeGone(booking, hold.invoice_id);
    if (paid) result = { outcome: 'paid', invoice: paid };
    else if (!mayAsk) return again.WHY.ended;
    else {
      // A card given since the charge failed pays for all of it; until then the extra's own card is the one agreed to.
      const asked = await authorize(day, extraPart(booking, booking.status === 'payment_failed' ? { ...hold, card: null } : hold), { part: true });
      if (asked.failure) return asked.failure;
      await patchExtra(booking.id, (extra) => ({ ...extra, holds: extra.holds.map((h) => (h.id === hold.id ? { ...h, invoice_id: asked.invoice.id, expires_at: asked.payment.authorization_expires_at } : h)) }));
      result = await rail().finalize(asked.invoice.id, { source: 'crew_day' });
    }
  }
  if (result.outcome !== 'paid') throw new Error(`extra ${result.outcome}`);
  await extraPaid(booking.id, result.invoice.id);
  return null;
}

async function extraPaid(bookingId, invoiceId) {
  const booking = await patchExtra(bookingId, (extra) => ({ ...extra, holds: (extra.holds || []).map((h) => (h.invoice_id === invoiceId ? { ...h, paid: true } : h)) }));
  if (booking) await waitWritten(booking, await store.getDay(booking.crew_day_id));
  return booking;
}
/** When it goes out is written with the payment. Missed here, the clock does it, and nothing goes out before (./payouts.js). */
const waitWritten = (booking, day) => require('./payouts').writeWait(booking, day).catch((err) => logger.warn('crewDay.payout_wait_later', { bookingId: booking.id, error: err.message }));

// A charge that fails for something other than the card: this many tries ten minutes apart, then a person hears of it.
const QUIET_TRIES = 3;

/** Not the card's fault: tried again later, and Pantopus is told once it keeps failing. */
async function stuck(day, booking, why) {
  if (booking.charge_attempts === QUIET_TRIES) await notices.chargeStuck(day, booking, why).catch(() => {});
  return patch(booking.id, { charge_claimed_at: null });
}

/** The home as it stands after any payment of its own that already went through. */
async function settled(booking) {
  if (!booking?.invoice_id || !['done', 'payment_failed'].includes(booking.status)) return booking;
  const invoice = await rail().readInvoice(booking.invoice_id);
  return invoice?.status === 'paid' ? (await onInvoicePaid(invoice)) || readBooking(booking.id) : booking;
}

/** Nothing is asked of the card. The visit waits until its household approves what is due; the crew hears only that it waits. */
async function waitForYes(day, booking, held) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only when something else changed the visit in between */
    const now = await readBooking(booking.id);
    if (!['done', 'payment_failed'].includes(now?.status)) return now;
    const pay = again.payOf(now);
    // Extra work charged from its own hold since then was taken, not let go.
    const was = pay?.held_cents ?? held;
    const gone = was === null ? null : was - (again.apart(now) - again.apart(booking));
    const waiting = await patch(now.id, { status: 'payment_failed', charge_failure: pay?.why || (again.neverHeld(booking) ? again.WHY.changed : again.WHY.ended), charge_claimed_at: null, invoice_id: null, hold_state: null, hold_expires_at: null,
      proposal: again.withPay(now, { held_cents: gone, asked_at: nowIso(), approved: null, reminded_at: null, support_at: null }) }, asRead(now));
    if (waiting) {
      await store.addEvent({ day, booking: waiting, actorRole: 'system', kind: 'payment_waits', data: { why: waiting.charge_failure, due_cents: rules.dueCents(waiting) }, visibleTo: 'operator' });
      await notices.paymentWaits(day, waiting, await holdsGone(waiting.id).catch(() => false)).catch(() => {});
      return waiting;
    }
    /* eslint-enable no-await-in-loop */
  }
  return readBooking(booking.id);
}

/** The payment company says that nothing is held for this visit any more. */
async function holdsGone(bookingId) {
  const { count, error } = await supabaseAdmin.from('Payment').select('id', { count: 'exact', head: true }).eq('metadata->>crew_day_booking_id', String(bookingId)).in('payment_status', ['authorized', 'authorize_pending', 'capture_pending']);
  if (error) throw store.unavailable('holds_gone', error);
  return count === 0;
}

/** Charges a price that went down after the card was held. The transition that lowered it wrote why and whose yes there is (again.mark). */
async function chargeLower(booking) {
  if (!again.takesLess()) await letGo(booking);
  return charge(await readBooking(booking.id), { reason: 'lowered' });
}

/** The household approves what is due, on the card it sees. Answers as useCard does. */
async function payAgain(booking, day, said) {
  if (booking.status === 'paid') return { booking, approve: null };
  if (!again.waits(booking) && !again.bankAsks(booking)) throw new CrewDayError(409, 'NOTHING_TO_PAY', 'Nothing waits to be paid here. Refresh to see where it stands.');
  if (booking.problem_status === 'open') throw new CrewDayError(409, 'PROBLEM_OPEN', 'Your report is still open, and nothing is charged until it is sorted.');
  if (claimLive(booking.charge_claimed_at) || again.checking(booking)) throw busyNow();
  const yes = again.yesFrom(booking, said);
  if (!yes) throw new CrewDayError(422, 'VALIDATION', 'Check the amount and the card, then approve them.', { field: 'charge_ok' });
  if (again.bankAsks(booking)) {
    // Approved with the bank meanwhile, with the answer lost: found first. Otherwise the bank's own page opens again.
    const now = await checkCard(booking.id);
    return again.bankAsks(now) ? approval(now, day) : { booking: now, approve: null };
  }
  const current = await patch(booking.id, { proposal: again.withPay(booking, { approved: yes }) }, (q) => asRead(booking)(unclaimed('charge_claimed_at')(q.eq('status', 'payment_failed'))));
  if (!current) throw busyNow();
  return afterCharge(await charge(current, { reason: 'yes', quiet: true }), day);
}

/** What a tap that pays comes to: paid; the bank's own approval; or why not. */
async function afterCharge(current, day) {
  if (current.status !== 'payment_failed') return { booking: current, approve: null };
  if (claimLive(current.hold_claimed_at) || claimLive(current.charge_claimed_at)) throw busyNow();
  // A yes that wasn't used up: the bank hasn't answered, and nobody says "declined" or "nothing was charged".
  if (again.approved(current)) throw new CrewDayError(503, 'UNAVAILABLE', again.household(current, 'your crew', false).body);
  if (!again.bankAsks(current)) throw new CrewDayError(402, 'CARD_DECLINED', `${cards.label(current)} was declined. ${again.nothing(current)} Try another card.`);
  return approval(current, day);
}

async function chargeFailed(day, booking, failure, { reason, quiet }) {
  let failed = await patch(booking.id, { status: 'payment_failed', charge_failure: failure, charge_claimed_at: null, invoice_id: null,
    hold_state: null, hold_expires_at: null }, (q) => q.in('status', ['done', 'payment_failed']));
  // The bank has answered, so the yes is used up.
  for (let attempt = 0; failed && again.payOf(failed)?.approved && attempt < 5; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop -- the next try only when something else changed the visit in between
    failed = await patch(failed.id, { proposal: again.withPay(failed, { approved: null }) }, asRead(failed)) || await readBooking(failed.id);
  }
  // Somebody who is paying on the page reads it there; the clock's own try is told.
  if (failed && (booking.status !== 'payment_failed' || reason === 'due')) {
    await store.addEvent({ day, booking: failed, actorRole: 'system', kind: 'charge_failed', data: { reason }, visibleTo: 'household' });
    if (!quiet) await notices.chargeFailed(day, failed, await holdsGone(failed.id).catch(() => false)).catch(() => {});
  }
  return failed || readBooking(booking.id);
}

/**
 * The rail marked a home's invoice paid (whoever got there first): the home is paid, once, by this invoice. Another one it
 * pointed at meanwhile is let go. A problem reported while the money was moving holds the crew's payout.
 */
async function onInvoicePaid(invoice) {
  const before = await readBooking(invoice.crew_day_booking_id);
  if (before && rules.extraHolds(before).some((h) => h.invoice_id === invoice.id)) return extraPaid(before.id, invoice.id);
  const paid = await patch(invoice.crew_day_booking_id, { status: 'paid', paid_at: invoice.paid_at || nowIso(), charge_claimed_at: null, invoice_id: invoice.id,
    charge_failure: null, hold_state: null }, (q) => q.in('status', ['done', 'payment_failed']));
  if (!paid) return null;
  if (before?.invoice_id && before.invoice_id !== invoice.id) {
    await closeInvoice(before.invoice_id).catch((err) => logger.warn('crewDay.hold_left_for_sweep', { bookingId: paid.id, error: err.message }));
  }
  if (paid.problem_status === 'open') await pausePayout(paid);
  const day = await store.getDay(paid.crew_day_id);
  await waitWritten(paid, day);
  await store.addEvent({ day, booking: paid, actorRole: 'system', kind: 'charged', data: { amount_cents: paid.price_cents }, visibleTo: 'both' });
  await notices.charged(day, paid).catch(() => {});
  return paid;
}

/** A refund of a home's payment went through, whoever made it: the home shows it. */
async function onRefundRecorded(payment) {
  const bookingId = payment?.metadata?.crew_day_booking_id;
  if (!bookingId) return;
  const booking = await readBooking(bookingId);
  if (!booking || !['paid', 'refunded'].includes(booking.status)) return;
  // Everything given back for this home: this payment as it is now, and any other it paid with.
  const payments = [payment, ...((await paymentsOf([booking])).get(String(booking.id)) || []).filter((p) => p.id !== payment.id)];
  const back = payments.reduce((total, p) => total + (p.refunded_amount || 0), 0);
  if (back === booking.refunded_cents) return;
  const full = back >= payments.reduce((total, p) => total + p.amount_total, 0);
  const updated = await patch(booking.id, { refunded_cents: back, status: full ? 'refunded' : 'paid' }, (q) => q.eq('refunded_cents', booking.refunded_cents));
  if (!updated) return;
  const day = await store.getDay(booking.crew_day_id);
  await store.addEvent({ day, booking: updated, actorRole: 'system', kind: 'refunded', data: { amount_cents: back - booking.refunded_cents, total_cents: back }, visibleTo: 'both' });
}

/** "Looks good": the household confirms and is charged now. */
async function confirm(booking, day, who, { charge_ok: said = null } = {}) {
  if (booking.status === 'paid') return booking;
  if (booking.status !== 'done') throw new CrewDayError(409, 'NOT_DONE', "The crew hasn't reported your work done yet.");
  // With a hold that ended, this tap pays only when its screen named the sum and the card.
  const pay = again.mark(booking, booking.price_cents, { by: 'household', said });
  const marked = pay ? { proposal: again.withPay(booking, pay) } : {};
  if (rules.lateReport(booking)) {
    const fine = await require('./cases').acceptLate(booking, pay);
    await store.addEvent({ day, booking: fine, actorUserId: who.userId, actorRole: 'household', kind: 'household_confirmed', visibleTo: 'both' });
    return charge(fine, { reason: 'confirmed' });
  }
  if (booking.problem_status === 'open') {
    throw new CrewDayError(409, 'PROBLEM_OPEN', 'Pantopus support has your report, and the charge waits until it is sorted.');
  }
  let confirmed = booking;
  if (!booking.household_confirmed_at) {
    confirmed = await patch(booking.id, { household_confirmed_at: nowIso(), ...marked }, (q) => { const same = q.eq('status', 'done').is('household_confirmed_at', null); return pay ? asRead(booking)(same) : same; });
    if (!confirmed) {
      // Somebody of this home was quicker, or the visit has changed since it was looked at: then this tap says nothing about how it is now.
      confirmed = await readBooking(booking.id);
      if (confirmed.status === 'paid') return confirmed;
      if (!confirmed.household_confirmed_at) throw new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
    }
    await store.addEvent({ day, booking: confirmed, actorUserId: who.userId, actorRole: 'household', kind: 'household_confirmed', visibleTo: 'both' });
  }
  return charge(confirmed, { reason: 'confirmed' });
}

// ── Pausing a payout ───────────────────────────────────────────

/** A problem reported after the charge: the crew's payout waits until it is settled. Answers false when it already left. */
async function pausePayout(booking) {
  const ids = ((await paymentsOf([booking])).get(String(booking.id)) || []).filter((p) => !p.transfer_completed_at).map((p) => p.id);
  if (!ids.length) return false;
  const { data, error } = await supabaseAdmin.from('Payment').update({ payout_after: 'infinity' }).in('id', ids)
    .is('transfer_completed_at', null).neq('payment_status', 'transferred').select('id');
  if (error) throw store.unavailable('payout_pause', error);
  return data.length > 0;
}

/** Asked just before a crew is paid for a home: never while its household's report is open. */
async function payable(bookingId) {
  const booking = await readBooking(bookingId);
  return Boolean(booking) && booking.problem_status !== 'open' && require('./payouts').ready(booking);
}

async function resumePayout(booking) {
  // A disputed payment is never paid out whatever this says; once it is won, the payout goes on.
  const held = ((await paymentsOf([booking])).get(String(booking.id)) || []).filter((p) => p.payout_after === 'infinity');
  const usual = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
  for (const payment of held) {
    /* eslint-disable no-await-in-loop -- one or two */
    const at = await require('./payouts').afterCase(booking, payment, usual);
    // All of this crew's new payments are held: this one goes on with them.
    if (!at) continue; // eslint-disable-line no-continue
    const { error } = await supabaseAdmin.from('Payment').update({ payout_after: at }).eq('id', payment.id).eq('payout_after', 'infinity').is('transfer_completed_at', null);
    if (error) throw store.unavailable('payout_resume', error);
    /* eslint-enable no-await-in-loop */
  }
}

// ── The clock ──────────────────────────────────────────────────

// Below the four minutes a run may keep its lock, with room for what follows it.
const RUN_MS = 150 * 1000;
// Letting go comes after the new holds, in the time that is left.
const STRAYS_MS = 30 * 1000;
// What went wrong here for something other than the card, until it goes well.
const later = { claims: new Set(), holds: new Set(), strays: new Set(), unfinished: new Set(), charges: new Set() };
const by = (...keys) => (a, b) => keys.reduce((order, key) => order || (key(a) > key(b)) - (key(a) < key(b)), 0);

// Only the verified visit writer binds the payer and fee at authorization.
// Both bearers use the same provisional estimate. Only the crew's own cost
// reduces its share. A reported fee belongs to settlement, never this decision.
function markedEstimate(b, payment) {
  const meta = payment.metadata;
  const processing = stripeService().estimateCardFeeCents(b.price_cents);
  return meta?.visit_fee_check === 1 && meta.card_fee_source === 'estimate' && meta.card_fee_reported_at == null &&
    ['business', 'pantopus'].includes(meta.card_fee_by) && payment.amount_processing_fee === processing &&
    meta.card_fee_cents === processing && meta.business_card_fee_cents === (meta.card_fee_by === 'business' ? processing : 0);
}

// Refuse to act on a different seller, household or card, including a
// guest who has since joined. An unreadable link isn't a refused payment.
function samePayer(day, b, invoice) {
  const p = invoice?.payment;
  if (!p || !day.business_user_id || b.crew_day_id !== day.id || invoice.crew_day_booking_id !== b.id ||
      invoice.paid_at !== null || invoice.total_cents !== b.price_cents || invoice.currency?.toLowerCase() !== 'usd' || p.currency?.toLowerCase() !== 'usd' ||
      (!['sent', 'viewed', 'overdue'].includes(invoice.status) && !(invoice.status === 'void' && p.payment_status === 'canceled')) ||
      p.metadata?.type !== 'invoice_payment' ||
      invoice.business_user_id !== day.business_user_id || p.payee_id !== day.business_user_id ||
      !p.stripe_payment_intent_id || invoice.stripe_payment_intent_id !== p.stripe_payment_intent_id ||
      !b.payment_method_id || p.stripe_payment_method_id !== b.payment_method_id || !p.stripe_customer_id) return false;
  if (b.card_customer_id) {
    return p.is_guest === true && p.stripe_customer_id === b.card_customer_id && p.payer_id === null &&
      invoice.recipient_user_id === null && invoice.guest_token_hash && p.metadata?.guest_ref === invoice.guest_token_hash.slice(0, 32) &&
      b.contact_email && invoice.guest_email?.toLowerCase() === b.contact_email.toLowerCase();
  }
  return b.household_user_id && p.is_guest === false && p.payer_id === b.household_user_id &&
    invoice.recipient_user_id === b.household_user_id && invoice.guest_token_hash === null && p.metadata?.guest_ref == null;
}

function linkedHold(b, payment, releasing = false) {
  return Boolean(b.invoice_id && Number.isSafeInteger(b.price_cents) && b.price_cents > 0 &&
    (payment?.payment_status === 'authorized' || (releasing && payment?.payment_status === 'canceled')) &&
    payment.sold_type === 'invoice' && payment.sold_id === b.invoice_id &&
    payment.metadata?.crew_day_booking_id === b.id && payment.metadata.invoice_id === b.invoice_id &&
    payment.amount_total === b.price_cents && !payment.captured_at && payment.refunded_amount === 0 && payment.dispute_id === null && payment.dispute_status === null);
}

function matchesAuthorization(b, quote, payment) {
  return linkedHold(b, payment) && markedEstimate(b, payment) && payment.metadata.card_fee_by === quote.cardFeeBorneBy &&
    quote.wholeCardFeeCents === payment.amount_processing_fee && quote.businessCardFeeCents === payment.metadata.business_card_fee_cents &&
    payment.amount_platform_fee === quote.platformFeeCents && payment.amount_to_payee === quote.amountToPayeeCents &&
    payment.amount_to_payee >= 0 && payment.amount_to_payee === b.price_cents - quote.platformFeeCents - quote.businessCardFeeCents - quote.withheldTaxCents;
}

// A short private day can end more visits than it counts. None of them
// may introduce an extra payment or a bank operation into this release.
function deadlineBusy(b, releasing = false) {
  const has = (object, key) => Object.hasOwn(object || {}, key);
  const holds = b.extra?.holds;
  if (b.started_at || b.done_at || b.paid_at || b.refunded_cents !== 0 || b.hold_claimed_at || b.charge_claimed_at ||
      has(b.extra, 'claim') || has(b.proposal, 'claim') || has(b.proposal, 'late_holds') ||
      (!releasing && has(b.proposal, 'letting_go')) ||
      (has(b.extra, 'holds') && (!Array.isArray(holds) || holds.length))) return true;
  if (b.status === 'booked' && b.hold_state === 'placed') return !b.invoice_id || !b.hold_expires_at;
  return Boolean(b.invoice_id || b.hold_expires_at || (b.hold_state != null &&
    !(b.status === 'booked' && b.hold_state === 'failed')));
}

const validKey = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const decided = (b) => Object.hasOwn(b?.proposal || {}, 'decision_key');

// endHomes reads again after the decision. Check the same visit in the
// write too: a bank claim can change without moving updated_at.
function deadlineRelease(b, q, releasing = false) {
  // Only the locked decision can stamp a placed hold. The trigger verifies
  // the identity and exchanges the stamp for a release in this same write.
  const placed = !releasing && b.hold_state === 'placed';
  if (deadlineBusy(b, releasing) || (placed ? !validKey(b.proposal?.decision_key) : decided(b))) throw busyNow();
  const current = asRead(b)(q.eq('crew_day_id', b.crew_day_id).eq('status', b.status)
    .is('started_at', null).is('extra->claim', null).is('proposal->claim', null)
    .is('proposal->late_holds', null).is('hold_claimed_at', null).is('charge_claimed_at', null));
  // A new release instruction can arrive while the bank answers.
  if (releasing) {
    current.eq('cancelled_by', 'system').eq('cancel_reason', 'minimum_not_met')
      .eq('proposal->letting_go->>invoice_id', b.proposal.letting_go.invoice_id)
      .eq('proposal->letting_go->>since', b.proposal.letting_go.since)
      .eq('proposal->letting_go->lost', 'true').is('proposal->letting_go->also', null);
  } else current.is('proposal->letting_go', null);
  const same = ['invoice_id', 'hold_state', 'hold_expires_at'].reduce((query, key) =>
    b[key] == null ? query.is(key, null) : query.eq(key, b[key]), current);
  return b.extra?.holds == null ? same.is('extra->holds', null) : same.eq('extra->holds', '[]');
}

// A late callback or another operation can overtake the worker after the
// cancellation write. Only the durable mark may finish this release.
async function shortDay(b) {
  if (decided(b)) throw busyNow();
  const keyed = Object.hasOwn(b?.proposal?.letting_go || {}, 'release_key');
  if (b?.status !== 'cancelled' || b.cancelled_by !== 'system' || b.cancel_reason !== 'minimum_not_met') {
    if (keyed) throw busyNow();
    return null;
  }
  const day = await store.getDay(b.crew_day_id);
  if (!day || (keyed && !worthwhile.byProceeds(day))) throw busyNow();
  return worthwhile.byProceeds(day) ? day : null;
}

// Only the database can create or authenticate this binding. It stays on
// the visit. Never infer it from the payment a retry happens to find.
function validRelease(current) {
  const mark = current.proposal?.letting_go;
  return current.status === 'cancelled' && current.cancelled_by === 'system' && current.cancel_reason === 'minimum_not_met' &&
    !decided(current) && !deadlineBusy(current, true) && mark?.lost === true && Boolean(mark.invoice_id) &&
    typeof mark.since === 'string' && Number.isFinite(Date.parse(mark.since)) &&
    validKey(mark.release_key) &&
    Object.keys(mark).every(key => ['lost', 'invoice_id', 'since', 'release_key', 'told_at'].includes(key));
}

function sameRelease(b, current) {
  return validRelease(current) && current.crew_day_id === b.crew_day_id &&
    current.updated_at === b.updated_at && current.hold_attempts === b.hold_attempts &&
    require('node:util').isDeepStrictEqual(current.proposal.letting_go, b.proposal?.letting_go);
}

// Even a successful update must return the actual detached visit before
// recording an event, asking for a cancellation or notifying the home.
function deadlineDetached(before, after, change) {
  return validRelease(after) && before.id === after.id && before.crew_day_id === after.crew_day_id &&
    after.proposal.letting_go.invoice_id === before.invoice_id &&
    after.proposal.letting_go.since === change.proposal.letting_go.since;
}

async function releasePayment(day, b) {
  const current = await readBooking(b.id);
  if (deadlineBusy(b, true) || day.status !== 'cancelled' || day.confirmed_at ||
      day.cancelled_by !== 'system' || day.cancel_reason !== 'minimum_not_met' ||
      !current || !sameRelease(b, current)) return null;
  const mark = current.proposal.letting_go;
  const visit = { ...current, invoice_id: mark.invoice_id };
  const held = (await paymentsOf([visit], { decision: day })).get(String(b.id));
  if (held?.length !== 1 || !linkedHold(visit, held[0], true)) return null;
  const [payment] = held;
  const clear = await Promise.all(['PaymentRefundRequest', 'PaymentRefundReceipt', 'Refund'].map(async (table) => {
    const status = table === 'Refund' ? 'refund_status' : 'status';
    const { data, count, error } = await supabaseAdmin.from(table).select(status, { count: 'exact' }).eq('payment_id', payment.id);
    return !error && data && data.length === count && data.every(r => ['failed', 'canceled'].includes(r[status]));
  }));
  return clear.every(Boolean) ? payment : null;
}

// Only the shared rail can confirm both the cancellation and closure of
// this exact invoice. A lost reply leaves the same instruction for retry.
async function cancelPrivateHold(invoiceId, payment, since) {
  if (invoiceId !== payment.sold_id) return false;
  const result = await stripeService().cancelAuthorization(payment.id, {
    askStripe: true,
    expectedCrewHold: {
      invoiceId, intentId: payment.stripe_payment_intent_id, bookingId: payment.metadata.crew_day_booking_id,
      businessId: payment.payee_id, amountCents: payment.amount_total, since,
    },
  });
  return result?.success === true && result.invoiceVoided === true;
}

// Before asking for holds, project only the exact accepted terms. A projection
// never counts as an authorization. At decision time check the current external
// terms again for every placed card. The locked RPC alone counts actual holds.
async function checkedHomes(day, { placed = false } = {}) {
  // A failed read or a disabled switch is not evidence against a trip.
  // Only an already placed, linked authorization can prove a bad fee while
  // closed. Never ask for a new card or authorize a positive in that mode.
  const enabled = require('./switches').on('least_proceeds');
  if (!rules.byHeldCards(day) || !worthwhile.byProceeds(day) || day.status !== 'open' || day.confirmed_at) return null;
  if (!placed && !enabled) return false;
  const { data, count, error } = await supabaseAdmin.from('CrewDayBooking').select('*', { count: 'exact' })
    .eq('crew_day_id', day.id).in('status', placed ? rules.LIVE : ['booked']).order('id');
  if (error || !data || count !== data.length || (placed && data.some(b => !rules.LEAVABLE.includes(b.status) || deadlineBusy(b)))) return null;
  const rows = data.filter((b) => b.status === 'booked' && (placed ? b.hold_state === 'placed' : !rules.cardRefused(b)));
  const packages = require('./packages');
  const payments = placed ? await paymentsOf(rows, { decision: day }) : null;
  if (placed) {
    if (rows.some(b => {
      const held = payments.get(String(b.id));
      return held?.length !== 1 || !linkedHold(b, held[0]);
    })) return null;
    if (rows.some(b => !markedEstimate(b, payments.get(String(b.id))[0]))) return false;
    if (!enabled) return null;
  }
  const room = require('./tripGroups').roomOf(day);
  if (!room || rows.length > room) return false;
  const keys = new Set(rows.map((b) => b.address_key?.trim()));
  if (!placed && (keys.size !== rows.length || keys.size < (day.min_homes ?? 1))) return false;
  const homes = await Promise.all(rows.map(async (b) => {
    if (!b.address_key?.trim() || !b.payment_method_id || b.service_date !== day.service_date ||
        b.line_items?.length !== 1 || b.line_items[0].kind !== 'option' || b.line_items[0].id !== b.option_id ||
        !worthwhile.fitsHome(day, b.option_id, packages.scopeOf(b)?.answers?.stories)) return null;
    const visit = await packages.recheck(b, day);
    if (!visit) return null;
    const { quote, tax } = visit;
    const card = quote.wholeCardFeeCents;
    const crew = quote.cardFeeBorneBy === 'business';
    if (placed) {
      const held = payments.get(String(b.id));
      if (held?.length !== 1 || !matchesAuthorization(b, quote, held[0])) return null;
    }
    if (card !== stripeService().estimateCardFeeCents(b.price_cents) || !Number.isSafeInteger(card) || card <= 0 ||
        quote.businessCardFeeCents !== (crew ? card : 0) ||
        !['crew', 'pantopus'].includes(tax.tax_collected_by) || tax.total_cents !== b.price_cents ||
        tax.pretax_cents + b.tax_cents !== b.price_cents || !Number.isSafeInteger(b.tax_cents)) return null;
    const home = { ...tax, fee_pct: quote.feePct, card_by: crew ? 'crew' : 'pantopus', card_fee_cents: card };
    const net = worthwhile.leaves(home);
    return net !== null && net === quote.amountToPayeeCents - (tax.tax_collected_by === 'crew' ? b.tax_cents : 0) ? home : null;
  }));
  if (homes.includes(null)) return false;
  // The revision taken by the worker fences the entire set under SQL locks.
  return placed || worthwhile.reached({ worth: day.worth, min_homes: day.min_homes, homes }).enough;
}

/**
 * Whether cards may be asked for this day now. A trip whose minimum is counted in cards asks none before enough homes have
 * reserved: no money is tied up for a trip that can't go yet.
 */
async function enoughHomes(day) {
  if (!rules.holdsCards(day)) return false;
  if (worthwhile.byProceeds(day)) {
    if (day.confirmed_at) return day.confirmed_by === 'minimum';
    return checkedHomes(day).catch(() => false);
  }
  if (day.confirmed_at) return true;
  const { count, error } = await supabaseAdmin.from('CrewDayBooking').select('id', { count: 'exact', head: true }).eq('crew_day_id', day.id).in('status', rules.COMMITTED);
  if (error) throw store.unavailable('homes_for_holds', error);
  return (count || 0) >= day.min_homes;
}

/** Asks the cards of one day that weren't asked yet: when the last home it needed joins, and before it is decided. */
async function holdDay(day, { now = new Date() } = {}) {
  if (!['open', 'in_progress'].includes(day.status) || !await enoughHomes(day)) return;
  const rows = (await store.bookingsByDay([day.id])).get(String(day.id)).filter((b) => rules.ON_ROUTE.includes(b.status) && !b.missed_at && b.hold_state === null
    && rules.hoursUntil(b.service_date, b.window_start, day.timezone, now) <= rules.holdHours(day));
  await Promise.all(rows.map((booking) => placeHold(booking, day).catch((err) => logger.warn('crewDay.hold_next_run', { bookingId: booking.id, error: err.message }))));
}

/**
 * Those of these visits that say their card holds while the payment behind it has ended: [booking]. One read, and no bank is asked. Only before the
 * work; a home at the truck is looked after by ./walkUp.js.
 */
async function heldByNothing(rows) {
  const placed = rows.filter((b) => b.hold_state === 'placed' && !b.started_at && !rules.asking(b) && !b.proposal?.letting_go && !claimLive(b.hold_claimed_at) && !claimLive(b.charge_claimed_at));
  if (!placed.length) return [];
  const gone = await endedInvoices(placed.flatMap((b) => [b.invoice_id, ...heldApart(b).map((hold) => hold.invoice_id)]).filter(Boolean), { paid: true });
  return placed.filter((b) => !b.invoice_id || gone.has(b.invoice_id) || heldApart(b).some((hold) => gone.has(hold.invoice_id)));
}
/** Nothing was done there yet, whatever became of the visit: a paid invoice is then no payment for work, but money that was taken. */
const unworked = (b) => !b.started_at && !b.done_at && !['done', 'payment_failed', 'paid', 'refunded'].includes(b.status);
/** Those of these invoices that hold nothing any more, by our own record: a Set of ids. `paid`: whether a paid one counts, as it has to before the work (unworked). Every caller says. */
async function endedInvoices(ids, { paid }) {
  const { data, error } = await store.inParts(ids, 100, (some) => supabaseAdmin.from('BusinessInvoice').select('id, status, payment:payment_id(payment_status)').in('id', some));
  if (error) throw store.unavailable('held_by_nothing', error);
  return new Set(data.filter((i) => (i.status === 'paid' ? paid : i.status === 'void' || !i.payment || OVER.includes(i.payment.payment_status))).map((i) => i.id));
}
async function correctHold(booking, { asRead = false } = {}) {
  logger.error('crewDay.placed_without_hold', { bookingId: booking.id, invoiceId: booking.invoice_id });
  const apart = heldApart(booking).map((hold) => hold.invoice_id);
  const all = apart.length > 0 && (await endedInvoices(apart, { paid: true })).size > 0;
  // `asRead`: null where somebody else has written the visit since, so that whoever asks never goes on with a row that isn't theirs.
  return asRead ? (await letGoForSure(booking, { lost: true, all }))?.booking || null : endLost(booking, { all });
}

/** Every ten minutes: homes whose visit is near enough (rules.holdHours) have their card held, on days that go ahead or are decided by it. The soonest first. */
async function runHolds({ now = new Date() } = {}) {
  // What was left halfway comes first: until then its home gets no other hold.
  await takeUpClaims().catch((err) => logger.warn('crewDay.claims_left_unread', { error: err.message }));
  const at = DateTime.fromJSDate(now);
  const rows = await clock.everyRow(() => supabaseAdmin.from('CrewDayBooking').select('*').in('status', rules.ON_ROUTE).is('missed_at', null).or('hold_state.is.null,hold_state.eq.placed')
    .gte('service_date', at.toUTC().minus({ days: 1 }).toISODate()).lte('service_date', at.plus({ hours: rules.HOLD_WITHIN_HOURS + 24 }).toISODate()), 'holds_due');
  for (const booking of await heldByNothing(rows)) rows[rows.indexOf(booking)] = await correctHold(booking); // eslint-disable-line no-await-in-loop -- none, as a rule
  const days = await store.daysById(rows.map((b) => b.crew_day_id));
  const asks = new Map(await Promise.all([...days].map(async ([id, day]) => [id, await enoughHomes(day).catch(() => false)])));
  // A home at the truck is asked where it stands, and looked after by ./walkUp.js: never by this run.
  const due = rows.filter((booking) => !rules.asking(booking)).filter((booking) => {
    const day = days.get(String(booking.crew_day_id));
    return day && asks.get(String(day.id)) && ['open', 'in_progress'].includes(day.status) && !covers(booking, day) && booking.service_date >= rules.todayIn(day.timezone, now)
      && rules.hoursUntil(booking.service_date, booking.window_start, day.timezone, now) <= rules.holdHours(day);
  }).sort(by((b) => b.service_date, (b) => b.window_start));
  const result = { looked: 0, placed: 0, failed: 0, left: 0, strays: 0 };
  result.left = await clock.through('holds', due, async (booking) => {
    result.looked += 1;
    const after = await placeHold(booking, days.get(String(booking.crew_day_id)));
    if (after?.hold_state === 'placed') result.placed += 1;
    else if (after?.hold_state === 'failed') result.failed += 1;
  }, { ms: RUN_MS, later: later.holds });
  // After the new ones: a card to hold is never kept waiting by one to let go.
  result.strays = await releaseStrays(now);
  return result;
}

/** Whether a home still points at this hold. */
const ASKED = 'id, status, payment_id, total_cents, created_at, recipient_user_id';
/** Every payment that is written down for a visit, whether its invoice heard of it or not. */
const writtenFor = (booking) => clock.everyRow(() => supabaseAdmin.from('Payment').select('id, metadata, payment_status').eq('metadata->>crew_day_booking_id', booking.id), 'holds_written');
/** Closed here, and every payment of it ended: there is nothing left to ask the bank. */
const isClosed = (invoice, written) => invoice.status === 'void' && [invoice.payment_id, ...written.filter((one) => one.metadata?.invoice_id === invoice.id).map((one) => one.id)].filter(Boolean)
  .every((id) => OVER.includes(written.find((one) => one.id === id)?.payment_status));
/**
 * Whether nothing of one card check stands with the bank any more, as the bank itself says. What still does is let go on the way. `written`: writtenFor().
 * An invoice without a payment proves nothing by itself: the server may have stopped before it was written down, or before the invoice heard of it.
 */
async function nothingStands(invoice, booking, written) {
  // Paid, and no longer the visit's own: only the bank can say that all of it went back and that no second payment of it is under way.
  if (invoice.status === 'paid') return endedAtBank(invoice.id, booking).catch((err) => { logger.warn('crewDay.hold_unknown', { bookingId: booking.id, error: err.message }); return false; });
  const payments = [...new Set([invoice.payment_id, ...written.filter((one) => one.metadata?.invoice_id === invoice.id).map((one) => one.id)].filter(Boolean))];
  // It was closed once the bank had said that nothing stands, or that the card was refused.
  if (!payments.length && invoice.status === 'void') return true;
  try {
    if (invoice.payment_id) await closeInvoice(invoice.id);
    else await releaseUnrecorded(invoice, booking);
    for (const payment of payments) {
      /* eslint-disable no-await-in-loop -- one, as a rule */
      await rail().undoPayment(payment, 'void');
      // A bank that doesn't answer is only written to the log there.
      if (!OVER.includes((await rail().readPayment(payment))?.payment_status)) return false;
      /* eslint-enable no-await-in-loop */
    }
    // Only now: closed and without a payment it counts as settled the next time.
    if (!invoice.payment_id) await closeInvoice(invoice.id);
    return true;
  } catch (err) {
    logger.warn('crewDay.hold_unknown', { bookingId: booking.id, error: err.message });
    return false;
  }
}
/** What the bank has taken of this payment and not given back, in cents; null when it took nothing. */
async function takenAtBank(intentId) {
  const intent = await stripeService().retrievePaymentIntent(intentId);
  if (intent?.status !== 'succeeded') return null;
  const id = intent.latest_charge?.id || intent.latest_charge;
  const one = id ? await require('../../stripe/getStripeClient').getStripeClient().charges.retrieve(id) : null;
  return Math.max(0, (intent.amount_received || intent.amount) - (one?.amount_refunded || 0));
}
/**
 * Whether the bank itself says that nothing stands or was taken of a hold that we lost, whatever our own record says: each payment is looked up there, ended if it
 * still stands, and confirmed. False when it was taken, or when nobody answers.
 */
async function endedAtBank(invoiceId, booking) {
  if (!invoiceId) return true;
  const { data: invoice, error } = await supabaseAdmin.from('BusinessInvoice').select(ASKED).eq('id', invoiceId).maybeSingle();
  if (error) throw store.unavailable('hold_ended', error);
  if (!invoice) throw new Error('its invoice is not there');
  if (invoice.status === 'paid') {
    // Paid, and the visit doesn't know: that is money taken, unless all of it went back.
    const intent = invoice.payment_id ? (await rail().readPayment(invoice.payment_id))?.stripe_payment_intent_id : null;
    const taken = (intent ? await takenAtBank(intent) : null) ?? invoice.total_cents;
    if (taken) throw Object.assign(new Error(`its invoice is paid, ${rules.formatReceipt(taken)}`), { taken_cents: taken });
    // All of that went back. Another payment of it may still be under way: looked for below, like for any other.
  }
  const ids = [...new Set([invoice.payment_id, ...(await writtenFor(booking)).filter((one) => one.metadata?.invoice_id === invoice.id).map((one) => one.id)].filter(Boolean))];
  // Everything the bank has of this invoice that we never wrote down. One that was taken was asked for the invoice's total, like every payment of it.
  await releaseUnrecorded(invoice, booking).catch((err) => { throw /one is succeeded/.test(err.message) ? Object.assign(err, { taken_cents: invoice.total_cents }) : err; });
  for (const id of ids) {
    /* eslint-disable no-await-in-loop -- one, as a rule */
    const payment = await rail().readPayment(id);
    // Given back in full, or refused before the bank had anything to name: nothing of it stands.
    if (payment?.payment_status === 'refunded_full' || (payment && !payment.stripe_payment_intent_id && OVER.includes(payment.payment_status))) continue; // eslint-disable-line no-continue
    // Taken: only once all of it went back is nothing left of it. Somebody at Pantopus decides about that (askAbout).
    if (payment.stripe_payment_intent_id) {
      const taken = await takenAtBank(payment.stripe_payment_intent_id);
      if (taken === 0) continue; // eslint-disable-line no-continue
      if (taken) throw Object.assign(new Error(`the bank has taken ${rules.formatReceipt(taken)}`), { taken_cents: taken });
    }
    // Throws when the bank doesn't say that it is gone.
    await stripeService().cancelAuthorization(id, { askStripe: true });
    /* eslint-enable no-await-in-loop */
  }
  // Paid in the meantime isn't gone; one that was paid and given back stays as it is.
  return !await closeInvoice(invoice.id) || invoice.status === 'paid';
}
/** The same for one invoice by its id: the hold a visit has now. */
async function invoiceSettled(invoiceId, booking) {
  const { data: invoice, error } = await supabaseAdmin.from('BusinessInvoice').select(ASKED).eq('id', invoiceId).maybeSingle();
  if (error || !invoice) throw store.unavailable('hold_known', error || new Error('no such invoice'));
  return invoice.status !== 'paid' && nothingStands(invoice, booking, await writtenFor(booking));
}
/**
 * Whether the bank has said what became of every card this visit asked before, but for the hold it has now. What isn't needed is
 * let go on the way. False while the bank doesn't answer for one of them: until then nobody knows whether a hold exists. Also while somebody else asks a card
 * of this visit. `mine`: the claim of whoever calls. `fenced`: whoever asked can't commit any more (./claims.js), so its check may be let go under its claim.
 */
async function allKnown(booking, { cents = null, since = null, mine = null, fenced = false } = {}) {
  // All of them, page by page and by id: one that was left out would be a hold nobody asked about.
  const invoices = await clock.everyRow(() => supabaseAdmin.from('BusinessInvoice').select(ASKED).eq('crew_day_booking_id', booking.id), 'holds_known');
  const written = await writtenFor(booking);
  // The visit after them, as it is now: a check on this list is finished and the visit names it, or whoever asks it still has its claim. That one is nobody's to let go.
  const now = await readBooking(booking.id);
  if (!now) return false;
  if (!fenced && ((claimLive(now.hold_claimed_at) && now.hold_claimed_at !== mine) || (claimLive(now.charge_claimed_at) && now.charge_claimed_at !== mine))) return false;
  // Of extra work only its own: another card check of this home may be under way. A minute for clocks that differ.
  const about = (one) => cents === null || (one.total_cents === cents && Date.parse(one.created_at) >= Date.parse(since) - 60 * 1000);
  const open = (visit) => invoices.filter((one) => ![...invoicesOf(booking), ...invoicesOf(visit)].includes(one.id) && about(one) && !isClosed(one, written));
  if (!open(now).length) return true;
  // There is something to let go. Under a claim, so that a server that hung while it asked can't write it down any more.
  const claimed = mine || fenced ? now : await claimToLetGo(booking.id);
  if (!claimed) return false;
  try {
    for (const invoice of open(claimed)) if (!await nothingStands(invoice, booking, written)) return false; // eslint-disable-line no-await-in-loop -- a few
    return true;
  } finally {
    if (!mine && !fenced) await unclaimQuietly(claimed);
  }
}
const OVER = ['canceled', 'authorization_failed', 'refunded_full'];
const stands = (payment, booking) => Boolean(booking) && invoicesOf(booking).includes(payment.metadata.invoice_id) && !rules.ENDED.includes(booking.status);

// Held, as far as our own payment knows, or open to a home's approval: its bank may have that already, and nobody told us.
const MAY_STAND = ['authorized', 'authorize_pending'];
/**
 * What of all visits' cards isn't settled: { standing, captured }. Every payment is in one place, whatever its state is called (docs/product/crew-day/what-counts.md):
 *  - its bank has said that nothing of it is left (OVER): nowhere;
 *  - it was captured, with the time on record: `captured`, by bill, what of it wasn't given back. ./paidRoutes.js counts them as charges, each by itself;
 *  - anything else may stand, or is being taken this moment: `standing`, by visit id: [{ id, invoice_id, cents }], also two on one bill. A bill is here itself only while no
 *    payment of it is known: its card check has no answer yet.
 * It asks no mark of any visit: whatever let go of something and couldn't write it down, or whoever swallowed its bank's silence, it is here.
 */
async function unsettledHolds() {
  const [payments, open] = await Promise.all([
    clock.everyRow(() => supabaseAdmin.from('Payment').select('id, metadata, amount_total, refunded_amount, payment_status, captured_at').not('metadata->>crew_day_booking_id', 'is', null), 'unsettled_payments'),
    clock.everyRow(() => supabaseAdmin.from('BusinessInvoice').select('id, total_cents, crew_day_booking_id, payment_id').not('crew_day_booking_id', 'is', null).in('status', ['sent', 'viewed']), 'unsettled_open'),
  ]);
  // Which bill a payment is for says the payment itself; where it doesn't, the bill that names it.
  const named = new Map(open.filter((one) => one.payment_id).map((one) => [String(one.payment_id), one.id]));
  const billOfPayment = (one) => one.metadata.invoice_id || named.get(String(one.id)) || null;
  const standing = new Map();
  const add = (visit, one) => standing.set(String(visit), [...(standing.get(String(visit)) || []), one]);
  const captured = new Map();
  for (const one of payments) {
    const bill = String(billOfPayment(one));
    if (one.captured_at) captured.set(bill, (captured.get(bill) || 0) + one.amount_total - (one.refunded_amount || 0));
    else if (!OVER.includes(one.payment_status)) add(one.metadata.crew_day_booking_id, { id: one.id, invoice_id: billOfPayment(one), cents: one.amount_total });
  }
  const known = new Set(payments.map((one) => String(billOfPayment(one))));
  const ids = new Set(payments.map((one) => String(one.id)));
  for (const one of open) if (!known.has(String(one.id)) && !ids.has(String(one.payment_id))) add(one.crew_day_booking_id, { id: one.id, invoice_id: one.id, cents: one.total_cents });
  return { standing, captured };
}

/** Holds no home points at any more (a release that failed, a run that stopped halfway): let go, the oldest first. */
async function releaseStrays(now = new Date()) {
  const before = new Date(now.getTime() - 20 * 60 * 1000).toISOString();
  let released = 0;
  try {
    const held = await clock.everyRow(() => supabaseAdmin.from('Payment').select('id, metadata, updated_at').in('payment_status', MAY_STAND)
      .not('metadata->>crew_day_booking_id', 'is', null).lte('updated_at', before), 'strays');
    // Most of these are the holds of the visits to come: their homes are read together, and only what no home points at goes on.
    const homes = await store.inParts([...new Set(held.map((payment) => payment.metadata.crew_day_booking_id))], 100, (some) => supabaseAdmin.from('CrewDayBooking').select('id, status, invoice_id, extra, crew_day_id, cancelled_by, cancel_reason').in('id', some));
    if (homes.error) throw store.unavailable('strays_homes', homes.error);
    const homeOf = new Map(homes.data.map((b) => [String(b.id), b]));
    const strays = held.filter((payment) => !stands(payment, homeOf.get(String(payment.metadata.crew_day_booking_id)))).sort(by((payment) => Date.parse(payment.updated_at)));
    await clock.through('strays', strays, async (payment) => {
      // Under the visit's claim, and read with it: from here on nobody can make a home point at it any more.
      if (await shortDay(homeOf.get(String(payment.metadata.crew_day_booking_id)))) return;
      const home = await claimToLetGo(payment.metadata.crew_day_booking_id);
      if (!home && await readBooking(payment.metadata.crew_day_booking_id)) throw new Error('its visit is being asked right now');
      try {
        if (stands(payment, home) || await shortDay(home)) return;
        await closeInvoice(payment.metadata.invoice_id);
        await rail().undoPayment(payment.id, 'void');
      } finally {
        if (home) await unclaimQuietly(home);
      }
      // A bank that doesn't answer is only written to the log there: such a hold still stands, and waits behind the rest.
      const { data: now, error } = await supabaseAdmin.from('Payment').select('payment_status').eq('id', payment.id).maybeSingle();
      if (error || MAY_STAND.includes(now?.payment_status)) throw error || new Error('the hold still stands');
      released += 1;
    }, { ms: STRAYS_MS, later: later.strays });
  } catch (err) {
    logger.warn('crewDay.strays_unread', { error: err.message });
  }
  return released + await releaseUnfinished(before);
}

/** Invoices whose card was asked by a run that stopped before it wrote the payment down: any hold Stripe placed is let go. */
async function releaseUnfinished(before) {
  let released = 0;
  try {
    const open = await clock.everyRow(() => supabaseAdmin.from('BusinessInvoice').select('id, crew_day_booking_id, created_at, recipient_user_id').not('crew_day_booking_id', 'is', null).is('payment_id', null)
      .in('status', ['sent', 'viewed']).lte('created_at', before), 'unfinished');
    await clock.through('unfinished', open.sort(by((invoice) => Date.parse(invoice.created_at))), async (invoice) => {
      if (await shortDay(await readBooking(invoice.crew_day_booking_id))) return;
      const booking = await claimToLetGo(invoice.crew_day_booking_id);
      if (!booking && await readBooking(invoice.crew_day_booking_id)) throw new Error('its visit is being asked right now');
      try {
        if (await shortDay(booking)) return;
        if (booking) await releaseUnrecorded(invoice, booking);
        await closeInvoice(invoice.id);
      } finally {
        if (booking) await unclaimQuietly(booking);
      }
      released += 1;
    }, { ms: STRAYS_MS, later: later.unfinished });
  } catch (err) {
    logger.warn('crewDay.unfinished_unread', { error: err.message });
  }
  return released;
}

/**
 * Every ten minutes: finished homes whose 24 hours passed, or that the household confirmed, with no open problem. The one
 * due longest first; one that was tried before waits behind those nobody has tried yet.
 */
async function runCharges({ now = new Date() } = {}) {
  const rows = await clock.everyRow(() => supabaseAdmin.from('CrewDayBooking').select(`id, charge_due_at, updated_at, ${MEANT.join(', ')}`).eq('status', 'done')
    .or('problem_status.is.null,problem_status.neq.open').or(`charge_due_at.lte.${now.toISOString()},household_confirmed_at.not.is.null`), 'charges_due');
  // One that keeps failing for something other than its card waits longer between tries; Pantopus was told.
  // And a household's yes that a stopped server left unfinished: each is tried like any other.
  rows.push(...await clock.everyRow(() => supabaseAdmin.from('CrewDayBooking').select(`id, charge_due_at, updated_at, ${MEANT.join(', ')}`).eq('status', 'payment_failed')
    .or('problem_status.is.null,problem_status.neq.open').not('proposal->pay->approved->>at', 'is', null).lte('updated_at', new Date(now.getTime() - 5 * 60 * 1000).toISOString()), 'yes_unfinished'));
  const due = rows.filter((b) => !(b.charge_attempts > QUIET_TRIES && now - Date.parse(b.updated_at) < 6 * 60 * 60 * 1000))
    .sort(by((b) => Number(b.charge_attempts > 0), (b) => Date.parse(b.charge_due_at) || 0));
  const result = { due: rows.length, paid: 0, failed: 0, asked: 0, waiting: 0, left: 0 };
  // Each is claimed by the tries it had when it was read: whoever comes second, in this run or on another server, finds that changed and asks no card.
  result.left = await clock.through('charges', due, async (booking) => {
    const after = await charge(booking);
    if (after?.status === 'paid') result.paid += 1;
    else if (again.waits(after || {})) result.asked += 1;
    else if (after?.status === 'payment_failed') result.failed += 1;
  }, { ms: RUN_MS, later: later.charges });
  result.waiting = Math.max(0, result.due - result.paid - result.failed - result.asked);
  return result;
}

module.exports = {
  checkedHomes, matchesAuthorization, deadlineRelease, deadlineDetached,
  goesAlong, withoutHold, finishRelease, asksBank, busyNow, asRead, holdStays, marksOf, billOf, unsettledHolds, own, claimToLetGo, unclaimQuietly, endLost, heldByNothing, correctHold, letGoForSure, holdsNow, keptOf, allKnown, invoiceSettled, closeInvoice, readBooking, patch, agreedBasis, invoiceTerms, shareOf, sharesOf, paymentsOf, summary, covers, placeHold, moveVisit, letGo, holdExtra, patchExtra, claimLive, invoicesOf, keeps, useCard,
  approval, checkCard, mayCapture, charge, onInvoicePaid, onRefundRecorded, chargeLower, payAgain, holdsGone, confirm, pausePayout, resumePayout, payable, settled, unclaimed, runHolds, runCharges, enoughHomes, holdDay,
};
