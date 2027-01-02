'use strict';

/**
 * How a business sees one of its payments (Wave A: the payment detail and refund sheet, the payments list). Every
 * figure is the server's, in cents with its text: what the customer paid (subtotal, tax, tip), what was refunded,
 * Pantopus's fee, the business's card fee, and what is the business's, which is paid out or on its way:
 *
 *   paid − refunded − Pantopus's fee − the business's card fee = the business's share (paid out, on its way, or held
 *   while disputed)
 *
 * A fee that Pantopus corrected (feeCorrection.js) stands on a line of its own: the lines above it are the sale as it was sold.
 *
 * The customer is a first name and last initial (money invariant 8); on a Crew Day's link, the house they gave first.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { lineOf, disputeHolds, markInWallet } = require('../businessStatement');
const shared = require('./shared');
const refunds = require('./refunds');
const fees = require('./feeCorrection');
const { isHoldGoingBack } = require('../../stripe/paymentStateMachine');

const CAPTURED = ['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial', 'refunded_full', 'refund_pending', 'disputed'];
const KIND_LABEL = { invoice: 'Invoice', pay_link: 'Pay-link', counter_qr: 'Counter QR', booking: 'Booking', package: 'Package',
  plan_spot: 'Plan spot', plan_bill: 'Plan bill', plan_tip: 'Plan tip' };
// What it was for, of the sales that keep the kind 'sale'.
const SOLD_LABEL = { catalog_order: 'Order', gift_card: 'Gift card' };

function kindOf(payment) {
  const kind = refunds.kindOf(payment);
  if (kind === 'pay_link' && payment.metadata?.way_in === 'counter_qr') return 'counter_qr';
  return kind || 'sale';
}

/** paid_out | on_its_way | disputed | refunded */
function payoutState(p) {
  if (p.payment_status === 'refunded_full') return 'refunded';
  if (disputeHolds(p)) return 'disputed';
  if (((p.payment_status === 'transferred' || p.transfer_completed_at) && !p.in_wallet) || p.metadata?.paid_by_hand) return 'paid_out';
  return 'on_its_way';
}

function payoutText(p, timeZone = 'UTC') {
  const state = payoutState(p);
  if (state === 'refunded') return 'Refunded in full; nothing is paid out.';
  if (state === 'disputed') return 'Held while the customer\'s bank reviews a dispute.';
  if (p.amount_to_payee === 0 && shared.taxHeld(p) > 0) {
    const { pantopusFee, cardFee } = figures(p);
    return pantopusFee + cardFee > 0 ? 'Nothing to pay out: sales tax, which Pantopus sends in, and fees take what is left of this payment.'
      : 'Nothing to pay out: what is left of this payment is sales tax, which Pantopus sends in.';
  }
  if (p.metadata?.paid_by_hand) return `Pantopus paid you ${shared.money(p.metadata.paid_by_hand.cents)} another way.`;
  if (state === 'paid_out') {
    const on = shared.dayText(p.transfer_completed_at, timeZone);
    return on ? `Paid out on ${on}.` : 'Paid out.';
  }
  // Released, and still in its wallet (businessStatement.markInWallet).
  if (p.in_wallet) return 'On its way to your payout account.';
  if (p.payout_after === 'infinity' || p.payout_after === Infinity) {
    // The delivery sets the earliest payout date. A visit without a date waits for a new booking.
    return p.sold_type === 'catalog_order' ? 'Payout is on hold for this order.' : p.sold_type === 'dispatch' ? 'On hold: Pantopus is looking at this payment.' : 'Held until a new visit is booked.';
  }
  const times = [p.cooling_off_ends_at, p.payout_after].filter(Boolean).map((t) => Date.parse(t)).filter(Number.isFinite);
  const when = times.length ? shared.dayText(Math.max(...times), timeZone) : null;
  return when ? `On its way: paid out after ${when}.` : 'On its way.';
}

/** The figures of one payment, as the business sees them. Pure over the row. `share` has in it what a corrected fee gave back (`corrected`). */
function figures(row) {
  const p = fees.asSold(row);
  const corrected = fees.correctedCents(row);
  const tip = p.tip_cents || 0;
  const tax = Number(p.metadata?.tax_cents || 0);
  const { total: sent, itemCharges: charges } = shared.orderFulfillment(p);
  // The fees, the tax that Pantopus sends in and the share are the statement's own, also after a refund that came once it was paid out.
  const { refunded, otherWay = 0, fee: pantopusFee, card: cardFee, taxHeld = 0, share } = lineOf(p);
  return { subtotal: p.amount_total - tip - tax - sent, ...(sent ? { sentFee: sent - charges, charges } : {}), tax, tip, paid: p.amount_total, refunded, otherWay, pantopusFee, cardFee, taxHeld, ...(corrected ? { corrected } : {}), share: share + corrected };
}

function lines(row) {
  const f = figures(row);
  const p = fees.asSold(row);
  const out = [{ key: 'subtotal', label: 'Subtotal', cents: f.subtotal, text: shared.money(f.subtotal) }];
  if (f.sentFee) out.push({ key: 'fulfillment_fee', label: p.metadata.fulfillment_mode === 'shipping' ? 'Shipping' : 'Delivery', cents: f.sentFee, text: shared.money(f.sentFee) });
  if (f.charges) out.push({ key: 'item_charges', label: 'Big item charges', cents: f.charges, text: shared.money(f.charges) });
  if (f.tax) out.push({ key: 'tax', label: f.taxHeld || p.metadata?.tax_collected_by === 'pantopus' ? 'Sales tax' : 'Sales tax (passed through)', cents: f.tax, text: shared.money(f.tax) });
  if (f.tip) out.push({ key: 'tip', label: 'Tip', cents: f.tip, text: shared.money(f.tip) });
  out.push({ key: 'paid', label: 'Customer paid', cents: f.paid, text: shared.money(f.paid) });
  const byCard = f.refunded - f.otherWay;
  if (byCard) out.push({ key: 'refunded', label: 'Refunded', cents: -byCard, text: `−${shared.money(byCard)}` });
  if (f.otherWay) out.push({ key: 'refunded_another_way', label: 'Given back another way', cents: -f.otherWay, text: `−${shared.money(f.otherWay)}` });
  const rate = p.fee_pct !== null && p.fee_pct !== undefined ? ` (${Number(p.fee_pct)}%)` : '';
  out.push({ key: 'pantopus_fee', label: `Pantopus fee${rate}`, cents: -f.pantopusFee, text: `−${shared.money(f.pantopusFee)}` });
  if (f.cardFee) {
    const tipOnly = p.metadata?.card_fee_by !== 'business';
    out.push({ key: 'card_fee', label: tipOnly ? 'Card fee on the tip' : 'Card fee', cents: -f.cardFee, text: `−${shared.money(f.cardFee)}` });
  }
  if (f.taxHeld) out.push({ key: 'tax_held', label: 'Sales tax Pantopus sends in', cents: -f.taxHeld, text: `−${shared.money(f.taxHeld)}` });
  if (f.corrected) out.push({ key: 'fee_corrected', label: 'Fee corrected', cents: f.corrected, text: `${f.corrected < 0 ? '' : '+'}${shared.money(f.corrected)}` });
  out.push({ key: 'yours', label: 'Yours', cents: f.share, text: shared.money(f.share) });
  return out;
}

/** A business sees its customers' first names only (spec principle 8); the last initial is for live alerts. */
async function payerNames(ids) {
  const people = await shared.personNames(ids);
  return new Map([...people].map(([id, n]) => [id, n.first]));
}

/** The rows that say which house paid (shared.withHouse), for the Crew Day payments among these: by invoice id. Without `houses`, as somebody reads them who opens no homes. */
async function crewDayRows(payments, houses) {
  const rows = await shared.readByIds(payments.filter((p) => p.metadata?.crew_day_link_id).map((p) => p.metadata.invoice_id), (ids) => supabaseAdmin
    .from('BusinessInvoice').select('id, crew_day_link_id, customer_label, recipient_user_id, guest_name').in('id', ids));
  return new Map(rows.map((row) => [row.id, houses ? row : shared.withoutHouse(row)]));
}

function summary(p, names, houses) {
  const f = figures(p);
  const kind = kindOf(p);
  const name = p.payer_id ? names.get(p.payer_id) || 'A customer' : require('../guestCheckout').guestShortName(p.metadata?.guest_name);
  const row = houses.get(p.metadata?.invoice_id);
  return {
    id: p.id,
    kind,
    kind_text: row ? 'Crew Day' : KIND_LABEL[kind] || SOLD_LABEL[p.sold_type] || 'Sale',
    customer: { user_id: p.payer_id, name: row ? shared.withHouse(row, name) : name },
    brought_by: p.fee_basis === 'pantopus' && !fees.correctionOf(p) ? 'pantopus' : 'own',
    paid_cents: f.paid, paid_text: shared.money(f.paid),
    tip_cents: f.tip, refunded_cents: f.refunded, yours_cents: f.share, yours_text: shared.money(f.share),
    payment_status: p.payment_status,
    payout: payoutState(p),
    captured_at: p.captured_at,
    invoice_id: p.metadata?.type === 'invoice_payment' ? p.metadata.invoice_id : null,
    booking_id: p.booking_id || p.metadata?.booking_id || null,
  };
}

/**
 * A business's payment in full: its lines, payout and what can be refunded now. `manages`: whether it is read by somebody who may also manage the
 * money, who alone can question the fee and reads what came of it (feeCases.js). `opensHouses`: whether they may read which house it was for.
 */
async function detail(payment, { manages = false, opensHouses = false } = {}) {
  if (payment.metadata?.package_refund_holds) {
    // Sessions held for a refund that has since failed come back before the business sees what it can refund.
    await refunds.settlePackageHolds(payment);
    const { data: fresh } = await supabaseAdmin.from('Payment').select('*').eq('id', payment.id).maybeSingle();
    if (fresh) payment = fresh;
  }
  const [names, houses] = await Promise.all([payerNames([payment.payer_id]), crewDayRows([payment], opensHouses),
    markInWallet(refunds.businessOf(payment), [payment])]);
  const [credit, question] = await Promise.all([refunds.packageCreditOf(payment), manages ? require('./feeCases').forBusiness(payment).catch((err) => {
    // The page is worth more than this one part of it.
    logger.warn('paymentViews.fee_question_skipped', { paymentId: payment.id, error: err.message });
    return null;
  }) : null]);
  return {
    ...summary(payment, names, houses),
    lines: lines(payment),
    payout_text: payoutText(payment, await shared.businessTimeZone(refunds.businessOf(payment))),
    method_text: payment.metadata?.method_text || 'Card',
    receipt_mail_id: payment.metadata?.receipt_mail_id || null,
    refundable: await refunds.withWhoLooks(payment, refunds.refundableOf(payment, credit)),
    tip_note: payment.tip_cents ? 'A partial refund leaves the tip with you; a full refund returns it.' : null,
    ...(question ? { fee_question: question } : {}),
  };
}

/** The business's payment `paymentId`, or null when it isn't this business's. */
async function readBusinessPayment(businessId, paymentId) {
  const { data, error } = await supabaseAdmin.from('Payment').select('*').eq('id', paymentId).maybeSingle();
  if (error) throw Object.assign(new Error("We couldn't load this payment. Please try again."), { statusCode: 503, code: 'PAYMENT_UNAVAILABLE' });
  if (!data || data.gig_id || String(refunds.businessOf(data)).toLowerCase() !== String(businessId).toLowerCase()) return null;
  if (!CAPTURED.includes(data.payment_status) || isHoldGoingBack(data)) return null;
  return data;
}

/**
 * A page of the business's captured payments, newest first: paid to it, or for it (an invoice paid to its owner's
 * wallet before it had a payout account). Never a task's payment. `before` is the last row's captured_at.
 */
async function list(businessId, { kind = null, before = null, limit = 30, opensHouses = false } = {}) {
  const page = Math.min(100, Math.max(1, Number(limit) || 30));
  const base = (q) => {
    let out = q.in('payment_status', CAPTURED).is('gig_id', null).not('captured_at', 'is', null)
      .order('captured_at', { ascending: false }).limit(page + 1);
    if (before) out = out.lt('captured_at', before);
    return out;
  };
  const [{ data: toIt, error: e1 }, { data: forIt, error: e2 }] = await Promise.all([
    base(supabaseAdmin.from('Payment').select('*').eq('payee_id', businessId)),
    base(supabaseAdmin.from('Payment').select('*').eq('metadata->>business_user_id', businessId)),
  ]);
  if (e1 || e2) throw new Error(`Failed to read payments: ${(e1 || e2).message}`);
  const byId = new Map([...(toIt || []), ...(forIt || [])].map((p) => [p.id, p]));
  let rows = [...byId.values()].sort((a, b) => String(b.captured_at).localeCompare(String(a.captured_at)));
  if (kind) rows = rows.filter((p) => kindOf(p) === kind);
  const more = rows.length > page;
  rows = rows.slice(0, page);
  const [names, houses] = await Promise.all([payerNames(rows.map((p) => p.payer_id)), crewDayRows(rows, opensHouses), markInWallet(businessId, rows)]);
  return { payments: rows.map((p) => summary(p, names, houses)), next_before: more ? rows[rows.length - 1].captured_at : null };
}

module.exports = { figures, lines, detail, list, readBusinessPayment, payoutState, kindOf, CAPTURED };
