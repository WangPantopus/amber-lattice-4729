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
async function basisFor(day, booking, strict = false) {
  const viewer = cards.paysAsGuest(booking) ? { id: null, guest: { email: await require('./links').firstAddress(booking) } } : { id: booking.household_user_id };
  const links = require('../businessMoney/crewDayLinks');
  // `strict`: for terms that a home agrees to. What can't be read is no answer then, never a guess.
  if (strict) return await links.paidBefore({ business_user_id: day.business_user_id, crew_day_link_id: 'none', crew_day_booking_id: booking.id }, viewer) ? 'own' : 'pantopus';
  return links.basisFor({ business_user_id: day.business_user_id, crew_day_link_id: 'none' }, viewer);
}

/** Pantopus's fee and the crew's share of one home's total, at the rate a new customer pays. */
async function shareOf(day, totalCents, taxCents = 0, basis = 'pantopus') {
  const priced = await stripeService().priceSale({ businessUserId: day.business_user_id, soldType: 'invoice', amountCents: totalCents - taxCents, taxCents, basis });
  return { fee_cents: totalCents - priced.amountToPayeeCents, net_cents: priced.amountToPayeeCents, fee_pct: priced.feePct, card_fee_cents: priced.businessCardFeeCents };
}

/** Every invoice a home points at: its own, then each extra's. */
const invoicesOf = (b) => [b.invoice_id, ...rules.extraHolds(b).map((h) => h.invoice_id)].filter(Boolean);

/** The payments of these homes' invoices, by booking id: the visit's own first, then each extra's. */
async function paymentsOf(rows) {
  const ids = rows.flatMap(invoicesOf);
  if (!ids.length) return new Map();
  // In parts: a crew's whole history doesn't fit into one address.
  const { data: invoices, error } = await store.inParts(ids, 100, (some) => supabaseAdmin.from('BusinessInvoice').select('id, payment:payment_id(*)').in('id', some));
  if (error) throw store.unavailable('money_payments', error);
  const paymentOf = new Map((invoices || []).map((i) => [i.id, i.payment]));
  return new Map(rows.map((b) => [String(b.id), invoicesOf(b).map((id) => paymentOf.get(id)).filter(Boolean)]));
}

/** Who collects the sales tax of one payment, by what it says itself: 'pantopus' or 'crew'. One that says nothing is the crew's, as every payment was before (./reconcile.js). */
const taxBy = (payment) => (payment.metadata?.tax_collected_by === 'pantopus' ? 'pantopus' : 'crew');
/** The sales tax that Pantopus keeps back of one payment, of what wasn't given back of it, as refunds.visitShare works it out: no part of the crew's share, and no fee. */
function taxKept(payment) {
  const { tax_cents: tax, tax_rate_bp: rate } = payment.metadata || {};
  const left = payment.amount_total - (payment.refunded_amount || 0);
  return taxBy(payment) !== 'pantopus' ? 0 : left === payment.amount_total ? Number(tax) || 0 : left - Math.round((left * 10000) / (10000 + (Number(rate) || 0)));
}

/** Why a home pays the rate it does, for its crew. */
const rateText = (basis, pct, cardFee) => (basis === 'own' ? `Paid you before: ${pct}%${cardFee ? ' and the card\'s fee' : ''}` : `New to you through Pantopus: ${pct}%${cardFee ? ' and the card\'s fee' : '. Pantopus pays the card\'s fee.'}`);
/**
 * What the crew has of one payment that was taken, after everything that went back: { left, net, platform }. A share worked out
 * anew for exactly this refund is what is paid out. Money that went back after the payout is owed by the crew, as the wallet
 * counts it (walletSettlementService.payeeKeeps). In the moment before the share is worked out anew, what it will be
 * (refunds.repricedShare). What a bank had taken and gave back later is the crew's again (shared.feesNow).
 * A fee that was corrected after the payout came to the wallet beside it, and a refund takes back its part of that too (businessMoney/feeCorrection.js).
 * Where nobody can say it, `net` and `platform` are null and `unknown` says why (refunds.repricedShare): 'cost_open', or 'cant_add_up' for a person to settle. Nothing counts such a one as zero.
 */
function keptOf(row) {
  const payment = require('../businessMoney/shared').feesNow(row);
  const { amount_to_payee: payee, amount_platform_fee: fee } = payment;
  const back = payment.refunded_amount || 0;
  const left = payment.amount_total - back;
  const { toWallet, correctedCents } = require('../businessMoney/feeCorrection');
  const corrected = toWallet(row) ? correctedCents(row) : 0;
  if (!back || String(payment.metadata?.repriced_refunded_amount ?? '') === String(back)) return { left, net: Math.min(payee + corrected, left), platform: Math.min(fee || 0, left) };
  if (left <= 0) return { left: 0, net: 0, platform: 0 };
  const refunds = require('../businessMoney/refunds');
  // After its payout only where more went back than its share was worked out for, and only a visit whose tax was decided: the wallet counts every other by itself.
  if (!payment.transfer_completed_at || (refunds.hasVisitTerms(payment.metadata) && back > (Number(payment.metadata.repriced_refunded_amount) || 0))) {
    let next;
    try { next = refunds.repricedShare(payment); } catch (err) { if (err.code !== 'SHARE_NOT_KNOWN') throw err; return { left, net: null, platform: null, unknown: err.reason }; }
    if (!payment.transfer_completed_at) return { left, net: next.toPayeeCents, platform: next.platformFeeCents };
  }
  const keeps = require('../walletSettlementService').payeeKeeps(row) + corrected;
  return { left, net: Math.min(left, keeps), platform: require('../businessStatement').lineOf(row).fee };
}
/** What a page says where a share is unknown: no number, and never that something is zero. */
const WORKING = { cost_open: 'Being worked out', cant_add_up: 'Pantopus is looking at it' };
/** Pantopus's part of one payment at the rate that holds now: a fee corrected after the payout is only in the wallet, and the payment still has the old one. */
function platformNow(payment, kept) {
  const { toWallet, correctionOf } = require('../businessMoney/feeCorrection');
  if (!toWallet(payment)) return kept.platform;
  const { to, card_fee_cents: card } = correctionOf(payment);
  try {
    return require('../businessMoney/refunds').repricedShare({ ...payment, fee_pct: to.fee_pct, metadata: { ...payment.metadata, card_fee_by: 'business', card_fee_cents: card } }).platformFeeCents;
  } catch { return kept.platform; }
}
/**
 * What one home brings its crew: what is left of what was taken once it paid, and before that what will be, at the rate its
 * first invoice was agreed at or that it would be agreed at today: { basis, fee_pct, pays_cents, fee_cents, card_fee_cents, net_cents, text, taken }.
 * `unknown`: nobody can say it yet for one of its payments, so its fees and what the crew gets are null (keptOf).
 */
async function shareOfHome(day, b, paid) {
  const taken = b.status === 'paid' && paid.length > 0 && paid.every((payment) => TAKEN.includes(payment.payment_status));
  const { toWallet, correctionOf } = require('../businessMoney/feeCorrection');
  const fixed = taken && toWallet(paid[0]) ? correctionOf(paid[0]).to : null;
  const basis = fixed ? 'own' : taken ? paid[0].fee_basis || 'pantopus' : await agreedBasis(day, b);
  const pct = taken ? Number(fixed ? fixed.fee_pct : paid[0].fee_pct) : null;
  let share;
  if (taken) {
    const kept = paid.map((payment) => { const one = keptOf(payment); return one.unknown ? one : { ...one, platform: platformNow(payment, one) }; });
    const unknown = ['cant_add_up', 'cost_open'].find((why) => kept.some((one) => one.unknown === why));
    if (unknown) return { pays_cents: kept.reduce((total, one) => total + one.left, 0), net_cents: null, tax_withheld_cents: null, tax_by: taxBy(paid[0]), fee_cents: null, card_fee_cents: null, fee_pct: pct, unknown, basis, taken, text: rateText(basis, pct, basis === 'own') };
    const sum = (key) => kept.reduce((total, one) => total + one[key], 0);
    const withheld = Math.min(paid.reduce((total, payment) => total + taxKept(payment), 0), sum('left') - sum('net'));
    share = { pays_cents: sum('left'), net_cents: sum('net'), tax_withheld_cents: withheld, tax_by: taxBy(paid[0]), fee_cents: sum('left') - sum('net') - withheld, card_fee_cents: Math.max(0, sum('left') - sum('net') - withheld - sum('platform')), fee_pct: pct };
  } else share = { tax_withheld_cents: 0, tax_by: null, ...await shareOf(day, b.price_cents, b.tax_cents, basis), pays_cents: b.price_cents };
  return { ...share, basis, taken, text: rateText(basis, share.fee_pct, share.card_fee_cents > 0) };
}
/** The same for every home of these that has a price, by booking id, with what it was read from. */
async function sharesOf(day, rows) {
  const payments = await paymentsOf(rows);
  const homes = rows.filter((b) => b.price_cents && !rules.ENDED.includes(b.status));
  return { payments, shares: new Map(await Promise.all(homes.map(async (b) => [String(b.id), await shareOfHome(day, b, payments.get(String(b.id)) || [])]))) };
}

/** That the sums are without some homes, for whoever reads them. */
const workingText = (n) => (n === 1 ? 'What you get for 1 home is still being worked out, and isn\'t counted here.' : `What you get for ${n} homes is still being worked out, and isn't counted here.`);

/** A day's money, projected and real kept apart. A home whose card was refused is in no projection until it is fixed: it stands in `card_problem_cents` alone. One that moved to another date stands in `moved` alone, whatever its card says (./moved.js). `rates`: one line for each rate its homes pay. */
async function summary(day, rows, known = null) {
  const moved = require('./moved');
  const homes = rows.filter((b) => rules.COMMITTED.includes(b.status) && b.price_cents && !moved.later(b, day));
  const { payments, shares } = known || await sharesOf(day, rows);
  const out = { homes: homes.length, fee_pct: null, fee_mixed: false, customer_total_cents: 0, fee_cents: 0, commission_cents: 0, card_fee_cents: 0, tax_withheld_cents: 0, projected_net_cents: 0, collected_cents: 0,
    awaiting_payout_cents: 0, paid_out_cents: 0, in_review_cents: 0, paused_cents: 0, refunded_cents: 0, card_problem_cents: 0, stopped_homes: 0, working: null, rates: [] };
  let working = 0;
  for (const b of homes) {
    // Stopped work has no price until one is agreed or support decides: it is counted as a home, and in no sum.
    if (b.started_at && b.proposal?.case?.stopped && b.problem_status === 'open') { out.stopped_homes += 1; continue; }
    if (rules.notHeld(b)) { out.homes -= 1; out.card_problem_cents += b.price_cents; continue; }
    const paid = payments.get(String(b.id)) || [];
    const sum = (of) => paid.reduce((total, payment) => total + (of(payment) || 0), 0);
    const share = shares.get(String(b.id));
    const { taken } = share;
    // Nobody can say yet what its crew gets: a home like the others, in no sum, and said apart.
    if (share.unknown) { working += 1; continue; }
    // The first home's. When another home pays another rate, `fee_mixed` says that one percent isn't true for all.
    if (out.fee_pct !== null && out.fee_pct !== share.fee_pct) out.fee_mixed = true;
    out.fee_pct ??= share.fee_pct;
    // What they pay now: money that went back is no part of the fee, and has its own line.
    out.customer_total_cents += share.pays_cents;
    out.fee_cents += share.fee_cents;
    out.tax_withheld_cents += share.tax_withheld_cents;
    // The same sum, apart: what Pantopus takes, and the card's fee where the crew bears it.
    out.card_fee_cents += share.card_fee_cents;
    out.commission_cents += share.fee_cents - share.card_fee_cents;
    out.projected_net_cents += share.net_cents;
    const line = out.rates.find((one) => one.basis === share.basis && one.fee_pct === share.fee_pct);
    if (line) for (const [key, cents] of [['homes', 1], ['customer_total_cents', share.pays_cents], ['fee_cents', share.fee_cents], ['commission_cents', share.fee_cents - share.card_fee_cents], ['card_fee_cents', share.card_fee_cents], ['net_cents', share.net_cents]]) line[key] += cents;
    else out.rates.push({ basis: share.basis, fee_pct: share.fee_pct, text: share.text, homes: 1, customer_total_cents: share.pays_cents, fee_cents: share.fee_cents, commission_cents: share.fee_cents - share.card_fee_cents, card_fee_cents: share.card_fee_cents, net_cents: share.net_cents });
    if (taken) {
      out.collected_cents += sum((payment) => payment.amount_total - (payment.refunded_amount || 0));
      const gone = sum((payment) => (payment.payment_status === 'transferred' || payment.transfer_completed_at ? keptOf(payment).net : 0));
      out.paid_out_cents += gone;
      out.awaiting_payout_cents += share.net_cents - gone;
    }
    // One that waits for its household's yes isn't charged yet either. That is all the crew reads of it.
    if (['done', 'payment_failed'].includes(b.status)) out[b.problem_status === 'open' ? 'paused_cents' : 'in_review_cents'] += b.price_cents;
  }
  out.moved = moved.moneyOf(day, rows, shares);
  // `all` speaks only for this day's own sums: no home's share is in them. A statement and a result count other homes, and say it for themselves (./statement.js).
  if (working) out.working = { homes: working, text: workingText(working), all: !out.rates.length };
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
  return data?.fee_basis || basisFor(day, booking, strict);
}

/** What the crew keeps of another total for this home, at the rate it was agreed at. */
const keeps = async (day, booking, totalCents, taxCents) => (await shareOf(day, totalCents, taxCents, await agreedBasis(day, booking))).net_cents;

/**
 * The id of the bill for a card check, worked out from what it is for: `extra`, the extra work and the mark of its claim; `hold` and `charge`, this very reservation and the number of the
 * attempt. It is on record before any bank is asked, so whoever counts can tell whose a hold is without going by its sum (unsettledHolds, ./paidRoutes.js). Null where nothing says it.
 */
function billOf(booking, what, mark = booking.extra?.claim?.mark) {
  const why = what === 'extra' ? booking.extra?.id && mark && [booking.extra.id, mark] : booking.quote_accepted_at && [Date.parse(booking.quote_accepted_at), booking[`${what}_attempts`] || 0];
  return why ? rail().uuidFrom(['crew-day-bill', booking.id, what, ...why].join(':')) : null;
}

// ── What a home agreed to, on its invoice ──────────────────────

const termsGone = (more = {}) => Object.assign(new CrewDayError(409, 'TERMS_CHANGED', 'This visit isn\'t what was agreed any more, so no card was asked. Nothing was charged.'), more);
/** What the fee of a visit is by now, on the tax it was agreed with. */
const pricedNow = (day, { tax, fees }) => stripeService().priceSale({ businessUserId: day.business_user_id, soldType: 'invoice', amountCents: tax.pretax_cents, taxCents: tax.tax_cents, basis: fees.fee_basis, taxCollectedBy: tax.tax_collected_by });
/**
 * The terms of a visit whose tax was looked up, for its invoice and for the rail: { basis, share, terms }. They are made from what was kept with its home's yes (./workTax.js, basisOf), and
 * every amount is the money side's. Throws where the visit isn't what was agreed: another price, date or quote, something beside it, or a fee that is another one by now. No address is in them.
 */
async function invoiceTerms(day, booking) {
  const [item, ...others] = booking.line_items || [];
  const { tax, fees, ...saved } = item?.tax_basis || {};
  if (!tax || !fees || others.length || booking.crew_day_id !== day.id || booking.quote_no !== saved.quote_no || booking.price_cents !== tax.total_cents || booking.tax_cents !== tax.tax_cents
    || booking.service_date !== tax.service_date) throw termsGone();
  const priced = await pricedNow(day, { tax, fees });
  const own = require('../businessMoney/chargePosition').ofQuote({ terms: tax, ...priced })?.original;
  if (!own || priced.feePct !== fees.fee_pct || priced.cardFeeBorneBy !== fees.card_fee_by) throw termsGone();
  return {
    basis: fees.fee_basis,
    share: { fee_cents: own.commission_cents + own.business_processing_cents, card_fee_cents: own.business_processing_cents, net_cents: own.payee_cents, tax_withheld_cents: own.tax_withheld_cents, fee_pct: priced.feePct },
    terms: { v: 1, day_id: day.id, day_version: day.updated_at, booking_id: booking.id, booking_version: booking.updated_at, option_id: booking.option_id, quote_no: booking.quote_no,
      package_revision: saved.package_revision, location_revision: saved.location_revision, ...fees, tax },
  };
}

/**
 * The day and the visit as they stand now, for a new bill of a home whose tax was looked up. The tax is asked once more. The same terms, checked again or with another fee for the crew, are
 * written under the same yes. Another total, rate, place, treatment or collector is no sum its home agreed to: no bill, and its home is asked (newTotal). Where the lookup has nothing to say
 * (STANDS) what was agreed stands. Any other answer takes a decision back: no bill, and staff look (taxUnsure). Once work began nobody is asked: what was agreed is what is billed, so that a rate
 * that is corrected later never keeps work that was done from being paid.
 */
const STANDS = ['UNAVAILABLE', 'DATE_NOT_COVERED', 'NOT_SET_UP'];
const begun = (b) => Boolean(b.started_at || b.done_at) || ['done', 'payment_failed'].includes(b.status);
async function asAgreedNow(day, booking) {
  const [today, whole] = await Promise.all([store.getDay(day.id), readBooking(booking.id)]);
  if (!today || !whole || MEANT.some((key) => key !== 'price_cents' && whole[key] !== booking[key]) || rules.basePart(whole).price_cents !== booking.price_cents) throw new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
  const [item, ...others] = whole.line_items;
  const said = begun(whole) ? null : await require('./workTax').forHome(today, whole);
  if (said && !said.ok && !STANDS.includes(said.code)) throw notSure(said.code);
  // It moved, and its tax there is another one: what it agreed to was for the earlier date, and nothing of it stands here.
  if (said && !said.ok && whole.service_date !== item.tax_basis.tax.service_date) throw unsaid();
  if (said?.ok && said.terms_ref !== item.tax_basis.terms_ref) throw termsGone({ new_total: true });
  let { fees, tax } = item.tax_basis;
  if (said?.ok) ({ fees, tax } = require('./workTax').basisOf(said));
  else {
    const priced = await pricedNow(today, item.tax_basis);
    if (priced.feePct === fees.fee_pct && priced.cardFeeBorneBy === fees.card_fee_by) return { today, now: whole };
    fees = { ...fees, fee_pct: priced.feePct, card_fee_by: priced.cardFeeBorneBy };
  }
  const now = await patch(whole.id, { line_items: [{ ...item, tax_basis: { ...item.tax_basis, fees, tax } }, ...others] }, (q) => q.eq('updated_at', whole.updated_at));
  if (!now) throw new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
  return { today, now };
}

/**
 * A visit that is booked and whose tax is another one by now, with the claim of whoever was about to ask its card: it gets its new total, which its home reads and agrees to like a card that
 * needs it, by the same time and with the same way out. Until then no card is asked: a hold that failed never is without its home's yes to exactly this sum (placeHold, ./paymentYes.js). The
 * price before tax stays. A higher total is offered only where there is room for what it adds. Without room it waits, off the route like every home without a hold: its home reads that we look at it and can
 * cancel, staff have it on their list, the clock asks again (roomAgain), and it ends with its time. Answers the visit, or throws where nothing could be written.
 */
async function newTotal(day, claimed, { quiet = false } = {}) {
  const [today, whole] = await Promise.all([store.getDay(day.id), readBooking(claimed.id)]);
  const packages = require('./packages');
  const workTax = require('./workTax');
  const said = today && whole && isMeant(claimed, whole) && whole.hold_claimed_at === claimed.hold_claimed_at ? await workTax.forHome(today, whole, { next: true }) : null;
  const [{ again: before, ...item }] = whole?.line_items || [{}];
  const waited = whole?.hold_failure === again.ROOM;
  // Changed once more before it agreed: the sum it did agree to is still the one it knows.
  const was = [again.TOTAL, again.ROOM].includes(whole?.hold_failure) ? before?.was_cents ?? whole.price_cents : whole?.price_cents;
  let kept = null;
  if (said?.ok) {
    const { total_cents: total, tax_cents: tax } = said.terms;
    const now = nowIso();
    const offered = before?.was_cents !== undefined && was !== whole.price_cents;
    const failed = { hold_state: 'failed', hold_expires_at: null, hold_claimed_at: null, invoice_id: null };
    const until = whole.hold_state === 'failed' && whole.hold_fix_by;
    let fields;
    if (waited && !offered && said.terms_ref === item.tax_basis.terms_ref) {
      // What it agreed to is right again: its card is held like any other's.
      fields = { hold_state: null, hold_failure: null, hold_fix_by: null, hold_claimed_at: null, line_items: [item] };
    } else if (total > whole.price_cents && !await hasRoomFor(today, whole, total).catch(async (err) => { await unclaim(claimed); throw err; })) {
      fields = { ...failed, hold_failure: again.ROOM, hold_fix_by: until || fixBy(whole, today, new Date(), { least: false }), line_items: [{ ...item, again: { ...(offered ? { was_cents: was } : {}), room_at: now, total_cents: total } }] };
    } else {
      const next = { ...whole, price_cents: total, tax_cents: tax, quote_no: whole.quote_no + 1, line_items: [{ ...item, price_cents: total, ...(item.tax_ref ? { tax_ref: said.terms_ref } : {}) }] };
      const [line] = next.line_items;
      fields = { ...failed, hold_failure: again.TOTAL, price_cents: total, tax_cents: tax, quote_no: next.quote_no, line_items: [{ ...line, again: { was_cents: was }, tax_basis: { ...workTax.basisOf(said), agreement: packages.agreement(next, today) } }],
        // Nothing waited for its home until now: it has an hour at least to read it. Before a day is decided there is one time for everybody (fixBy).
        hold_fix_by: waited && (today.confirmed_at || !rules.byHeldCards(today)) ? DateTime.max(DateTime.fromISO(until), DateTime.now().plus({ hours: 1 })).toUTC().toISO() : until || fixBy(whole, today) };
    }
    kept = await patch(whole.id, fields, (q) => own(claimed)(q.in('status', rules.ON_ROUTE).is('started_at', null).eq('updated_at', whole.updated_at)));
  }
  if (!kept) {
    await unclaim(claimed);
    throw said && !said.ok ? unsaid() : new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
  }
  if (!kept.hold_state) {
    await notices.totalStands(today, kept).catch(() => {});
    return kept;
  }
  const waits = kept.hold_failure === again.ROOM;
  // Still no room: everybody heard that already.
  if (waits && waited) return kept;
  await store.addEvent({ day: today, booking: kept, actorRole: 'system', kind: 'hold_failed', data: { fix_by: kept.hold_fix_by, ...(waits ? { room: true } : { was_cents: was, total_cents: kept.price_cents }) }, visibleTo: 'household' });
  // Where it is reading its page this moment it hears there. Everybody else hears once for each new total.
  if (!quiet) await notices.holdFailed(today, kept).catch(() => {});
  if (![again.TOTAL, again.ROOM].includes(whole.hold_failure)) await notices.homeNeedsCard(today, kept).catch(() => {});
  await (waits ? notices.noRoomForTotal(today, kept) : notices.totalChanged(today, kept)).catch(() => {});
  return kept;
}
/** Whether there is room for the new total of a visit that counts already with its old one (../businessMoney/crewDayCommitment.js). It keeps no room. */
async function hasRoomFor(day, booking, cents) {
  try {
    return await require('../businessMoney/crewDayCommitment').mayCommit({ businessUserId: day.business_user_id, charges: [{ key: `home:${booking.id}`, cents }] });
  } catch (err) {
    if (err.code !== 'PAID_ROUTES_PAUSED') throw unsaid();
    return false;
  }
}
/** A visit that moved to a date with another tax: its home is asked about the new total now, and not only when its card would be. What its bank is still asked about goes first; then the clock does it. */
async function askAnew(row, day) {
  if (row.proposal?.letting_go || row.proposal?.late_holds || row.hold_state) return row;
  const claimed = await claimHold(row);
  return claimed ? newTotal(day, claimed) : readBooking(row.id);
}
/** The clock asks again for a home whose higher total had no room (./schedule.js): at most once an hour, whatever comes of it. True where its home heard something. */
async function roomAgain(booking, day) {
  const [{ again: before, ...item }] = booking.line_items;
  const claimed = await patch(booking.id, { hold_claimed_at: nowIso(), hold_attempts: (booking.hold_attempts || 0) + 1, line_items: [{ ...item, again: { ...before, room_at: nowIso() } }] },
    (q) => asRead(booking)(unclaimed('hold_claimed_at')(q.in('status', rules.ON_ROUTE).eq('hold_state', 'failed').eq('hold_failure', again.ROOM).is('started_at', null))));
  return Boolean(claimed) && (await newTotal(day, claimed)).hold_failure !== again.ROOM;
}
/** Those homes, for staff's list: only they can make room. [{ booking, room }], `room` in words. */
async function withoutRoom() {
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('*').in('status', rules.ON_ROUTE).eq('hold_state', 'failed').eq('hold_failure', again.ROOM).is('started_at', null).order('hold_fix_by').limit(200);
  if (error) throw store.unavailable('without_room', error);
  if (!data.length) return [];
  const paidRoutes = require('./paidRoutes');
  const [dayOf, now] = await Promise.all([store.daysById(data.map((b) => b.crew_day_id)), paidRoutes.standing()]);
  return data.map((booking) => {
    const day = dayOf.get(String(booking.crew_day_id));
    const total = booking.line_items[0].again.total_cents;
    // It counts already with what it agreed to: only what its new total is more needs room.
    const counts = now.counted.find((one) => one.key === `home:${booking.id}`);
    const ahead = now.state !== 'closed' && paidRoutes.roomAhead(now, { cents: total - (counts?.cents || 0), charges: counts ? 0 : 1 }, day.business_user_id);
    const missing = ahead ? ahead.missing_cents : 0;
    const why = missing ? `${rules.formatReceipt(missing)} of room is missing to offer it` : now.state === 'open' ? 'There is room by now, and it is asked again within the hour' : 'No paid visit is taken right now';
    return { booking, room: `The sales tax of this home changed, and its new total is ${rules.formatReceipt(total)}. ${why}. Its card isn't held. Without room its visit ends ${rules.formatDeadline(booking.hold_fix_by, day.timezone)}, and nothing is charged.` };
  });
}
const notSure = (code) => Object.assign(new CrewDayError(409, 'TAX_NOT_KNOWN', 'We can\'t confirm the sales tax for this visit right now, so no card was asked. Nothing was charged. Pantopus looks at it.', { reason: code }), { tax_unsure: code });
const unsaid = () => new CrewDayError(503, 'UNAVAILABLE', 'We couldn\'t check your total just now. Nothing was charged. Please try again in a few minutes.');
/** The same for the home that waits for the answer: it looks at its new total, or reads that there is none yet. */
const agreeAnew = (b) => b.hold_failure === again.ROOM ? require('./taxAdded').noTotalYet() : !b.hold_state ? busyNow() : new CrewDayError(409, 'QUOTE_CHANGED', 'Your total changed. Nothing was charged. Please look at it and agree again.', { reason: 'CHANGED', was_cents: b.line_items[0].again.was_cents, total_cents: b.price_cents });
/** The lookup took back what it had said of a visit: staff hear of it once for each reason, and the clock goes on asking. */
async function taxUnsure(day, booking, code) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('id').eq('booking_id', booking.id).eq('kind', 'tax_unsure').eq('data->>code', code).eq('data->>quote_no', String(booking.quote_no)).limit(1);
  if (error) throw store.unavailable('tax_unsure', error);
  if (data.length) return;
  await store.addEvent({ day, booking, actorRole: 'system', kind: 'tax_unsure', data: { code, quote_no: booking.quote_no }, visibleTo: 'operator' });
  await notices.taxUnsure(day, booking, code);
}
/** The same where asking a card ended with it. */
const tellUnsure = async (day, booking, err) => { if (err.tax_unsure) await taxUnsure(day, booking, err.tax_unsure).catch((lost) => logger.warn('crewDay.tax_unsure_untold', { bookingId: booking.id, error: lost.message })); };

// What of the terms its home agreed to. A later check of the same tax keeps them.
const AGREED = ['total_cents', 'pretax_cents', 'tax_cents', 'tax_rate_bp', 'treatment', 'tax_collected_by', 'jurisdiction_code', 'service_date'];
/** Whether a visit's own bill is still what its home agreed to. One without terms only where no tax was looked up for it. */
function sameAgreement(invoice, booking) {
  const saved = booking.line_items?.[0]?.tax_basis;
  const t = invoice.crew_visit_terms;
  if (!t) return !saved?.tax;
  return t.v === 1 && Boolean(saved?.tax) && booking.line_items.length === 1 && t.booking_id === booking.id && t.day_id === booking.crew_day_id && t.option_id === booking.option_id && t.quote_no === booking.quote_no
    && invoice.total_cents === booking.price_cents && invoice.tax_cents === booking.tax_cents && invoice.total_cents === t.tax.total_cents && booking.service_date === t.tax.service_date && AGREED.every((key) => saved.tax[key] === t.tax[key]);
}

/** An invoice for `booking`'s price and lines: a home's first agreement (rules.basePart), or one extra of it. */
async function makeInvoice(day, booking, { part = false, id: given = null } = {}) {
  const whose = !part ? (claimLive(booking.charge_claimed_at) ? 'charge' : 'hold') : booking.line_items[0]?.id === booking.extra?.id ? 'extra' : null;
  const id = given || (whose && billOf(booking, whose)) || crypto.randomUUID();
  if (!part && booking.line_items[0]?.tax_basis?.tax) {
    const { today, now } = await asAgreedNow(day, booking);
    return writeInvoice(today, now, id, { ...await invoiceTerms(today, now), part });
  }
  const basis = await agreedBasis(day, booking);
  return writeInvoice(day, booking, id, { basis, share: await shareOf(day, booking.price_cents, booking.tax_cents, basis), part });
}
async function writeInvoice(day, booking, id, { basis, share, terms = null, part }) {
  const asGuest = cards.paysAsGuest(booking);
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').insert({
    id,
    business_user_id: day.business_user_id,
    recipient_user_id: asGuest ? null : booking.household_user_id,
    ...(asGuest ? { guest_email: booking.contact_email, guest_name: booking.contact_name,
      guest_token_hash: guestCheckout().receiptToken('invoice', id, booking.id).hash } : {}),
    line_items: linesBeforeTax(booking.line_items, booking.price_cents, booking.tax_cents),
    subtotal_cents: booking.price_cents - booking.tax_cents,
    tax_cents: booking.tax_cents,
    tips_on: false,
    // With terms the commission alone: the cost of the card stands on the payment.
    fee_cents: terms ? share.fee_cents - share.card_fee_cents : share.fee_cents,
    ...(terms ? { crew_visit_terms: terms } : {}),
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
    logger.error('crewDay.invoice_not_made', { bookingId: booking.id, error: error.message });
    throw store.unavailable('invoice', error);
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
  : `We're still asking your bank ${rules.betweenCards(b) || rules.unknownCard(b) ? 'about your new card' : 'about the earlier hold on your card'}, so we didn't ask another one. Please try again in a few minutes.`);
const busyNow = () => new CrewDayError(409, 'CHANGED', 'Your card is being checked right now. Refresh in a moment to see where it stands.');

/**
 * Something other than the card went wrong while it was asked: Stripe may have placed a hold this server never wrote
 * down. Any such payment of this invoice is cancelled at Stripe before the invoice closes. Throws when it can't be told.
 */
/** The customer whose card an invoice asked. */
async function askedCustomer(invoice, booking) {
  // Whom it asked stands on the invoice. Only read: a customer made now would have no holds, and one that isn't there proves nothing.
  let customerId = invoice.recipient_user_id ? null : booking.card_customer_id;
  if (invoice.recipient_user_id) {
    const { data, error } = await supabaseAdmin.from('User').select('stripe_customer_id').eq('id', invoice.recipient_user_id).maybeSingle();
    if (error) throw store.unavailable('hold_customer', error);
    customerId = data?.stripe_customer_id;
  }
  if (!customerId) throw store.unavailable('hold_customer', new Error('no customer to ask about'));
  return customerId;
}
async function releaseUnrecorded(invoice, booking) {
  const customerId = await askedCustomer(invoice, booking);
  // One that was taken, and all of which went back since, is gone as well: its status at the bank stays "succeeded".
  await stripeService().cancelUnrecordedIntents({ customerId, invoiceId: invoice.id, since: invoice.created_at, taken: takenAtBank });
}

function cardFailure(err) {
  if (!err) return null;
  const code = err.code || err.raw?.code;
  if (code === 'authentication_required') return 'authentication_required';
  if (err.type === 'StripeCardError' || err.rawType === 'card_error') return err.decline_code || code || 'card_declined';
  // The card was taken off the customer since: only a new one helps.
  if (code === 'SAVED_CARD_GONE' || (code === 'resource_missing' && /payment_method/.test(String(err.param || err.message)))) return 'card_removed';
  return null;
}

const unsure = () => new CrewDayError(503, 'HOLD_UNSURE', 'Your bank hasn\'t confirmed yet that the earlier hold is gone, so we didn\'t ask for a second one. Please try again in a few minutes.');
/** Lets go of what this visit still has, and whether nothing of it stands with the bank now. False when nobody can say. Whoever calls has the visit's claim, to hold or to charge. */
async function noneStands(booking) {
  // Its bank account is paying: no card beside it (./debits.js).
  if (await require('./debits').underWay(booking.id, { cover: !claimLive(booking.charge_claimed_at) })) return false;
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
  // No card is saved by now: its customer at Stripe is gone, and the card with it (./guests.js, customerAfter). Its home gives another one.
  if (!booking.payment_method_id && !onSession) return { failure: 'card_removed' };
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
    await close().catch((again) => {
      logger.warn('crewDay.invoice_left_open', { invoiceId: invoice.id, error: again.message });
      // Whoever waits for the answer may not say that nothing is held: this very bill may be (placeHold).
      if (!failure) Object.assign(err, { left_open: invoice });
    });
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
const goesAlong = (next, day) => !require('./workTax').hasOwn(next) && !rules.extraHolds(next).length && !(next.proposal?.letting_go && next.proposal.letting_go.invoice_id === next.invoice_id) && covers(next, day, { spare: rules.MOVED_SPARE_HOURS });

/** When a failed card has to be fixed: in good time before the visit, and never sooner than an hour from now. `least` false: where its home can do nothing, that hour isn't added. */
function fixBy(booking, day, now = new Date(), { least = true } = {}) {
  // Before a day is decided there is one time for everybody: the decision.
  if (!day.confirmed_at && rules.byHeldCards(day)) return day.decide_by;
  const start = rules.localInstant(booking.service_date, booking.window_start, day.timezone);
  const at = DateTime.min(DateTime.fromJSDate(now).plus({ hours: 12 }), start.minus({ hours: 3 }));
  return (least ? DateTime.max(at, DateTime.fromJSDate(now).plus({ hours: 1 })) : at).toUTC().toISO();
}

/** The same once its bank has said that a lost hold is gone: until the end of the time that its day's decision waits for it (days.decide), also shortly before that decision, so that half an hour is the least it has. */
const confirmBy = (booking, day, now = Date.now()) => (rules.waitsForLost(day) && now >= 2 * Date.parse(day.decide_by) - rules.decideEnd(day) && now < rules.decideEnd(day) ? new Date(rules.decideEnd(day)).toISOString() : fixBy(booking, day));

/**
 * The same for a visit that gives up a hold that stood, for another card: never lost at once because of that, however close its day's decision is. That hour is given once for a visit and its date
 * (`proposal.swap`, one time for each date, so away and back gives no second one): a later change keeps the first one's time, and once that is over only the time by which any card is needed counts.
 */
function swapped(booking, day) {
  const was = rules.swapTime(booking);
  if (was && Date.parse(was) > Date.now()) return was;
  if (!was) return DateTime.max(DateTime.fromISO(fixBy(booking, day)), DateTime.now().plus({ hours: 1 })).toUTC().toISO();
  // fixBy never answers less than an hour from now once a day goes ahead, and this visit has had its hour.
  const last = rules.localInstant(booking.service_date, booking.window_start, day.timezone).minus({ hours: 3 });
  const needed = DateTime.fromISO(fixBy(booking, day));
  return (day.confirmed_at ? DateTime.min(needed, last) : needed).toUTC().toISO();
}
/** After a silence of its bank the home hears of a refusal, or has to confirm its card, like any other: with the time by which a card is needed, and with an hour at least: a day's own time can pass while its decision waits for this very home. */
const afterSilence = (booking, day, kept) => DateTime.max(DateTime.now().plus({ hours: 1 }), ...[kept, fixBy(booking, day)].filter(Boolean).map((iso) => DateTime.fromISO(iso))).toUTC().toISO();
/**
 * Another card was to be asked after one that was refused, and its server went away before there was a bill: nothing was held. Its page said that the place waits, so its time to answer is an hour from now
 * at least, and never because of this past the start of its visit. { day, hold_fix_by }, or null where the visit isn't one of these or has begun by now.
 */
async function lastHour(booking) {
  if (!rules.cardRefused(booking) || booking.started_at || booking.missed_at || rules.asking(booking)) return null;
  const day = await store.getDay(booking.crew_day_id);
  const [now, start] = [DateTime.now(), rules.localInstant(booking.service_date, booking.window_start, day.timezone)];
  if (start <= now) return null;
  const until = DateTime.min(now.plus({ hours: 1 }), start);
  return { day, hold_fix_by: (booking.hold_fix_by ? DateTime.max(until, DateTime.fromISO(booking.hold_fix_by)) : until).toUTC().toISO() };
}
/** With the write that ends a hold for another card: the time it keeps its place, that it has been given, and since when its bank is waited for. */
const swapMark = (booking, until) => ({ swap_at: nowIso(), swap: { ...booking.proposal?.swap, [booking.service_date]: rules.swapTime(booking) || until } });

/** Only while this very claim stands. Whoever lets go of something takes the claim first, so a server that hung meanwhile can't write what it once asked for. */
const own = (booking) => (q) => q.eq('hold_claimed_at', booking.hold_claimed_at);
/** What this visit asked a bank for that it doesn't name, and that nobody has written down as over: each may be a hold. `named`: the bill it names as well. One that is over holds nothing any more, whatever it still names. */
async function leftOpen(booking, { named = false } = {}) {
  const written = await writtenFor(booking);
  const invoices = await clock.everyRow(() => supabaseAdmin.from('BusinessInvoice').select(ASKED).eq('crew_day_booking_id', booking.id), 'claims_left_holds');
  const names = rules.ENDED.includes(booking.status) ? [] : invoicesOf(booking).filter((id) => !named || id !== booking.invoice_id);
  return invoices.filter((one) => one.status !== 'paid' && !names.includes(one.id) && !isClosed(one, written));
}
/**
 * The one way to give up a visit's claim. Where its card was refused, or another one takes the place of a hold, the claim is all that says that nobody knows yet whether something is held: with it gone
 * the page says "nothing is held", and its place can go. So whatever its bank hasn't spoken about is remembered in the very write that ends the claim (`silent`). Where that can't be read or written it
 * stays claimed, and the clock takes it up (takeUpClaims). `write`: patch, or quietPatch where nothing of the visit changed. `named`: see leftOpen.
 */
async function giveUp(booking, write, { named = false } = {}) {
  if ((rules.cardRefused(booking) || rules.betweenCards(booking)) && !rules.asking(booking)) {
    const left = await leftOpen(booking, { named }).catch((err) => { logger.warn('crewDay.claim_kept', { bookingId: booking.id, error: err.message }); return null; });
    if (!left) return null;
    if (left.length) return remember(booking.id, left, { hold_claimed_at: booking.hold_claimed_at }, { silent: true, mine: true });
  }
  return write(booking.id, { hold_claimed_at: null }, own(booking));
}
const unclaim = (booking, how) => giveUp(booking, patch, how);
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
const unclaimQuietly = (booking) => giveUp(booking, quietPatch);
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
  // A card was being asked when that server went away: first what its bank knows of that one, whoever wants the next one asked (a new price, another day).
  if (!first && leftAsking(row)) {
    await takeUp(row.id, { quiet: true });
    const now = await readBooking(row.id);
    // Somebody else is at it this moment, for example its charge.
    if (leftAsking(now) && aloud) throw busyNow();
    return leftAsking(now) ? now : placeHold(now, day, { quiet, yes, aloud });
  }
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
    // Between two cards something may still be open of the one asked before: that is remembered first, and its home is asked once it is known.
    const open = booking.hold_state !== 'failed' && rules.betweenCards(booking) && (await leftOpen(booking).catch(() => [booking])).length > 0;
    const asks = open || booking.hold_state === 'failed' ? await unclaim(booking) : await patch(booking.id, { hold_claimed_at: null, hold_state: 'failed', hold_failure: again.CONFIRM, hold_fix_by: fixBy(booking, day) }, own(booking));
    if (asks && !open && booking.hold_state !== 'failed') {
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
    // No bank was asked for it. At the first yes the home reads its new total at the next turn.
    if (err.new_total && !first && !rules.asking(booking)) {
      const asks = await newTotal(day, booking, { quiet: quiet && aloud });
      if (aloud) throw agreeAnew(asks);
      return asks;
    }
    await tellUnsure(day, booking, err);
    if (err.left_open && !first && (booking.hold_state === 'failed' || rules.betweenCards(booking))) return afterSilentCard(booking, err.left_open, { aloud });
    // Nobody can say whether the bill it names, or an earlier one, still holds something: that is remembered too.
    const after = await unclaim(booking, { named: err.code === 'HOLD_UNSURE' });
    // Nobody knows yet whether an earlier hold is gone. Only the home that waits for an answer reads that; the clock comes back to the visit.
    if (err.code === 'HOLD_UNSURE' && !aloud) return after || readBooking(booking.id);
    throw err;
  }
  if (asked.failure) {
    const fields = { hold_state: 'failed', hold_failure: asked.failure, hold_expires_at: null, hold_claimed_at: null,
      // Refused to the home's face its time stands. Refused after its bank was silent, by the clock, it only hears of it now.
      hold_fix_by: booking.hold_fix_by && (booking.hold_state === 'failed' || (yes && rules.betweenCards(booking))) ? booking.hold_fix_by : afterSilence(booking, day, rules.betweenCards(booking) ? booking.hold_fix_by : null), invoice_id: null };
    const failed = await patch(booking.id, fields, (q) => own(booking)(q.in('status', rules.ON_ROUTE)));
    // Refused: somebody else has this visit now, and what stood before is theirs to end.
    const since = failed && before ? await letGoBefore(failed, before) : failed;
    // Its bank is still asked about what stood before: no other card can be given yet, so its home hears once that is settled (finishLost).
    const waits = Boolean(since) && rules.waitsForBank(since);
    if (failed && booking.hold_state !== 'failed' && !first) {
      await store.addEvent({ day, booking: failed, actorRole: 'system', kind: 'hold_failed', data: { fix_by: failed.hold_fix_by }, visibleTo: 'both' });
      // Its earlier hold is gone as well, so this is told even to whoever has just read it on the page. Not while its bank only waits for the home.
      if (!waits && (!quiet || (rules.betweenCards(booking) && asked.failure !== 'authentication_required'))) await notices.holdFailed(day, failed).catch(() => {});
      // A card its home is giving right now, and whose bank only wants the home's approval, was refused by nobody: that is no news for the crew.
      if (!quiet || asked.failure !== 'authentication_required') await notices.homeNeedsCard(day, since).catch(() => {});
    }
    return (before ? null : failed) || readBooking(booking.id);
  }
  const kept = await keepHold(day, booking, asked, before);
  // Its bank said yes, and the visit can't take the hold any more: it's let go again. The home that waits hears that the visit changed, never that its card was refused.
  if (aloud && !first && kept?.invoice_id !== asked.invoice.id) throw new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
  return kept;
}

/** What of a visit's bank is still asked, for whoever writes `proposal` anew: it goes on, whatever becomes of the visit. */
const marksOf = (booking) => Object.fromEntries(['letting_go', 'late_holds', 'new_card', 'try', 'swap', 'swap_at', 'gave_back', 'staff_money'].filter((key) => booking.proposal?.[key]).map((key) => [key, booking.proposal[key]]));
/** Another hold beside the one that `letting_go` is about, once each. */
const besides = (booking, one) => [...(booking.proposal?.late_holds || []).filter((other) => other.invoice_id !== one.invoice_id), one];

/**
 * Writes on the visit that the bank is asked to let go of these holds, before anybody asks it: the row then, or null when it kept changing. While another one is being let go they
 * stand beside that, in `proposal.late_holds`: a server from before this knows only the mark, and leaves the rest where it is. `claim`: the claim that ends with it. `silent`: a new card was
 * asked with it, and its bank hasn't said whether it holds (rules.unknownCard). `mine`: only while that claim stands.
 */
async function remember(bookingId, invoices, claim = {}, { silent = false, mine = false } = {}) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only when this one lost a race */
    const now = await readBooking(bookingId);
    if (!now || (mine && now.hold_claimed_at !== claim.hold_claimed_at)) return null;
    const known = [now.proposal?.letting_go?.invoice_id, ...(now.proposal?.late_holds || []).map((one) => one.invoice_id)];
    const late = invoices.filter((invoice) => !known.includes(invoice.id)).map((invoice) => ({ invoice_id: invoice.id, since: nowIso(), cents: invoice.total_cents, ...(silent ? { silent } : {}) }));
    const [first, ...rest] = now.proposal?.letting_go ? [null, ...late] : late;
    const beside = [...(now.proposal?.late_holds || []), ...rest];
    const marks = { ...(first ? { letting_go: { ...first, lost: true } } : {}), ...(beside.length ? { late_holds: beside } : {}) };
    const ends = Object.fromEntries(Object.entries(claim).filter(([key, at]) => at && now[key] === at).map(([key]) => [key, null]));
    const kept = await patch(now.id, { proposal: { ...(now.proposal || {}), ...marks }, ...(invoices.some((invoice) => invoice.id === now.invoice_id) ? { invoice_id: null } : {}), ...ends }, (q) => asRead(now)(mine ? own(now)(q) : q));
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

/**
 * Its earlier card was refused, or its hold let go for another card, and the bank's answer to the new one got lost. The visit still says "nothing is held", which nobody knows any more.
 * So the visit remembers this bill like any hold that is being let go: its page says so from this moment, no other card is asked, and the clock goes on asking. Gone at once: the home may try again.
 */
async function afterSilentCard(booking, invoice, { aloud = false } = {}) {
  const kept = await remember(booking.id, [invoice], { hold_claimed_at: booking.hold_claimed_at }, { silent: true });
  // It can't be written: the claim stays, and with it nobody asks a second card (as in cameTooLate).
  if (!kept) throw store.unavailable('hold_silent', new Error('its visit kept changing'));
  const over = await finishLost(kept, { quiet: true, told: true });
  const now = await readBooking(booking.id);
  if (!aloud) return now;
  if (!over?.gone) throw asksBank(now);
  // Between two cards the clock asks the new one again (runHolds); after a refused one only its home's next yes does.
  throw new CrewDayError(409, 'HOLD_NOT_ASKED', rules.betweenCards(now) ? 'Your bank didn\'t answer, so nothing is held on your new card yet. We ask it again in a few minutes. You don\'t have to do anything.'
    : 'Your bank didn\'t answer, and nothing is held on your card. Please try again.');
}

/** What a visit's card was asked for before this one was refused, an approval as a rule: remembered first, then let go, like any other. */
async function letGoBefore(booking, invoiceId) {
  const { data: invoice, error } = await supabaseAdmin.from('BusinessInvoice').select('id, status, total_cents').eq('id', invoiceId).maybeSingle();
  if (error) throw store.unavailable('hold_before', error);
  if (!invoice || ['void', 'paid'].includes(invoice.status)) return booking;
  const kept = await remember(booking.id, [invoice]);
  // It can't be written now: it counts by its own payment, and the clock lets it go (releaseStrays).
  return kept ? (await finishLost(kept, { told: true }))?.booking || kept : booking;
}

/**
 * Visits whose card was being asked when that came to a stop: a server that went away, or one that couldn't write down what came of it. Whatever the visit doesn't name is
 * remembered first and let go then. A card that is being asked right now is left alone; extra work and a reservation under way have a claim of their own (./claims.js).
 */
async function takeUpClaims() {
  const since = staleBefore();
  const rows = await clock.everyRow(() => supabaseAdmin.from('CrewDayBooking').select('id').or(`hold_claimed_at.lt.${since},charge_claimed_at.lt.${since}`)
    .is('proposal->claim', null).is('extra->claim', null), 'claims_left');
  await clock.through('claims_left', rows, (row) => takeUp(row.id), { ms: RUN_MS, later: later.claims });
}
/** A card was being asked after a refused one, and that server went away. Extra work and a reservation under way have a claim of their own. */
const leftAsking = (b) => rules.cardRefused(b) && Boolean(b.hold_claimed_at) && !claimLive(b.hold_claimed_at) && !b.proposal?.claim && !b.extra?.claim;
/** One of them, by the clock, or sooner where its home asks (./tries.js) or gives another card (useCard). `quiet`: that home reads it on its page. */
async function takeUp(bookingId, { quiet = false } = {}) {
  const booking = await claimToLetGo(bookingId);
  if (!booking) return;
  const left = await leftOpen(booking);
  const claim = { hold_claimed_at: booking.hold_claimed_at, charge_claimed_at: booking.charge_claimed_at };
  // It stays claimed when this can't be written either: the next run comes back to it.
  const kept = left.length ? await remember(booking.id, left, claim, { silent: rules.cardRefused(booking) || rules.betweenCards(booking) }) : null;
  if (kept) await finishLost(kept, { quiet });
  else if (!left.length) {
    const last = await lastHour(booking);
    const free = await (last ? patch : quietPatch)(booking.id, { hold_claimed_at: null, charge_claimed_at: null, ...(last ? { hold_fix_by: last.hold_fix_by } : {}) }, own(booking));
    // Approved with its bank meanwhile, and nobody could write it down: looked at once more (checkCard).
    const now = rules.ON_ROUTE.includes(booking.status) && booking.invoice_id && booking.hold_state !== 'placed' ? await checkCard(booking.id) : free;
    if (!quiet && free && last && now && rules.cardRefused(now)) await notices.holdFailed(last.day, now).catch(() => {});
  }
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
async function askAbout(booking, open) {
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
      const reached = await tellStaff(booking, id, taken);
      if (reached || known !== taken) proposal = lostHolds.withWord(proposal, id, { ...(taken ? { taken_cents: taken } : {}), ...(reached ? { told_at: nowIso(), ...(taken ? { told_cents: taken } : {}) } : {}) });
    } catch (err) {
      logger.warn('crewDay.hold_word_unread', { bookingId: booking.id, error: err.message });
    }
    /* eslint-enable no-await-in-loop */
  }
  return (proposal !== booking.proposal && await patch(booking.id, { proposal }, asRead(booking))) || booking;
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
    const email = await notices.holdUnknown(await store.getDay(booking.crew_day_id), booking, taken, key, { first: !before }).catch(async (err) => {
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
async function allEnded(booking) {
  const [ended, open] = [new Set(), []];
  // Each of them, also where one has to wait for a person: money that was taken for the first never keeps another hold on the card.
  for (const { invoice_id: id } of lostHolds.remembered(booking.proposal)) {
    // eslint-disable-next-line no-await-in-loop -- one, as a rule
    const gone = await endedAtBank(id, booking).catch((err) => {
      logger.warn('crewDay.hold_letting_go', { bookingId: booking.id, invoiceId: id, error: err.message });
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
  const free = proposal !== booking.proposal && await patch(booking.id, { proposal }, asRead(booking));
  if (!free) return booking;
  await tellBack(booking, free);
  return free;
}
/** Of what its bank had taken and that is off the visit now, all went back: its home hears of each. Only whoever has just written that tells it, so it hears once. */
async function tellBack(before, free) {
  const left = new Set(lostHolds.remembered(free.proposal).map((one) => one.invoice_id));
  for (const one of lostHolds.remembered(before.proposal).filter((hold) => hold.taken_cents && !left.has(hold.invoice_id))) {
    await notices.gaveBack(free, one).catch((err) => logger.warn('crewDay.gave_back_untold', { bookingId: free.id, error: err.message })); // eslint-disable-line no-await-in-loop -- one, as a rule
  }
}

/**
 * A visit that let a lost hold go (`letGo`) because it was cancelled or gets another date: only its bank still has to say that nothing stands or was taken.
 * { booking, gone }, or null when the visit changed meanwhile.
 */
async function finishLost(booking, { quiet = false, told = false } = {}) {
  // A card the home gave meanwhile is its card from now on. It is never asked by this: a new hold needs its own yes.
  const { letting_go: _mark, late_holds: _late, new_card: other, ...proposal } = booking.proposal;
  const { gone, ended, open } = await allEnded(booking);
  if (!gone) return { booking: await askAbout(await withoutEnded(booking, ended), open), gone };
  // While its bank was silent this home could give no card. Now it can, and it hears so, with a time of its own: to confirm the card it gave meanwhile, or to give one in place of the card that
  // was refused. `told`: it hears of the refusal at this very moment, and its time has just been set.
  Object.assign(proposal, lostHolds.backOf(lostHolds.remembered(booking.proposal), booking.proposal));
  const needs = !told && rules.cardRefused(booking) && !booking.started_at && !booking.missed_at && !rules.asking(booking);
  const day = needs ? await store.getDay(booking.crew_day_id) : null;
  const free = await patch(booking.id, { ...(other || {}), ...(needs ? { hold_fix_by: afterSilence(booking, day, booking.hold_fix_by), ...(other ? { hold_failure: again.CONFIRM } : {}) } : {}), proposal: Object.keys(proposal).length ? proposal : null }, asRead(booking));
  if (free) await tellBack(booking, free);
  if (!quiet && free && needs) await notices.holdFailed(day, free).catch(() => {});
  return free && { booking: free, gone };
}
/**
 * Its day is decided, and its bank hasn't said whether the hold that another card was to replace is gone: nobody counts on that hold any more. It is asked about as one that is lost (finishLost), the
 * home keeps its place until the time of its change, and confirms the new card once its bank has answered. Null when the visit changed meanwhile.
 */
async function notCounted(booking, day) {
  const until = swapped(booking, day);
  const kept = await patch(booking.id, { ...FREE, hold_state: 'failed', hold_failure: again.CONFIRM, hold_fix_by: until,
    proposal: { ...booking.proposal, letting_go: { ...booking.proposal.letting_go, lost: true }, ...swapMark(booking, until) } }, (q) => asRead(booking)(unclaimed('hold_claimed_at')(unclaimed('charge_claimed_at')(q.eq('status', 'booked')))));
  if (!kept) return null;
  await store.addEvent({ day, booking: kept, actorRole: 'system', kind: 'hold_failed', data: { fix_by: until, confirm: true }, visibleTo: 'both' });
  await notices.homeNeedsCard(day, kept).catch(() => {});
  return kept;
}
/**
 * Lets a visit's hold go and waits for the bank to say so: { booking, gone }, or null when the visit changed meanwhile. Until it is gone the hold stays on record
 * with `proposal.letting_go`, so that nobody asks for a second one; the clock asks again (./askDate.js, finishMoves). `card`: the one that takes its place. It waits in
 * `proposal.new_card` and is the visit's own once the first hold is gone.
 */
async function letGoForSure(given, { card = null, lost = false, all = false, quiet = false } = {}) {
  let booking = given;
  // A server from before `late_holds` finished the mark and left what stood beside it: that is the mark now.
  if (!booking.proposal?.letting_go && booking.proposal?.late_holds?.length) {
    const [one, ...rest] = booking.proposal.late_holds;
    const { late_holds: _late, ...proposal } = booking.proposal;
    booking = await patch(booking.id, { proposal: { ...proposal, letting_go: { ...one, lost: true }, ...(rest.length ? { late_holds: rest } : {}) } }, asRead(given));
    if (!booking) return null;
  }
  // Its hold is off the visit already, and only the mark is left: also one that wasn't lost, or no card would ever be asked again.
  if (booking.hold_state !== 'placed' && booking.proposal?.letting_go) return finishLost(booking, { quiet });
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
  Object.assign(proposal, lostHolds.backOf(lostHolds.remembered(now.proposal), now.proposal));
  // The home gave another card and waited in vain for its bank: it says yes once more, and nothing is asked by itself (the owner of payments, December 30).
  const confirms = wasLost || Boolean(other && !card);
  const day = confirms || card ? await store.getDay(now.crew_day_id) : null;
  // Its new card is asked at once, and until that one holds the visit says since when it has to (rules.betweenCards).
  const between = !confirms && card && await holdsNow(now, day) ? swapped(now, day) : null;
  const until = between || (confirms && other ? afterSilence(now, day, swapped(now, day)) : null);
  if (until) Object.assign(proposal, swapMark(now, until));
  // One that was let go leaves its place to the next. One that was lost leads to its household, which confirms its card again.
  const then = confirms ? { hold_state: 'failed', hold_failure: other ? again.CONFIRM : again.LOST, hold_fix_by: until || (wasLost ? confirmBy(now, day) : fixBy(now, day)),
    ...(also.length ? { extra: { ...now.extra, holds: rules.extraHolds(now).filter((hold) => !also.includes(hold.invoice_id)) } } : {}) } : { hold_state: null, hold_failure: null, hold_fix_by: between };
  const free = await patch(now.id, { ...(other || {}), invoice_id: null, hold_expires_at: null, ...then, proposal: Object.keys(proposal).length ? proposal : null }, (q) => asRead(now)(invoice ? q.eq('invoice_id', invoice) : q.is('invoice_id', null)));
  if (free) await tellBack(now, free);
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
  // Its own sales tax is asked for that date first, and goes into the write that moves it. Its hold never goes along: that bill is for the earlier date for good.
  const tax = await require('./workTax').onDate(day, booking, fields);
  const own = require('./workTax').hasOwn(booking);
  fields = { ...fields, ...tax.fields }; // eslint-disable-line no-param-reassign
  const next = { ...booking, ...fields };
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
    if (!tax.same) return { booking: (await askAnew(now, day).catch(() => null)) || now };
    return { booking: apart && soon ? (await placeHold(now, day, { yes: agreed }).catch(() => null)) || now : now };
  }
  // Never two holds: the one that stands goes first, and nothing moves before the bank has said that it is gone.
  const free = await letGoForSure(booking);
  if (!free) return { failure: 'busy' };
  if (!free.gone) return { failure: 'bank', booking: free.booking };
  // The bank took its time: whether the home's yes from then still allows this is asked now, right before anything moves or a card is asked.
  if (covered && !await covered(free.booking)) return { failure: 'yes', booking: free.booking };
  // With its own sales tax the visit moves first also where no card was asked yet: a bill is written for the date the visit has.
  if (booking.hold_state === 'placed' || own) {
    const { letting_go: _gone, late_holds: _late, new_card: _card, ...kept } = fields.proposal || {};
    const moved = await patch(booking.id, { ...fields, proposal: { ...kept, ...(free.booking.proposal?.gave_back ? { gave_back: free.booking.proposal.gave_back } : {}) }, hold_attempts: (free.booking.hold_attempts || 0) + 1 }, (q) => asRead(free.booking)(q.eq('status', 'booked').is('started_at', null)));
    // It has its new time from here on, whatever its card says: one that is refused is repaired as after any refused hold.
    // Changed by then: the visit has its new time all the same, and its home confirms the card.
    // One with its own sales tax keeps its new time also where nothing could be asked: the clock does it then.
    return moved ? { booking: await placeHold(moved, day, { yes: agreed }).catch((err) => { if (!own && err.code !== 'QUOTE_CHANGED') throw err; return readBooking(moved.id); }) || moved } : { failure: 'busy' };
  }
  const claimed = await patch(booking.id, { hold_claimed_at: nowIso(), hold_attempts: (booking.hold_attempts || 0) + 1 }, (q) => asRead(booking)(unclaimed('hold_claimed_at')(q.eq('status', 'booked').is('started_at', null))));
  if (!claimed) return { failure: 'busy' };
  let asked;
  try {
    asked = await authorize(day, { ...claimed, ...fields });
  } catch (err) {
    // What its bank did with the new one isn't known, so nothing moves before it has spoken, like where an earlier hold has to go first.
    const now = err.left_open ? await afterSilentCard(claimed, err.left_open) : await unclaim(claimed);
    if (err.left_open && now.proposal?.letting_go) return { failure: 'bank', booking: now };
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
    const settled = ['paid', 'refunded'].includes(booking.status);
    // Of a visit that goes on, what was paid goes back only where its lower price says so (./again.js, goesBack). One that is over gives back all of it.
    const goesOn = ['done', 'payment_failed'].includes(booking.status);
    const apart = settled ? [] : rules.extraHolds(booking).filter((hold) => !hold.paid || !goesOn || again.goesBack(booking).includes(hold));
    const held = apart.filter((hold) => !hold.paid).map((hold) => hold.invoice_id);
    // One that was paid stays on the visit until its money is back: taken off before that, its home would pay it beside the whole.
    const kept = [];
    const stays = [];
    const without = (extra) => ({ ...extra, holds: (extra?.holds || []).filter((h) => kept.includes(h.invoice_id) || !apart.some((one) => one.invoice_id === h.invoice_id)) });
    // An extra already charged (the visit's own card was refused after it) is given back in full, once.
    const end = async (invoiceId) => {
      const paid = await closeInvoice(invoiceId);
      const payment = paid?.payment_id ? await rail().readPayment(paid.payment_id) : null;
      // All of it is back already, for one by a dispute that Stripe calls lost: a refund would give it a second time.
      if (payment && (payment.refunded_amount || 0) >= payment.amount_total) return;
      if (paid) await require('../paymentRefundService').create({ paymentId: paid.payment_id, amount: null, reason: 'other', actorId: null, actorMode: 'policy', requestId: backId(paid.id), description: 'Crew Day extra work given back' });
    };
    /* eslint-disable no-await-in-loop -- a few, one after the other */
    for (const hold of apart.filter((one) => one.paid)) {
      kept.push(hold.invoice_id);
      // One that fails, or can't be read, keeps no other from starting, and waits itself.
      try {
        const turnedAway = await end(hold.invoice_id).then(() => false, (err) => { if (err.code !== TURNED_AWAY) throw err; return true; });
        if (await isBack(hold.invoice_id)) {
          kept.pop();
          await toldBack(booking, hold.invoice_id, hold.amount_cents);
        } else if (turnedAway || await refusedForGood(hold.invoice_id)) stays.push(hold.invoice_id);
      } catch (err) {
        logger.warn('crewDay.extra_back_waits', { bookingId: booking.id, error: err.message });
      }
    }
    /* eslint-enable no-await-in-loop */
    if (stays.length && goesOn) await staysPaid(booking.id, stays);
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

/** What a home paid for extra work of a visit that is called off or isn't paid yet, and its bank gave back or a part of it: the visit names only the rest by then (lessOfIt), or nothing. */
const wasBack = (b, bill) => (['cancelled', 'done', 'payment_failed'].includes(b.status) && b.invoice_id !== bill && b.proposal?.gave_back?.extras?.[bill]) || 0;
/**
 * Nothing of a visit that goes on is being paid right now: no claim, no other card or bank account, and the bank isn't taking its bill. One that only waits for its home's approval holds nothing up: for another sum
 * than `next`, as the visit will be, has left to pay, it is never taken (mayCapture), and the next charge closes it and asks anew.
 */
async function nothingRuns(next) {
  if (next.status === 'cancelled') return true;
  if (next.charge_claimed_at || next.hold_claimed_at || again.firstOpen(next) || await require('./debits').underWay(next.id)) return false;
  const bill = next.invoice_id ? await rail().readInvoice(next.invoice_id) : null;
  if (!bill || bill.total_cents === rules.basePart(next).price_cents) return true;
  const payment = bill.payment_id ? await rail().readPayment(bill.payment_id) : null;
  return bill.status !== 'paid' && (!payment || [...OVER, 'authorize_pending', 'authorized'].includes(payment.payment_status));
}
/**
 * That dispute was won later, so the money is with us again: the visit names all that isn't back now, as before the loss, and says no longer that it went back. Of a visit that is called off it goes back from
 * then on as any other (letGo, and the clock), and staff read it on their list until it has. Of one that isn't paid yet it counts toward the price, and its home is asked anew, once nothing is being paid there
 * (the clock comes again). Changes nothing where the visit names it all. Answers the visit.
 */
async function namedAgain(payment) {
  const { crew_day_booking_id: id, invoice_id: bill } = payment.metadata;
  const before = await readBooking(id);
  if (!before || !wasBack(before, bill)) return before;
  // Its bill is paid again first: of one that is void nothing is asked for (letGo).
  await require('../paymentRefundService').reopenInvoiceAfterLateWin(payment);
  const invoice = await rail().readInvoice(bill);
  const written = await writeOn(id, async (now) => {
    // As it is at this moment: somebody may have given it back by hand.
    const fresh = await rail().readPayment(payment.id);
    const back = fresh.refunded_amount || 0;
    const left = fresh.amount_total - back;
    const had = rules.extraHolds(now).find((hold) => hold.invoice_id === bill);
    if (fresh.dispute_status !== 'won' || left <= 0 || !wasBack(now, bill) || (had && (!had.paid || had.amount_cents >= left))) return null;
    const work = (now.line_items || []).find((item) => item.kind === 'extra' && item.price_cents === fresh.amount_total);
    const hold = { ...(had || { id: work?.id || bill, label: work?.label || 'Extra work', invoice_id: bill, paid: true }), amount_cents: left, tax_cents: Math.round(((invoice?.tax_cents || 0) * left) / fresh.amount_total) };
    const { [bill]: _was, ...others } = now.proposal.gave_back.extras;
    const extras = back > 0 ? { ...others, [bill]: back } : others;
    const { gave_back: { extras: _all, ...gone }, ...rest } = now.proposal;
    const proposal = Object.keys(extras).length ? { ...rest, gave_back: { ...gone, extras } } : gone.early ? { ...rest, gave_back: { at: gone.at } } : rest;
    const extra = { ...now.extra, holds: [...rules.extraHolds(now).filter((one) => one.invoice_id !== bill), hold] };
    if (!await nothingRuns({ ...now, extra })) return null;
    return { extra, proposal: now.status === 'cancelled' || again.payOf(now)?.approved ? proposal : again.withPay({ proposal }, { unasked: true }) };
  });
  return written || readBooking(id);
}
/**
 * What of a payment that we won back later its home must still get, and no clock gives it: the visit was paid in full without it, or is called off and doesn't know of it. Of one that the visit
 * names, what was back when the visit was charged for all of its work. In cents.
 */
function leftToStaff(b, p) {
  const bill = p.metadata.invoice_id;
  const back = p.refunded_amount || 0;
  if (p.dispute_status !== 'won') return 0;
  if (['paid', 'refunded'].includes(b.status)) return Math.max(0, (invoicesOf(b).includes(bill) ? b.proposal?.gave_back?.extras?.[bill] || 0 : p.amount_total) - back);
  return b.status !== 'cancelled' || wasBack(b, bill) || invoicesOf(b).includes(bill) || lostHolds.remembered(b.proposal).some((one) => one.invoice_id === bill) ? 0 : p.amount_total - back;
}
/**
 * What a home is owed after such a win, for staff: { cents, how, person }. `how`: paymentRefundService.goesOn, null where nothing goes out by itself. `payment`: its number at Stripe, where a person gives it
 * back. `paid`: the visit was paid without it. `counts`: it isn't paid yet, and this counts toward it. Null where nothing is owed.
 */
async function owedAfterWin(payment) {
  const { crew_day_booking_id: id, invoice_id: bill } = payment.metadata;
  const booking = await readBooking(id);
  if (!booking) return null;
  const mine = leftToStaff(booking, payment);
  if (mine > 0) {
    const { how, person, asks } = await howBack(payment);
    return { cents: mine, how: asks ? null : how, person, payment: payment.stripe_payment_intent_id, paid: booking.status !== 'cancelled' };
  }
  const cents = payment.amount_total - (payment.refunded_amount || 0);
  if (cents <= 0 || !(wasBack(booking, bill) || (booking.status === 'cancelled' && rules.extraHolds(booking).some((hold) => hold.paid && hold.invoice_id === bill)))) return null;
  return booking.status === 'cancelled' ? { cents, ...await howBack(payment) } : { cents, counts: true };
}
/** The payments of visits that we lost in a dispute and won later, less those that are back. */
const wonLater = async () => (await clock.everyRow(() => supabaseAdmin.from('Payment').select('id, metadata, amount_total, refunded_amount, payment_status, dispute_status, dispute, stripe_payment_intent_id').eq('dispute_status', 'won').not('metadata->>crew_day_booking_id', 'is', null), 'extras_won'))
  .filter((p) => (p.refunded_amount || 0) < p.amount_total && require('../disputeDesk').wonLate(p.dispute));
/** Those of them that only a person can give back, for staff's list, each visit once: [{ booking, owed }], `owed` as owedAfterWin answers for each of its payments. One whose refund is on its way isn't there. */
async function wonForStaff() {
  const won = await wonLater();
  const { data, error } = await store.inParts([...new Set(won.map((p) => p.metadata.crew_day_booking_id))], 100, (some) => supabaseAdmin.from('CrewDayBooking').select('*').in('id', some));
  if (error) throw store.unavailable('won_visits', error);
  const left = (b) => won.filter((p) => String(p.metadata.crew_day_booking_id) === String(b.id) && leftToStaff(b, p) > 0);
  const each = await Promise.all(data.map(async (booking) => ({ booking, owed: (await Promise.all(left(booking).map(owedAfterWin))).filter((one) => one?.payment && !one.how) })));
  return each.filter((one) => one.owed.length);
}
/** How what was paid on this payment goes back to the home of a visit that is called off: { how, person, asks }. `asks`: no refund is on record yet, and the clock asks for it (runCharges, `over`). */
async function howBack(payment) {
  const refunds = require('../paymentRefundService');
  const { data, error } = await supabaseAdmin.from('PaymentRefundRequest').select('id, status, provider_status, provider_started_at, provider_refund_id').eq('payment_id', payment.id).eq('operation', 'refund');
  if (error) throw store.unavailable('extra_back', error);
  const open = data.find((one) => ['pending', 'requires_action'].includes(one.status));
  if (open) return { how: refunds.goesOn(open), person: refunds.waitsForPerson(open) };
  return data.some((one) => one.id === backId(payment.metadata.invoice_id)) ? { how: null, person: false } : { how: 'soon', person: false, asks: true };
}
/**
 * A dispute about a home's payment was won. A visit that was called off could ask for no refund of what was paid for extra work while it was open, and after a loss it names that money no longer: it asks for it
 * now, with the same checks as ever (letGo). One that isn't paid yet counts it again (namedAgain). Of any other visit only a refund that was decided goes on (./giveBack.js). Never throws: what fails here, the
 * clock asks for again (runCharges, `won` and `over`).
 */
async function backAfterWin(payment) {
  try {
    const booking = await namedAgain(payment);
    if (booking?.status === 'cancelled' && rules.extraHolds(booking).some((hold) => hold.paid && hold.invoice_id === payment.metadata.invoice_id)) await letGo(booking);
    else if (booking && require('./giveBack').pending(booking)) await require('./giveBack').goOn(booking.id);
  } catch (err) {
    logger.warn('crewDay.extra_back_after_win_waits', { paymentId: payment.id, error: err.message });
  }
}

/** The one refund of an extra that was paid, by its bill. */
const backId = (invoiceId) => rail().uuidFrom(`crew-day-extra-back:${invoiceId}`);
/** Whether all that was paid on this bill has gone back. */
async function isBack(invoiceId) {
  const invoice = await rail().readInvoice(invoiceId);
  const payment = invoice?.payment_id ? await rail().readPayment(invoice.payment_id) : null;
  return !payment || (payment.refunded_amount || 0) >= payment.amount_total;
}
/** A payment that its home's bank disputes is turned away before there is any record of a refund. */
const TURNED_AWAY = 'DISPUTED';
/** The one refund of this bill has ended without giving anything back: nothing tries it again. One that Stripe refuses for now stays open, and isn't that. */
async function refusedForGood(invoiceId) {
  const { data, error } = await supabaseAdmin.from('PaymentRefundRequest').select('status').eq('id', backId(invoiceId)).maybeSingle();
  if (error) throw store.unavailable('extra_back', error);
  return ['failed', 'canceled'].includes(data?.status);
}
/** Of a visit that is over: some extra work it paid for has no refund on record yet. */
async function notBegun(booking) {
  const ids = rules.extraHolds(booking).filter((hold) => hold.paid).map((hold) => backId(hold.invoice_id));
  const { data, error } = await supabaseAdmin.from('PaymentRefundRequest').select('id').in('id', ids);
  if (error) throw store.unavailable('extra_back', error);
  return data.length < ids.length;
}
/** Written on the visit as it is now, again when something else was written in between. `change` answers null to leave it. What it reads on its way counts only while the visit is still the same. */
async function writeOn(bookingId, change) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only when this one lost a race */
    const now = await readBooking(bookingId);
    const fields = now && await change(now);
    if (!fields) return null;
    const done = await patch(bookingId, fields, asRead(now));
    if (done) return done;
    /* eslint-enable no-await-in-loop */
  }
  throw store.unavailable('visit_write', new Error('it kept changing'));
}
/** Told once, whoever finds it: the visit names that payment no longer, and remembers that it was paid and went back, so that nobody reads that nothing was ever charged (./again.js, gaveBack). */
async function toldBack(booking, invoiceId, cents, said = { id: invoiceId, cents }) {
  await writeOn(booking.id, (now) => {
    const before = now.proposal?.gave_back;
    if (before?.extras?.[invoiceId] >= cents) return null;
    // `early`: its bank took money too early as well, and that has words for all of it.
    return { proposal: { ...(now.proposal || {}), gave_back: { ...before, ...(before && !before.extras ? { early: true } : {}), at: nowIso(), extras: { ...before?.extras, [invoiceId]: cents } } } };
  });
  await store.addEvent({ id: rail().uuidFrom(`crew-day-extra-back-told:${said.id}`), day: { id: booking.crew_day_id }, booking, actorRole: 'system', kind: 'refunded', data: { amount_cents: said.cents, total_cents: cents }, visibleTo: 'both' });
}
/** Its bank doesn't give these back: from here on they count as paid toward the price (./again.js, dueNow). The decision to give them back comes off in the same write, so no later turn begins anew. */
const staysPaid = (bookingId, bills) => writeOn(bookingId, (now) => ({ proposal: again.withPay(now, { stays: [...new Set([...(again.payOf(now)?.stays || []), ...bills])],
  gives_back: (again.payOf(now)?.gives_back || []).filter((bill) => !bills.includes(bill)) }) }));
/** What came back of one paid extra of a visit that isn't paid, whoever gave it back: it counts for so much less, and once all of it is back the visit names it no longer. What is due has changed, so its home is asked anew. */
async function extraCameBack(booking, payment) {
  await lessOfIt(booking, payment);
  // Paid in that very moment: then it is money back of a paid visit.
  if (['paid', 'refunded'].includes((await readBooking(booking.id))?.status)) await onRefundRecorded(payment);
}
async function lessOfIt(booking, payment) {
  const bill = payment.metadata.invoice_id;
  const hold = rules.extraHolds(booking).find((one) => one.invoice_id === bill && one.paid);
  const left = payment.amount_total - (payment.refunded_amount || 0);
  if (!hold || left >= hold.amount_cents) return;
  if (left <= 0) await toldBack(booking, bill, payment.amount_total);
  else await toldBack(booking, bill, payment.refunded_amount, { id: `${bill}:${payment.refunded_amount}`, cents: hold.amount_cents - left });
  await writeOn(booking.id, (now) => {
    if (['paid', 'refunded'].includes(now.status)) return null;
    const holds = rules.extraHolds(now).flatMap((one) => (one.invoice_id !== bill ? [one] : left <= 0 ? [] : [{ ...one, amount_cents: left, tax_cents: Math.round((one.tax_cents * left) / one.amount_cents) }]));
    return { extra: { ...now.extra, holds }, ...(['done', 'payment_failed'].includes(now.status) && !again.payOf(now)?.approved ? { proposal: again.withPay(now, { unasked: true }) } : {}) };
  });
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
  // Also where none of it is held any more: what was paid for extra work and went back is off the visit in this same write.
  return { ...FREE, ...(without && rules.extraHolds(now).length ? { extra: without(now.extra) } : {}), proposal: { ...rest, ...marks } };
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
  // A note the crew wrote while the bank was asked stays.
  let held = null;
  for (let attempt = 0; attempt < 5 && !held; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only when something else was written on the visit in between */
    const now = await readBooking(booking.id);
    if (!now || now.hold_claimed_at !== claimed.hold_claimed_at || now.extra?.id !== hold.id || now.extra.status !== 'open') break;
    held = await patch(booking.id, { ...fields, extra: { ...fields.extra, ...(now.extra.note ? { note: now.extra.note } : {}), holds }, hold_claimed_at: null }, (q) => asAgreed(own(claimed)(guard(q.in('status', rules.ON_ROUTE).eq('price_cents', booking.price_cents).eq('updated_at', now.updated_at)))));
    /* eslint-enable no-await-in-loop */
  }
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
  if (booking.status === 'payment_failed') nothingToPay(booking);
  // Lost, and nobody has seen it yet: found now, so that this card can take its place at once.
  if (rules.ON_ROUTE.includes(booking.status) && (await heldByNothing([booking])).length) booking = await correctHold(booking, { asRead: true });
  if (!booking) throw busyNow();
  // Its last card was being asked when that server went away: first what its bank knows of that one.
  if (leftAsking(booking)) {
    await takeUp(booking.id, { quiet: true });
    booking = await readBooking(booking.id);
    if (leftAsking(booking) || claimLive(booking.hold_claimed_at)) throw busyNow();
  }
  // Its new card was asked, and its bank hasn't said whether it holds: no other one is asked before that.
  if (rules.betweenCards(booking)) throw asksBank(booking);
  // An earlier hold was lost, and its bank hasn't said that nothing stands or was taken: it is asked once more, and before that no other card is.
  if (booking.proposal?.letting_go?.lost || booking.proposal?.late_holds) {
    const free = await letGoForSure(booking, { quiet: true });
    if (!free?.gone) throw asksBank(free?.booking || booking);
    ({ booking } = free);
  }
  // The same card, after its bank was asked to approve it: the home may have done that, with the answer lost. Its bank is asked about that hold first, and a new one is only needed where it doesn't stand.
  if (rules.ON_ROUTE.includes(booking.status) && booking.hold_state === 'failed' && booking.hold_failure === 'authentication_required' && booking.invoice_id && booking.payment_method_id === card.payment_method_id) {
    const now = await checkCard(booking.id);
    if (now?.hold_state === 'placed') return { booking: now, approve: null };
    if (now && isMeant({ ...booking, hold_attempts: now.hold_attempts }, now)) booking = now;
  }
  if (rules.ON_ROUTE.includes(booking.status) && booking.hold_state === 'placed') return swapCard(booking, day, card, checked, agreed);
  // Finished work with an earlier payment still open: its bank is asked about that one first, and this card only takes its place once that one is gone (charge).
  if (booking.status === 'payment_failed' && booking.invoice_id && booking.payment_method_id !== card.payment_method_id) return afterCharge(await charge(booking, { reason: 'new_card', quiet: true, card: { ...card, yes: again.yesTo(booking, card.payment_method_id) } }), day);
  // Finished work: this card, given now, is the yes to be charged what is due. It stays on record until the bank has answered.
  const yes = booking.status === 'payment_failed' ? { proposal: again.withPay(booking, { approved: again.yesTo(booking, card.payment_method_id) }) } : {};
  // Only on the visit as it was when its home said yes: another card may have taken its place since (./paymentYes.js, take).
  // A card that can't be held yet is no refused one any more: it is saved, under the yes it was given with.
  const waits = rules.ON_ROUTE.includes(booking.status) && booking.hold_state === 'failed' && !await holdsNow(booking, day) ? { hold_state: null, hold_failure: null, hold_fix_by: null } : {};
  // A new total: its agreement shows the words of this yes from here on, and no longer the earlier sum.
  const anew = booking.hold_failure === again.TOTAL && agreed?.text ? { consent_text: agreed.text, consent_at: nowIso() } : {};
  const current = await patch(booking.id, { ...card, ...yes, ...waits, ...anew }, (q) => asRead({ ...booking, hold_attempts: given.hold_attempts })(unclaimed('charge_claimed_at')(unclaimed('hold_claimed_at')(q.eq('status', booking.status).eq('price_cents', booking.price_cents)))));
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
    throw new CrewDayError(402, 'CARD_DECLINED', `${cards.label(current)} was declined. ${again.nothing(current)} ${gone ? 'The earlier hold is gone too, so this visit needs a card that works. ' : ''}Try another card.`);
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
  // As it is now: paid or cancelled meanwhile, there is nothing to approve. Nor for a card, a sum or a bill that another press has changed since this one read the visit.
  if (claimed.status !== current.status || !isMeant(current, claimed) || ![...rules.ON_ROUTE, 'payment_failed'].includes(claimed.status)) {
    await unclaimQuietly(claimed);
    throw busyNow();
  }
  const { sheet, invoice } = await authorize(day, { ...current, hold_claimed_at: claimed.hold_claimed_at }, { onSession: true }).catch(async (err) => {
    if (err.new_total && rules.ON_ROUTE.includes(claimed.status) && !rules.asking(claimed)) throw agreeAnew(await newTotal(day, claimed, { quiet: true }));
    await tellUnsure(day, claimed, err);
    await unclaimQuietly(claimed);
    throw err;
  });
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
  // Another check, or the webhook, may write the bank's yes in the same moment, and then this one can't. Where it is written the check goes on, under the claim like any other.
  await stripeService().syncPaymentAuthorizationStatus(invoice.payment_id).catch(async (err) => {
    const now = await rail().readPayment(invoice.payment_id).catch(() => null);
    if (now?.payment_status !== 'authorized') throw err;
  });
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
  // What was paid goes back first, or is all of it: no hold is taken beside that.
  if (again.dueNow(booking).state !== 'amount') return false;
  const extra = rules.extraHolds(booking).find((h) => h.invoice_id === invoice.id);
  if (!extra) {
    // The visit's own hold, after every extra's: the home is paid with it. Never an earlier total: the charge lets such a
    // hold go and asks for the one agreed.
    if (booking.invoice_id !== invoice.id || invoice.total_cents !== rules.basePart(booking).price_cents || rules.extraHolds(booking).some((h) => !h.paid) || !sameAgreement(invoice, booking)) return false;
    // While a debit of its bank account is under way, or arrived, this hold is only the cover.
    if (await require('./debits').underWay(booking.id)) return false;
    // Nor for extra work once the whole visit costs less than what is held for it: those holds are let go first (charge).
  } else if (invoice.total_cents !== extra.amount_cents || rules.basePart(booking).price_cents < 0) return false;
  return reviewed(booking);
}

/** The same, as the rail asks it for a bill with terms. An older Crew Day, without this, can't answer for one. */
const mayCaptureVisit = async (invoice) => invoice?.crew_visit_terms?.v === 1 && mayCapture(invoice);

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
async function claimCharge(booking, card = null) {
  // Another card came: from here on the visit says that its earlier payment is being asked about (./again.js, firstOpen).
  const first = card ? { proposal: again.withPay(booking, { first: { invoice_id: booking.invoice_id, at: nowIso(), tries: booking.charge_attempts || 0 } }) } : {};
  return patch(booking.id, { charge_claimed_at: nowIso(), charge_attempts: (booking.charge_attempts || 0) + 1, ...first },
    (q) => (card ? asRead(booking) : (same) => same)(asMeant(booking)(unclaimed('hold_claimed_at')(unclaimed('charge_claimed_at')(q.in('status', ['done', 'payment_failed']).is('proposal->letting_go->lost', null))))));
}

/** The visit couldn't be claimed for another card. Its earlier payment has paid meanwhile: then that is the news, and the card wasn't used. */
async function paidFirst(row) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const now = await readBooking(row.id); // eslint-disable-line no-await-in-loop -- the next try only when something else changed the visit in between
    if (now?.status !== 'paid' || now.invoice_id !== row.invoice_id) break;
    const said = again.firstPaid(now) ? now : await patch(now.id, { proposal: again.withPay(now, { first: { invoice_id: now.invoice_id, at: nowIso() } }) }, asRead(now)); // eslint-disable-line no-await-in-loop
    if (said) return said;
  }
  throw busyNow();
}

/** Its bank has said that the earlier payment is gone: only now is the other card the visit's, with its home's yes, to the sum its page showed at that tap. That stays on record until the bank has answered. */
async function newCard(booking, { yes, ...card }) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only when something else was written on the visit in between */
    const now = await readBooking(booking.id);
    if (now?.status !== 'payment_failed' || now.charge_claimed_at !== booking.charge_claimed_at || now.price_cents !== booking.price_cents) break;
    const ours = await patch(now.id, { ...card, invoice_id: null, hold_state: null, hold_expires_at: null,
      proposal: again.withPay(now, { first: null, approved: { ...yes, tries: (now.charge_attempts || 1) - 1 } }) }, asRead(now));
    if (ours) return ours;
    /* eslint-enable no-await-in-loop */
  }
  throw new Error('the visit changed before its new card was written');
}

/** What the household agreed to when it reserved is exactly what is due. */
async function reservedFor(booking) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('booking_id', booking.id).eq('kind', 'quote_accepted').order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw store.unavailable('reserved_for', error);
  return data?.data?.total_cents === booking.price_cents;
}
/**
 * The one check right before any card is asked for finished work, for the visit's own part and for an extra's: the visit as it is this moment asks for exactly the sum its home said yes to,
 * on this very card, or for the one it reserved for. Whatever changed since, and whatever the charge began as: otherwise no card is asked, and its home is, with the sum of now (waitForYes).
 */
async function agreedNow(booking) {
  const now = await readBooking(booking.id);
  if (now?.charge_claimed_at !== booking.charge_claimed_at) throw new Error('somebody else is charging this visit by now');
  if (now.payment_method_id !== booking.payment_method_id || now.price_cents !== booking.price_cents || rules.basePart(now).price_cents !== rules.basePart(booking).price_cents) return false;
  if (again.firstOpen(now) || again.dueNow(now).state !== 'amount') return false;
  return again.approved(now) || (now.status === 'done' && again.asReserved(now) && reservedFor(now));
}
/** Something has to go before anything is taken: what its lower price gives back, or a hold that is more than what is left to pay. */
function mustLetGo(b) {
  const { state } = again.dueNow(b);
  const held = rules.extraHolds(b).some((hold) => !hold.paid);
  return state === 'back' || (held && rules.basePart(b).price_cents < again.LEAST) || (state === 'nothing' && (held || Boolean(b.invoice_id)));
}
/** Still being taken when we last looked: finished as that before anything else is asked. */
const beingTaken = async (invoice) => Boolean(invoice?.payment_id) && (await rail().readPayment(invoice.payment_id))?.payment_status === 'capture_pending';

/**
 * Charges a finished home now: its hold, or its saved card when that was never held and the sum is the one it reserved for. A card that was held once is asked anew
 * only with its household's yes (./again.js); without it the visit waits. Answers the booking as it is after.
 */
async function charge(row, { reason = 'due', quiet = false, card = null, once = true } = {}) {
  let booking = await claimCharge(row, card);
  if (!booking) return card ? paidFirst(row) : readBooking(row.id);
  const day = await store.getDay(booking.crew_day_id);
  // Its own claim alone: somebody else may have it by now.
  const freed = () => unclaimCharge(booking);
  // The clock read it a while ago: a problem or a later time since then goes first.
  if (booking.problem_status === 'open' || (reason === 'due' && !reviewed(booking))) return await freed() || readBooking(booking.id);
  // Done now, before anything is taken, and then the charge begins anew, once. What can't be done, or read, yet waits for the clock: nothing is offered to pay meanwhile (./again.js, dueNow).
  if (mustLetGo(booking)) {
    if (!await freed()) return readBooking(booking.id);
    // A price that was lowered this moment has let go already (chargeLower).
    if (reason !== 'lowered') await letGo(booking);
    let now = await readBooking(booking.id);
    if (again.dueNow(now).state !== 'back') now = await settled(now);
    if (!['done', 'payment_failed'].includes(now?.status)) return now;
    if (once && !mustLetGo(now)) return charge(now, { reason, quiet, card, once: false });
    // Its claim was given up above and may be somebody else's by now, so nothing is written here.
    await tellStuck(day, now, again.dueNow(now).state === 'back' ? 'what was paid for extra work is still on its way back' : 'more is held than is due');
    return now;
  }
  if (again.dueNow(booking).state === 'nothing') return paidByExtras(day, booking);
  // `card` came with this charge and isn't the visit's yet: while an earlier payment is looked at no card is asked. The new one takes its place first (newCard), or its home is asked again.
  let waiting = Boolean(card);
  const mayAsk = async () => !waiting && agreedNow(booking);
  const held = again.heldCents(booking);
  try {
    for (const hold of rules.extraHolds(booking).filter((h) => !h.paid)) {
      const refused = await chargeExtra(day, booking, hold, mayAsk); // eslint-disable-line no-await-in-loop -- one card at a time
      if (refused) {
        // What is left to pay becomes one charge, for the next card: this extra joins the visit's own part again.
        await closeInvoice(booking.invoice_id);
        await mustBeGone(booking, booking.invoice_id);
        await patchExtra(booking.id, (extra) => ({ ...extra, holds: extra.holds.filter((h) => h.id !== hold.id) }));
        if (waiting) {
          booking = await newCard(booking, card); // eslint-disable-line no-await-in-loop
          waiting = false;
          continue; // eslint-disable-line no-continue
        }
        if (refused === again.WHY.ended) return await waitForYes(day, booking, held);
        return await chargeFailed(day, booking, refused, { reason, quiet });
      }
    }
    // The home's bank account pays in place of the hold, or is under way (./debits.js).
    if (await require('./debits').takes(booking)) return await freed() || await readBooking(booking.id);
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
      if (waiting) {
        booking = await newCard(booking, card);
        waiting = false;
      }
      if (!await mayAsk()) return await waitForYes(day, booking, held);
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
    else if (!await mayAsk()) return again.WHY.ended;
    else {
      // A card given since the charge failed pays for all of it; until then the extra's own card is the one agreed to.
      const part = extraPart(booking, booking.status === 'payment_failed' ? { ...hold, card: null } : hold);
      const asked = await authorize(day, part, { part: true });
      if (asked.failure) return asked.failure;
      await patchExtra(booking.id, (extra) => ({ ...extra, holds: extra.holds.map((h) => (h.id === hold.id ? { ...h, invoice_id: asked.invoice.id, expires_at: asked.payment.authorization_expires_at,
        // It is on this card from now on, whatever card held it before.
        on: { payment_method_id: part.payment_method_id, card_brand: part.card_brand, card_last4: part.card_last4 }, ...(booking.status === 'payment_failed' ? { card: null } : {}) } : h)) }));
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
const tellStuck = (day, booking, why) => (again.triesSince(booking) === QUIET_TRIES ? notices.chargeStuck(day, booking, why).catch(() => {}) : null);
async function stuck(day, booking, why) {
  await tellStuck(day, booking, why);
  return await unclaimCharge(booking) || readBooking(booking.id);
}
/** Gives up the charge's claim of this very run. Null when it isn't the visit's any more. */
const unclaimCharge = (booking) => patch(booking.id, { charge_claimed_at: null }, (q) => q.eq('charge_claimed_at', booking.charge_claimed_at));
/**
 * What is written with "paid": the price is all that was taken on the payments this visit names, `refunded_cents` what of it is back already, and each extra counts with all that was taken for it again. So
 * whatever goes back later begins from what is back now (./giveBack.js, onRefundRecorded, ./reconcile.js). What was taken beyond the price of its work is a line of its own, or its home would read that
 * the work cost that much. The tax stays what is in the price of the work. `price`: what the work costs. `b`: the visit with the bills it names from now on.
 */
async function asTaken(b, price = b.price_cents) {
  const ids = [b.invoice_id, ...rules.extraHolds(b).filter((hold) => hold.paid).map((hold) => hold.invoice_id)].filter(Boolean);
  const { data, error } = ids.length ? await supabaseAdmin.from('BusinessInvoice').select('id, payment:payment_id(amount_total, tip_cents, refunded_amount)').in('id', ids) : { data: [] };
  if (error) throw store.unavailable('paid_read', error);
  const of = new Map(data.filter((one) => one.payment).map((one) => [one.id, one.payment]));
  const cents = (payment) => payment.amount_total - (payment.tip_cents || 0);
  const taken = [...of.values()].reduce((sum, payment) => sum + cents(payment), 0);
  const back = [...of.values()].reduce((sum, payment) => sum + (payment.refunded_amount || 0), 0);
  const over = taken - price;
  // Only what did go back. Anything else taken beside the price is a difference for the money check, and nothing here explains it away.
  const more = of.size === ids.length && over > 0 && over <= back ? over : 0;
  return { price_cents: price + more, refunded_cents: back, ...(back > 0 && back >= taken ? { status: 'refunded' } : {}),
    ...(more ? { extra: { ...b.extra, holds: rules.extraHolds(b).map((hold) => (hold.paid ? { ...hold, amount_cents: cents(of.get(hold.invoice_id)) } : hold)) },
      line_items: [...b.line_items, { kind: 'given_back', id: rail().uuidFrom(`crew-day-given-back:${b.id}`), label: 'Charged and given back', price_cents: more }] } : {}) };
}

/**
 * What was paid for extra work stays paid and is all of the price, under this charge's claim: no card is asked. Exactly that, or less than a card can be asked for below it: the visit is paid, and its
 * price is what was paid. More than it: the crew's share waits (payable) and staff hear once, until what is too much has gone back.
 */
async function paidByExtras(day, booking) {
  const { paid_cents: paid, over_cents: over } = again.dueNow(booking);
  const mine = (now) => now.charge_claimed_at === booking.charge_claimed_at && ['done', 'payment_failed'].includes(now.status) && now.problem_status !== 'open' && now.price_cents === booking.price_cents
    // Still all of the price: that extra work can have come back since this charge began.
    && again.dueNow(now).state === 'nothing' && again.dueNow(now).paid_cents === paid;
  // Changed meanwhile: nothing is written, and the next run sees it as it is then.
  const leave = async () => await unclaimCharge(booking) || readBooking(booking.id);
  if (over > 0) {
    const first = !again.payOf(booking)?.over_told;
    const told = await writeOn(booking.id, (now) => (mine(now) ? { charge_claimed_at: null, proposal: again.withPay(now, { over_told: nowIso(), unasked: null, approved: null }) } : null));
    if (told && first) await notices.paidByExtra(day, paid, booking.price_cents, false).catch(() => {});
    return told || leave();
  }
  const short = booking.price_cents - paid;
  const shortOf = (now) => (short ? [{ kind: 'credit', id: rail().uuidFrom(`crew-day-short:${now.id}:${now.price_cents}`), label: 'Less than a card can be charged', price_cents: -short }] : []);
  const done = await writeOn(booking.id, async (now) => (mine(now) ? { status: 'paid', paid_at: nowIso(), charge_claimed_at: null, charge_failure: null, invoice_id: null, hold_state: null, hold_expires_at: null,
    tax_cents: rules.extraHolds(now).reduce((sum, hold) => sum + hold.tax_cents, 0), proposal: again.withPay(now, { approved: null, first: null, unasked: null }),
    line_items: [...now.line_items, ...shortOf(now)], ...await asTaken({ ...now, invoice_id: null, line_items: [...now.line_items, ...shortOf(now)] }, paid) } : null));
  if (!done) return leave();
  await waitWritten(done, day);
  await store.addEvent({ day, booking: done, actorRole: 'system', kind: 'charged', data: chargedData(done), visibleTo: 'both' });
  await notices.charged(day, done).catch(() => {});
  if (short) await notices.paidByExtra(day, paid, booking.price_cents, true).catch(() => {});
  return done;
}

/** What its history keeps of a charge: all that was taken, and what of it was back by then. */
const chargedData = (b) => ({ amount_cents: b.price_cents, ...(b.refunded_cents ? { back_cents: b.refunded_cents } : {}) });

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
      proposal: again.withPay(now, { held_cents: gone, asked_at: nowIso(), unasked: null, approved: null, first: null, reminded_at: null, support_at: null }) }, asRead(now));
    if (waiting) {
      await store.addEvent({ day, booking: waiting, actorRole: 'system', kind: 'payment_waits', data: { why: waiting.charge_failure, due_cents: again.dueFor(waiting, waiting.price_cents) }, visibleTo: 'operator' });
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
  return charge(await readBooking(booking.id), { reason: 'lowered', once: false });
}

/** The household approves what is due, on the card it sees. Answers as useCard does. */
async function payAgain(booking, day, said) {
  if (booking.status === 'paid') return { booking, approve: null };
  if (!again.waits(booking) && !again.bankAsks(booking)) throw new CrewDayError(409, 'NOTHING_TO_PAY', 'Nothing waits to be paid here. Refresh to see where it stands.');
  if (booking.problem_status === 'open') throw new CrewDayError(409, 'PROBLEM_OPEN', again.truly(booking, 'Your report is still open, and nothing is charged until it is sorted.'));
  if (claimLive(booking.charge_claimed_at)) throw busyNow();
  nothingToPay(booking);
  if (again.checking(booking)) throw busyNow();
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

/** Nothing is asked of any card now, and why, in its home's words: what it paid for extra work goes back first, or is all of it. */
function nothingToPay(booking) {
  if (again.dueNow(booking).state !== 'amount') throw new CrewDayError(409, 'CHANGED', again.household(booking, 'your crew', false).body);
}
/** What a tap that pays comes to: paid; the bank's own approval; or why not. */
async function afterCharge(current, day) {
  if (current.status !== 'payment_failed') return { booking: current, approve: null };
  if (claimLive(current.hold_claimed_at) || claimLive(current.charge_claimed_at)) throw busyNow();
  // A yes that wasn't used up: the bank hasn't answered, and nobody says "declined" or "nothing was charged".
  nothingToPay(current);
  if (again.unanswered(current)) throw new CrewDayError(503, 'UNAVAILABLE', again.household(current, 'your crew', false).body);
  // No card was asked: the sum is another one than they said yes to.
  if (again.waits(current)) throw new CrewDayError(409, 'QUOTE_CHANGED', 'The amount changed, and nothing was charged for it. Check it, then approve it again.');
  if (!again.bankAsks(current)) throw new CrewDayError(402, 'CARD_DECLINED', `${cards.label(current)} was declined. ${again.nothing(current)} Try another card.`);
  return approval(current, day);
}

async function chargeFailed(day, booking, failure, { reason, quiet }) {
  const refused = { status: 'payment_failed', charge_failure: failure, charge_claimed_at: null, invoice_id: null, hold_state: null, hold_expires_at: null };
  let failed = null;
  for (let attempt = 0; !failed && attempt < 5; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only when something else changed the visit in between */
    const now = await readBooking(booking.id);
    if (!['done', 'payment_failed'].includes(now?.status)) return now;
    // The bank has answered, so the yes is used up: in the same write, or a server that stops in between leaves a refused card with a yes to ask it again.
    failed = await patch(now.id, { ...refused, ...(again.payOf(now)?.approved || again.payOf(now)?.unasked ? { proposal: again.withPay(now, { approved: null, unasked: null }) } : {}) }, asRead(now));
    /* eslint-enable no-await-in-loop */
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
  const paid = await writeOn(invoice.crew_day_booking_id, async (now) => (['done', 'payment_failed'].includes(now.status) ? { status: 'paid', paid_at: invoice.paid_at || nowIso(), charge_claimed_at: null,
    invoice_id: invoice.id, charge_failure: null, hold_state: null, ...await asTaken({ ...now, invoice_id: invoice.id }) } : null));
  if (!paid) return null;
  if (before?.invoice_id && before.invoice_id !== invoice.id) {
    await closeInvoice(before.invoice_id).catch((err) => logger.warn('crewDay.hold_left_for_sweep', { bookingId: paid.id, error: err.message }));
  }
  if (paid.problem_status === 'open') await pausePayout(paid);
  const day = await store.getDay(paid.crew_day_id);
  await waitWritten(paid, day);
  await store.addEvent({ day, booking: paid, actorRole: 'system', kind: 'charged', data: chargedData(paid), visibleTo: 'both' });
  await notices.charged(day, paid).catch(() => {});
  return paid;
}

/** The money of its bank account is there: `record` makes the visit's paid bill of it, under the visit's claim. The hold that was the cover is let go. Null while somebody else has the claim. */
async function paidByBank(day, row, record) {
  const booking = await claimCharge(row);
  if (!booking) return null;
  try {
    return await onInvoicePaid(await record(rules.basePart(booking))) || readBooking(booking.id);
  } catch (err) {
    await patch(booking.id, { charge_claimed_at: null }, (q) => q.eq('charge_claimed_at', booking.charge_claimed_at));
    throw err;
  }
}

/** A refund of a home's payment went through, whoever made it: the home shows it. */
async function onRefundRecorded(payment) {
  const bookingId = payment?.metadata?.crew_day_booking_id;
  if (!bookingId) return;
  const booking = await readBooking(bookingId);
  if (booking && !['paid', 'refunded'].includes(booking.status)) return extraCameBack(booking, payment); // eslint-disable-line consistent-return
  if (!booking) return;
  // What was paid for extra work and went back before the whole was charged anew (letGo) is no part of what the visit has paid, however late the bank tells of it.
  const bill = payment.metadata.invoice_id;
  if (bill && !invoicesOf(booking).includes(bill)) {
    // Nor what its bank gave back in a dispute, or staff at Stripe, with no request of ours: the visit remembers it.
    if (booking.proposal?.gave_back?.extras?.[bill]) return;
    const { data, error } = await supabaseAdmin.from('PaymentRefundRequest').select('id').eq('id', backId(bill)).maybeSingle();
    if (error) throw store.unavailable('extra_back', error);
    if (data) return;
  }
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

/**
 * Asked just before a crew is paid for a home: never while its household's report is open. `bill`: of this payment of it. One that the visit doesn't name is no pay for its work: it was won back after a loss, and
 * is its home's (namedAgain, leftToStaff).
 */
async function payable(bookingId, bill = null) {
  const booking = await readBooking(bookingId);
  if (bill && booking) {
    if (!invoicesOf(booking).includes(bill)) return false;
    const invoice = booking.proposal?.gave_back?.extras?.[bill] ? await rail().readInvoice(bill) : null;
    if (invoice?.payment_id && leftToStaff(booking, await rail().readPayment(invoice.payment_id)) > 0) return false;
  }
  // Nor while its home has money coming back of it, or paid more than the visit costs by now.
  return Boolean(booking) && booking.problem_status !== 'open' && !again.owesBack(booking) && require('./payouts').ready(booking);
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
const later = { claims: new Set(), holds: new Set(), strays: new Set(), unfinished: new Set(), charges: new Set(), approvals: new Set(), taps: new Set(), reported: new Set(), won: new Set(), ended: new Set() };
const by = (...keys) => (a, b) => keys.reduce((order, key) => order || (key(a) > key(b)) - (key(a) < key(b)), 0);

/**
 * Whether cards may be asked for this day now. A trip whose minimum is counted in cards asks none before enough homes have
 * reserved: no money is tied up for a trip that can't go yet.
 */
async function enoughHomes(day) {
  if (!rules.holdsCards(day)) return false;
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
  // Neither taken nor untaken yet: whoever asks leaves everything as it is, and looks again at its next turn.
  if (intent?.status === 'processing') throw new Error('its bank is still working on this payment');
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
  // Everything the bank has of this invoice that we never wrote down. Throws with `taken_cents` where some of it was taken and didn't go back.
  await releaseUnrecorded(invoice, booking);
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
    // Taking it had begun and never reached the bank: a cancel refuses such a payment for good, so its own way ends it, once nobody can be at it any more. Taken after all, the next look finds that.
    if (payment.payment_status === 'capture_pending') {
      const now = await stripeService().resumeStalledCapture(id, { release: true });
      if (now === 'canceled') continue; // eslint-disable-line no-continue
      throw new Error(`taking it had begun, and it is ${now}`);
    }
    // Throws when the bank doesn't say that it is gone.
    // The clock comes back to it: each time a question of its own, or Stripe repeats its first refusal for a day.
    await stripeService().cancelAuthorization(id, { askStripe: true, newAnswer: true });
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
/**
 * What the bank says of one payment, for a page that somebody is reading: a short wait, no second try, and a bank that was silent isn't asked again for half a minute. Only two answers are kept:
 * that silence, which offers nothing, and "canceled", which a bank never takes back. A tap makes a payment of its own, so no answer kept from before it can speak for it.
 */
const PAGE_ASKS = { timeout: 4000, maxNetworkRetries: 0 };
const KEPT_MS = 30 * 1000;
const heard = new Map();
async function bankSays(intentId) {
  const kept = heard.get(intentId);
  if (kept && Date.now() - kept.at < KEPT_MS) {
    if (kept.silent) throw kept.silent;
    return kept.status;
  }
  if (heard.size > 500) heard.clear();
  try {
    const status = (await stripeService().retrievePaymentIntent(intentId, PAGE_ASKS))?.status;
    if (status === 'canceled') heard.set(intentId, { at: Date.now(), status }); else heard.delete(intentId);
    return status;
  } catch (err) {
    heard.set(intentId, { at: Date.now(), silent: err });
    throw err;
  }
}

/** The holds for extra work of which their bank says that nothing is left, as `extras_gone` on the page (openPayment). Only read; a silent bank names none. */
async function extrasGone(booking) {
  const gone = [];
  const named = rules.extraHolds(booking).filter((hold) => !hold.paid).map((hold) => hold.invoice_id);
  if (!named.length) return gone;
  const written = await clock.everyRow(() => supabaseAdmin.from('Payment').select('id, metadata, payment_status, stripe_payment_intent_id').eq('metadata->>crew_day_booking_id', booking.id), 'extras_gone');
  for (const payment of written.filter((one) => named.includes(one.metadata?.invoice_id))) {
    if (OVER.includes(payment.payment_status) || (payment.payment_status === 'authorized' && await bankSays(payment.stripe_payment_intent_id).catch(() => null) === 'canceled')) gone.push(payment.metadata.invoice_id); // eslint-disable-line no-await-in-loop -- one, as a rule
  }
  return gone;
}

/**
 * For the home whose answer to "Pay" got lost: 'none' when it is certain that no payment of this unpaid visit is open or being processed, 'approval' when the one it points at waits for the home at
 * its bank and nothing else does, 'approved' when its bank has that approval already and only our check of it is missing, 'held' when nothing but holds for extra work that the visit names stand, null for everything else and for whatever isn't known. Only read, nothing is let go or taken. The record decides; where it leaves a payment undecided its bank is
 * asked. No clock makes it a yes: a claim or a yes that a stopped server left counts until somebody has settled it.
 */
const TO_APPROVE = ['requires_payment_method', 'requires_confirmation', 'requires_action'];
async function openPayment(booking) {
  const quiet = (b) => b?.status === 'payment_failed' && (!again.unfinished(b) || again.backFirst(b));
  if (!quiet(booking)) return null;
  try {
    if (await require('./debits').underWay(booking.id)) return null;
    const invoices = await clock.everyRow(() => supabaseAdmin.from('BusinessInvoice').select(ASKED).eq('crew_day_booking_id', booking.id), 'open_payment');
    const written = await clock.everyRow(() => supabaseAdmin.from('Payment').select('id, metadata, payment_status, stripe_payment_intent_id').eq('metadata->>crew_day_booking_id', booking.id), 'open_payment_written');
    // Extra work that was paid by itself is settled.
    const settled = rules.extraHolds(booking).filter((hold) => hold.paid).map((hold) => hold.invoice_id);
    const bills = invoices.filter((one) => !settled.includes(one.id));
    const payments = written.filter((one) => !settled.includes(one.metadata?.invoice_id));
    // Taken, or asked by a server that stopped before it wrote the payment down.
    if (bills.some((one) => (one.status === 'paid' ? payments.find((p) => p.id === one.payment_id)?.payment_status !== 'refunded_full' : one.status !== 'void' && !payments.some((p) => p.id === one.payment_id)))) return null;
    // A hold for extra work that the visit itself names stands, and everybody knows: it is taken with the next yes (chargeExtra).
    const named = rules.extraHolds(booking).filter((hold) => !hold.paid).map((hold) => hold.invoice_id);
    // Of these its bank has said that nothing is left, whatever end is written down: the page names their cards no more (./again.js, extraOn).
    const gone = new Set(payments.filter((one) => OVER.includes(one.payment_status)).map((one) => one.metadata?.invoice_id).filter((one) => named.includes(one)));
    let found = 'none';
    // Refused before the bank had anything to name: nothing of it stands (as in endedAtBank).
    for (const payment of payments.filter((one) => !['canceled', 'refunded_full'].includes(one.payment_status) && !(one.payment_status === 'authorization_failed' && !one.stripe_payment_intent_id))) {
      if (payment.payment_status === 'authorized' && named.includes(payment.metadata?.invoice_id)) {
        // It is taken with the next yes only while it stands: for its bank to say.
        const stands = await bankSays(payment.stripe_payment_intent_id); // eslint-disable-line no-await-in-loop -- one, as a rule
        if (!['requires_capture', 'canceled'].includes(stands)) return null;
        if (stands === 'canceled') gone.add(payment.metadata.invoice_id);
        if (found === 'none' && stands === 'requires_capture') found = 'held';
        continue; // eslint-disable-line no-continue
      }
      // The very payment that this home was asked to approve, and its bank says that it did: nothing is unknown. Everything on the page stays as it was when the bank's page opened, because an app
      // sends its check only for the card it finds here (POST card-check). Nothing is taken by reading this.
      const own = again.bankAsks(booking) && payment.metadata?.invoice_id === booking.invoice_id;
      if (own && found === 'approved') return null;
      if (own && payment.payment_status === 'authorized') {
        if (found === 'approval') return null;
        found = 'approved';
        continue; // eslint-disable-line no-continue
      }
      // Declined on the bank's own page it can still be approved there: that is for the bank to say as well.
      if (!['authorize_pending', 'authorization_failed'].includes(payment.payment_status) || !payment.stripe_payment_intent_id) return null;
      const said = await bankSays(payment.stripe_payment_intent_id); // eslint-disable-line no-await-in-loop -- one, as a rule
      if (said === 'canceled') continue; // eslint-disable-line no-continue
      if (!own || ![...TO_APPROVE, 'requires_capture'].includes(said) || (said === 'requires_capture' && found === 'approval')) return null;
      found = said === 'requires_capture' ? 'approved' : 'approval';
    }
    booking.extras_gone = [...gone]; // eslint-disable-line no-param-reassign -- for this page alone, as `payment_unknown` is
    // The visit after them: nothing was begun meanwhile.
    const now = await readBooking(booking.id);
    return quiet(now) && ['invoice_id', 'charge_attempts', 'hold_attempts', 'price_cents', 'payment_method_id'].every((key) => (now[key] ?? null) === (booking[key] ?? null)) ? found : null;
  } catch (err) {
    logger.warn('crewDay.payments_not_known', { bookingId: booking.id, error: err.message });
    return null;
  }
}
const stands = (payment, booking) => Boolean(booking) && invoicesOf(booking).includes(payment.metadata.invoice_id) && !rules.ENDED.includes(booking.status);

// Held, as far as our own payment knows, or open to a home's approval: its bank may have that already, and nobody told us.
const MAY_STAND = ['authorized', 'authorize_pending'];
// Declined on the bank's own page a payment can still be approved there, as long as its bank has it.
const mayStand = (payment) => MAY_STAND.includes(payment?.payment_status) || (payment?.payment_status === 'authorization_failed' && Boolean(payment.stripe_payment_intent_id));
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
    const held = (await clock.everyRow(() => supabaseAdmin.from('Payment').select('id, metadata, updated_at, payment_status, stripe_payment_intent_id').in('payment_status', [...MAY_STAND, 'authorization_failed'])
      .not('metadata->>crew_day_booking_id', 'is', null).lte('updated_at', before), 'strays')).filter(mayStand);
    // Most of these are the holds of the visits to come: their homes are read together, and only what no home points at goes on.
    const homes = await store.inParts([...new Set(held.map((payment) => payment.metadata.crew_day_booking_id))], 100, (some) => supabaseAdmin.from('CrewDayBooking').select('id, status, invoice_id, extra').in('id', some));
    if (homes.error) throw store.unavailable('strays_homes', homes.error);
    const homeOf = new Map(homes.data.map((b) => [String(b.id), b]));
    const strays = held.filter((payment) => !stands(payment, homeOf.get(String(payment.metadata.crew_day_booking_id)))).sort(by((payment) => Date.parse(payment.updated_at)));
    await clock.through('strays', strays, async (payment) => {
      // Under the visit's claim, and read with it: from here on nobody can make a home point at it any more.
      const home = await claimToLetGo(payment.metadata.crew_day_booking_id);
      if (!home && await readBooking(payment.metadata.crew_day_booking_id)) throw new Error('its visit is being asked right now');
      try {
        if (stands(payment, home)) return;
        // Taken, by its bank's own word: that is no hold, and nothing of it goes back by itself. It is written down and staff hear of it.
        const taken = payment.stripe_payment_intent_id ? await takenAtBank(payment.stripe_payment_intent_id) : null;
        if (taken) {
          if (home) await tellStaff(home, payment.metadata.invoice_id, taken);
          throw new Error('its bank has taken the money');
        }
        await closeInvoice(payment.metadata.invoice_id);
        await rail().undoPayment(payment.id, 'void');
      } finally {
        if (home) await unclaimQuietly(home);
      }
      // A bank that doesn't answer is only written to the log there: such a hold still stands, and waits behind the rest.
      const { data: now, error } = await supabaseAdmin.from('Payment').select('payment_status, stripe_payment_intent_id').eq('id', payment.id).maybeSingle();
      if (error || mayStand(now)) throw error || new Error('the hold still stands');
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
      const booking = await claimToLetGo(invoice.crew_day_booking_id);
      if (!booking && await readBooking(invoice.crew_day_booking_id)) throw new Error('its visit is being asked right now');
      try {
        // A hold that the visit names is never let go here. Its bill alone is closed where a payment that failed waits for its home and the bank knows of no payment for it: nothing could be paid before that (openPayment).
        if (booking && !rules.ENDED.includes(booking.status) && invoicesOf(booking).includes(invoice.id)) {
          if (booking.status !== 'payment_failed' || booking.problem_status === 'open' || again.unanswered(booking)) return;
          if (await unwrittenAtBank(invoice, booking)) throw new Error('its bank has a payment for the visit\'s own bill');
        } else if (booking) await releaseUnrecorded(invoice, booking).catch(async (err) => { if (err.taken_cents) await tellStaff(booking, invoice.id, err.taken_cents); throw err; });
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

// A request to a bank that a stopped server had sent may still arrive: only after this long is a payment that the bank doesn't know one that was never made (as in releaseStrays).
const ON_ITS_WAY_MS = 20 * 60 * 1000;
/** What the bank says of a payment for this invoice that we never wrote down and that isn't canceled: 'begun' when nothing of it was taken, 'unknown' for anything else, null when there is none. Only read; throws when it can't say. */
async function unwrittenAtBank(invoice, booking) {
  const since = Date.parse(invoice.created_at) - 60 * 1000;
  // Asked with a customer that another one has replaced since: looked up there as well, or a hold that stands would read as none.
  const customers = await stripeService().customersSince(await askedCustomer(invoice, booking), since);
  let found = null;
  for (const customer of customers) {
    for (let [page, after] = [0, null]; ; page += 1) {
      /* eslint-disable no-await-in-loop -- one page after the other */
      if (page >= 50) throw new Error('the bank\'s list is too long');
      const batch = await stripeService()._intentsOf(customer, { created: { gte: Math.floor(since / 1000) }, limit: 100, ...(after ? { starting_after: after } : {}) });
      if (!Array.isArray(batch?.data) || typeof batch.has_more !== 'boolean') throw new Error('the bank\'s list isn\'t whole');
      for (const intent of batch.data.filter((one) => one.metadata?.invoice_id === invoice.id && one.status !== 'canceled')) {
        const { data: known, error } = await supabaseAdmin.from('Payment').select('id').eq('stripe_payment_intent_id', intent.id).maybeSingle();
        if (error) throw store.unavailable('reported_payment', error);
        if (known) continue; // eslint-disable-line no-continue
        if (!['requires_capture', ...TO_APPROVE].includes(intent.status)) return 'unknown';
        found = 'begun';
      }
      if (!batch.has_more) break;
      after = batch.data.at(-1)?.id;
      if (!after) throw new Error('the bank\'s list doesn\'t go on');
      /* eslint-enable no-await-in-loop */
    }
  }
  return found;
}
/** What became of one invoice, by the bank's own word: 'paid', 'held' (a hold stands and nothing was begun to take it), 'begun' (nothing was taken, and what was asked can't be on its way any more: it
 * waits for the home's approval, or its hold still stands), 'over' (canceled, given back, or never made), or null. Only read. */
async function fateAtBank(invoice, booking, written) {
  const ids = [...new Set([invoice.payment_id, ...written.filter((one) => one.metadata?.invoice_id === invoice.id).map((one) => one.id)].filter(Boolean))];
  // Closed without a payment: only after the bank had said that nothing stands.
  if (!ids.length && invoice.status === 'void') return 'over';
  let fate = 'over';
  for (const id of ids) {
    /* eslint-disable no-await-in-loop -- one, as a rule */
    const payment = await rail().readPayment(id);
    if (!payment) return null;
    if (payment.payment_status === 'refunded_full' || (!payment.stripe_payment_intent_id && OVER.includes(payment.payment_status))) continue; // eslint-disable-line no-continue
    // Nobody wrote down what the bank calls it: its list says whether there is one (unwrittenAtBank).
    if (!payment.stripe_payment_intent_id && Date.now() - Date.parse(payment.updated_at) >= ON_ITS_WAY_MS) continue; // eslint-disable-line no-continue
    if (!payment.stripe_payment_intent_id) return null;
    const { status } = await stripeService().retrievePaymentIntent(payment.stripe_payment_intent_id);
    if (status === 'canceled') continue; // eslint-disable-line no-continue
    if (fate !== 'over') return null;
    if (status === 'succeeded') {
      if (await takenAtBank(payment.stripe_payment_intent_id) === 0) continue; // eslint-disable-line no-continue
      // Our own record has to say that taking it had begun: only then writing it down asks nothing but the bank's word (stripeService.resumeStalledCapture, recordOnly).
      if (['authorized', 'authorize_pending', ...OVER].includes(payment.payment_status)) return null;
      fate = 'paid';
    } else if (status === 'requires_capture' && payment.payment_status === 'authorized') fate = 'held';
    else if (['requires_capture', ...TO_APPROVE].includes(status) && Date.now() - Date.parse(payment.updated_at) >= ON_ITS_WAY_MS) fate = 'begun';
    else return null;
    /* eslint-enable no-await-in-loop */
  }
  if (fate === 'paid' || invoice.status === 'void') return fate;
  if (Date.now() - Date.parse(invoice.created_at) < ON_ITS_WAY_MS) return null;
  const unwritten = await unwrittenAtBank(invoice, booking);
  return unwritten === 'unknown' || (unwritten && fate !== 'over') ? null : unwritten || fate;
}
/**
 * A payment was pressed, its bank was silent, and then its home reported a problem. The charge waits for the report, but what became of that payment is asked (the owner of payments, January 1): only read.
 * Nothing is taken, canceled or confirmed, no card is asked and no payment is made. One that the bank has taken is recorded as always. The yes comes off only when the bank says that the payment is
 * canceled, or never had it and nothing can be on its way any more; never for a silence. A hold that stands stays as it is, and its yes with it. `known_tries`: for these tries its bank has said that
 * nothing was taken, so the home may accept another price, which lets the old payment go first. `known_open`: what was tried still stands, and goes on once the report is closed.
 */
async function askWhileReported(given) {
  const booking = await readBooking(given.id);
  const waitsFor = (b) => b?.problem_status === 'open' && again.silent(b) && !again.bankTook(b) && !again.asksBank(b) && !claimLive(b.charge_claimed_at) && !claimLive(b.hold_claimed_at);
  if (!waitsFor(booking)) return booking;
  const invoices = await clock.everyRow(() => supabaseAdmin.from('BusinessInvoice').select(ASKED).eq('crew_day_booking_id', booking.id), 'reported_bills');
  const written = await writtenFor(booking);
  const settledExtras = rules.extraHolds(booking).filter((hold) => hold.paid).map((hold) => hold.invoice_id);
  let known = true;
  let stands = false;
  for (const invoice of invoices.filter((one) => !settledExtras.includes(one.id))) {
    /* eslint-disable no-await-in-loop -- a few */
    const fate = await fateAtBank(invoice, booking, written);
    const named = invoicesOf(booking).includes(invoice.id);
    if (fate === 'paid' && named && invoice.payment_id && invoice.status !== 'void') {
      // The bank has taken it: this writes that down. The visit's own payment makes the visit paid.
      const { outcome, invoice: bill } = await rail().finalize(invoice.id, { source: 'crew_day' });
      if (outcome !== 'paid') { known = false; continue; } // eslint-disable-line no-continue
      await onInvoicePaid(bill);
      if (invoice.id === booking.invoice_id) return readBooking(booking.id);
    // One that the visit doesn't name is let go before any card is asked again (allKnown).
    } else if (['held', 'begun'].includes(fate)) stands = stands || fate === 'begun' || invoice.id === booking.invoice_id;
    else if (fate !== 'over') known = false;
    /* eslint-enable no-await-in-loop */
  }
  const now = await readBooking(booking.id);
  const pay = again.payOf(now);
  // Finished work that the clock or staff began to charge has no yes: its report came after that, so its time counts.
  const since = Math.max(...[pay?.approved?.at, pay?.first?.at, now?.charge_claimed_at, now?.problem_opened_at].filter(Boolean).map((at) => Date.parse(at)), 0);
  if (!known || !waitsFor(now) || Date.now() - since < ON_ITS_WAY_MS || ['invoice_id', 'charge_attempts', 'hold_attempts'].some((key) => (now[key] ?? null) !== (booking[key] ?? null))) return now;
  const proposal = { ...now.proposal, ...(pay && !stands ? { pay: { ...pay, approved: null, first: null } } : {}), case: { ...now.proposal?.case, known_tries: now.charge_attempts || 0, known_at: nowIso(), known_open: stands } };
  return await patch(now.id, { charge_claimed_at: null, proposal }, asRead(now)) || readBooking(now.id);
}

/**
 * Every ten minutes: finished homes whose 24 hours passed, or that the household confirmed, with no open problem. The one
 * due longest first; one that was tried before waits behind those nobody has tried yet.
 */
const CHARGED_BY = `id, status, problem_status, extra, charge_due_at, updated_at, proposal, ${MEANT.join(', ')}`;
async function runCharges({ now = new Date() } = {}) {
  const rows = await clock.everyRow(() => supabaseAdmin.from('CrewDayBooking').select(CHARGED_BY).eq('status', 'done')
    .or('problem_status.is.null,problem_status.neq.open').or(`charge_due_at.lte.${now.toISOString()},household_confirmed_at.not.is.null`), 'charges_due');
  // And a household's yes, or an earlier payment, that its bank hasn't answered.
  rows.push(...(await clock.everyRow(() => supabaseAdmin.from('CrewDayBooking').select(CHARGED_BY).eq('status', 'payment_failed')
    .or('problem_status.is.null,problem_status.neq.open').or('proposal->pay->approved->>at.not.is.null,proposal->pay->first->>at.not.is.null').lte('updated_at', new Date(now.getTime() - 5 * 60 * 1000).toISOString()), 'yes_unfinished')));
  // And, with no yes: where what was paid for extra work goes back first, or is all of it, and where that has changed what is due and its home wasn't asked yet.
  const known = new Set(rows.map((b) => String(b.id)));
  rows.push(...(await clock.everyRow(() => supabaseAdmin.from('CrewDayBooking').select(CHARGED_BY).eq('status', 'payment_failed')
    .or('problem_status.is.null,problem_status.neq.open').or('proposal->pay->>unasked.eq.true,extra->holds->0->>id.not.is.null').lte('updated_at', new Date(now.getTime() - 5 * 60 * 1000).toISOString()), 'extras_back'))
    .filter((b) => !known.has(String(b.id)) && (again.payOf(b)?.unasked || again.dueNow(b).state !== 'amount')));
  // Those whose bank account is paying wait for the bank, not for a card.
  const debits = await require('./debits').ofMany(rows.map((b) => b.id));
  // One that keeps failing for something other than its card waits half an hour between tries; Pantopus was told. Nobody can pay before its bank has answered (./again.js, checking), so never longer.
  // One that paid too much waits for staff, who know.
  const due = rows.filter((b) => !require('./debits').busy(debits.get(String(b.id))) && !(again.dueNow(b).over_cents > 0 && again.payOf(b)?.over_told)).filter((b) => !(again.triesSince(b) > QUIET_TRIES && now - Date.parse(b.updated_at) < 30 * 60 * 1000))
    .sort(by((b) => Number(b.charge_attempts > 0), (b) => Date.parse(b.charge_due_at) || 0));
  const result = { due: rows.length, paid: 0, failed: 0, asked: 0, waiting: 0, left: 0 };
  // Each is claimed by the tries it had when it was read: whoever comes second, in this run or on another server, finds that changed and asks no card.
  result.left = await clock.through('charges', due, async (booking) => {
    const after = await charge(booking);
    if (after?.status === 'paid') result.paid += 1;
    else if (again.waits(after || {})) result.asked += 1;
    else if (after?.status === 'payment_failed') result.failed += 1;
  }, { ms: RUN_MS, later: later.charges });
  // Reported after a payment whose bank hasn't answered: only asked what became of it.
  const reported = (await clock.everyRow(() => supabaseAdmin.from('CrewDayBooking').select('*').in('status', ['done', 'payment_failed']).eq('problem_status', 'open'), 'reported_silent')).filter(again.silent);
  await clock.through('reported', reported, askWhileReported, { ms: RUN_MS, later: later.reported });
  // Won after a loss, and its visit doesn't know yet: its money is named there again. Of one that was called off it goes back below; of one that isn't paid it counts at the next run.
  await clock.through('won', await wonLater(), namedAgain, { ms: RUN_MS, later: later.won });
  // Called off, and what was paid for extra work never began to go back: its bank was silent just then, or had a dispute that we won since. One that began is finished as every refund is.
  const over = (await clock.everyRow(() => supabaseAdmin.from('CrewDayBooking').select('*').eq('status', 'cancelled').not('extra->holds->0->>id', 'is', null)
    .lte('updated_at', new Date(now.getTime() - 5 * 60 * 1000).toISOString()), 'ended_extras')).filter((b) => rules.extraHolds(b).some((hold) => hold.paid));
  await clock.through('ended', over, async (booking) => { if (await notBegun(booking)) await letGo(booking); }, { ms: RUN_MS, later: later.ended });
  // A tap left behind by a server that stopped: its note comes off once its end is known.
  const noted = await clock.everyRow(() => supabaseAdmin.from('CrewDayBooking').select('id, updated_at, proposal').in('status', ['done', 'payment_failed']).not('proposal->try->>id', 'is', null)
    .lte('proposal->try->>at', new Date(now.getTime() - 60 * 1000).toISOString()), 'taps_left');
  await clock.through('taps', noted, (one) => require('./tries').settleLeft(one), { ms: RUN_MS, later: later.taps });
  // Approved with its bank, and nobody told us: the home's page offers nothing to pay with until that is known (openPayment), so it is looked at here. A hold lasts seven days.
  const approvals = await clock.everyRow(() => supabaseAdmin.from('CrewDayBooking').select('id, updated_at').eq('status', 'payment_failed').eq('charge_failure', 'authentication_required').not('invoice_id', 'is', null)
    .or('problem_status.is.null,problem_status.neq.open').gte('updated_at', new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()), 'approvals_unheard');
  await clock.through('approvals', approvals, (one) => checkCard(one.id), { ms: RUN_MS, later: later.approvals });
  result.waiting = Math.max(0, result.due - result.paid - result.failed - result.asked);
  return result;
}

module.exports = {
  extrasGone, openPayment, notCounted, fixBy, goesAlong, withoutHold, finishRelease, asksBank, busyNow, asRead, holdStays, marksOf, billOf, unsettledHolds, own, claimToLetGo, unclaimQuietly, leftAsking, takeUp, endLost, heldByNothing, correctHold, letGoForSure, holdsNow, keptOf, WORKING, workingText, allKnown, invoiceSettled, closeInvoice, readBooking, patch, agreedBasis, shareOf, sharesOf, paymentsOf, summary, covers, placeHold, moveVisit, letGo, holdExtra, patchExtra, claimLive, invoicesOf, keeps, useCard,
  approval, checkCard, mayCapture, mayCaptureVisit, invoiceTerms, charge, onInvoicePaid, onRefundRecorded, chargeLower, payAgain, holdsGone, confirm, pausePayout, resumePayout, payable, settled, unclaimed, runHolds, runCharges, enoughHomes, holdDay,
};
// For ./debitBank.js and ./debits.js.
Object.assign(module.exports, { makeInvoice, paidByBank });
// For ../../stripe/stripeWebhooks.js.
Object.assign(module.exports, { backAfterWin, owedAfterWin });
// For ./admin.js.
Object.assign(module.exports, { howBack, wonForStaff, roomAgain, withoutRoom });
// For ./changes.js.
Object.assign(module.exports, { askAnew });
