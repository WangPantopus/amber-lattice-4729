'use strict';

/**
 * Core, Growth and Pro beside what a business's locations really did in a month (V2.2 M13). For Pantopus's own admins only
 * (routes/adminPlanComparison.js): no business sees it, it names no price, and nothing can be bought or started from it.
 *
 *  - What a plan holds is businessMoney/locationPlan's answer, passed on as it is. No feature is named here.
 *  - The month is the business's statement (businessStatement: its payments and its lineOf), so the two always agree.
 *  - A sale is a location's when the order or the booked service says so (a service that names none is the main one's, as for its hours),
 *    or when the business never had another. One made where the business has closed since stands apart, and so does one that names no
 *    location: none is shared out by a guess.
 *  - Extra margin and time saved are two things and are never added up. Neither can be told today (WORTH), and that is what is said.
 *
 * It counts payments, never finished jobs: a deposit and its final bill are two payments for one visit.
 *
 * Only reads.
 */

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
 * Which product each payment is of and the location it names: payment id → { product, location_id }. Only the business's own orders, bookings
 * and bills are looked at. `main`: the main location's id.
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
  const [orders, booked, billed, bills] = await Promise.all([
    readByIds(orderIds, (ids) => supabaseAdmin.from('BusinessOrder').select('id, location_id').eq('business_user_id', businessId).in('id', ids)),
    readByIds(rest.flatMap((p) => [p.booking_id, p.sold_id]), (ids) => own(BOOKING).in('id', ids)),
    readByIds(rest.map(billId), (ids) => own(BOOKING).in('balance_invoice_id', ids)),
    readByIds(rest.map(billId), (ids) => supabaseAdmin.from('BusinessInvoice').select('id, crew_day_link_id, crew_day_booking_id').eq('business_user_id', businessId).in('id', ids)),
  ]);
  const services = await readByIds([...booked, ...billed].map((b) => b.event_type_id), (ids) => supabaseAdmin.from('EventType').select('id, location_id')
    .eq('owner_type', 'business').eq('owner_id', businessId).in('id', ids));
  const by = (list, key = 'id') => new Map(list.map((one) => [one[key], one]));
  const [order, booking, ofBill, bill, service] = [by(orders), by(booked), by(billed, 'balance_invoice_id'), by(bills), by(services)];
  const placeOf = (one) => (service.has(one?.event_type_id) ? service.get(one.event_type_id).location_id || main : null);
  return new Map(payments.map((p) => {
    const kind = feature.get(p.id);
    if (kind === 'catalog_order') return [p.id, { product: 'shop', location_id: order.get(p.sold_id)?.location_id || null }];
    if (kind === 'gift_card') return [p.id, { product: 'shop', location_id: null }];
    const its = booking.get(p.booking_id) || booking.get(p.sold_id) || ofBill.get(billId(p));
    if (its || ['booking', 'package'].includes(kind)) return [p.id, { product: 'bookings', location_id: placeOf(its) }];
    const one = bill.get(billId(p));
    return [p.id, { product: one?.crew_day_link_id || one?.crew_day_booking_id ? 'crew_day' : 'other', location_id: null }];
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

/** The comparison of one business for `month` (YYYY-MM, this one when none is given). Throws { statusCode, code, message }. */
async function read(businessId, month) {
  if (!UUID.test(String(businessId))) throw fail(404, 'NOT_FOUND', "We couldn't find that business.");
  const [[business], [profile], all] = await Promise.all([
    rows(supabaseAdmin.from('User').select('id, name, username').eq('id', businessId).eq('account_type', 'business')),
    rows(supabaseAdmin.from('BusinessProfile').select('founding_badge, founding_benefit_expires_at, primary_location_id').eq('business_user_id', businessId)),
    rows(supabaseAdmin.from('BusinessLocation').select('id, business_user_id, label, city, is_primary, is_active').eq('business_user_id', businessId)
      .order('is_primary', { ascending: false }).order('created_at').order('id')),
  ]);
  if (!business) throw fail(404, 'NOT_FOUND', "We couldn't find that business.");
  const range = statement.monthRange(month, await require('../businessInsights').timezoneOf(businessId));
  if (!range) throw fail(400, 'INVALID_MONTH', 'Choose a month.');
  const [payments, terms] = await Promise.all([statement.monthPayments(businessId, range), termsOf(businessId, profile)]);
  // Which shares a dispute holds is told as on the statement: by what the wallet still has, too.
  await statement.markInWallet(businessId, payments);
  const locations = all.filter((l) => l.is_active);
  const main = (all.find((l) => l.id === profile?.primary_location_id) || locations.find((l) => l.is_primary) || locations[0])?.id || null;
  const origin = await origins(businessId, payments, main);
  const only = all.length === 1 ? all[0].id : null;
  const at = (p) => origin.get(p.id).location_id || only;
  const here = new Set(locations.map((l) => l.id));
  const some = (list) => (list.length ? monthOf(list, origin) : null);
  logger.info('businessPlans.compared', { businessId, month: range.month });
  return {
    business: { id: business.id, name: (business.name || business.username || 'A business').trim(), username: business.username || null },
    month: range.month, time_zone: range.time_zone, terms, worth: worthOf(payments),
    locations: locations.map((location) => ({
      id: location.id, name: [location.label, location.city].filter(Boolean).join(', ') || 'A location', is_primary: location.is_primary === true,
      location_plan: locationPlan(location),
      month: monthOf(payments.filter((p) => at(p) === location.id), origin),
    })),
    closed: some(payments.filter((p) => at(p) && !here.has(at(p)))),
    elsewhere: some(payments.filter((p) => !at(p))),
    total: monthOf(payments, origin).total,
  };
}

module.exports = { find, read };
