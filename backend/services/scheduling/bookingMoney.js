'use strict';

// ============================================================
// The money of a business's booking (Wave C): its price, what was paid when it was booked, and what is left, in words
// the apps draw as they are; and the bill for what is left, an ordinary invoice (Booking.balance_invoice_id).
// ============================================================

const { DateTime } = require('luxon');
const supabaseAdmin = require('../../config/supabaseAdmin');
const returnedRefunds = require('../returnedRefunds');
const logger = require('../../utils/logger');
const { isFeatureEnabled } = require('../featureFlagService');
const { getTeamMembersWithPermissions } = require('../../utils/businessPermissions');
const { businessClock, money, payerShortName, readByIds } = require('../businessMoney/shared');
const { correctionOf } = require('../businessMoney/feeCorrection');
const { chargeNowCents, MIN_CARD_CENTS, DECLINED, backText, cancelRefundCents, cancellationPayment, missedRefundCents, payoutAfter, supportUrl, LOOKED_AT } = require('./schedulingPaymentsService');
const { heldForDeposit, schedulingOn } = require('./schedulingShared');
const { isHoldGoingBack } = require('../../stripe/paymentStateMachine');

const invoicePayments = () => require('../businessMoney/invoicePayments');
const payLinks = () => require('../businessMoney/payLinks');
const businessRefunds = () => require('../businessMoney/refunds');
const fail = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });

// Charged at some point, whatever was given back since.
const CHARGED = new Set(['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refund_pending', 'refunded_partial', 'refunded_full', 'disputed']);
const HELD = new Set(['authorized', 'capture_pending']);
const isCharged = (payment) => CHARGED.has(payment?.payment_status) && !isHoldGoingBack(payment);
const UNPAID = ['sent', 'viewed', 'overdue'];

/** True when a payment's card is held, or was charged. */
const isHeldOrCharged = (payment) => HELD.has(payment?.payment_status) || isCharged(payment);

/** The booking's whole price, as it was when it was booked. */
const priceOf = (booking) => booking.policy_snapshot?.total_cents ?? booking.policy_snapshot?.price_cents ?? 0;

/**
 * True when a booking's bill is its own customer's to hear about: the one sent to their account, or, for a guest with no
 * account, the pay-link the business made its bill. A pay-link on a booking that has an account is paid by whoever opens it.
 */
const isTheirs = (booking, invoice) => (booking.invitee_user_id
  ? invoice?.recipient_user_id === booking.invitee_user_id : Boolean(invoice?.pay_link_token));

// A booking that waits to be paid for holds its time this long.
const CHECKOUT_HOLD_MS = 30 * 60 * 1000;

/** Until when a business's customer can pay for the booking they made: half an hour, or the visit if that is sooner. */
const payUntilMs = (booking) => Math.min(Date.parse(booking.created_at) + CHECKOUT_HOLD_MS, Date.parse(booking.start_at));

/** True while this signed-in person can pay for a booking they made and haven't paid for. */
function canPayNow(booking, payment, viewerId) {
  return Boolean(viewerId) && booking.invitee_user_id === viewerId && booking.status === 'pending'
    && ['authorize_pending', 'authorization_failed'].includes(payment?.payment_status) && Date.now() < payUntilMs(booking);
}

/** A visit paid with a session of a package: nothing to pay or collect, and in words where the session is. */
function paidWithSession(booking, price, viewer) {
  const whose = viewer === 'business' ? 'their' : 'your';
  const back = ['cancelled', 'declined'].includes(booking.status);
  return {
    price_cents: price, price_text: money(price), paid_cents: 0, paid_text: money(0), refunded_cents: 0, refunded_text: null, refund_note: null,
    balance_cents: 0, balance_text: money(0), balance_state: 'none', balance_invoice_id: null, pay_url: null, pay_now_text: null,
    text: back ? `The session went back to ${whose} package` : `Paid with a session of ${whose} package`,
  };
}

/** One booking's money, for its customer or its business (pure). Null when there is none to speak of. */
function describe(booking, payment, invoice, viewer, viewerId = null, returned = new Map()) {
  const price = priceOf(booking);
  // A visit made from a quote: the quote has its money.
  if (booking.owner_type !== 'business' || booking.policy_snapshot?.quote_id) return null;
  if (booking.package_credit_id) return paidWithSession(booking, price, viewer);
  if (!payment && price < MIN_CARD_CENTS) return null;
  const mine = viewer === 'business';
  const charged = payment ? payment.amount_total : 0;
  const paid = isCharged(payment) ? charged : 0;
  const closed = ['cancelled', 'declined', 'no_show'].includes(booking.status);
  const bill = invoice && invoice.status !== 'void' ? invoice : null;
  const left = Math.max(0, price - charged);

  let balanceState = 'none';
  if (bill) balanceState = bill.status === 'paid' ? 'paid' : 'billed';
  else if (!closed && left >= MIN_CARD_CENTS) balanceState = 'not_billed';
  const balance = bill ? bill.total_cents : balanceState === 'not_billed' ? left : 0;

  // A bill given back in full is void. On a booking that won't happen, it still says it was paid.
  const wasPaid = closed && !bill && isCharged(invoice?.payment);
  const billPaid = balanceState === 'paid' ? balance : wasPaid ? invoice.payment.amount_total : 0;
  const billBack = billPaid ? invoice.payment?.refunded_amount || 0 : 0;
  const refunded = (payment?.refunded_amount || 0) + billBack;
  // What its reader is told they paid: a customer, not what someone else paid for them.
  const theirs = mine || isTheirs(booking, invoice);

  const parts = [];
  if (paid && left >= MIN_CARD_CENTS && !billPaid) parts.push(`${money(paid)} deposit paid`);
  else if (paid + billPaid > 0) parts.push(`${money(paid + billPaid)} paid`);
  else if (payment && !closed) {
    if (isHoldGoingBack(payment)) parts.push('Card not charged');
    else if (HELD.has(payment.payment_status)) parts.push(mine ? `${money(charged)} held until you approve` : `${money(charged)} held on your card until they approve`);
    else parts.push(mine ? `Waiting for ${money(charged)}` : `${money(charged)} to pay now`);
  }
  // What reached the customer, when their bank sent a refund back; the business gave it back all the same.
  const back = returnedRefunds.payerReads(payment?.refunded_amount, returned.get(payment?.id));
  const billReached = returnedRefunds.payerReads(billBack, billBack ? returned.get(invoice.payment.id) : null);
  const notes = [back.note, billReached.note].filter(Boolean);
  // Somebody else's bank is no news for this customer, and what went back to them reads as before.
  const forThem = theirs ? notes : [back.note].filter(Boolean);
  const reached = back.cents + (theirs ? billReached.cents : billBack);
  const owed = (returned.get(payment?.id)?.owed || 0) + (billBack ? returned.get(invoice.payment.id)?.owed || 0 : 0);
  if (mine && refunded > 0) parts.push(`${money(refunded)} refunded${owed > 0 ? ` (${owed < refunded ? `${money(owed)} of it ` : ''}sent back by the bank)` : ''}`);
  if (!mine && reached > 0) parts.push(`${money(reached)} refunded`);
  if (!mine) parts.push(...forThem);
  if (balanceState === 'not_billed') parts.push(mine ? `${money(balance)} to collect` : `${money(balance)} to pay after`);
  if (balanceState === 'billed') parts.push(mine ? `${money(balance)} bill sent` : `${money(balance)} to pay`);
  if (!parts.length) return null;
  const own = { paid: theirs ? paid + billPaid : paid, refunded: mine ? refunded : theirs ? reached : back.cents };

  return {
    price_cents: price,
    price_text: money(price),
    paid_cents: own.paid,
    paid_text: money(own.paid),
    refunded_cents: own.refunded,
    refunded_text: own.refunded > 0 ? money(own.refunded) : null,
    refund_note: mine || !forThem.length ? null : `${forThem.join('. ')}.`,
    balance_cents: balance,
    balance_text: money(balance),
    balance_state: balanceState,
    // A pay-link is paid at its own page, by whoever opens it: its guest has no invoice to open.
    balance_invoice_id: bill && (mine || !bill.pay_link_token) ? bill.id : null,
    pay_url: !mine && balanceState === 'billed' && bill.pay_link_token ? payLinks().payLinkUrl(bill.pay_link_token) : null,
    // "Pay $60.00": there only while the one reading it can.
    pay_now_text: !mine && canPayNow(booking, payment, viewerId) ? money(charged) : null,
    text: parts.join(' · '),
  };
}

// Both creation and payment of the balance need the same current deposit receipt.
// Read refund attempts with the payment. A request may already exist before its status changes.
const DEPOSIT_FIELDS = 'id, amount_total, refunded_amount, payment_status, captured_at, fee_basis, metadata, currency, '
  + 'booking_id, sold_type, sold_id, payment_type, payer_id, is_guest, payee_id, dispute_id, dispute_status, '
  + 'requests:PaymentRefundRequest!payment_id(status), refunds:Refund!payment_id(refund_status)';
// A deposit that was given back is settled too: the rest of the visit is still owed, on the deposit's terms.
const DEPOSIT_SETTLED = new Set(['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial', 'refunded_full']);
// Without a status it isn't known to be over, as in link_booking_balance.
const refundOpen = (status) => !status || ['pending', 'requires_action'].includes(status);
const DISPUTE_OVER = new Set(['won', 'lost', 'warning_closed', 'charge_refunded', 'prevented']);

function moneyRows(rows, includeBasis = false) {
  const fields = 'id, amount_total, refunded_amount, payment_status, captured_at';
  return Promise.all([
    readByIds(rows.map((b) => b.payment_id), (ids) => supabaseAdmin.from('Payment').select(includeBasis ? DEPOSIT_FIELDS : fields).in('id', ids)),
    readByIds(rows.map((b) => b.balance_invoice_id), (ids) => supabaseAdmin.from('BusinessInvoice')
      .select('id, status, total_cents, pay_link_token, recipient_user_id, payment:payment_id(id, payment_status, captured_at, amount_total, refunded_amount)').in('id', ids)),
  ]);
}

/**
 * The money of these bookings: a Map of booking id → money, without the ones that have none. Two reads together,
 * however many bookings; none when none of them has a payment or a bill.
 * @param {Object[]} bookings  whole Booking rows
 * @param {'customer'|'business'} viewer
 * @param {string|null} [viewerId]  the customer, signed in
 */
async function moneyFor(bookings, viewer, viewerId = null) {
  const rows = (bookings || []).filter((b) => b.owner_type === 'business' && !b.cohost_of_booking_id);
  const [payments, invoices] = await moneyRows(rows);
  const returned = await returnedRefunds.shownFor([...payments, ...invoices.map((i) => i.payment)].filter((p) => p?.refunded_amount > 0).map((p) => p.id));
  const paymentOf = new Map(payments.map((p) => [p.id, p]));
  const invoiceOf = new Map(invoices.map((i) => [i.id, i]));
  const out = new Map();
  for (const b of rows) {
    const found = describe(b, paymentOf.get(b.payment_id) || null, invoiceOf.get(b.balance_invoice_id) || null, viewer, viewerId, returned);
    if (found) out.set(b.id, found);
  }
  return out;
}

/** moneyFor, to show beside the bookings: when it can't be read they are shown without it. */
async function moneyShown(bookings, viewer, viewerId = null) {
  try {
    return await moneyFor(bookings, viewer, viewerId);
  } catch (err) {
    logger.warn('[bookingMoney] bookings shown without their money', { error: err.message });
    return new Map();
  }
}

/**
 * Of these bookings, a business's that only wait for their customer to pay: nothing needs the business's yes yet. A Set of
 * ids; none when it can't be read, and approving one is refused all the same.
 */
async function waitingToBePaid(bookings) {
  const open = (bookings || []).filter((b) => b.owner_type === 'business' && b.status === 'pending' && !b.package_credit_id && !b.cohost_of_booking_id);
  try {
    const found = await readByIds(open.map((b) => b.payment_id), (ids) => supabaseAdmin.from('Payment').select('id, payment_status, captured_at').in('id', ids));
    const taken = new Set(found.filter(isHeldOrCharged).map((p) => p.id));
    return new Set(open.filter((b) => heldForDeposit(b) || (b.payment_id ? !taken.has(b.payment_id) : b.policy_snapshot?.price_cents > 0)).map((b) => b.id));
  } catch (err) {
    logger.warn('[bookingMoney] unread whether bookings are paid for', { error: err.message });
    return new Set();
  }
}

/**
 * What cancelling a booking gives its customer, said to the business before it does ("Priya gets $60.00 back."). Null
 * when no money is involved, or the booking can no longer be cancelled.
 */
async function cancelText(booking) {
  if (booking.owner_type !== 'business' || !['pending', 'confirmed'].includes(booking.status)) return null;
  const [{ data: payment }, billBack] = await Promise.all([
    booking.payment_id ? supabaseAdmin.from('Payment').select('amount_total, refunded_amount, payment_status, captured_at').eq('id', booking.payment_id).maybeSingle() : { data: null },
    // The bill they paid, when cancelling can give it back by itself: not one that is disputed, or already paid out.
    paidBillOf(booking).then((found) => (found && businessRefunds().refundableOf(found.payment).can_refund ? found.left : 0)).catch(() => 0),
  ]);
  const who = String(booking.invitee_name || '').trim().split(/\s+/)[0] || 'The customer';
  if (booking.package_credit_id) return `${who === 'The customer' ? 'The' : `${who}'s`} session goes back to their package.`;
  // A payment its payer disputes can't be refunded here: nothing is promised for it.
  const charged = isCharged(payment) && payment.payment_status !== 'disputed';
  const back = (charged ? payment.amount_total - (payment.refunded_amount || 0) : 0) + billBack;
  if (back > 0) return `${who} gets ${money(back)} back.`;
  return HELD.has(payment?.payment_status) || isHoldGoingBack(payment) ? `${who}'s card won't be charged.` : null;
}

// ── The bill for what is left ────────────────────────────────

/** Called from the shop's walk-in line. */
const isWalkIn = (booking) => booking.policy_snapshot?.walk_in === true;
const isOwing = (booking, described) => described?.balance_state === 'not_billed' && ['confirmed', 'completed'].includes(booking.status);

/** True when the business can bill what is left of this booking now. */
function canCollect(booking, described) {
  return isOwing(booking, described) && Boolean(booking.invitee_user_id);
}

/** True when its customer deleted their account (leavingCustomer), so there is nobody to send a link to. One the business typed in
 * may have no name and no email either: then the bill it had says so. */
async function customerLeft(booking) {
  if (booking.created_via !== 'manual') return !booking.invitee_name && !booking.invitee_email;
  if (!booking.balance_invoice_id) return false;
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('recipient_left_at').eq('id', booking.balance_invoice_id).maybeSingle();
  if (error) throw error;
  return Boolean(data?.recipient_left_at);
}

/**
 * What a pay-link would ask for, when the business can't bill what is left only because its guest has no account: for
 * filling in the form the apps already have. Null when there is nothing to ask for, or this business has no pay-links.
 * @returns {Promise<{ booking_id: string, amount_cents: number, label: string, at_shop?: boolean }|null>} at_shop: a walk-in,
 *   whom no link can be sent to: its code is shown at the shop. label: "Deep clean, Dec 14", what
 *   the payer reads. booking_id goes back with the form, which makes the link this booking's bill (payLinkBill).
 */
async function payLinkFor(booking, described, serviceName) {
  if (!isOwing(booking, described) || booking.invitee_user_id) return null;
  if (await customerLeft(booking)) return null;
  const { PAY_LINK_MIN, PAY_LINK_MAX } = payLinks();
  const cents = described.balance_cents;
  if (cents < PAY_LINK_MIN || cents > PAY_LINK_MAX) return null;
  const [on, zone] = await Promise.all([isFeatureEnabled('business_pay_links', String(booking.owner_id)), businessClock(booking.owner_id)]);
  if (!on) return null;
  return { booking_id: booking.id, amount_cents: cents, label: `${(serviceName || 'Visit').slice(0, 200)}, ${DateTime.fromISO(booking.start_at, { zone }).toFormat('LLL d')}`,
    ...(isWalkIn(booking) ? { at_shop: true } : {}) };
}

/** The bill of a booking that isn't cancelled, or null. */
async function standingBill(booking) {
  if (!booking.balance_invoice_id) return null;
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('id, status').eq('id', booking.balance_invoice_id).maybeSingle();
  if (error) throw error;
  return data && data.status !== 'void' ? data : null;
}

/** Puts the bill on its booking, in place of none or a cancelled one, while it stands and no session of a package pays
 * for it. Answers the id of the bill it has. */
async function linkBill(booking, bill, expected) {
  const invoiceId = bill.id;
  // An invoice may have taken time to save. Recheck the original booking and deposit
  // against the bill under the same lock as the attachment, including on a second tap.
  const terms = {
    p_booking_id: booking.id,
    p_business_id: booking.owner_id,
    p_invoice_id: invoiceId,
    p_version: booking.updated_at,
    p_previous_id: booking.balance_invoice_id ?? null,
    p_customer_id: booking.invitee_user_id ?? null,
    p_deposit_id: booking.payment_id ?? null,
    p_paid_cents: expected.paid,
    p_basis: (expected.corrected && bill.fee_basis) || (expected.basis ?? null),
  };
  // A lost reply can follow a committed attachment. Repeating the exact claim
  // checks the same invoice under the booking lock before the sender acts on it.
  for (let attempt = 0; attempt < 2; attempt++) {
    let result;
    try {
      result = await supabaseAdmin.rpc('link_booking_balance', terms);
    } catch {
      continue;
    }
    if (result.error) {
      if (result.status === 0 || result.status >= 500) continue;
      break;
    }
    if (result.data === 'linked') return invoiceId;
    if (result.data === 'changed') return null;
    break;
  }
  throw paymentCheckFailed();
}

/** A tip is offered where the business takes them: what the sender chose, or as at its counter. */
async function tipsFor(businessId, asked) {
  if (!(await isFeatureEnabled('business_invoice_tips', String(businessId)))) return false;
  if (typeof asked === 'boolean') return asked;
  const { data } = await supabaseAdmin.from('BusinessProfile').select('counter_qr_tips_on').eq('business_user_id', businessId).maybeSingle();
  return data?.counter_qr_tips_on === true;
}

const paymentCheckFailed = () => fail(503, 'PAYMENT_CHECK_FAILED', "We couldn't check this payment. Please try again in a moment.");

/**
 * The fee basis of this booking's deposit, for the bill of the rest. Only a booking without a deposit can use a new invoice's terms.
 * Once the deposit's fee was corrected (feeCorrection.js) a new bill is an own customer's, and one that was made before keeps its own basis.
 * @param {boolean} [sent] the bill was sent already: whatever happens to the deposit since, its customer can pay the bill
 * @param {string|null} [billBasis] what the bill that is there already was made with
 */
function depositBasis(booking, payment, sent = false, billBasis = null) {
  const policy = booking.policy_snapshot || {};
  const deposit = policy.deposit_cents;
  if (!booking.payment_id) {
    if (deposit > 0 && policy.price_cents > 0) throw paymentCheckFailed();
    return null;
  }
  const amount = payment?.amount_total;
  const matches = payment?.id === booking.payment_id && payment.payment_type === 'booking_payment'
    // Claiming a guest booking sets both account IDs and retains its guest origin.
    && payment.payer_id === booking.invitee_user_id && (booking.invitee_user_id || payment.is_guest)
    && payment.payee_id === (booking.owner_user_id || booking.host_user_id)
    && (payment.booking_id === booking.id || payment.sold_id === booking.id)
    && (!payment.booking_id || payment.booking_id === booking.id)
    && (!payment.sold_id || payment.sold_id === booking.id)
    && (!payment.sold_type || payment.sold_type === 'booking');
  if (!matches || !['own', 'pantopus'].includes(payment.fee_basis)
    || payment.currency?.toUpperCase() !== 'USD' || String(policy.currency || 'USD').toUpperCase() !== 'USD'
    || !Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(priceOf(booking)) || amount > priceOf(booking)
    || (deposit != null && chargeNowCents({ ...policy, owner_type: 'business' }) !== amount)) throw paymentCheckFailed();
  const basis = correctionOf(payment) ? billBasis || 'own' : payment.fee_basis;
  if (sent) return basis;

  if (!payment.requests || !payment.refunds) throw paymentCheckFailed();
  const disputed = payment.payment_status === 'disputed' || payment.dispute_id || payment.dispute_status;
  if (disputed && !DISPUTE_OVER.has(payment.dispute_status)) {
    throw fail(409, 'DEPOSIT_DISPUTED', "The customer's bank is looking into the deposit. You can send the bill once that's settled.");
  }
  if (payment.payment_status === 'refund_pending' || payment.requests.some(r => refundOpen(r.status))
    || payment.refunds.some(r => refundOpen(r.refund_status))) {
    throw fail(409, 'DEPOSIT_REFUNDING', "The deposit is being refunded. You can send the bill once that's done.");
  }
  if (!disputed && !DEPOSIT_SETTLED.has(payment.payment_status)) throw paymentCheckFailed();
  return basis;
}

/** Read the deposit amount and its terms together, before making an invoice or a guest payment link. */
async function billTerms(booking) {
  if (booking.owner_type !== 'business' || booking.cohost_of_booking_id) return {};
  const [[payment], [invoice]] = await moneyRows([booking], true).catch(() => { throw paymentCheckFailed(); });
  if (booking.balance_invoice_id && invoice?.id !== booking.balance_invoice_id) throw paymentCheckFailed();
  const basis = depositBasis(booking, payment);
  return { described: describe(booking, payment, invoice, 'business'), basis, corrected: Boolean(correctionOf(payment)), paid: payment?.amount_total ?? 0 };
}

/**
 * "Collect the balance": an invoice to the guest for what their booking still costs. One bill stands for a booking at a
 * time: a second tap, or a second person's, answers the first one, as it was sent. Throws { statusCode, code, message },
 * and `money` with them when `expected_balance_cents`, the sum the sender was shown, isn't what is left any more.
 * @returns {Promise<{ invoiceId: string, made: boolean }>}
 */
async function collectBalance({ booking, actorId, body = {} }) {
  if (booking.policy_snapshot?.quote_id) throw fail(409, 'BILL_FROM_QUOTE', 'This visit came from a quote. Send its final bill from the quote.');
  const terms = await billTerms(booking);
  const { described, basis } = terms;
  if (described?.balance_state === 'billed') return { invoiceId: described.balance_invoice_id, made: false };
  if (!booking.invitee_user_id && described?.balance_state === 'not_billed') {
    throw fail(422, 'NO_ACCOUNT', "This guest isn't on Pantopus. Send them a pay-link instead.");
  }
  if (!canCollect(booking, described)) throw fail(409, 'NOTHING_TO_COLLECT', 'There is nothing left to collect for this booking.');

  const [{ data: eventType }, tipsOn] = await Promise.all([
    supabaseAdmin.from('EventType').select('name').eq('id', booking.event_type_id).maybeSingle(),
    tipsFor(booking.owner_id, body.tips_on),
  ]);
  const service = eventType?.name || 'your visit';
  const { id, standing } = await billIdFor(booking);
  if (standing) return resumeBill(booking, standing, terms);
  // A deposit joined the booking while they were asked "Collect $70.00?": nothing goes out until they saw the new sum.
  if (body.expected_balance_cents != null && body.expected_balance_cents !== described.balance_cents) {
    throw Object.assign(fail(409, 'BALANCE_CHANGED', `What's left to pay changed. It is ${described.balance_text} now.`), { money: described });
  }
  try {
    const { invoice } = await require('../businessMoney/invoices').sendInvoice({
      businessId: booking.owner_id,
      actorId,
      recipientId: booking.invitee_user_id,
      lineItems: [
        { description: (described.paid_cents ? `Balance for ${service}` : service).slice(0, 255), amount_cents: described.balance_cents, quantity: 1 },
        ...(body.extra_lines || []),
      ],
      dueDate: body.due_date || null,
      memo: null,
      tipsOn,
      taxCents: body.tax_cents || 0,
      ...depositSale(basis),
      // Someone who hides from the business still gets the bill for what they booked themself.
      agreed: booking.created_by === booking.invitee_user_id,
      // Booked before a block between them: billed all the same, out of the chat (invoices.sendingRule).
      bookedAt: booking.created_at,
      // The bill's id is the booking's, whoever taps: of two taps at once, one saves it and the other finds it.
      columns: { id },
      bookingId: booking.id,
      // Before anyone hears of it. A booking cancelled meanwhile isn't billed.
      onMade: async (saved) => {
        if ((await linkBill(booking, saved, terms)) !== saved.id) throw fail(409, 'BOOKING_CHANGED', 'This booking just changed. Reload to see it.');
      },
    });
    return { invoiceId: invoice.id, made: true };
  } catch (err) {
    if (err.code !== 'INSERT_FAILED') throw err;
    const { data: other, error } = await supabaseAdmin.from('BusinessInvoice').select('*').eq('id', id).neq('status', 'void').maybeSingle();
    if (error || !other) throw err;
    return resumeBill(booking, other, terms);
  }
}

// How many times one booking can be billed again after its bill was cancelled.
const MAX_BILLS = 20;

/** The id of this booking's next bill, or the bill already `standing`. A cancelled bill is never used again. */
async function billIdFor(booking) {
  const ids = Array.from({ length: MAX_BILLS }, (_, n) => invoicePayments().uuidFrom(`booking-balance:${booking.id}:${n}`));
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('*').in('id', ids);
  if (error) throw error;
  const standing = data.find((invoice) => invoice.status !== 'void');
  if (standing) return { standing };
  const used = new Set(data.map((invoice) => invoice.id));
  const id = ids.find((next) => !used.has(next));
  if (!id) throw fail(409, 'NOTHING_TO_COLLECT', 'This booking was billed too many times. Send an invoice instead.');
  return { id };
}

/** A bill another tap made, or a try that was cut short: on its booking, in the chat and in Mail, each once. */
async function resumeBill(booking, invoice, terms) {
  if ((await linkBill(booking, invoice, terms)) !== invoice.id) throw fail(409, 'BOOKING_CHANGED', 'This booking just changed. Reload to see it.');
  void require('../invoiceBills').deliverBillSafe(invoice);
  void require('../moneyCards').writeCard(invoice);
  return { invoiceId: invoice.id, made: false };
}

async function billingBooking(businessId, bookingId) {
  if (!schedulingOn()) throw fail(403, 'SCHEDULING_UNAVAILABLE', "Online booking isn't available yet.");
  const read = async () => supabaseAdmin.from('Booking').select('*').eq('id', bookingId)
    .eq('owner_type', 'business').eq('owner_id', businessId).is('cohost_of_booking_id', null).maybeSingle();
  const { data: booking, error } = await read().catch(() => { throw paymentCheckFailed(); });
  if (error || booking === undefined) throw paymentCheckFailed();
  if (!booking) throw fail(404, 'BOOKING_NOT_FOUND', "That booking isn't this business's.");
  if (booking.policy_snapshot?.quote_id) throw fail(409, 'BILL_FROM_QUOTE', 'This visit came from a quote. Send its final bill from the quote.');
  return booking;
}

function depositSale(basis) {
  return basis ? { soldType: 'booking', basis } : {};
}

function balanceTerms(described, basis, lineItems) {
  const balanceCents = described.balance_cents;
  if (!Number.isSafeInteger(balanceCents) || balanceCents < MIN_CARD_CENTS) throw paymentCheckFailed();
  // The first line is the booking. Tax and any extra work are separate.
  const first = lineItems?.[0];
  if (lineItems !== undefined && (first?.amount_cents !== balanceCents || (first.quantity ?? 1) !== 1)) {
    throw fail(409, 'BALANCE_LINE', `${money(balanceCents)} is left to pay for this booking. Keep that as the first line, and add anything extra as its own line.`);
  }
  return { ...depositSale(basis), balanceCents };
}

/** For a business's authorized invoice preview. Use the same customer, balance and deposit as collection. */
async function billPreview({ businessId, bookingId, recipientUserId, payLink, lineItems }) {
  const booking = await billingBooking(businessId, bookingId);
  const matches = payLink
    ? !booking.invitee_user_id && !recipientUserId
    : recipientUserId && booking.invitee_user_id === recipientUserId;
  if (!matches) throw fail(409, 'BOOKING_CHANGED', 'This booking just changed. Reload to see it.');
  const { described, basis } = await billTerms(booking);
  if (!isOwing(booking, described)) throw fail(409, 'NOTHING_TO_COLLECT', 'There is nothing left to collect for this booking.');
  return {
    ...balanceTerms(described, basis, lineItems),
    payoutText: isAhead(booking) ? BILL_BEFORE_VISIT_TEXT : null,
  };
}

/**
 * A pay-link as the bill of one of the business's bookings, for a guest with no account. As with Collect, one bill stands
 * for a booking at a time: a second tap, or a second person's, answers the first one, as it was made.
 * Throws { statusCode, code, message }.
 * @returns {Promise<{ standing: object } | { id: string, bookingId: string, balanceCents: number, soldType?: string, basis?: string,
 *   onMade: (invoice: object) => Promise<void> }>} the link it has,
 *   or the id to make one with, and what puts it on its booking before anyone hears of it
 */
async function payLinkBill({ businessId, bookingId, lineItems }) {
  const booking = await billingBooking(businessId, bookingId);
  if (booking.invitee_user_id) throw fail(409, 'HAS_ACCOUNT', 'This guest is on Pantopus. Collect from the booking instead.');
  const terms = await billTerms(booking);
  const { described, basis } = terms;
  const billed = described?.balance_state === 'billed';
  if (!billed && !isOwing(booking, described)) throw fail(409, 'NOTHING_TO_COLLECT', 'There is nothing left to collect for this booking.');

  const onMade = async (invoice) => {
    if ((await linkBill(booking, invoice, terms)) !== invoice.id) throw fail(409, 'BOOKING_CHANGED', 'This booking just changed. Reload to see it.');
  };
  const { id, standing } = await billIdFor(booking);
  if (!standing) {
    if (billed) throw fail(409, 'BOOKING_CHANGED', 'This booking just changed. Reload to see it.');
    return { id, bookingId: booking.id, guestName: booking.invitee_name || 'Booking', onMade, ...balanceTerms(described, basis, lineItems) };
  }
  // One another tap made, or a try that was cut short before it was on its booking.
  if (!standing.pay_link_token) throw fail(409, 'ALREADY_BILLED', 'This booking already has a bill.');
  if (!billed) await onMade(standing);
  if (!UNPAID.includes(standing.status)) throw fail(409, 'NOTHING_TO_COLLECT', 'There is nothing left to collect for this booking.');
  return { standing };
}

// ── Cancelling ───────────────────────────────────────────────

// A cancelled booking whose paid bill stands, and whose business was told so (a BookingReminderLog kind).
const BILL_STANDS = 'bill_stands';

/** The business cancelled it; otherwise its customer did. */
const businessCancelled = (booking) => Boolean(booking.cancelled_by) && booking.cancelled_by !== booking.invitee_user_id;

/**
 * True while a business's customer who cancels gets back all they paid for a booking: its free time isn't over, or
 * nothing was taken to book it, and so they were never told that cancelling costs anything.
 * @param {Object|null} payment  what was taken to book it
 */
function isFreeToCancel(booking, payment, atMs = Date.now()) {
  if (!booking.payment_id) return true;
  return Boolean(payment) && cancelRefundCents(booking, payment.amount_total, atMs) >= payment.amount_total;
}

/** True when a cancelled booking's paid bill goes back: the business cancelled it, or its customer did while that was free. */
async function givesBillBack(booking) {
  if (businessCancelled(booking)) return true;
  if (!schedulingOn()) return false;
  if (!booking.payment_id) return true;
  const { data: payment, error } = await supabaseAdmin.from('Payment').select('amount_total, metadata').eq('id', booking.payment_id).maybeSingle();
  if (error) throw error;
  return isFreeToCancel(booking, payment, Date.parse(payment?.metadata?.booking_cancellation?.decided_at));
}

/** The one refund of its bill that a cancelled booking makes, however often it is asked for. */
const cancelRequestId = (booking) => invoicePayments().uuidFrom(`booking-cancel:${booking.id}`);

/** A booking's bill and the payment it was paid with, or null when nobody paid it. */
async function paidBillOf(booking) {
  if (!booking.balance_invoice_id) return null;
  const { data, error } = await supabaseAdmin.from('BusinessInvoice').select('id, recipient_user_id, pay_link_token, payment:payment_id(*)')
    .eq('id', booking.balance_invoice_id).maybeSingle();
  if (error) throw error;
  if (!isCharged(data?.payment)) return null;
  return { invoice: data, payment: data.payment, left: data.payment.amount_total - (data.payment.refunded_amount || 0) };
}

const billStands = (cents) => `The ${money(cents)} bill you paid is between you and the business.`;

/**
 * What a business's customer gets back if they cancel now, the bill they paid included: read before they do.
 * @param {Object|null} payment  what was taken to book it
 * @param {{ priced?: boolean }} [service]  it has a price, so somebody who hasn't paid yet reads that cancelling costs nothing
 * @returns {Promise<{ refund_estimate_cents?: number, cancel_text?: string }>} neither, when there is no money in it or it can't be read
 */
async function ifCancelled(booking, payment, { priced = false } = {}) {
  if (booking.package_credit_id) return { cancel_text: 'The session goes back to your package.' };
  try {
    const found = await paidBillOf(booking);
    const bill = found?.left > 0 && isTheirs(booking, found.invoice) ? found : null;
    const going = isHoldGoingBack(payment);
    const taken = going || isHeldOrCharged(payment) ? payment : null;
    if (!taken && !bill) return priced && !booking.payment_id && !found ? { cancel_text: 'Nothing to pay if you cancel.' } : {};
    const left = taken && !going ? Math.max(0, taken.amount_total - (taken.refunded_amount || 0)) : 0;
    const back = taken && !going ? Math.max(0, cancelRefundCents(booking, taken.amount_total) - (taken.refunded_amount || 0)) : 0;
    const billBack = bill && isFreeToCancel(booking, taken) && businessRefunds().refundableOf(bill.payment).can_refund ? bill.left : 0;
    const total = back + billBack;

    const parts = [];
    if (going || HELD.has(taken?.payment_status)) parts.push("Your card won't be charged.");
    else if (total > 0) parts.push(total === left + (bill?.left || 0) ? `You get your ${money(total)} back.` : `You get ${money(total)} back.`);
    else if (left > 0) parts.push(`Your ${money(left)} isn't refunded.`);
    if (bill && !billBack) parts.push(billStands(bill.left));
    return { refund_estimate_cents: total, ...(parts.length ? { cancel_text: parts.join(' ') } : {}) };
  } catch (err) {
    logger.warn('[bookingMoney] what cancelling gives back is unread', { bookingId: booking.id, error: err.message });
    return {};
  }
}

/**
 * What a cancelled booking's bill gives its customer back. Null when there is nothing to say: no bill, one nobody paid,
 * one that someone else paid.
 * @returns {Promise<{ cents: number, state: 'sent'|'sending'|'stands', looked?: boolean }|null>} stands: it is the business's to settle; looked:
 *   nothing more is sent by itself, and somebody at Pantopus looks at it
 */
async function billAfterCancel(booking) {
  if (booking.owner_type !== 'business' || booking.status !== 'cancelled') return null;
  try {
    const bill = await paidBillOf(booking);
    if (!bill || !isTheirs(booking, bill.invoice)) return null;
    const id = businessRefunds().requestIdFor(bill.payment.id, cancelRequestId(booking));
    const { data: request, error } = await supabaseAdmin.from('PaymentRefundRequest').select('status, amount_cents, provider_status').eq('id', id).maybeSingle();
    if (error) throw error;
    if (request?.status === 'succeeded') return { cents: request.amount_cents, state: 'sent' };
    if (['pending', 'requires_action'].includes(request?.status)) return { cents: request.amount_cents, state: 'sending', looked: require('../paymentRefundService').waitsForPerson(request) };
    if (bill.left <= 0) return null;
    const onItsWay = !request && businessRefunds().refundableOf(bill.payment).can_refund && await givesBillBack(booking);
    return { cents: bill.left, state: onItsWay ? 'sending' : 'stands' };
  } catch (err) {
    logger.warn('[bookingMoney] a cancelled booking shown without its bill', { bookingId: booking.id, error: err.message });
    return null;
  }
}

/**
 * What a cancelled or declined booking gives its customer back: what was taken to book it, and the bill they paid.
 * @param {{ retry?: boolean }} [options]  retry: a refund still on its way is tried again. Without it, Stripe isn't asked.
 * @returns {Promise<{ answer: Object|null, back: string|null }>} answer: the booking's cancellation_payment; back: the same
 *   for a notice, "$220.00 comes back to your card."
 */
async function cancelOutcome(booking, { retry = false } = {}) {
  const { answer: said, back } = await outcomeOfCancel(booking, retry);
  const answer = said && await withReturned(booking, said);
  // A sentence that says "Contact Pantopus support" comes with what that opens.
  return { answer: answer && { ...answer, support_url: supportUrl('booking', booking.id, answer.message) }, back };
}

/** The same answer once their bank sent the refund back: it was sent, and it isn't with them. Unread, it says what it said. */
async function withReturned(booking, answer) {
  if (answer.operation === 'release') return answer;
  try {
    const { data: bill } = booking.balance_invoice_id
      ? await supabaseAdmin.from('BusinessInvoice').select('payment_id, recipient_user_id, pay_link_token').eq('id', booking.balance_invoice_id).maybeSingle() : { data: null };
    const found = await returnedRefunds.shownFor([booking.payment_id, bill && isTheirs(booking, bill) ? bill.payment_id : null]);
    const notes = [...found.values()].map((one) => returnedRefunds.payerReads(one.cents, one).note).filter(Boolean);
    if (!notes.length) return answer;
    const ended = booking.status === 'declined' ? 'Your booking was declined' : 'Your booking is cancelled';
    const note = `${notes.join('. ')}.`;
    return { ...answer, message: answer.operation === 'refund' && answer.status === 'succeeded' ? `${ended}. ${note}` : `${answer.message} ${note}`, refund_note: note };
  } catch (err) {
    logger.warn('[bookingMoney] a refund that came back is unread', { bookingId: booking.id, error: err.message });
    return answer;
  }
}

async function outcomeOfCancel(booking, retry) {
  const taken = await cancellationPayment(booking, retry);
  const bill = await billAfterCancel(booking);
  if (!bill) return { answer: taken, back: backText(taken) };
  if (!schedulingOn()) return { answer: taken, back: backText(taken, bill.state === 'sent' ? bill.cents : 0) };
  if (bill.state === 'stands') {
    const said = taken || { status: 'not_required', can_retry: false, message: 'Your booking is cancelled.' };
    const stands = billStands(bill.cents);
    return { answer: { ...said, message: `${said.message} ${stands}` }, back: [backText(taken), stands].filter(Boolean).join(' ') };
  }
  const back = backText(taken, bill.cents);
  // What was taken to book it has a problem of its own, which is said first.
  if (['needs_review', 'unavailable'].includes(taken?.status)) {
    return { answer: { ...taken, message: `${taken.message} The ${money(bill.cents)} bill you paid comes back to your card.` }, back };
  }
  const cents = bill.cents + (taken?.operation === 'refund' ? taken.amount_cents || 0 : 0);
  const sending = bill.state === 'sending' || taken?.status === 'pending';
  const looked = Boolean(bill.looked || taken?.waits_for_person);
  return { back, answer: {
    status: sending ? 'pending' : 'succeeded', operation: 'refund', amount_cents: cents, can_retry: sending && !looked, ...(looked ? { waits_for_person: true } : {}),
    message: looked ? `Your booking is cancelled. Your ${money(cents)} refund hasn't gone through yet. ${LOOKED_AT}` : sending ? `Your booking is cancelled. We're still sending your ${money(cents)} refund. We'll keep trying, and you can try again here.`
      : `Your booking is cancelled. We sent ${money(cents)} back to your card. Your bank can take a few days to show it.`,
  } };
}

/**
 * Cancels a bill nobody has paid. Stripe says first whether it was just paid.
 * @returns {Promise<object|null>} the bill as it stands when it wasn't cancelled (paid after all, or closed already); null when it was
 */
async function voidIfUnpaid(id, bill) {
  let standing = bill;
  if (UNPAID.includes(standing.status) && standing.payment_id) {
    const asked = await invoicePayments().finalize(id, { source: 'void_check' });
    if (asked.outcome === 'paid') standing = asked.invoice;
  }
  if (!UNPAID.includes(standing.status)) return standing;
  const { data: voided, error: voidError } = await supabaseAdmin.from('BusinessInvoice').update({ status: 'void', checkout_hold_until: null }).eq('id', id).in('status', UNPAID).select('payment_id');
  if (voidError) throw voidError;
  if (!voided.length) {
    // Paid, or closed by someone else, since Stripe was asked: read as it stands now, so one just paid is given back.
    const { data: now, error: readError } = await supabaseAdmin.from('BusinessInvoice').select('status, payment_id, total_cents, refunded_cents, recipient_user_id')
      .eq('id', id).maybeSingle();
    if (readError) throw readError;
    return now && !UNPAID.includes(now.status) ? now : null;
  }
  await require('../invoiceBills').onInvoiceVoid(id);
  // A payment under way is let go; one that lands anyway is given back in full.
  if (voided[0].payment_id) await invoicePayments().finalize(id, { paymentId: voided[0].payment_id, source: 'void' });
  return null;
}

/**
 * A visit was marked missed: the bill for what was left of its price, when nobody has paid it, is cancelled. A paid one
 * stays as it is, the business's to settle. Never fails the mark.
 */
async function dropUnpaidBill(booking) {
  if (!booking?.balance_invoice_id) return;
  const id = booking.balance_invoice_id;
  try {
    const { data: bill, error } = await supabaseAdmin.from('BusinessInvoice').select('status, payment_id').eq('id', id).maybeSingle();
    if (error || !bill) throw error || new Error('bill not found');
    await voidIfUnpaid(id, bill);
  } catch (err) {
    logger.error('[bookingMoney] unpaid bill not cancelled with its missed visit', { bookingId: booking.id, invoiceId: id, error: err.message });
  }
}

/**
 * A booking was cancelled: nobody owes for it. Its unpaid bill is cancelled. A paid one is given back when the business
 * cancelled, or its customer did while that was free; otherwise it is the business's to settle, and whoever handles its
 * money hears so. Never fails the cancel, and can be done again: a refund is made once. One that can't be made (already
 * paid out) is put to whoever handles the business's money.
 * @param {{ patient?: boolean }} [options]  patient: one that only wasn't made yet isn't put to them; sweepCancelledBills asks again
 */
async function settleBillOnCancel(booking, { patient = true } = {}) {
  if (!booking?.balance_invoice_id) return;
  const id = booking.balance_invoice_id;
  try {
    let { data: bill, error } = await supabaseAdmin.from('BusinessInvoice').select('status, payment_id, total_cents, refunded_cents, recipient_user_id')
      .eq('id', id).maybeSingle();
    if (error || !bill) throw error || new Error('bill not found');
    bill = await voidIfUnpaid(id, bill);
    if (!bill || bill.status !== 'paid' || !bill.payment_id) return;
    const byBusiness = businessCancelled(booking);
    const left = bill.total_cents - (bill.refunded_cents || 0);
    const link = `/app/businesses/${booking.owner_id}/dashboard?tab=money`;
    if (!(await givesBillBack(booking))) {
      if (!schedulingOn() || left <= 0) return;
      await tellMoneyPeople(booking, {
        key: 'booking-cancelled-paid',
        title: (who) => `${who} cancelled a visit that was paid in full`,
        body: `It was too late to cancel free. Whether the ${money(left)} bill goes back is up to you: refund it from Money, or keep it.`,
        link,
      });
      // Nothing more is done about it here: sweepCancelledBills doesn't read it again.
      await supabaseAdmin.from('BookingReminderLog').insert({ booking_id: booking.id, kind: BILL_STANDS });
      return;
    }
    try {
      await businessRefunds().refundBusinessPayment({
        businessId: booking.owner_id, paymentId: bill.payment_id, reason: 'other', clientRequestId: cancelRequestId(booking),
        note: byBusiness ? 'The booking was cancelled' : 'The customer cancelled the booking in time',
        actorId: byBusiness ? booking.cancelled_by : booking.owner_id,
        ...(patient ? {} : { pressed: false }), // the sweep asks every few minutes
      });
    } catch (err) {
      if (err.code === 'refunded') return;
      // Its own refund is on record and open: it is tried again (reconcilePaymentRefunds), or a person at Pantopus looks at it. Given back by hand as
      // well, the customer would have it twice.
      if (err.refundRequest?.requestId === businessRefunds().requestIdFor(bill.payment_id, cancelRequestId(booking))
        && ['pending', 'requires_action'].includes(err.refundRequest.status)) return;
      // Not made yet: Stripe or the database didn't answer, or another refund is going through.
      const notYet = !(err.statusCode < 500) || ['refund_in_progress', 'payment_changed'].includes(err.code);
      if (schedulingOn() && ((patient && notYet) || err.refundRequest?.providerRefundId)) return;
      logger.warn('[bookingMoney] paid bill not refunded with its cancel', { bookingId: booking.id, invoiceId: id, code: err.code });
      await tellMoneyPeople(booking, {
        key: 'booking-refund',
        who: bill.recipient_user_id,
        title: (who) => `Give ${who} ${money(left)} back`,
        body: byBusiness ? 'You cancelled their booking, and the rest of what they paid couldn\'t be refunded by itself. Refund it from Money.'
          : 'The booking was cancelled in time to get it all back, and this bill couldn\'t be refunded by itself. Refund it from Money.',
        link,
      });
    }
  } catch (err) {
    logger.error('[bookingMoney] bill not settled with its cancel', { bookingId: booking.id, invoiceId: id, error: err.message });
  }
}

/**
 * Cancelled bookings whose bill wasn't settled with them, because the server stopped, or Stripe or the database didn't
 * answer: settled now. Run every few minutes; looks back a day.
 */
async function sweepCancelledBills({ olderThanMs = 5 * 60 * 1000, sinceMs = 24 * 60 * 60 * 1000, limit = 100 } = {}) {
  const ago = (ms) => new Date(Date.now() - ms).toISOString();
  const { data, error } = await supabaseAdmin.from('Booking').select('*, bill:balance_invoice_id!inner(status)')
    .eq('owner_type', 'business').eq('status', 'cancelled').in('bill.status', [...UNPAID, 'paid'])
    .gte('updated_at', ago(sinceMs)).lte('updated_at', ago(olderThanMs)).order('updated_at', { ascending: false }).limit(limit);
  if (error) {
    logger.warn('[bookingMoney] cancelled bills unread', { error: error.message });
    return;
  }
  // A paid bill that stands was put to the business once (settleBillOnCancel); unread, they are all settled again.
  const paid = (data || []).filter((booking) => booking.bill?.status === 'paid').map((booking) => booking.id);
  const { data: told } = paid.length
    ? await supabaseAdmin.from('BookingReminderLog').select('booking_id').eq('kind', BILL_STANDS).in('booking_id', paid) : { data: [] };
  const stands = new Set((told || []).map((log) => log.booking_id));
  for (const booking of data || []) if (!stands.has(booking.id)) await settleBillOnCancel(booking, { patient: false });
}

/** A notice to whoever handles the business's money (finance.manage), once for each booking and kind. */
async function tellMoneyPeople(booking, { key, who: whoId = booking.invitee_user_id, title, body, link, amountCents = null }) {
  const [who, people] = await Promise.all([
    whoId ? payerShortName(whoId) : booking.invitee_name || 'A customer',
    getTeamMembersWithPermissions(booking.owner_id, ['finance.manage']),
  ]);
  const { createNotification } = require('../notificationService');
  await Promise.all(people.map((userId) => createNotification({
    userId,
    type: 'booking_balance',
    title: title(who),
    body,
    icon: '🧾',
    link,
    metadata: { booking_id: booking.id, business_id: booking.owner_id, ...(amountCents ? { amount_cents: amountCents } : {}) },
    context: 'personal',
    idempotencyKey: `${key}:${booking.id}:${userId}`,
  })));
}

// What whoever handles the business's money is told of a refund that wasn't made, by why it was owed.
const NOT_MADE = {
  [DECLINED]: { key: 'booking-decline-refund', owed: (_booking, total) => total,
    body: "Their booking was turned down, and what they paid couldn't be refunded by itself. Refund it from Money." },
  no_show: { key: 'booking-no-show-refund', owed: (booking, total) => Math.min(missedRefundCents(booking, total), total),
    body: "They missed their visit, and what your policy gives back of their payment couldn't be refunded by itself. Refund it from Money." },
};

/**
 * A request the business turned down gives back what was taken to book it, and a visit its customer missed gives back
 * what is over the no-show fee. When that couldn't even be started (Stripe or the database didn't answer), or Stripe
 * refused it, nothing tries again, so whoever handles the business's money hears, once, how much is owed. A refund that
 * was started is finished by its own request. Never fails the decline or the no-show.
 * @param {{ reason?: 'booking_declined'|'no_show' }} [options]  why it was owed, as refundForBooking was told
 */
async function refundNotMade(booking, { reason = DECLINED } = {}) {
  try {
    const { key, owed, body } = NOT_MADE[reason];
    const [{ data: payment, error }, { data: requests, error: requestsError }] = await Promise.all([
      supabaseAdmin.from('Payment').select('amount_total, refunded_amount, payment_status, captured_at').eq('id', booking.payment_id).maybeSingle(),
      supabaseAdmin.from('PaymentRefundRequest').select('status, amount_cents, description').eq('payment_id', booking.payment_id)
        .in('status', ['pending', 'requires_action', 'succeeded']),
    ]);
    if (error || requestsError || !payment) throw error || requestsError || new Error('payment not found');
    if (requests.some((request) => request.description === reason)) return;
    // Another refund of the same payment that is still going through counts as given back.
    const onItsWay = requests.filter((request) => request.status !== 'succeeded').reduce((sum, request) => sum + request.amount_cents, 0);
    const left = owed(booking, payment.amount_total) - (payment.refunded_amount || 0) - onItsWay;
    // A card that was only held isn't money to give back, and a disputed payment is the bank's to settle.
    if (left <= 0 || !isCharged(payment) || payment.payment_status === 'disputed') return;
    await tellMoneyPeople(booking, {
      key,
      title: (who) => `Give ${who} ${money(left)} back`,
      body,
      link: `/app/businesses/${booking.owner_id}/dashboard?tab=money`,
    });
  } catch (err) {
    logger.error("[bookingMoney] a booking's refund wasn't made, and nobody was told", { bookingId: booking?.id, reason, error: err?.message });
  }
}

const isAhead = (booking) => ['pending', 'confirmed'].includes(booking.status) && Date.parse(booking.end_at) > Date.now();

/**
 * How a booking's bill is sold when it is paid; null for any other invoice.
 *  - The rest of a deposit's price is priced as the booking was, for who brought the guest then (soldType, basis).
 *    Otherwise a small deposit would buy the rest an invoice's lower rate. With nothing paid online there is neither: it
 *    costs what the same invoice sent by hand would. `billBasis`: what the bill was made with (depositBasis).
 *  - Paid before the visit, it is paid out when a deposit is (payoutAfter), so that until then it can be given back.
 * Retry one failed lookup. Only a successful lookup can establish that this is an ordinary invoice.
 * @returns {Promise<{ soldType?: string, basis?: string, payoutAfter: string|null }|null>}
 */
async function saleOfBill(invoiceId, billBasis = null) {
  // The launch switch gates new bookings, not the terms of an existing balance.
  const read = async () => {
    const { data, error } = await supabaseAdmin.from('Booking')
      .select('id, status, start_at, end_at, owner_user_id, host_user_id, invitee_user_id, policy_snapshot, payment_id, payment:payment_id(' + DEPOSIT_FIELDS + ')')
      .eq('balance_invoice_id', invoiceId).maybeSingle();
    if (error || data === undefined) throw paymentCheckFailed();
    return data;
  };
  const booking = await read().catch(read).catch(() => { throw paymentCheckFailed(); });
  if (!booking) return null;
  const basis = depositBasis(booking, booking.payment, true, billBasis);
  return { ...depositSale(basis), payoutAfter: isAhead(booking) ? payoutAfter(booking) : null };
}

// When a bill paid before its visit is paid out, for a booking's bill and a quote's final bill alike.
const BILL_BEFORE_VISIT_TEXT = "Paid out 48 hours after the visit, or after they pay if that's later.";

/**
 * When what a business is about to ask for one of its bookings is paid out, in words; null when as any invoice is, or
 * when the booking can't be read: the price it is said beside is shown all the same.
 */
async function billPayoutText(businessId, bookingId) {
  if (!schedulingOn()) return null;
  const { data, error } = await supabaseAdmin.from('Booking').select('status, end_at')
    .eq('id', bookingId).eq('owner_type', 'business').eq('owner_id', businessId).maybeSingle();
  if (error) logger.warn('[bookingMoney] a bill priced without when it is paid out', { bookingId, error: error.message });
  return data && isAhead(data) ? BILL_BEFORE_VISIT_TEXT : null;
}

/** A visit is over with something left to pay: whoever handles the business's money hears once. Never fails the visit. */
async function remindToCollect(booking) {
  try {
    const described = (await moneyFor([booking], 'business')).get(booking.id);
    // A guest with no account can't be billed: they are sent a payment link, where the business has those.
    const billed = canCollect(booking, described);
    if (!billed && !(await payLinkFor(booking, described))) return;
    await tellMoneyPeople(booking, {
      key: 'booking-balance',
      title: (who) => `Collect ${described.balance_text} from ${isWalkIn(booking) ? 'a walk-in' : who}`,
      body: billed ? 'Their visit is done. Send the bill in one tap.'
        : isWalkIn(booking) ? 'Their visit is done. Take the payment at your shop: the booking has a code they can scan.' : 'Their visit is done. Send them a payment link.',
      link: require('./bookingNotifyService').hostBookingLink(booking),
      amountCents: described.balance_cents,
    });
  } catch (err) {
    logger.warn('[bookingMoney] collect notice skipped', { bookingId: booking?.id, error: err.message });
  }
}

module.exports = { CHECKOUT_HOLD_MS, payUntilMs, moneyFor, moneyShown, waitingToBePaid, priceOf, cancelText, canCollect, payLinkFor, payLinkBill, collectBalance, standingBill,
  ifCancelled, cancelOutcome, settleBillOnCancel, dropUnpaidBill, sweepCancelledBills, refundNotMade, saleOfBill, billPreview, billPayoutText, BILL_BEFORE_VISIT_TEXT, remindToCollect };
