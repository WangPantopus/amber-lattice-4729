'use strict';

/**
 * Everything a person has with businesses in one list (Phase A, PA-06): GET /api/me/transactions.
 *
 * The database decides the rows, their state, what waits for the person and the order, and pages them
 * (customer_transactions_page, whose notes say what is listed and what is folded into another row). This file reads what
 * one page's rows say, a fixed number of reads however many rows there are, and puts it in words. Shop orders and Tasks have
 * lists of their own (My orders, My tasks), so they are here among the receipts only, and are read here (orderRows, taskRows).
 * Never a street address, a staff member, the business's own label or note, a fee, or anyone else's payment.
 */

const { DateTime } = require('luxon');
const supabaseAdmin = require('../config/supabaseAdmin');
const { PANTOPUS_VERIFIED_STATUSES } = require('../utils/businessConstants');
const { FALLBACK_TIME_ZONE } = require('./mailDelivery');
const { money, dayText, readByIds } = require('./businessMoney/shared');
const moneyCards = require('./moneyCards');
const returnedRefunds = require('./returnedRefunds');
const { paymentRowAmounts } = require('../stripe/gigPaymentProof');
const { isHoldGoingBack } = require('../stripe/paymentStateMachine');
const quoteCards = require('./quotes/quoteCards');
const { SOURCES } = require('./businessReviews');
const orderViews = require('./businessCommerce/orderViews');

const FILTERS = ['all', 'action_needed', 'upcoming', 'past', 'receipts'];
const KINDS = ['invoice', 'booking', 'quote', 'package', 'plan', 'order', 'task'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHARGED = new Set(['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refund_pending', 'refunded_partial', 'refunded_full', 'disputed']);
const isCharged = (payment) => CHARGED.has(payment?.payment_status) && !isHoldGoingBack(payment);
const REVIEW_FIELD = Object.fromEntries(Object.entries(SOURCES).map(([field, source]) => [source, field]));

const fail = (status, code, message) => Object.assign(new Error(message), { statusCode: status, code });
const unavailable = () => fail(503, 'TRANSACTIONS_UNAVAILABLE', "We couldn't load this right now. Please try again.");
const receiptPath = (kind, id) => `/api/me/transactions/${kind}/${id}/receipt.pdf`;
const textOf = (cents) => (cents > 0 ? money(cents) : null);

// ── The page's place in the list ─────────────────────────────

const scopeOf = (filter, kinds) => `${filter}:${kinds ? kinds.join(',') : ''}`;
const encodeCursor = (row, scope) => Buffer.from(JSON.stringify([scope, row.sort_key, row.kind, row.id])).toString('base64url');

function decodeCursor(value, scope) {
  if (!value) return null;
  const refused = () => fail(400, 'INVALID_CURSOR', 'Start this list again.');
  let parts;
  try {
    parts = JSON.parse(Buffer.from(String(value), 'base64url').toString('utf8'));
  } catch (_) {
    throw refused();
  }
  if (!Array.isArray(parts) || parts.length !== 4) throw refused();
  const [from, key, kind, id] = parts;
  if (from !== scope || !Number.isFinite(Date.parse(key)) || !KINDS.includes(kind) || !UUID.test(String(id))) throw refused();
  return { key, kind, id };
}

function kindsFrom(value) {
  if (value === undefined || value === null || value === '') return null;
  const kinds = [...new Set(String(value).split(',').map((kind) => kind.trim()).filter(Boolean))].sort();
  if (!kinds.length || kinds.some((kind) => !KINDS.includes(kind))) throw fail(400, 'INVALID_KIND', 'Choose a kind from the list.');
  return kinds;
}

// ── Shop orders and Tasks among the receipts ─────────────────

// A cursor's time goes into this filter as text, so only in the form the database writes it.
const DATABASE_TIME = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?\+00:00$/;
/** The database's own order of its times: to the microsecond, which a Date would lose. */
const timeKey = (at) => {
  const [, seconds, part = ''] = DATABASE_TIME.exec(at) || [];
  return seconds ? `${seconds}.${part.padEnd(6, '0')}` : '';
};
/** Newest first, then by kind and id: the order of customer_transactions_page. */
const newestFirst = (a, b) => {
  const [x, y] = [a, b].map((row) => [timeKey(row.sort_key), row.kind, row.id].join(' '));
  return x < y ? 1 : x > y ? -1 : 0;
};

/** What of one kind, listed by `column`, comes after the last row of the page before. */
function afterRow(query, kind, column, after) {
  if (!after) return query;
  if (!timeKey(after.key)) throw fail(400, 'INVALID_CURSOR', 'Start this list again.');
  const same = after.kind === kind ? `,and(${column}.eq."${after.key}",id.lt.${after.id})` : after.kind > kind ? `,${column}.eq."${after.key}"` : '';
  return query.or(`${column}.lt."${after.key}"${same}`);
}

const receiptRow = (kind, id, at) => ({ kind, id, status: null, action: null, action_by: null, listed_at: at, sort_key: at, parent_kind: null, parent_id: null, can_review: false });

/** The person's shop orders whose card was charged, or gift card used, when the shop accepted: one more than `size`, as rows of the page. */
async function orderRows(userId, { after, size }) {
  const query = supabaseAdmin.from('BusinessOrder').select('id, accepted_at').eq('customer_user_id', userId).eq('payment_mode', 'prepaid')
    .gt('total_cents', 0).not('accepted_at', 'is', null)
    // One ordered without an account: only when its email was proven before it was saved to this one, as for its receipt (receiptData.forOrder).
    .or('guest_token_hash.is.null,guest_proof->>proven_at.not.is.null');
  const { data, error } = await afterRow(query, 'order', 'accepted_at', after).order('accepted_at', { ascending: false }).order('id', { ascending: false }).limit(size + 1);
  if (error) throw Object.assign(unavailable(), { cause: error });
  return data.map((order) => receiptRow('order', order.id, order.accepted_at));
}

// A Task's card payment as its payer's payment history says it: held, charged, given back or in dispute. One that was never charged is no receipt.
const TASK_STATES = { authorized: 'on_hold', capture_pending: 'on_hold', captured_hold: 'paid', transfer_scheduled: 'paid', transfer_pending: 'paid', transferred: 'paid',
  refund_pending: 'refund_pending', refunded_partial: 'partly_refunded', refunded_full: 'refunded', disputed: 'disputed' };

/** What the person pays, or paid, for their own Tasks: a row a payment, in the payment history's order. Tips stay in that history. */
async function taskRows(userId, { after, size }) {
  const query = supabaseAdmin.from('Payment').select('id, created_at').eq('payer_id', userId).eq('payment_type', 'gig_payment').not('gig_id', 'is', null)
    .in('payment_status', Object.keys(TASK_STATES));
  const { data, error } = await afterRow(query, 'task', 'created_at', after).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(size + 1);
  if (error) throw Object.assign(unavailable(), { cause: error });
  return data.map((payment) => receiptRow('task', payment.id, payment.created_at));
}

// ── What the page's rows say ─────────────────────────────────

const INVOICE_COLUMNS = 'id, business_user_id, recipient_user_id, line_items, memo, total_cents, refunded_cents, status, due_date, created_at, paid_at, way_in, '
  + 'pay_link_token, plan_post_id, quote_id, quote_part, crew_day_link_id, payment_id';
const ORDER_COLUMNS = 'id, order_number, business_user_id, status, payment_mode, payment_id, total_cents, accepted_at, gift_card_id, gift_card_applied_cents';
const PAYMENT_COLUMNS = 'id, amount_total, refunded_amount, payment_status, captured_at, payer_id';
const TASK_COLUMNS = `${PAYMENT_COLUMNS}, amount_to_payee, payee_id, description, metadata, gig:gig_id(id, title)`;

/** Everything the page's rows need: each table once, by the page's ids. */
async function loadPage(rows, userId) {
  const ids = (kind) => rows.filter((row) => row.kind === kind).map((row) => row.id);
  const quoteIds = ids('quote');
  const [invoices, quoteInvoices, bookings, credits, requests, quotes, orders, tasks] = await Promise.all([
    readByIds(ids('invoice'), (some) => supabaseAdmin.from('BusinessInvoice').select(INVOICE_COLUMNS).in('id', some)),
    // A quote's paid deposit and final bill: its receipts.
    readByIds(quoteIds, (some) => supabaseAdmin.from('BusinessInvoice').select(INVOICE_COLUMNS).in('quote_id', some).eq('recipient_user_id', userId).not('paid_at', 'is', null)),
    readByIds(ids('booking'), (some) => supabaseAdmin.from('Booking').select('*').in('id', some)),
    readByIds(ids('package'), (some) => supabaseAdmin.from('PackageCredit')
      .select('id, total, remaining, expires_at, purchased_at, payment_id, pack:package_id(name, owner_type, owner_id, owner_user_id)').in('id', some)),
    readByIds(ids('plan'), (some) => supabaseAdmin.from('PlanRequest').select('id, post_id, paid_cents, refunded_cents, payment_id, created_at').in('id', some)),
    quoteIds.length ? quoteCards.readRows(quoteIds, userId) : new Map(),
    readByIds(ids('order'), (some) => supabaseAdmin.from('BusinessOrder').select(ORDER_COLUMNS).in('id', some).eq('customer_user_id', userId)),
    readByIds(ids('task'), (some) => supabaseAdmin.from('Payment').select(TASK_COLUMNS).in('id', some).eq('payer_id', userId)),
  ]);
  const [bills, services, plans, posts, payments, gifts] = await Promise.all([
    readByIds(bookings.map((b) => b.balance_invoice_id), (some) => supabaseAdmin.from('BusinessInvoice').select(INVOICE_COLUMNS).in('id', some)
      .eq('recipient_user_id', userId).not('paid_at', 'is', null)),
    readByIds(bookings.map((b) => b.event_type_id), (some) => supabaseAdmin.from('EventType').select('id, name').in('id', some)),
    readByIds(requests.map((r) => r.post_id), (some) => supabaseAdmin.from('Plan').select('post_id, host_user_id, business_user_id, timezone').in('post_id', some)),
    readByIds(requests.map((r) => r.post_id), (some) => supabaseAdmin.from('Post').select('id, title, event_date, event_end_date').in('id', some)),
    readByIds([...bookings, ...credits, ...requests, ...orders].map((x) => x.payment_id), (some) => supabaseAdmin.from('Payment').select(PAYMENT_COLUMNS).in('id', some)),
    orderViews.giftOf(orders),
  ]);
  const by = (list, key = 'id') => new Map(list.map((x) => [x[key], x]));
  // The refunds a bank sent back, where anything was refunded.
  const returned = await returnedRefunds.shownFor([...[...invoices, ...quoteInvoices, ...bills].filter((i) => i.refunded_cents > 0).map((i) => i.payment_id),
    ...[...payments, ...tasks].filter((p) => p.refunded_amount > 0).map((p) => p.id)]);
  return { returned, invoices: by(invoices), quoteInvoices, bookings: by(bookings), credits: by(credits), requests: by(requests), quotes, orders: by(orders), gifts, bills: by(bills),
    services: by(services), plans: by(plans, 'post_id'), posts: by(posts), payments: by(payments), tasks: by(tasks) };
}

/** Who each row is with: a business, or for a person's booking its host and for a Task who does it. */
function partyId(row, page) {
  if (row.kind === 'invoice') return page.invoices.get(row.id)?.business_user_id;
  if (row.kind === 'quote') return page.quotes.get(row.id)?.quote.business_user_id;
  if (row.kind === 'package') return page.credits.get(row.id)?.pack?.owner_user_id || page.credits.get(row.id)?.pack?.owner_id;
  if (row.kind === 'plan') {
    const plan = page.plans.get(page.requests.get(row.id)?.post_id);
    return plan?.business_user_id || plan?.host_user_id;
  }
  if (row.kind === 'order') return page.orders.get(row.id)?.business_user_id;
  if (row.kind === 'task') return page.tasks.get(row.id)?.payee_id;
  const booking = page.bookings.get(row.id);
  return booking?.owner_type === 'business' ? booking.owner_id : booking?.host_user_id || booking?.owner_user_id;
}

/** Their names as the rest of the app gives them, whether verified, and the zone their days are in: Map id → party. */
async function loadParties(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  const [{ people, accounts }, profiles, locations] = await Promise.all([
    moneyCards.partiesFor(unique.map((id) => ({ business_user_id: id }))),
    readByIds(unique, (some) => supabaseAdmin.from('BusinessProfile').select('business_user_id, verification_status').in('business_user_id', some)),
    readByIds(unique, (some) => supabaseAdmin.from('BusinessLocation').select('business_user_id, timezone, is_primary').in('business_user_id', some).eq('is_active', true)),
  ]);
  const verified = new Map(profiles.map((p) => [p.business_user_id, PANTOPUS_VERIFIED_STATUSES.has(p.verification_status)]));
  const zones = new Map();
  for (const l of locations) if (l.timezone && (l.is_primary || !zones.has(l.business_user_id))) zones.set(l.business_user_id, l.timezone);
  return new Map(unique.map((id) => {
    const party = moneyCards.partyOf(id, people, accounts);
    const zone = zones.get(id);
    return [id, {
      zone: zone && DateTime.local({ zone }).isValid ? zone : null,
      view: { id, type: party.is_business ? 'business' : 'person', name: party.name, username: party.username, logo_url: party.profile_picture_url,
        verified: party.is_business && verified.get(id) === true },
    }];
  }));
}

// ── One row ──────────────────────────────────────────────────

const INVOICE_WORDS = { to_pay: 'To pay', overdue: 'Overdue', paid: 'Paid', partly_refunded: 'Partly refunded', refunded: 'Refunded' };
const BOOKING_WORDS = { to_pay: 'Pay to book', new_time: 'New time suggested', requested: 'Requested', confirmed: 'Confirmed', completed: 'Done', no_show: 'Missed',
  cancelled: 'Cancelled', declined: 'Declined' };
const PACKAGE_WORDS = { used_up: 'Used up', expired: 'Expired', refunded: 'Refunded' };
const PLAN_WORDS = { going: 'Going', ended: 'Done', cancelled: 'Cancelled', left: 'You left' };
const WAY_WORDS = { invoice: 'Invoice', pay_link: 'Payment link', counter_qr: 'Paid at the counter', person_request: 'Request', plan_check: 'Plan check', crew_day: 'Crew Day' };
const PART_WORDS = { deposit: 'Deposit', balance: 'Final bill' };

const receipt = (label, kind, id, cents, paidAt) => ({ label, amount_cents: cents, amount_text: money(cents), paid_at: new Date(paidAt).toISOString(), url: receiptPath(kind, id) });
const iso = (at) => (at ? new Date(at).toISOString() : null);

function invoiceParts(row, page) {
  const invoice = page.invoices.get(row.id);
  if (!invoice) return null;
  const way = invoice.plan_post_id ? 'plan_check' : invoice.way_in || (invoice.pay_link_token ? 'pay_link' : 'invoice');
  const wayText = WAY_WORDS[invoice.crew_day_link_id ? 'crew_day' : way];
  const paid = Boolean(invoice.paid_at);
  const total = invoice.total_cents;
  const back = row.status === 'refunded' ? total : invoice.refunded_cents || 0;
  const label = PART_WORDS[invoice.quote_part] || 'Receipt';
  const due = dayText(invoice.due_date, 'UTC');
  const path = `/api/invoices/${invoice.id}/receipt.pdf`;
  return {
    kind_text: PART_WORDS[invoice.quote_part] || wayText, way_in: way,
    title: moneyCards.whatFor(invoice) || wayText,
    status_text: INVOICE_WORDS[row.status],
    detail_text: paid ? (back > 0 && back < total ? `${money(back)} refunded` : null) : due && (row.status === 'overdue' ? `Was due ${due}` : `Due ${due}`),
    amount: total, paid: paid ? total : 0, refunded: back, due: paid ? 0 : total, due_at: paid ? null : iso(invoice.due_date),
    action_text: `Pay ${money(total)}`, payments: [invoice.payment_id],
    receipts: paid && way !== 'person_request' ? [receipt(label, 'invoice', invoice.id, total, invoice.paid_at)] : [],
    pdf_url: !paid && way !== 'person_request' ? path : null,
    deep_link: invoice.plan_post_id ? `/plans/${invoice.plan_post_id}` : `/app/invoice/${invoice.id}`,
    related: { invoice_id: invoice.id, quote_id: invoice.quote_id, plan_id: invoice.plan_post_id },
  };
}

function bookingParts(row, page, zone) {
  const booking = page.bookings.get(row.id);
  if (!booking) return null;
  const payment = page.payments.get(booking.payment_id) || null;
  const charged = isCharged(payment);
  const bill = page.bills.get(booking.balance_invoice_id) || null;
  const business = booking.owner_type === 'business';
  const price = Math.max(Number(booking.policy_snapshot?.total_cents ?? booking.policy_snapshot?.price_cents ?? 0), payment?.amount_total || 0);
  const amount = booking.package_credit_id ? 0 : Math.max(price, charged || bill ? (charged ? payment.amount_total : 0) + (bill?.total_cents || 0) : 0);
  const toPay = row.status === 'to_pay' ? payment?.amount_total || 0 : 0;
  const minutes = Math.round((Date.parse(booking.end_at) - Date.parse(booking.start_at)) / 60000);
  const proposed = row.status === 'new_time' ? quoteCards.whenText({ start_at: booking.proposed_start_at, duration_min: minutes }, zone) : null;
  return {
    kind_text: 'Booking', way_in: null,
    title: page.services.get(booking.event_type_id)?.name || 'Appointment',
    status_text: BOOKING_WORDS[row.status] || 'Booking',
    detail_text: proposed ? `They suggest ${proposed}` : booking.package_credit_id ? 'Paid with a package session'
      : row.status === 'to_pay' ? 'Your time is held for a few minutes' : null,
    starts_at: iso(booking.start_at), ends_at: iso(booking.end_at), when_text: quoteCards.whenText({ start_at: booking.start_at, duration_min: minutes }, zone),
    amount, paid: (charged ? payment.amount_total : 0) + (bill?.total_cents || 0),
    refunded: (charged ? payment.refunded_amount || 0 : 0) + (bill ? (bill.status === 'void' ? bill.total_cents : bill.refunded_cents || 0) : 0),
    due: toPay, due_at: toPay ? row.action_by : null,
    action_text: row.action === 'pay_booking' ? `Pay ${money(toPay)}` : 'See the new time', payments: [charged && payment.id, bill?.payment_id],
    receipts: business ? [
      ...(charged ? [receipt('Booking', 'booking', booking.id, payment.amount_total, payment.captured_at || booking.created_at)] : []),
      ...(bill ? [receipt('Final bill', 'invoice', bill.id, bill.total_cents, bill.paid_at)] : []),
    ] : [],
    pdf_url: null, deep_link: '/app/scheduling/my-bookings',
    related: { booking_id: booking.id, invoice_id: bill?.id || null },
  };
}

function quoteParts(row, page) {
  const found = page.quotes.get(row.id);
  if (!found) return null;
  const card = quoteCards.cardFromRow(found, 'customer');
  const paid = page.quoteInvoices.filter((i) => i.quote_id === row.id).sort((a, b) => Date.parse(a.paid_at) - Date.parse(b.paid_at));
  const sums = quoteCards.paidAndBack(paid);
  return {
    kind_text: 'Quote', way_in: null, title: card.title, status_text: card.label, detail_text: card.visit_text || (card.state === 'done' ? null : card.detail_text), // what came back stands beside it
    starts_at: card.start_at, ends_at: card.start_at && card.duration_min ? new Date(Date.parse(card.start_at) + card.duration_min * 60000).toISOString() : null,
    when_text: card.when_text, time_zone: card.time_zone,
    amount: card.total_cents, paid: sums.paid, refunded: sums.back,
    due: row.action === 'answer_quote' ? card.deposit_cents : 0, due_at: row.action === 'answer_quote' ? card.expires_at : null,
    action_text: 'See the quote', payments: paid.map((i) => i.payment_id),
    receipts: paid.map((i) => receipt(PART_WORDS[i.quote_part] || 'Receipt', 'invoice', i.id, i.total_cents, i.paid_at)),
    pdf_url: `/api/quotes/${row.id}/pdf`,
    deep_link: found.quote.room_id ? `/app/chat/${found.quote.room_id}` : card.business.username ? `/b/${card.business.username}` : '/app/chat',
    related: { quote_id: row.id, booking_id: found.quote.booking_id, room_id: found.quote.room_id,
      invoice_id: card.balance_state === 'billed' ? card.balance_invoice_id : null },
  };
}

function packageParts(row, page) {
  const credit = page.credits.get(row.id);
  if (!credit) return null;
  const payment = page.payments.get(credit.payment_id) || null;
  const charged = isCharged(payment);
  return {
    kind_text: 'Package', way_in: null, title: credit.pack?.name || 'Sessions',
    status_text: PACKAGE_WORDS[row.status] || `${credit.remaining} of ${credit.total} left`,
    detail_text: row.status === 'active' && credit.expires_at ? `Use by ${dayText(credit.expires_at)}` : null,
    amount: payment?.amount_total || 0, paid: charged ? payment.amount_total : 0, refunded: charged ? payment.refunded_amount || 0 : 0, due: 0,
    receipts: charged && credit.pack?.owner_type === 'business' ? [receipt('Package', 'package', credit.id, payment.amount_total, payment.captured_at || credit.purchased_at)] : [],
    pdf_url: null, deep_link: '/app/scheduling/my-packages', payments: [charged && payment.id],
    sessions: { total: credit.total, remaining: credit.remaining, expires_at: iso(credit.expires_at) }, related: {},
  };
}

function planParts(row, page) {
  const request = page.requests.get(row.id);
  if (!request) return null;
  const post = page.posts.get(request.post_id);
  const plan = page.plans.get(request.post_id);
  const payment = page.payments.get(request.payment_id) || null;
  const charged = isCharged(payment);
  const zone = plan?.timezone || FALLBACK_TIME_ZONE;
  const minutes = post?.event_end_date ? Math.round((Date.parse(post.event_end_date) - Date.parse(post.event_date)) / 60000) : null;
  return {
    kind_text: 'Plan', way_in: null, title: post?.title || 'Plan', status_text: PLAN_WORDS[row.status], detail_text: null,
    starts_at: iso(post?.event_date), ends_at: iso(post?.event_end_date), time_zone: zone,
    when_text: post?.event_date ? quoteCards.whenText({ start_at: post.event_date, duration_min: minutes }, zone) : null,
    amount: request.paid_cents, paid: request.paid_cents, refunded: request.refunded_cents || 0, due: 0,
    receipts: charged ? [receipt('Plan', 'plan', request.id, payment.amount_total, payment.captured_at || request.created_at)] : [],
    pdf_url: null, deep_link: `/plans/${request.post_id}`, related: { plan_id: request.post_id }, payments: [charged && payment.id],
  };
}

const ORDER_STATES = { paid: 'paid', partially_refunded: 'partly_refunded', refunded: 'refunded' };

/** A shop order that was paid for in the app. Null while nothing has been charged, and when what its gift card paid can't be read. */
function orderParts(row, page) {
  const order = page.orders.get(row.id);
  const gift = page.gifts.get(row.id) || null;
  if (!order || (order.gift_card_applied_cents > 0 && !gift)) return null;
  const payment = page.payments.get(order.payment_id) || null;
  const status = ORDER_STATES[orderViews.paymentState(order, payment, gift)];
  if (!status) return null;
  const total = order.total_cents;
  const back = (payment?.refunded_amount || 0) + (gift?.backCents || 0);
  return {
    kind_text: 'Shop order', way_in: null, title: `Order ${order.order_number}`, status, status_text: INVOICE_WORDS[status],
    detail_text: null, // the apps say what came back from the amount
    amount: total, paid: total, refunded: back, due: 0,
    receipts: [receipt('Receipt', 'order', order.id, total, payment?.captured_at || order.accepted_at)],
    pdf_url: null, deep_link: `/app/orders/${order.id}`, related: {}, payments: [payment?.id],
  };
}

const TASK_WORDS = { on_hold: 'On hold', paid: 'Paid', refund_pending: 'Refund on the way', partly_refunded: 'Partly refunded', refunded: 'Refunded', disputed: 'In dispute' };

/** A Task's card payment. Its sum is the payment history's: what a late fee took, where only that was charged. The Task's own page has the rest. */
function taskParts(row, page) {
  const payment = page.tasks.get(row.id);
  const going = isHoldGoingBack(payment);
  const status = going ? 'on_hold' : TASK_STATES[payment?.payment_status];
  if (!status) return null;
  const { payerCents } = paymentRowAmounts(payment);
  const charged = status !== 'on_hold';
  return {
    kind_text: 'Task', way_in: null, title: payment.gig?.title || payment.description || 'Task', status, status_text: TASK_WORDS[status],
    detail_text: charged ? null : going ? 'Not charged' : 'Not charged yet',
    amount: payerCents, paid: charged ? payerCents : 0, refunded: charged ? payment.refunded_amount || 0 : 0, due: 0,
    receipts: [], pdf_url: null, deep_link: payment.gig ? `/gigs/${payment.gig.id}` : '/app/settings/payments?tab=history', related: {}, payments: [charged && payment.id],
  };
}

const PARTS = { invoice: invoiceParts, booking: bookingParts, quote: quoteParts, package: packageParts, plan: planParts, order: orderParts, task: taskParts };

/**
 * In 'receipts' a row is one payment, so a booking is there for what was paid when it was booked alone: a bill paid after
 * has its own row.
 */
function asReceipt(row, parts, page) {
  // Its card hold is being let go: nothing was charged, so there is no receipt.
  if (row.kind === 'package' && isHoldGoingBack(page.payments.get(page.credits.get(row.id)?.payment_id))) return null;
  if (row.kind !== 'booking') return parts;
  const payment = page.payments.get(page.bookings.get(row.id)?.payment_id);
  if (!payment || isHoldGoingBack(payment)) return null;
  const own = parts.receipts.filter((one) => one.url === receiptPath('booking', row.id));
  return { ...parts, amount: payment.amount_total, paid: payment.amount_total, refunded: payment.refunded_amount || 0, receipts: own, payments: [payment.id] };
}

/**
 * The same row when a bank sent a refund of it back: what reached the person, and `refund_note` about the rest. `status` stays: it is what
 * the business did.
 */
function withReturned(parts, status, returned) {
  const some = [...new Set((parts.payments || []).filter(Boolean))].map((id) => returned.get(id)).filter(Boolean);
  if (!some.length || !parts.refunded) return parts;
  const stand = some.reduce((sum, one) => Object.fromEntries(Object.keys(one).map((key) => [key, sum[key] + one[key]])));
  const back = returnedRefunds.payerReads(parts.refunded, stand);
  if (!back.note) return { ...parts, refunded: back.cents };
  const words = !['refunded', 'partly_refunded'].includes(status) ? parts.status_text : back.cents > 0 ? INVOICE_WORDS.partly_refunded : returnedRefunds.stateText(stand);
  return { ...parts, refunded: back.cents, status_text: words, detail_text: `${back.note}.`, refund_note: `${back.note}.` };
}

function itemOf(row, page, parties, filter) {
  const party = parties.get(partyId(row, page));
  const zone = party?.zone || (row.kind === 'booking' && page.bookings.get(row.id)?.invitee_timezone) || FALLBACK_TIME_ZONE;
  let parts = party && PARTS[row.kind](row, page, zone);
  if (!parts) return null; // gone between the two reads
  const one = filter === 'receipts';
  if (one) parts = asReceipt(row, parts, page);
  if (!parts) return null;
  const status = parts.status || row.status;
  parts = withReturned(parts, status, page.returned);
  const date = one ? row.sort_key : row.listed_at;
  const field = row.can_review ? REVIEW_FIELD[row.kind] : null;
  return {
    key: `${row.kind}:${row.id}`, kind: row.kind, id: row.id,
    kind_text: parts.kind_text, way_in: parts.way_in, title: parts.title, business: party.view,
    status, status_text: parts.status_text, detail_text: parts.detail_text || null,
    date: iso(date), date_text: dayText(date, zone),
    starts_at: parts.starts_at || null, ends_at: parts.ends_at || null, time_zone: parts.time_zone || zone, when_text: parts.when_text || null,
    amount_cents: parts.amount, amount_text: textOf(parts.amount),
    paid_cents: parts.paid, paid_text: textOf(parts.paid),
    refunded_cents: parts.refunded, refunded_text: textOf(parts.refunded), refund_note: parts.refund_note || null,
    due_cents: parts.due, due_text: textOf(parts.due), due_at: iso(parts.due_at),
    needs_action: Boolean(row.action),
    action: row.action ? { key: row.action, text: parts.action_text, by: iso(row.action_by) } : null,
    can_review: Boolean(field),
    review: field ? { post: { [field]: row.id }, prompt: `How was ${party.view.name}?` } : null,
    receipt_url: parts.receipts.length ? parts.receipts[parts.receipts.length - 1].url : null,
    receipts: parts.receipts, pdf_url: parts.pdf_url, deep_link: parts.deep_link, sessions: parts.sessions || null,
    related: { parent_kind: row.parent_kind, parent_id: row.parent_id, invoice_id: null, booking_id: null, quote_id: null, room_id: null, plan_id: null, ...parts.related },
  };
}

/**
 * GET /api/me/transactions: one page. `user` is the signed-in person (req.user). Throws { statusCode, code, message }.
 * `orThrow`: also when it can't be told whether their email is confirmed, instead of leaving out what was booked by it.
 */
async function list(user, { filter, kind, limit, cursor } = {}, { orThrow = false } = {}) {
  const wanted = filter || 'all';
  if (!FILTERS.includes(wanted)) throw fail(400, 'INVALID_FILTER', 'Choose a filter from the list.');
  const kinds = kindsFrom(kind);
  const size = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));
  const scope = scopeOf(wanted, kinds);
  const after = decodeCursor(cursor, scope);
  // Bookings made with their email and no account are theirs once that email is confirmed, as in My bookings.
  const email = await require('./scheduling/bookingService').confirmedEmailOf(user).catch((err) => {
    if (orThrow) throw Object.assign(unavailable(), { cause: err });
    return null;
  });
  const receiptsOf = (kind, read) => (wanted === 'receipts' && (!kinds || kinds.includes(kind)) ? read(user.id, { after, size }) : []);
  const [{ data, error }, orders, tasks] = await Promise.all([
    supabaseAdmin.rpc('customer_transactions_page', {
      p_user_id: user.id, p_email: email, p_filter: wanted, p_kinds: kinds, p_limit: size,
      p_after_key: after?.key || null, p_after_kind: after?.kind || null, p_after_id: after?.id || null,
    }),
    receiptsOf('order', orderRows), receiptsOf('task', taskRows),
  ]);
  if (error || !data) throw Object.assign(unavailable(), { cause: error });
  // Each list is in order and holds one more than the page: the first of all together are the page.
  if (orders.length || tasks.length) data.rows = [...data.rows, ...orders, ...tasks].sort(newestFirst).slice(0, size + 1);
  const rows = data.rows.slice(0, size);
  let items;
  try {
    const page = await loadPage(rows, user.id);
    const parties = await loadParties(rows.map((row) => partyId(row, page)));
    items = rows.map((row) => itemOf(row, page, parties, wanted)).filter(Boolean);
  } catch (err) {
    throw Object.assign(unavailable(), { cause: err });
  }
  return { filter: wanted, items, next_cursor: data.rows.length > size ? encodeCursor(rows[rows.length - 1], scope) : null,
    action_needed_count: data.action_needed_count ?? null };
}

module.exports = { list, FILTERS, KINDS };
