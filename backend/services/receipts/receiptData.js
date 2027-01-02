'use strict';

/**
 * What a receipt says (Phase A, PA-06), for its PDF and its email: one document for a payment of a business's invoice,
 * pay-link or counter payment, a booking, a session package, a plan spot or a shop order; the invoice itself before it is
 * paid; and a quote. Read here only; who may see it is decided before (routes, receiptAccess).
 *
 * It is the payer's paper: the business's name and, for a storefront, its address (a home-based or service-area business
 * gives its city and state only), what was bought, and every amount as it was charged. Never Pantopus's fee, the staff's
 * own label on a link, who on the team was involved, or the payer's address.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('../businessMoney/shared');
const returnedRefunds = require('../returnedRefunds');
const { isHoldGoingBack } = require('../../stripe/paymentStateMachine');
const { PUBLIC_LOCATION_COLUMNS, toPublicBusinessLocation } = require('../businessAddressService');
const { FALLBACK_TIME_ZONE } = require('../mailDelivery');
const { validTimezone } = require('../../utils/timezone');

const { money } = shared;
const KINDS = ['invoice', 'booking', 'package', 'plan', 'order'];
const CAPTURED = new Set(['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refund_pending', 'refunded_partial',
  'refunded_full', 'disputed']);
// Where a business serves people at its own door, so its street address is part of who it is.
const AT_ITS_DOOR = new Set(['storefront', 'office', 'warehouse']);

const unavailable = () => Object.assign(new Error("We couldn't make this receipt right now. Please try again."), { statusCode: 503, code: 'RECEIPT_UNAVAILABLE' });

async function one(query) {
  const { data, error } = await query.maybeSingle();
  if (error) throw unavailable();
  return data;
}

/** The seller as a receipt names it: { id, name, place: [lines], time_zone }, its time zone always one that can be written in. */
async function sellerOf(businessUserId) {
  const [user, { data: locations, error }] = await Promise.all([
    one(supabaseAdmin.from('User').select('id, name, username, account_type').eq('id', businessUserId)),
    supabaseAdmin.from('BusinessLocation').select(PUBLIC_LOCATION_COLUMNS).eq('business_user_id', businessUserId).eq('is_active', true)
      .order('is_primary', { ascending: false }).limit(1),
  ]);
  if (error) throw unavailable();
  const raw = locations?.[0] || null;
  const place = [];
  if (raw) {
    const open = toPublicBusinessLocation(raw);
    if (open.address && AT_ITS_DOOR.has(raw.location_type)) place.push([open.address, open.address2].filter(Boolean).join(', '));
    const town = [open.city, open.state].filter(Boolean).join(', ');
    if (town) place.push(place.length && open.zipcode ? `${town} ${open.zipcode}` : town);
  }
  return { id: businessUserId, name: (user?.name || user?.username || 'The business').trim(), place, time_zone: validTimezone(raw?.timezone) || FALLBACK_TIME_ZONE };
}

function dayOf(at, timeZone) {
  const format = { month: 'long', day: 'numeric', year: 'numeric' };
  try {
    return new Date(at).toLocaleDateString('en-US', { ...format, timeZone });
  } catch (_) {
    return new Date(at).toLocaleDateString('en-US', { ...format, timeZone: 'UTC' });
  }
}

const referenceOf = (id) => String(id).slice(0, 8).toUpperCase();
const itemsOf = (lineItems) => (Array.isArray(lineItems) ? lineItems : []).map((item) => {
  const quantity = Number(item?.quantity || 1);
  return { text: `${String(item?.description || 'Item').slice(0, 255)}${quantity > 1 ? ` × ${quantity}` : ''}`, amount: money(Number(item?.amount_cents || 0) * quantity) };
});
/** A payment as its receipt says it: with what reached the payer, when a refund came back from their bank (services/returnedRefunds.js). */
async function readPayment(id) {
  const payment = id ? await one(supabaseAdmin.from('Payment').select('*').eq('id', id)) : null;
  if (!payment) return payment;
  const returned = (await returnedRefunds.ofPayments([payment])).get(payment.id) || null;
  return returned ? { ...returnedRefunds.asReached(payment, returned), returned } : payment;
}
const isCaptured = (payment) => CAPTURED.has(payment?.payment_status) && !isHoldGoingBack(payment);

/** The name on the paper: what they typed when they paid or booked without an account's, else their account's. */
async function payerName(userId, typedName) {
  if (typedName || !userId) return typedName || null;
  return (await one(supabaseAdmin.from('User').select('name').eq('id', userId)))?.name || null;
}

/** What isn't with the payer of a refund that came back: owed, being refunded again, or settled another way. */
function returnedText(returned) {
  const line = returned?.owed > 0 ? `Refund sent back by the bank: ${money(returned.owed)}` : returned?.again > 0 ? `Being refunded again: ${money(returned.again)}`
    : returned?.settled > 0 ? `Refund settled another way: ${money(returned.settled)}` : null;
  return line ? { returned_text: line } : {};
}

/** The parts every paid document shares. */
function paidParts(payment, seller, { paidAt = null } = {}) {
  const refunded = payment.refunded_amount || 0;
  const full = payment.payment_status === 'refunded_full' || refunded >= payment.amount_total;
  return {
    document: 'Receipt',
    state: full ? 'refunded' : refunded > 0 ? 'partly_refunded' : 'paid',
    paid: true,
    total_cents: payment.amount_total,
    paid_at: payment.captured_at || paidAt,
    date_label: 'Paid',
    date_text: dayOf(payment.captured_at || paidAt || payment.created_at, seller.time_zone),
    method: payment.metadata?.method_text || 'Card',
    refunded_cents: refunded,
    refunded_text: refunded > 0 ? `${full ? 'Refunded in full' : 'Refunded'}: ${money(refunded)}` : null,
    ...returnedText(payment.returned),
  };
}

async function forInvoice(id) {
  const invoice = await one(supabaseAdmin.from('BusinessInvoice').select('*').eq('id', id));
  if (!invoice || ['person_request', 'person_pay'].includes(invoice.way_in)) return null;
  const [saved, seller] = await Promise.all([readPayment(invoice.payment_id), sellerOf(invoice.business_user_id)]);
  // paid_at is what says it was paid. One whose payment row is gone is read from the invoice itself.
  const paid = Boolean(invoice.paid_at);
  const payment = !paid || isCaptured(saved) ? saved : {
    amount_total: invoice.total_cents, refunded_amount: invoice.status === 'void' ? invoice.total_cents : invoice.refunded_cents || 0,
    payment_status: 'transferred', captured_at: invoice.paid_at, payer_id: invoice.recipient_user_id,
  };
  const priced = require('../businessMoney/invoicePayments').quote(paid ? { ...invoice, status: 'paid' } : invoice, seller.name);
  const part = { deposit: 'Deposit', balance: 'Final bill' }[invoice.quote_part] || null;
  // A visit whose sales tax was determined: its rate, its refunds with the tax in them, and a credit memo for each.
  const visit = await require('./visitReceipt').partsOf(saved, referenceOf(invoice.id), (at) => dayOf(at, seller.time_zone)).catch((err) => {
    logger.error('receipts.visit_unread', { invoiceId: invoice.id, error: err.message });
    throw unavailable();
  });
  return {
    kind: 'invoice', row: invoice, payment, seller,
    reference: referenceOf(invoice.id),
    title: part,
    payer: await payerName(invoice.recipient_user_id || payment?.payer_id, invoice.guest_name),
    items: itemsOf(invoice.line_items),
    lines: [...(invoice.discount_cents > 0 ? [{ label: 'Deal', text: money(-invoice.discount_cents) }] : []), ...priced.lines.map((line) => ({ label: line.label === 'You pay' ? 'Amount due' : line.key === 'tax' && visit ? visit.tax_label : line.label, text: line.text, strong: line.key === 'total' }))],
    note: invoice.memo || null,
    ...(visit ? { visit } : {}),
    ...(paid ? paidParts(payment, seller, { paidAt: invoice.paid_at }) : {
      document: 'Invoice', paid: false, state: invoice.status === 'void' ? 'cancelled' : 'due', total_cents: priced.total_cents,
      date_label: 'Sent', date_text: dayOf(invoice.created_at, seller.time_zone),
      due_text: invoice.due_date ? dayOf(invoice.due_date, 'UTC') : null,
    }),
  };
}

async function forBooking(id) {
  const booking = await one(supabaseAdmin.from('Booking').select('*').eq('id', id));
  if (!booking) return null;
  const payment = await readPayment(booking.payment_id);
  if (booking.owner_type !== 'business' || !isCaptured(payment)) return null;
  const [seller, service] = await Promise.all([
    sellerOf(booking.owner_id),
    booking.event_type_id ? one(supabaseAdmin.from('EventType').select('name').eq('id', booking.event_type_id)) : null,
  ]);
  const { coupon } = booking.policy_snapshot || {};
  const price = Math.max(payment.amount_total, Number(booking.policy_snapshot?.total_cents ?? booking.policy_snapshot?.price_cents ?? 0));
  const deposit = payment.amount_total < price;
  const full = price + Number(coupon?.discount_cents || 0);
  const when = new Date(booking.start_at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZone: seller.time_zone });
  return {
    kind: 'booking', row: booking, payment, seller, reference: referenceOf(booking.id),
    title: deposit ? 'Deposit' : null,
    payer: await payerName(payment.payer_id, booking.invitee_name),
    items: [{ text: `${service?.name || 'Appointment'}, ${when}`, amount: money(full) }],
    lines: [
      ...(coupon?.discount_cents ? [{ label: `Pantopus coupon${coupon.label ? `, ${coupon.label}` : ''}`, text: money(-coupon.discount_cents) }] : []),
      ...(deposit ? [{ label: 'Price', text: money(price) }, { label: 'Left to pay after the visit', text: money(price - payment.amount_total) }] : []),
      { label: deposit ? 'Deposit paid' : 'Paid', text: money(payment.amount_total), strong: true },
    ],
    note: null, ...paidParts(payment, seller),
  };
}

async function forPackage(id) {
  const credit = await one(supabaseAdmin.from('PackageCredit').select('*').eq('id', id));
  if (!credit) return null;
  const [pkg, payment] = await Promise.all([
    one(supabaseAdmin.from('BookingPackage').select('name, owner_type, owner_id').eq('id', credit.package_id)), readPayment(credit.payment_id)]);
  if (pkg?.owner_type !== 'business' || !isCaptured(payment)) return null;
  const seller = await sellerOf(pkg.owner_id);
  return {
    kind: 'package', row: credit, payment, seller, reference: referenceOf(credit.id), title: null,
    payer: await payerName(payment.payer_id, credit.guest_name),
    items: [{ text: `${pkg.name}, ${credit.total} ${credit.total === 1 ? 'session' : 'sessions'}`, amount: money(payment.amount_total) }],
    lines: [{ label: 'Paid', text: money(payment.amount_total), strong: true }],
    note: credit.expires_at ? `Use it by ${dayOf(credit.expires_at, seller.time_zone)}.` : null, ...paidParts(payment, seller),
  };
}

async function forPlan(id) {
  const request = await one(supabaseAdmin.from('PlanRequest').select('*').eq('id', id));
  if (!request?.paid_cents) return null;
  const [plan, post, payment] = await Promise.all([
    one(supabaseAdmin.from('Plan').select('business_user_id, timezone').eq('post_id', request.post_id)),
    one(supabaseAdmin.from('Post').select('title, event_date').eq('id', request.post_id)), readPayment(request.payment_id)]);
  if (!plan?.business_user_id || !isCaptured(payment)) return null;
  const seller = await sellerOf(plan.business_user_id);
  const spots = request.unit_price_cents ? Math.round(payment.amount_total / request.unit_price_cents) : 1;
  const day = post?.event_date ? `, ${dayOf(post.event_date, plan.timezone || seller.time_zone)}` : '';
  return {
    kind: 'plan', row: request, payment, seller, reference: referenceOf(request.id), title: null,
    payer: await payerName(payment.payer_id, request.guest_name),
    items: [{ text: `${post?.title || 'Plan'}${day}, ${spots} ${spots === 1 ? 'spot' : 'spots'}`, amount: money(payment.amount_total) }],
    lines: [{ label: 'Paid, tax included', text: money(payment.amount_total), strong: true }],
    note: null, ...paidParts(payment, seller),
  };
}

/**
 * A shop order paid in the app, by card or gift card, as it was charged and with what has gone back since. One to be paid at
 * the counter has none: it closes by itself a day later, so nothing here says that the money was taken. A guest's order has
 * none either: its own page is their receipt. Saved to an account later, it has one once the email it was ordered with was
 * proven (guestProof); one saved with its link alone, as before that check, has none.
 */
async function forOrder(id) {
  const order = await one(supabaseAdmin.from('BusinessOrder').select('*').eq('id', id));
  if (!order?.customer_user_id || order.payment_mode !== 'prepaid' || !(order.total_cents > 0)) return null;
  if (order.guest_token_hash && !require('../guestProof').emailProven(order)) return null;
  const views = require('../businessCommerce/orderViews');
  const [payment, seller, items, gifts] = await Promise.all([readPayment(order.payment_id), sellerOf(order.business_user_id),
    views.itemsOf([order.id]).catch(() => { throw unavailable(); }), views.giftOf([order])]);
  if (order.fulfillment_terms && !views.fulfillmentLines) throw unavailable();
  const gift = gifts.get(order.id) || null;
  if (order.gift_card_applied_cents > 0 && !gift) throw unavailable();
  const state = views.paymentState(order, payment, gift);
  const doc = { kind: 'order', row: order, payment, seller, reference: order.order_number || referenceOf(order.id), title: null };
  if (!['paid', 'partially_refunded', 'refunded'].includes(state)) return { ...doc, paid: false };
  const line = (label, cents) => (cents ? [{ label, text: money(cents) }] : []);
  return {
    ...doc,
    payer: await payerName(order.customer_user_id, null),
    items: (items.get(order.id) || []).map(views.itemView).map((item) => ({
      text: `${item.name}${item.modifiers_summary ? `, ${item.modifiers_summary}` : ''}${item.quantity > 1 ? ` × ${item.quantity}` : ''}`, amount: item.line_total_text })),
    lines: [{ label: 'Subtotal', text: money(order.subtotal_cents) }, ...line(order.loyalty_reward_applied ? 'Reward' : 'Discount', -(order.discount_cents || 0)),
      ...(order.fulfillment_terms ? views.fulfillmentLines(order, items.get(order.id)).map(({ label, text }) => ({ label, text })) : []),
      ...line('Sales tax', order.tax_cents), ...line('Tip', order.tip_cents), { label: 'Paid', text: money(order.total_cents), strong: true }],
    note: null,
    // The card's part and the gift card's are one payment to the person who paid.
    ...paidParts({ ...payment, amount_total: order.total_cents, refunded_amount: (payment?.refunded_amount || 0) + (gift?.backCents || 0),
      payment_status: state === 'refunded' ? 'refunded_full' : 'captured_hold' }, seller, { paidAt: order.accepted_at }),
    ...(gift ? { method: payment ? `Card ${money(payment.amount_total)}, gift card ${money(gift.paidCents)}` : 'Gift card' } : {}),
  };
}

const READERS = { invoice: forInvoice, booking: forBooking, package: forPackage, plan: forPlan, order: forOrder };

/** The document of one purchase, or null when there is none. Throws 503 RECEIPT_UNAVAILABLE when it can't be read. */
async function documentFor(kind, id) {
  return READERS[kind] ? READERS[kind](id) : null;
}

/** A quote as a document, from its whole view (quotes.detail, which has checked who is asking). */
async function documentForQuote(detail) {
  const { card } = detail;
  const seller = await sellerOf(card.business.id);
  return {
    kind: 'quote', document: 'Quote', paid: false, seller, reference: referenceOf(card.id), title: card.title, payer: card.customer.name,
    state: card.state, state_text: card.label,
    items: detail.lines.map((line) => ({ text: `${line.description}${line.quantity > 1 ? ` × ${line.quantity}` : ''}`, amount: line.total_text })),
    lines: detail.rows.map((row) => ({ label: row.label, text: row.text, strong: row.key === 'total' })),
    note: detail.note, when_text: card.when_text, total_cents: card.total_cents,
    date_label: 'Good until', date_text: dayOf(card.expires_at, card.time_zone),
  };
}

module.exports = { KINDS, documentFor, documentForQuote };
