'use strict';

/**
 * Core, Growth and Pro beside what a business's locations really did in a month (V2.2 M13). For Pantopus's own admins only
 * (routes/adminPlanComparison.js): no business sees it, it names no price, and nothing can be bought or started from it.
 *
 *  - What a plan holds is businessMoney/locationPlan's answer, passed on as it is. No feature is named here.
 *  - The month is the business's statement (businessStatement: its payments and its lineOf), so the two always agree.
 *  - A sale is a location's when the order, the plan or the booked service says so (a service that names none is the main one's, as for its hours),
 *    or when the business never had another. One made where the business has closed since stands apart, and so does one that names no
 *    location: none is shared out by a guess.
 *  - Extra margin and time saved are two things and are never added up. Neither can be told today (WORTH), and that is what is said.
 *
 * It counts payments, never finished jobs: a deposit and its final bill are two payments for one visit.
 *
 * Only reads.
 */

const { createHash } = require('node:crypto');
const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const statement = require('../businessStatement');
const { money, readByIds } = require('../businessMoney/shared');
const { locationPlan } = require('../businessMoney/locationPlan');
// The fewest different customers a comparison may stand on.
const LEAST_CUSTOMERS = require('../place/densityReader').K_ANON_MIN;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MOST_FOUND = 20;
const PRODUCTS = { shop: 'Shop orders', bookings: 'Bookings', crew_day: 'Crew Day', other: 'Invoices, payment links and the rest' };
const SUMS = ['payments', 'paid_cents', 'refunded_cents', 'fee_cents', 'card_fee_cents', 'kept_cents', 'disputed_cents'];

// What a plan would be worth. A number stands here only once a business has had that plan for a month that can be set beside one without
// it. No plan can be had yet, so there is nothing to count.
const WORTH = [
  { key: 'margin', label: 'Extra margin over Core', text: "We can't tell yet", missing: [
    'No business has had Growth or Pro, so there is no month with a plan to set beside one without.',
    "What an item costs the shop isn't kept, so sales can't be turned into margin."] },
  { key: 'time', label: 'Time saved', text: "We can't tell yet", missing: ['Nobody has counted the minutes this work takes, before or after.'] },
];

/** WORTH for this month's payments. One without an account may be the same person again, so only accounts count as different customers. */
function worthOf(payments) {
  const customers = new Set(payments.map((p) => p.payer_id).filter(Boolean)).size;
  const few = customers < LEAST_CUSTOMERS ? [`Fewer than ${LEAST_CUSTOMERS} different customers with an account paid this month, too few to compare.`] : [];
  return WORTH.map((one) => ({ ...one, missing: [...one.missing, ...few] }));
}

const fail = (status, code, message) => Object.assign(new Error(message), { statusCode: status, code });
async function rows(query) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data || [];
}

/** Businesses by a part of their name or username, for the page's search. */
async function find(text) {
  // Only what a name can hold goes into the filter: nothing it could read as its own.
  const part = String(text || '').replace(/[^\p{L}\p{N}' &.-]/gu, ' ').trim().slice(0, 60);
  if (part.length < 2) return [];
  const found = await rows(supabaseAdmin.from('User').select('id, name, username').eq('account_type', 'business')
    .or(`name.ilike."%${part}%",username.ilike."%${part}%"`).order('name').order('id').limit(MOST_FOUND));
  return found.map((one) => ({ id: one.id, name: (one.name || one.username || 'A business').trim(), username: one.username || null }));
}

/**
 * Which product each payment is of and the location it names: payment id → { product, location_id }. Only the business's own orders, bookings,
 * plans and bills are looked at. `main`: the main location's id, for a booked service that names none; null leaves that one without a location.
 *
 * A booking's final bill is an invoice (Booking.balance_invoice_id), and its payment names the invoice: as a 'booking' after a deposit, as an
 * 'invoice' or a 'pay_link' without one. All three are the booking's.
 */
async function origins(businessId, payments, main) {
  const feature = new Map(payments.map((p) => [p.id, statement.featureOf(p)]));
  const orderIds = payments.filter((p) => feature.get(p.id) === 'catalog_order').map((p) => p.sold_id);
  const rest = payments.filter((p) => !['catalog_order', 'gift_card'].includes(feature.get(p.id)));
  const billId = (p) => p.metadata?.invoice_id || p.sold_id;
  const BOOKING = 'id, event_type_id, balance_invoice_id';
  const own = (columns) => supabaseAdmin.from('Booking').select(columns).eq('owner_type', 'business').eq('owner_id', businessId);
  const [orders, booked, billed, bills, plans] = await Promise.all([
    readByIds(orderIds, (ids) => supabaseAdmin.from('BusinessOrder').select('id, location_id').eq('business_user_id', businessId).in('id', ids)),
    readByIds(rest.flatMap((p) => [p.booking_id, p.sold_id]), (ids) => own(BOOKING).in('id', ids)),
    readByIds(rest.map(billId), (ids) => own(BOOKING).in('balance_invoice_id', ids)),
    readByIds(rest.map(billId), (ids) => supabaseAdmin.from('BusinessInvoice').select('id, crew_day_link_id, crew_day_booking_id, business_order_id').eq('business_user_id', businessId).in('id', ids)),
    readByIds(rest.map((p) => p.metadata?.plan_id), (ids) => supabaseAdmin.from('Plan').select('post_id, business_location_id').eq('business_user_id', businessId).in('post_id', ids)),
  ]);
  // A shop order that was paid at the counter or by a link opened from it (businessMoney/orderPayment.js).
  orders.push(...await readByIds(bills.map((b) => b.business_order_id), (ids) => supabaseAdmin.from('BusinessOrder').select('id, location_id').eq('business_user_id', businessId).in('id', ids)));
  const services = await readByIds([...booked, ...billed].map((b) => b.event_type_id), (ids) => supabaseAdmin.from('EventType').select('id, location_id')
    .eq('owner_type', 'business').eq('owner_id', businessId).in('id', ids));
  const by = (list, key = 'id') => new Map(list.map((one) => [one[key], one]));
  const [order, booking, ofBill, bill, service, plan] = [by(orders), by(booked), by(billed, 'balance_invoice_id'), by(bills), by(services), by(plans, 'post_id')];
  const placeOf = (one) => (service.has(one?.event_type_id) ? service.get(one.event_type_id).location_id || main : null);
  return new Map(payments.map((p) => {
    const kind = feature.get(p.id);
    if (kind === 'catalog_order') return [p.id, { product: 'shop', location_id: order.get(p.sold_id)?.location_id || null }];
    if (kind === 'gift_card') return [p.id, { product: 'shop', location_id: null }];
    const its = booking.get(p.booking_id) || booking.get(p.sold_id) || ofBill.get(billId(p));
    if (its || ['booking', 'package'].includes(kind)) return [p.id, { product: 'bookings', location_id: placeOf(its) }];
    const one = bill.get(billId(p));
    if (one?.business_order_id) return [p.id, { product: 'shop', location_id: order.get(one.business_order_id)?.location_id || null }];
    return [p.id, { product: one?.crew_day_link_id || one?.crew_day_booking_id ? 'crew_day' : 'other', location_id: plan.get(p.metadata?.plan_id)?.business_location_id || null }];
  }));
}

const empty = () => Object.fromEntries(SUMS.map((key) => [key, 0]));
function add(to, p) {
  const line = statement.lineOf(p);
  const values = { payments: 1, paid_cents: p.amount_total, refunded_cents: line.refunded, fee_cents: line.fee, card_fee_cents: line.card, kept_cents: line.share,
    disputed_cents: line.bucket === 'disputed_held' ? line.share : 0 };
  for (const key of SUMS) to[key] += values[key];
}
const shown = (sum) => ({ ...sum, paid_text: money(sum.paid_cents), refunded_text: money(sum.refunded_cents), fee_text: money(sum.fee_cents),
  card_fee_text: money(sum.card_fee_cents), kept_text: money(sum.kept_cents), disputed_text: money(sum.disputed_cents) });

/** A month's sums as the page draws them: all together, and each product that sold something. */
function monthOf(payments, origin) {
  const total = empty();
  const products = new Map();
  for (const p of payments) {
    const { product } = origin.get(p.id);
    if (!products.has(product)) products.set(product, empty());
    add(total, p);
    add(products.get(product), p);
  }
  return { total: shown(total), products: Object.keys(PRODUCTS).filter((key) => products.has(key)).map((key) => ({ key, label: PRODUCTS[key], ...shown(products.get(key)) })) };
}

/**
 * The fees a business pays today when they are its own, in the words its Money page has, with the standard ones to set beside them:
 * { kind: 'founding' | 'agreed', in_year, ends_at, text, orders_text, standard_text }. Null for one on the standard fees.
 */
async function termsOf(businessId, profile) {
  const svc = require('../../stripe/stripeService');
  const rule = await require('../businessMoney/senderQuote').feeRule(businessId);
  if (!profile?.founding_badge && rule.pantopus_pct === svc.standardRatePct) return null;
  const { summary } = require('../businessMoney/publicFees').publicFees();
  const { feePct } = svc.saleRate({ soldType: 'catalog_order', basis: 'own', businessRate: rule.pantopus_pct, founding: rule.founding_year });
  return {
    kind: profile?.founding_badge ? 'founding' : 'agreed', in_year: rule.founding_year, ends_at: profile?.founding_benefit_expires_at || null, text: rule.text,
    // The Money page's words leave shop orders out.
    orders_text: `Shop orders paid by card, for its own customers: ${feePct}%.`,
    standard_text: `${summary.own_customers} ${summary.pantopus_customers}`,
  };
}

/** A business's locations, open and closed since, its main one first. */
const locationsOf = (businessId) => rows(supabaseAdmin.from('BusinessLocation').select('id, business_user_id, label, city, is_primary, is_active').eq('business_user_id', businessId)
  .order('is_primary', { ascending: false }).order('created_at').order('id'));

const nameOf = (location) => [location.label, location.city].filter(Boolean).join(', ') || 'A location';

/**
 * The month's payments with where each belongs: { payments, origin, locations (open ones), groupOf(p): a location's id, 'closed' or 'elsewhere' }.
 * `named`: only by what a sale's own record names, as on the business's statement; a service that names no location is 'elsewhere' then.
 */
async function allocated(businessId, range, { profile = null, all, named = false }) {
  const payments = await statement.monthPayments(businessId, range);
  const locations = all.filter((l) => l.is_active);
  const main = named ? null : (all.find((l) => l.id === profile?.primary_location_id) || locations.find((l) => l.is_primary) || locations[0])?.id || null;
  const origin = await origins(businessId, payments, main);
  const only = all.length === 1 ? all[0].id : null;
  const here = new Set(locations.map((l) => l.id));
  const groupOf = (p) => {
    const at = origin.get(p.id).location_id || only;
    return !at ? 'elsewhere' : here.has(at) ? at : 'closed';
  };
  return { payments, origin, locations, groupOf };
}

/** The comparison of one business for `month` (YYYY-MM, this one when none is given). Throws { statusCode, code, message }. */
async function read(businessId, month) {
  if (!UUID.test(String(businessId))) throw fail(404, 'NOT_FOUND', "We couldn't find that business.");
  const [[business], [profile], all] = await Promise.all([
    rows(supabaseAdmin.from('User').select('id, name, username').eq('id', businessId).eq('account_type', 'business')),
    rows(supabaseAdmin.from('BusinessProfile').select('founding_badge, founding_benefit_expires_at, primary_location_id').eq('business_user_id', businessId)),
    locationsOf(businessId),
  ]);
  if (!business) throw fail(404, 'NOT_FOUND', "We couldn't find that business.");
  const range = statement.monthRange(month, await require('../businessInsights').timezoneOf(businessId));
  if (!range) throw fail(400, 'INVALID_MONTH', 'Choose a month.');
  const [{ payments, origin, locations, groupOf }, terms] = await Promise.all([allocated(businessId, range, { profile, all }), termsOf(businessId, profile)]);
  // Which shares a dispute holds is told as on the statement: by what the wallet still has, too.
  await statement.markInWallet(businessId, payments);
  const some = (group) => {
    const list = payments.filter((p) => groupOf(p) === group);
    return list.length ? monthOf(list, origin) : null;
  };
  logger.info('businessPlans.compared', { businessId, month: range.month });
  return {
    business: { id: business.id, name: (business.name || business.username || 'A business').trim(), username: business.username || null },
    month: range.month, time_zone: range.time_zone, terms, worth: worthOf(payments),
    locations: locations.map((location) => ({
      id: location.id, name: nameOf(location), is_primary: location.is_primary === true,
      location_plan: locationPlan(location),
      month: monthOf(payments.filter((p) => groupOf(p) === location.id), origin),
    })),
    closed: some('closed'),
    elsewhere: some('elsewhere'),
    total: monthOf(payments, origin).total,
  };
}

// ── For the one combined report of a closed month (businessInsights/closedMonth) ─────────────

/** How many payments monthPayments must find, counted on its own. */
async function countOf(businessId, range) {
  const count = (whose) => whose(supabaseAdmin.from('Payment').select('id', { count: 'exact', head: true })).in('payment_status', statement.CAPTURED)
    .gte('captured_at', range.from).lt('captured_at', range.to);
  const [to, forIt] = await Promise.all([count((q) => q.eq('payee_id', businessId)),
    count((q) => q.eq('metadata->>business_user_id', businessId).neq('payee_id', businessId))]);
  if (to.error || forIt.error) throw new Error("The month's payments couldn't be counted.");
  return to.count + forIt.count;
}

/**
 * Every group a payment is counted in, whichever way the month is cut: all of it, its product, its location, both together, and each group it
 * is left out of ("not:"), so that no small group can be worked out from two others.
 */
function cellsOf(product, group, products, groups) {
  const cut = (prefix, own, every) => every.map((one) => (one === own ? `${prefix}${one}` : `${prefix}not:${one}`));
  return ['payment:total', ...cut('payment:product:', product, products), ...cut('payment:location:', group, groups),
    ...cut(`payment:location:${group}:product:`, product, products), ...cut(`payment:product:${product}:location:`, group, groups)];
}

/**
 * Private input to that report, never an answer of its own: only closedMonth calls it, and its facts are not stored or logged. For one business and one
 * whole month that is over, `range` as businessStatement.monthRange gives it: { facts, count, value }, or null when the month isn't that one.
 *
 *  - facts: one for each payment. `revision` changes with an amount, a refund, a fee, a dispute, or the product or location it is counted for; a
 *    payout on its way changes nothing.
 *  - value: payments, and what is left after refunds and fees, by location and product. Refunds, fees and disputes are left out as numbers of their
 *    own: one of them can be a single customer's. Its `payments` is null while any group has fewer than LEAST_CUSTOMERS different accounts. Who is
 *    in several groups at once is for the report to look at, with the facts of every product together.
 */
async function readClosedMonth({ businessUserId, actorUserId, range }) {
  const business = String(businessUserId || '').toLowerCase();
  if (!UUID.test(business) || typeof range?.month !== 'string' || !/^\d{4}-\d{2}$/.test(range.month)) return null;
  const allowed = async () => {
    const access = await require('../businessActing').actingForBusiness({ businessUserId: business, actorUserId, permission: 'finance.view' });
    if (!access.ok) throw fail(access.status, access.code, access.error);
  };
  await allowed();
  const own = statement.monthRange(range.month, await require('../businessInsights').timezoneOf(business, { fresh: true }));
  if (!own || own.time_zone !== range.time_zone || own.from !== range.from || own.to !== range.to || !(Date.parse(own.to) <= Date.now())) return null;
  const all = await locationsOf(business);
  // By the statement's own rule: the business reads both on one page.
  const { payments, origin, locations, groupOf } = await allocated(business, own, { all, named: true });
  const count = await countOf(business, own);
  if (count !== payments.length) throw new Error("The month's payments changed while they were read.");

  const products = Object.keys(PRODUCTS);
  const groups = [...locations.map((l) => l.id), 'closed', 'elsewhere'];
  const sums = new Map();
  const facts = payments.map((p) => {
    const line = statement.lineOf(p);
    const { product } = origin.get(p.id);
    const group = groupOf(p);
    const key = `${group}:${product}`;
    if (!sums.has(key)) sums.set(key, { group, product, payments: 0, cents: 0, accounts: new Set() });
    const sum = sums.get(key);
    sum.payments += 1;
    sum.cents += line.share;
    if (p.payer_id) sum.accounts.add(p.payer_id);
    return {
      businessUserId: business, id: `payment:${p.id}`, customerId: p.payer_id || null, at: p.captured_at, cells: cellsOf(product, group, products, groups),
      revision: createHash('sha256').update(JSON.stringify([product, group, p.amount_total, line.refunded, line.fee, line.card, line.share, line.full,
        p.dispute_id || null, p.dispute_status || null, statement.disputeHolds(p)])).digest('hex'),
    };
  });
  const cut = [...sums.values()];
  const enough = cut.length > 0 && cut.every((one) => one.accounts.size >= LEAST_CUSTOMERS);
  const total = (list) => ({ payments: list.reduce((n, one) => n + one.payments, 0), after_refunds_and_fees_cents: list.reduce((n, one) => n + one.cents, 0) });
  const value = {
    month: own.month, time_zone: own.time_zone, currency: 'USD', min_distinct_customers: LEAST_CUSTOMERS, threshold_basis: 'linked_customer_accounts',
    counted: 'payments',
    not_measured: ['item_cost', 'margin', 'staff_time', 'finished_jobs', 'incremental_sales', 'cash_at_the_counter'],
    payments: enough ? {
      ...total(cut),
      by_location: groups.map((group) => [group, cut.filter((one) => one.group === group)]).filter(([, list]) => list.length).map(([group, list]) => ({
        location_id: ['closed', 'elsewhere'].includes(group) ? null : group, group: ['closed', 'elsewhere'].includes(group) ? group : 'location', ...total(list),
        by_product: list.map((one) => ({ product: one.product, ...total([one]) })),
      })),
    } : null,
  };
  await allowed();
  return { facts, count, value };
}

module.exports = { find, read, readClosedMonth, origins, locationsOf, nameOf, PRODUCTS };
