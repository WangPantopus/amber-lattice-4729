'use strict';

/**
 * A storefront order as each side reads it (wire contract 5.3 and the addendum's O3).
 *
 *  - The buyer's view names the business and where to pick up; never anything of the business's team.
 *  - The business's view names the customer by first name only (money invariant 8): never a last name, an email, a
 *    phone or an address, and for a guest only the first word of the name they typed. Staff who run the queue see the
 *    order's totals (they hand it over, or take the money at the counter) and nothing else of the business's money:
 *    what was refunded is for finance.view, and refunding for finance.manage.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const shared = require('../businessMoney/shared');

const OPEN = ['placed', 'accepted', 'preparing', 'ready'];
const CLOSED = ['completed', 'declined', 'cancelled', 'expired', 'no_show'];
const RELEASED = ['declined', 'cancelled', 'expired'];
const CAPTURED = new Set(['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial', 'refund_pending', 'disputed']);
const NO_SHOW_GRACE_MS = 30 * 60 * 1000;

const money = (cents) => shared.money(cents);
/** A time as the wire carries it (contract 1.3): ISO-8601 UTC with milliseconds and Z; null for none. */
/**
 * From when an order that is ready may be marked not picked up: 30 minutes after it was ready, and never before 30
 * minutes past the time it was promised for. Null for an order that carries neither time.
 */
function noShowFrom(order) {
  const times = [order.ready_at, order.ready_by_at].map((at) => (at ? Date.parse(at) : NaN)).filter((at) => !Number.isNaN(at));
  return times.length ? Math.max(...times) + NO_SHOW_GRACE_MS : null;
}

const iso = (at) => {
  const t = at ? new Date(at) : null;
  return t && !Number.isNaN(t.getTime()) ? t.toISOString() : null;
};
const discountText = (cents) => (cents > 0 ? `-${money(cents)}` : money(0));

/** Where the order's money stands: see the addendum's O3 for the values. */
function paymentState(order, payment) {
  if (order.payment_mode === 'pay_at_pickup') {
    if (order.status === 'completed') return 'collected_at_pickup';
    return CLOSED.includes(order.status) ? 'not_collected' : 'due_at_pickup';
  }
  const status = payment?.payment_status || null;
  if (status === 'refunded_full') return 'refunded';
  if (status === 'refunded_partial' || (CAPTURED.has(status) && (payment.refunded_amount || 0) > 0)) return 'partially_refunded';
  if (CAPTURED.has(status)) return 'paid';
  if (RELEASED.includes(order.status)) return 'released';
  if (status === 'authorized' || status === 'capture_pending' || order.status === 'placed') return 'authorized';
  return 'unpaid';
}

const PAYMENT_WORDS = {
  unpaid: 'Not paid yet', authorized: 'Card authorized', paid: 'Paid', partially_refunded: 'Partly refunded', refunded: 'Refunded',
  released: 'Card hold released', due_at_pickup: 'Pay at pickup', collected_at_pickup: 'Paid at pickup', not_collected: 'Not paid',
};

function buyerStatusText(order, businessName) {
  const name = businessName || 'the business';
  switch (order.status) {
    case 'pending_payment': return 'Finish paying to send your order';
    case 'placed': return `Waiting for ${name} to accept`;
    case 'accepted': return 'Accepted';
    case 'preparing': return 'Being prepared';
    case 'ready': return 'Ready for pickup';
    case 'completed': return 'Picked up';
    case 'declined': return `${name} couldn't take this order`;
    case 'expired': return order.placed_at ? `${name} didn't answer in time` : 'This checkout ran out of time';
    case 'cancelled': return 'Cancelled';
    case 'no_show': return 'Not picked up';
    default: return order.status;
  }
}

const BUSINESS_STATUS_WORDS = {
  pending_payment: 'Paying', placed: 'New', accepted: 'Accepted', preparing: 'Preparing', ready: 'Ready', completed: 'Picked up',
  declined: 'Declined', expired: 'Expired', cancelled: 'Cancelled', no_show: 'No-show',
};

function itemView(item) {
  const selected = Array.isArray(item.selected_modifiers) ? item.selected_modifiers : [];
  return {
    id: item.id,
    catalog_item_id: item.catalog_item_id || null,
    name: item.name_snapshot,
    quantity: item.quantity,
    unit_price_cents: item.unit_price_cents,
    modifiers_cents: item.modifiers_cents || 0,
    modifiers_summary: selected.map((m) => m.option_name).filter(Boolean).join(', ') || null,
    selected_modifiers: selected.map((m) => ({ group_id: m.group_id, group_name: m.group_name, option_id: m.option_id,
      option_name: m.option_name, price_delta_cents: m.price_delta_cents || 0 })),
    modifier_option_ids: selected.map((m) => m.option_id),
    line_total_cents: item.line_total_cents,
    line_total_text: money(item.line_total_cents),
    item_note: item.item_note || null,
  };
}

/** The keys both views share. */
function core(order, items, payment) {
  const state = paymentState(order, payment);
  return {
    id: order.id,
    order_number: order.order_number,
    status: order.status,
    payment_mode: order.payment_mode,
    fulfillment_mode: order.fulfillment_mode,
    items: (items || []).map(itemView),
    subtotal_cents: order.subtotal_cents, subtotal_text: money(order.subtotal_cents),
    discount_cents: order.discount_cents || 0, discount_text: discountText(order.discount_cents || 0),
    tax_cents: order.tax_cents || 0, tax_text: money(order.tax_cents || 0),
    tip_cents: order.tip_cents || 0, tip_text: money(order.tip_cents || 0),
    total_cents: order.total_cents, total_text: money(order.total_cents),
    prep_minutes: order.prep_minutes || null,
    ready_by_at: iso(order.ready_by_at),
    accept_deadline_at: iso(order.accept_deadline_at),
    placed_at: iso(order.placed_at),
    accepted_at: iso(order.accepted_at),
    ready_at: iso(order.ready_at),
    completed_at: iso(order.completed_at),
    closed_at: iso(order.closed_at),
    decline_reason: order.decline_reason || null,
    customer_note: order.customer_note || null,
    payment_state: state,
    payment_state_text: PAYMENT_WORDS[state],
  };
}

function refundedOf(payment) {
  const cents = payment?.refunded_amount || 0;
  return { refunded_cents: cents, refunded_text: cents > 0 ? money(cents) : null };
}

/**
 * @param {{ order: object, items: object[], payment: object|null, business: object, review?: object|null }} parts
 *   `business`: businessCard()'s answer; `review`: what the buyer can review now (reviewFor), or null
 */
function buyerView({ order, items, payment, business, review = null }) {
  return {
    ...core(order, items, payment),
    status_text: buyerStatusText(order, business?.name),
    business: {
      id: order.business_user_id,
      name: business?.name || 'A business',
      username: business?.username || null,
      logo_url: business?.logo_url || null,
      location_address: business?.location_address || null,
      latitude: business?.latitude ?? null,
      longitude: business?.longitude ?? null,
      pickup_instructions: business?.pickup_instructions || null,
    },
    ...refundedOf(payment),
    is_guest: !order.customer_user_id,
    can_cancel: ['pending_payment', 'placed'].includes(order.status),
    can_review: Boolean(review),
    review_paid_badge: order.payment_mode === 'prepaid',
    ...(review ? { review } : {}),
  };
}

/** What a member of the team may do with the order now. `perms`: { manage (orders.manage), refund (finance.manage) }. */
function allowedActions(order, payment, perms, nowMs = Date.now()) {
  const out = [];
  if (!perms.manage) return out;
  const prepaid = order.payment_mode === 'prepaid';
  if (order.status === 'placed') out.push('accept', 'decline');
  if (order.status === 'accepted') out.push('preparing', 'ready', 'completed');
  if (order.status === 'preparing') out.push('ready', 'completed');
  if (order.status === 'ready') {
    out.push('completed');
    if (!prepaid && noShowFrom(order) !== null && nowMs >= noShowFrom(order)) out.push('no_show');
  }
  if (['accepted', 'preparing', 'ready'].includes(order.status) && (!prepaid || perms.refund)) out.push('cancel');
  if (canRefund(order, payment, perms)) out.push('refund');
  return out;
}

function canRefund(order, payment, perms) {
  if (!perms.refund || order.payment_mode !== 'prepaid' || !payment) return false;
  return ['captured_hold', 'refunded_partial'].includes(payment.payment_status) && !payment.transfer_completed_at && !payment.dispute_id
    && payment.amount_total - (payment.refunded_amount || 0) > 0;
}

/**
 * @param {{ order: object, items: object[], payment: object|null, customer: object, perms: object, payoutReady?: boolean }} parts
 *   `customer`: customerCard()'s answer; `perms`: { manage, refund, finance (finance.view) }
 */
function businessView({ order, items, payment, customer, perms = {}, payoutReady = true, nowMs = Date.now() }) {
  const out = {
    ...core(order, items, payment),
    status_text: BUSINESS_STATUS_WORDS[order.status] || order.status,
    customer: {
      first_name: customer?.first_name || (order.customer_user_id ? 'Customer' : 'Guest'),
      is_guest: !order.customer_user_id,
      verified_home: Boolean(customer?.verified_home),
      past_orders_count: customer?.past_orders_count || 0,
    },
    can_refund: canRefund(order, payment, perms),
    allowed_actions: allowedActions(order, payment, perms, nowMs),
    accept_seconds_left: order.status === 'placed' && order.accept_deadline_at
      ? Math.max(0, Math.round((Date.parse(order.accept_deadline_at) - nowMs) / 1000)) : null,
    no_show_available_at: order.payment_mode === 'pay_at_pickup' && order.status === 'ready' && noShowFrom(order) !== null
      ? new Date(noShowFrom(order)).toISOString() : null,
    external_sync: order.external_provider
      ? { provider: order.external_provider, external_order_id: order.external_order_id || null, error: order.external_sync_error || null } : null,
    show_stripe_unlock_prompt: order.payment_mode === 'pay_at_pickup' && order.status === 'completed' && !payoutReady,
  };
  if (perms.finance) Object.assign(out, refundedOf(payment));
  return out;
}

// ── What the views are built from ────────────────────────────

/** The first word of what a guest typed as their name; "Guest" when they typed none. */
function guestFirstName(name) {
  const first = String(name || '').trim().split(/\s+/)[0];
  return first ? first.slice(0, 40) : 'Guest';
}

/** Rows read a hundred ids at a time, keyed by `key`. */
async function byIds(table, columns, column, ids, key = column) {
  const rows = await shared.readByIds(ids, (some) => supabaseAdmin.from(table).select(columns).in(column, some));
  const out = new Map();
  for (const row of rows) {
    if (!out.has(row[key])) out.set(row[key], []);
    out.get(row[key]).push(row);
  }
  return out;
}

async function itemsOf(orderIds) {
  const rows = await shared.readByIds(orderIds, (some) => supabaseAdmin.from('BusinessOrderItem').select('*').in('order_id', some).order('created_at').order('id'));
  const out = new Map();
  for (const row of rows) {
    if (!out.has(row.order_id)) out.set(row.order_id, []);
    out.get(row.order_id).push(row);
  }
  return out;
}

async function paymentsOf(orders) {
  const ids = orders.map((o) => o.payment_id).filter(Boolean);
  const rows = await shared.readByIds(ids, (some) => supabaseAdmin.from('Payment')
    .select('id, payer_id, payment_status, amount_total, refunded_amount, tip_cents, captured_at, transfer_completed_at, dispute_id, stripe_payment_intent_id, stripe_customer_id, is_guest, metadata')
    .in('id', some));
  return new Map(rows.map((row) => [row.id, row]));
}

/** Which of these people have a verified home (the check that draws "Verified home"). Never throws: unread is false. */
async function verifiedHomes(userIds) {
  const out = new Set();
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return out;
  try {
    const rows = await shared.readByIds(ids, (some) => supabaseAdmin.from('HomeOccupancy').select('*').in('user_id', some).is('end_at', null));
    const { verifiedRows } = require('../../utils/homePermissions');
    const isVerified = await verifiedRows(rows);
    for (const row of rows) if (isVerified(row)) out.add(row.user_id);
  } catch (err) {
    logger.warn('businessCommerce.verified_homes_unread', { error: err.message });
  }
  return out;
}

/** The customers of these orders as the business may see them: order id → { first_name, verified_home, past_orders_count }. */
async function customerCards(businessUserId, orders) {
  const userIds = [...new Set(orders.map((o) => o.customer_user_id).filter(Boolean))];
  const [names, homes, past] = await Promise.all([
    shared.personNames(userIds),
    verifiedHomes(userIds),
    userIds.length ? shared.readByIds(userIds, (some) => supabaseAdmin.from('BusinessOrder').select('id, customer_user_id')
      .eq('business_user_id', businessUserId).eq('status', 'completed').in('customer_user_id', some).limit(1000)) : [],
  ]);
  const completed = new Map();
  for (const row of past) {
    if (!completed.has(row.customer_user_id)) completed.set(row.customer_user_id, new Set());
    completed.get(row.customer_user_id).add(row.id);
  }
  const out = new Map();
  for (const order of orders) {
    if (!order.customer_user_id) {
      out.set(order.id, { first_name: guestFirstName(order.guest_name), verified_home: false, past_orders_count: 0 });
      continue;
    }
    const done = completed.get(order.customer_user_id) || new Set();
    out.set(order.id, {
      first_name: names.get(String(order.customer_user_id))?.first || 'Customer',
      verified_home: homes.has(order.customer_user_id),
      // Earlier ones: this order, once completed, is not its own past.
      past_orders_count: done.size - (done.has(order.id) ? 1 : 0),
    });
  }
  return out;
}

/**
 * The business as a buyer's order shows it: name, logo, and where to pick up. A home-based business that keeps its
 * address private shows no street and no point (services/businessAddressService).
 */
async function businessCards(orders) {
  const businessIds = [...new Set(orders.map((o) => o.business_user_id))];
  if (!businessIds.length) return new Map();
  const { PUBLIC_LOCATION_COLUMNS, toPublicBusinessLocation } = require('../businessAddressService');
  const [users, profiles, locations] = await Promise.all([
    shared.readByIds(businessIds, (some) => supabaseAdmin.from('User').select('id, name, username, profile_picture_url').in('id', some)),
    shared.readByIds(businessIds, (some) => supabaseAdmin.from('BusinessProfile').select('business_user_id, primary_location_id, commerce_settings').in('business_user_id', some)),
    shared.readByIds(businessIds, (some) => supabaseAdmin.from('BusinessLocation').select(`business_user_id, ${PUBLIC_LOCATION_COLUMNS}`)
      .in('business_user_id', some).eq('is_active', true)),
  ]);
  const settings = require('./settings');
  const userOf = new Map(users.map((u) => [u.id, u]));
  const profileOf = new Map(profiles.map((p) => [p.business_user_id, p]));
  const out = new Map();
  for (const order of orders) {
    const user = userOf.get(order.business_user_id);
    const profile = profileOf.get(order.business_user_id);
    const mine = locations.filter((l) => l.business_user_id === order.business_user_id);
    const raw = mine.find((l) => l.id === order.location_id) || mine.find((l) => l.id === profile?.primary_location_id)
      || mine.find((l) => l.is_primary) || mine[0] || null;
    const place = raw ? toPublicBusinessLocation(raw) : null;
    const hidden = place && place.address === null;
    out.set(order.id, {
      name: (user?.name || user?.username || 'A business').trim(),
      username: user?.username || null,
      logo_url: user?.profile_picture_url || null,
      timezone: raw?.timezone || null,
      location_address: place && !hidden ? [[place.address, place.address2].filter(Boolean).join(' '), place.city, place.state].filter(Boolean).join(', ') || null : null,
      latitude: place && !hidden ? place.location?.latitude ?? null : null,
      longitude: place && !hidden ? place.location?.longitude ?? null : null,
      pickup_instructions: settings.resolve(profile?.commerce_settings).pickup_instructions,
    });
  }
  return out;
}

/**
 * Whether the buyer may review the business for this order now: { post, prompt, paid_customer }, or null. Never throws.
 * `asked` keeps what was already read for a buyer at a business, so a list of their orders there asks once.
 */
async function reviewFor(order, businessName, asked = new Map()) {
  if (order.status !== 'completed' || !order.customer_user_id) return null;
  try {
    const key = `${order.customer_user_id}:${order.business_user_id}`;
    if (!asked.has(key)) asked.set(key, require('../businessReviews').eligible({ userId: order.customer_user_id, businessUserId: order.business_user_id }));
    const found = await asked.get(key);
    const opening = found?.status === 200 ? (found.body?.eligible || []).find((item) => item?.post?.order_id === String(order.id)) : null;
    return opening ? { post: opening.post, prompt: opening.prompt || `How was ${businessName || 'this business'}?`, paid_customer: Boolean(opening.paid_customer) } : null;
  } catch (err) {
    logger.warn('businessCommerce.review_unread', { orderId: order.id, error: err.message });
    return null;
  }
}

/** Buyer views of these orders, in order. `withReview`: also ask what each completed one can review (one read each). */
async function buyerViews(orders, { withReview = false } = {}) {
  if (!orders.length) return [];
  const [items, payments, businesses] = await Promise.all([itemsOf(orders.map((o) => o.id)), paymentsOf(orders), businessCards(orders)]);
  const asked = new Map();
  return Promise.all(orders.map(async (order) => buyerView({
    order, items: items.get(order.id) || [], payment: payments.get(order.payment_id) || null, business: businesses.get(order.id),
    review: withReview ? await reviewFor(order, businesses.get(order.id)?.name, asked) : null,
  })));
}

/** Business views of these orders (all one business's), in order. */
async function businessViews(businessUserId, orders, { perms = {}, payoutReady = true } = {}) {
  if (!orders.length) return [];
  const [items, payments, customers] = await Promise.all([itemsOf(orders.map((o) => o.id)), paymentsOf(orders), customerCards(businessUserId, orders)]);
  return orders.map((order) => businessView({
    order, items: items.get(order.id) || [], payment: payments.get(order.payment_id) || null, customer: customers.get(order.id), perms, payoutReady,
  }));
}

module.exports = {
  OPEN, CLOSED, RELEASED, NO_SHOW_GRACE_MS, noShowFrom, iso, paymentState, buyerView, businessView, buyerViews, businessViews, allowedActions, canRefund,
  itemsOf, paymentsOf, customerCards, businessCards, reviewFor, guestFirstName, verifiedHomes, byIds, itemView,
};
