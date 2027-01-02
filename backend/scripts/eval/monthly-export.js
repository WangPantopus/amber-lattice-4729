#!/usr/bin/env node
'use strict';

/**
 * Writes the statement of one closed month that monthly-contribution.js reads, from the database it is pointed at:
 *
 *   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… MONTHLY_EXPORT_KEY=… \
 *     node scripts/eval/monthly-export.js 2026-11 [--zone America/Los_Angeles] [--figures ~/private/figures.json] [--out ~/private/2026-11.json]
 *
 *  - It only reads, and only that database: any other request is refused here. A failed read ends it, and no file is written.
 *  - The file and the figures stay out of Git, which is public: an --out inside a repository is refused. Send standard output to no such place either.
 *  - MONTHLY_EXPORT_KEY (32 characters or more) makes the ids. The same key gives the same ids every month, so keep it, and keep it from whoever
 *    gets the file. Keep to one --zone as well (UTC unless it is given), or a payment could be in two months or in none.
 *  - What the rows don't say is left out or null and named on standard error, never filled with zero. `reconciled` and `aiReconciled` are always
 *    false: only a person sets them.
 *  - --figures is what people keep by hand, in microdollars as the report says: { payoutRates: { account, event, volume_bps }, recoveries, fixed,
 *    additionalLabor, costs: [{ kind, amount }] }. The report can't start without payoutRates and recoveries.
 *  - A payment is in the month it was taken, as it stands now: after a later refund, write that month again (the month of the refund names it).
 *    Its fee and what is left of it are the business statement's (services/businessStatement), but for the part of the fee that a refund after the
 *    payout gives back. Pickups are services/pickupFacts'. Something finished in another month is here
 *    only when money for it was taken in this one, and isn't a completion here.
 */
const { createHmac } = require('node:crypto');
const { existsSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { basename, dirname, join, resolve } = require('node:path');
const { parseArgs } = require('node:util');

const MICRO = 10000; // of a cent
const COSTS = ['processing', 'support', 'acquisition', 'incentives', 'communications', 'onboarding', 'ai', 'losses', 'operations', 'other'];
const FIGURES = ['payoutRates', 'recoveries', 'fixed', 'additionalLabor', 'costs'];
const TIPS = ['tip', 'plan_tip', 'invoice_tip', 'booking_tip'];
// The bank has decided, as in services/pickupFacts.
const DECIDED = ['won', 'lost', 'warning_closed', 'charge_refunded', 'prevented'];

/** What this script says itself. The words of any other error stay unsaid: they can quote a row or the figures. */
class Refused extends Error {}
const check = (ok, message) => { if (!ok) throw new Refused(message); };
const attempt = (read, message) => { try { return read(); } catch { throw new Refused(message); } };
const unique = (list) => [...new Set(list.filter(Boolean))];
const by = (rows, key = 'id') => new Map(rows.map((row) => [row[key], row]));
const sum = (rows, of) => rows.reduce((total, row) => total + of(row), 0);
const dollars = (cents) => `$${(cents / 100).toFixed(2)}`;
const push = (map, key, value) => map.set(key, [...(map.get(key) || []), value]);

/** Nothing but reads, and only of the database that was named. Set before a service is loaded, so that all of them go through it. */
function readOnly(url) {
  const { origin } = new URL(url);
  const send = globalThis.fetch;
  globalThis.fetch = (input, init = {}) => {
    const method = String(init.method || input.method || 'GET').toUpperCase();
    check(['GET', 'HEAD'].includes(method) && new URL(input.url || input).origin === origin, 'The export only reads the database it was pointed at');
    return send(input, init);
  };
}

/** What became of a need, by its own row: [outcome, when it was finished]. A bill, a quote or a package says what was paid, never that the work was done. */
const OUTCOMES = {
  task: (g, now) => (g.status === 'completed' ? (g.owner_confirmed_at ? ['completed', g.owner_confirmed_at] : ['unconfirmed'])
    : g.status === 'cancelled' ? ['canceled'] : g.status === 'open' && g.deadline && Date.parse(g.deadline) < now ? ['expired'] : ['open']),
  booking: (b) => (b.status === 'completed' ? ['completed', b.end_at] : [{ cancelled: 'canceled', declined: 'refused', no_show: 'no_show' }[b.status] || 'open']),
  visit: (v) => (v.done_at ? ['completed', v.done_at] : [{ cancelled: 'canceled', declined: 'refused', booked: 'open', on_the_way: 'open' }[v.status] || 'expired']),
  plan_spot: (r) => (r.checked_in_at ? ['completed', r.checked_in_at]
    : [{ expired: 'expired', declined: 'refused', withdrawn: 'canceled', left: 'canceled', removed: 'canceled' }[r.status] || 'paid']),
  order: (o) => (o.status === 'completed' ? ['completed', o.completed_at]
    : [{ cancelled: 'canceled', declined: 'refused', expired: 'expired', no_show: 'no_show' }[o.status] || 'open']),
};

async function statementOf({ month, zone, figures, keyOf }) {
  const { DateTime } = require('luxon');
  const db = require('../../config/supabaseAdmin');
  const { readAllRows, feesNow } = require('../../services/businessMoney/shared');
  const business = require('../../services/businessStatement');
  const pickups = require('../../services/pickupFacts');
  const tender = require('../../services/businessCommerce/orderTender');
  const places = require('../../services/businessPlans/comparison');
  const { PICKUP_MODES } = require('../../services/businessCommerce/carSide');
  const { hasVisitTerms } = require('../../services/businessMoney/refunds');
  const { soldBy } = require('../../services/walletOrigins');

  const range = business.monthRange(month, zone);
  check(range, "That month or time zone doesn't exist");
  const [start, end] = [Date.parse(range.from), Date.parse(range.to)];
  check(end <= Date.now(), "That month hasn't ended yet");
  const days = { from: `${month}-01`, to: DateTime.fromISO(`${month}-01`).plus({ months: 1 }).toISODate() };
  const during = (at) => Boolean(at) && new Date(at).getTime() >= start && new Date(at).getTime() < end;
  const inMonth = (column, { from, to } = range, also = '') => `and(${also}${column}.gte."${from}",${column}.lt."${to}")`;
  const missing = [];
  const name = (rows, text) => { if (rows.length) missing.push(`${rows.length} ${text}`); };

  // In steps, by id, until the count the database gave is reached. One that fails ends the export.
  const from = (table, columns) => db.from(table).select(columns, { count: 'exact' });
  const pages = (query) => readAllRows((a, b) => query().order('id').range(a, b));
  const rowsWhere = (table, columns, column, ids) => pickups.allFor(ids, (part) => from(table, columns).in(column, part));
  const taking = (query) => query.gte('created_at', range.from).lt('created_at', range.to);

  // ── The money taken in the month ─────────────────────────────
  const PAYMENT = `${business.PAYMENT_COLUMNS}, currency`;
  const taken = await pages(() => from('Payment', PAYMENT).in('payment_status', business.CAPTURED).gte('captured_at', range.from).lt('captured_at', range.to));
  check(taken.every((p) => String(p.currency || 'usd').toLowerCase() === 'usd'), "A payment of that month isn't in dollars");
  const sold = (p) => soldBy({ ...p, meta_type: p.metadata?.type, gig_fee: p.metadata?.gig_fee });
  const basisOf = (p) => (p.fee_basis === 'own' ? 'own' : 'pantopus');
  const settled = (p) => !['refund_pending', 'disputed'].includes(p.payment_status) && (!p.dispute_id || DECIDED.includes(p.dispute_status));
  // A stored fee is of what was left when it was last worked out. Of a later part refund it gives back its part, a part cent included,
  // as the wallet takes back the rest (settle_payment_refund_wallet). After a dispute that was won late it is the first fee again (feesNow).
  const keptOf = (p, cents) => {
    const then = p.amount_total - Number(feesNow(p).metadata?.repriced_refunded_amount || 0);
    return then > 0 ? Math.floor((cents * (p.amount_total - (p.refunded_amount || 0))) / then) : cents;
  };
  /** What was paid for the thing itself, what is left of that, and the fee that is left, in cents. */
  const moneyOf = (raw) => {
    const p = business.asCaptured(raw);
    const line = business.lineOf(p);
    const extra = (p.tip_cents || 0) + Number(p.metadata?.tax_cents || 0);
    // Only a task's late fee is already worked out above.
    const fee = p === raw && !line.full ? keptOf(p, line.fee) : line.fee;
    return { paid: Math.max(0, p.amount_total - extra), left: line.full ? 0 : Math.max(0, p.amount_total - line.refunded - line.tip - line.tax), fee, sent: line.fulfillment || 0 };
  };

  // ── What it was for, and what else ended in the month ────────
  const TABLES = {
    tasks: ['Gig', 'id, user_id, accepted_by, accepted_at, status, deadline, created_at, owner_confirmed_at, preferred_helper_id, direct_invite_status, ai_draft_json'],
    bookings: ['Booking', 'id, owner_type, owner_id, host_user_id, invitee_user_id, claimed_by_user_id, status, end_at, created_at, balance_invoice_id, cohost_of_booking_id'],
    visits: ['CrewDayBooking', 'id, crew_day_id, household_user_id, status, service_date, done_at, created_at'],
    spots: ['PlanRequest', 'id, post_id, user_id, claimed_by_user_id, status, checked_in_at, created_at'],
    orders: ['BusinessOrder', 'id, business_user_id, location_id, customer_user_id, fulfillment_mode, status, placed_at, accepted_at, completed_at, closed_at, counter_paid_at, payment_id, '
      + 'subtotal_cents, discount_cents, fulfillment_fee_cents, item_charges_cents, tax_cents, tip_cents, total_cents, gift_card_id, gift_card_applied_cents'],
    invoices: ['BusinessInvoice', 'id, business_user_id, recipient_user_id, claimed_by_user_id, gig_id, payment_id, plan_request_id, quote_id, crew_day_booking_id, created_at'],
    quotes: ['BusinessQuote', 'id, booking_id'],
    payments: ['Payment', PAYMENT],
  };
  const kept = Object.fromEntries(Object.keys(TABLES).map((key) => [key, new Map()]));
  const keep = (key, rows) => rows.forEach((row) => kept[key].set(row.id, row));
  const load = async (key, column, ids) => keep(key, await rowsWhere(...TABLES[key], column, unique(ids)));
  const ended = async (key, filter, also = (query) => query) => keep(key, await pages(() => also(from(...TABLES[key])).or(filter)));
  const { tasks, bookings, visits, spots, orders, invoices, quotes, payments } = kept;
  const all = (key, of) => [...kept[key].values()].map(of);
  const billOf = (p) => p.metadata?.invoice_id || p.sold_id;

  keep('payments', taken);
  await ended('tasks', [inMonth('owner_confirmed_at'), inMonth('cancelled_at'), inMonth('deadline', range, 'status.eq.open,')].join(), (query) => query.neq('status', 'draft'));
  await ended('bookings', inMonth('end_at'), (query) => query.is('cohost_of_booking_id', null));
  await ended('visits', [inMonth('done_at'), inMonth('cancelled_at'), inMonth('service_date', days, 'done_at.is.null,cancelled_at.is.null,')].join(), (query) => query.neq('status', 'unverified'));
  await ended('spots', [inMonth('checked_in_at'), inMonth('hold_expires_at', range, 'status.eq.expired,')].join(), (query) => query.not('unit_price_cents', 'is', null));
  await ended('orders', ['accepted_at', 'completed_at', 'closed_at', 'counter_paid_at'].map((column) => inMonth(column)).join());
  const endedIds = new Set(['tasks', 'bookings', 'visits', 'spots', 'orders'].flatMap((key) => [...kept[key].keys()]));

  const others = taken.filter((p) => !p.gig_id && sold(p) !== 'catalog_order');
  await load('orders', 'id', taken.filter((p) => sold(p) === 'catalog_order').map((p) => p.sold_id));
  await load('invoices', 'id', others.map(billOf));
  await load('tasks', 'id', [...taken.map((p) => p.gig_id), ...all('invoices', (i) => i.gig_id)]);
  await load('visits', 'id', all('invoices', (i) => i.crew_day_booking_id));
  await load('spots', 'id', [...others.flatMap((p) => [p.sold_id, p.metadata?.request_id]), ...all('invoices', (i) => i.plan_request_id)]);
  await load('quotes', 'id', all('invoices', (i) => i.quote_id));
  await load('bookings', 'id', [...others.flatMap((p) => [p.booking_id, p.sold_id]), ...all('quotes', (q) => q.booking_id)]);
  await load('bookings', 'balance_invoice_id', [...invoices.keys()]);
  // The other payments of the same things, whenever they were taken: whether all the money of one went back takes all of them.
  await load('quotes', 'booking_id', [...bookings.keys()]);
  await load('invoices', 'id', all('bookings', (b) => b.balance_invoice_id));
  for (const [column, ids] of [['gig_id', tasks], ['crew_day_booking_id', visits], ['plan_request_id', spots], ['quote_id', quotes]]) await load('invoices', column, [...ids.keys()]);
  for (const [column, ids] of [['gig_id', [...tasks.keys()]], ['booking_id', [...bookings.keys()]], ['sold_id', [...bookings.keys(), ...spots.keys(), ...invoices.keys(), ...orders.keys()]],
    ['id', [...all('invoices', (i) => i.payment_id), ...all('orders', (o) => o.payment_id)]]]) {
    await load('payments', column, ids);
  }

  const billed = by(all('bookings', (b) => b).filter((b) => b.balance_invoice_id), 'balance_invoice_id');
  /** The one thing a payment was for: { kind, row }. A deposit, the rest of it and a change are one. */
  const forWhat = (p) => {
    if (p.gig_id) return { kind: 'task', row: tasks.get(p.gig_id) };
    if (sold(p) === 'catalog_order') return { kind: 'order', row: orders.get(p.sold_id) };
    const bill = invoices.get(billOf(p));
    const booking = bookings.get(p.booking_id) || bookings.get(p.sold_id) || billed.get(bill?.id) || bookings.get(quotes.get(bill?.quote_id)?.booking_id);
    if (booking) return { kind: 'booking', row: booking };
    if (visits.has(bill?.crew_day_booking_id)) return { kind: 'visit', row: visits.get(bill.crew_day_booking_id) };
    const spot = spots.get(p.sold_id) || spots.get(p.metadata?.request_id) || spots.get(bill?.plan_request_id);
    if (spot) return { kind: 'plan_spot', row: spot };
    // A task a bill names is the same work only where this business was hired for it by the one who got the bill.
    const task = tasks.get(bill?.gig_id);
    if (task && task.accepted_by === bill.business_user_id && task.user_id === bill.recipient_user_id) return { kind: 'task', row: task };
    return bill ? { kind: bill.quote_id ? 'quote' : 'invoice', row: bill, id: bill.quote_id } : { kind: sold(p), row: null };
  };
  const groups = new Map();
  for (const p of [...payments.values()].filter((one) => business.CAPTURED.includes(one.payment_status) && !TIPS.includes(sold(one)) && sold(one) !== 'gift_card')
    .sort((a, b) => Date.parse(a.captured_at) - Date.parse(b.captured_at) || a.id.localeCompare(b.id))) {
    const what = forWhat(p);
    const id = what.id || what.row?.id || p.id;
    // Priced as another sale: the code that set its fee took it for one, and one need has one basis.
    const other = groups.has(id) && basisOf(groups.get(id).pays[0]) !== basisOf(p);
    const key = other ? `${id}:${basisOf(p)}` : id;
    if (!groups.has(key)) groups.set(key, { ...what, ...(other ? { kind: 'extra' } : {}), pays: [] });
    groups.get(key).pays.push(p);
  }
  for (const [key, kind] of [['tasks', 'task'], ['bookings', 'booking'], ['visits', 'visit'], ['spots', 'plan_spot'], ['orders', 'order']]) {
    for (const [id, row] of kept[key]) if (!groups.has(id)) groups.set(id, { kind, row, pays: [] });
  }

  // ── Who it was between ───────────────────────────────────────
  const crewDays = by(await rowsWhere('CrewDay', 'id, business_user_id', 'id', all('visits', (v) => v.crew_day_id)));
  const plans = new Map((await require('../../services/businessMoney/shared').readByIds(all('spots', (r) => r.post_id),
    (ids) => db.from('Plan').select('post_id, business_user_id, host_user_id').in('post_id', ids))).map((plan) => [plan.post_id, plan]));
  const partiesOf = ({ kind, row, pays: [pay] }) => {
    const person = row?.user_id || row?.household_user_id || row?.customer_user_id || row?.invitee_user_id || row?.recipient_user_id || row?.claimed_by_user_id || pay?.payer_id || null;
    const plan = plans.get(row?.post_id);
    const provider = kind === 'task' ? row?.accepted_by || pay?.payee_id : row?.business_user_id || (row?.owner_type === 'business' ? row.owner_id : row?.host_user_id)
      || crewDays.get(row?.crew_day_id)?.business_user_id || plan?.business_user_id || plan?.host_user_id || pay?.metadata?.business_user_id || pay?.payee_id;
    return { person, provider: provider || null, at: Date.parse(row?.placed_at || row?.created_at || pay?.captured_at) };
  };
  const parties = new Map([...groups].map(([id, group]) => [id, partiesOf(group)]));
  const [homes, owners, coupons] = await Promise.all([
    pickups.homesOf([...parties.values()].map((one) => one.person)), pickups.ownersOf([...parties.values()].map((one) => one.provider)),
    rowsWhere('OfferRedemption', 'id, payment_id, campaign_id', 'payment_id', [...payments.keys()]),
  ]);
  const byMail = new Set(coupons.filter((one) => one.campaign_id).map((one) => one.payment_id));
  const assisted = ({ row, pays }) => Boolean(row?.ai_draft_json) || pays.some((p) => p.metadata?.agent_attempt_id || p.metadata?.was_automatic);

  // ── The rows of the statement ────────────────────────────────
  const needs = new Map();
  const charges = [];
  const sales = []; // { business, location, cents } of each charge, for the locations
  const charge = (id, need, basis, left, fee, where) => {
    charges.push({ id: keyOf('charge', id), need: keyOf('need', need), basis, netPaid: left * MICRO, earnedFee: fee * MICRO, settled: true });
    sales.push({ ...where, cents: left });
  };
  const unsettled = taken.filter((p) => !settled(p) && !TIPS.includes(sold(p)) && sold(p) !== 'gift_card');
  let sending = 0;
  const businessOf = (p) => p.metadata?.business_user_id || p.payee_id;
  const origin = new Map();
  const locations = by(await pages(() => from('BusinessLocation', 'id, business_user_id, is_active').lt('created_at', range.to)));
  const placesOf = new Map();
  for (const place of locations.values()) push(placesOf, place.business_user_id, place.id);
  const perBusiness = new Map();
  for (const p of taken) if (placesOf.has(businessOf(p))) push(perBusiness, businessOf(p), p);
  for (const [id, own] of perBusiness) for (const [payment, where] of await places.origins(id, own, null)) origin.set(payment, where.location_id);

  const backOnGift = await tender.refundedOf([...orders.values()]);
  for (const [id, group] of groups) {
    const { kind, row, pays } = group;
    if (kind === 'order' && PICKUP_MODES.includes(row?.fulfillment_mode)) continue;
    const money = new Map(pays.map((p) => [p.id, moneyOf(p)]));
    const parts = [...money.values()];
    const open = pays.filter((p) => !settled(p));
    let listed = endedIds.has(id);
    if (kind === 'order' && row) {
      const pay = pays.find((p) => settled(p)) || null;
      const { card, gift } = tender.goodsOf(row, pay, backOnGift.get(id) || 0);
      if (pay) Object.assign(money.get(pay.id), { paid: card.paid, left: card.left });
      if (row.gift_card_id && row.accepted_at && gift.paid) {
        const left = ['declined', 'cancelled', 'expired'].includes(row.status) ? 0 : gift.left;
        parts.push({ paid: gift.paid, left });
        // Pantopus's fee on it was taken when the gift card was sold.
        if (during(row.accepted_at) && !open.length) charge(`${id}:gift`, id, pay ? basisOf(pay) : 'own', left, 0, { business: row.business_user_id, location: row.location_id });
      }
      listed = [row.accepted_at, row.completed_at, row.closed_at].some(during);
    }
    for (const p of pays.filter((one) => during(one.captured_at))) {
      listed = true;
      if (settled(p) && (money.get(p.id).paid || money.get(p.id).fee)) {
        if (kind === 'order') sending += money.get(p.id).sent;
        charge(p.id, id, basisOf(pays[0]), money.get(p.id).left, money.get(p.id).fee, { business: businessOf(p), location: kind === 'order' ? row?.location_id : origin.get(p.id) });
      }
    }
    if (!listed) continue;
    const { person, provider, at } = parties.get(id);
    const home = homes.get(person);
    const [said, when] = (row && OUTCOMES[kind]?.(row, end)) || ['paid'];
    const outcome = open.length ? 'unsettled' : said !== 'completed' || during(when) ? said : Date.parse(when) < start ? 'completed_earlier' : 'open';
    // Somebody asked for by name was known before.
    const source = kind === 'task' && row?.accepted_by ? (row.preferred_helper_id || row.direct_invite_status ? 'direct' : 'accepted_request') : null;
    needs.set(keyOf('need', id), {
      id: keyOf('need', id), kind, outcome, household: home && home.since <= at ? keyOf('home', home.home) : null,
      provider: provider ? keyOf('owner', owners.get(provider) || provider) : null,
      source, paidMail: pays.some((p) => byMail.has(p.id)), incremental: null, firstForProvider: null, introductionConfirmed: null, path: assisted(group) ? 'assisted' : 'manual',
      ...(outcome === 'completed' && sum(parts, (one) => one.paid) > 0 && parts.every((one) => one.left === 0) ? { fullyReversed: true } : {}),
    });
  }

  // ── Pickups, in the words of their own report ────────────────
  const facts = await pickups.needsUntil(end - 1, { mapper: keyOf });
  const orderOf = new Map([...orders.values()].map((order) => [keyOf('need', order.id), order]));
  const counter = new Map();
  for (const order of orders.values()) counter.set(keyOf('charge', `${order.id}:counter`), order);
  // An order marked paid at the counter and paid there by the shop's QR code is one payment: the card's (the statement's own rule).
  const atCounter = unique(facts.charges.filter((one) => during(one.at)).map((one) => counter.get(one.id)?.business_user_id));
  const recorded = new Set();
  for (const id of atCounter) for (const order of await business.recordedSales(id, range)) recorded.add(order.id);
  const twice = [];
  for (const { at, ...row } of facts.charges) {
    if (!during(at)) continue;
    const order = orderOf.get(row.need);
    if (counter.has(row.id) && !recorded.has(order.id)) twice.push(order);
    else {
      const card = payments.get(order.payment_id);
      if (card && row.id === keyOf('charge', card.id)) row.earnedFee = moneyOf(card).fee * MICRO;
      charges.push(row);
      sales.push({ business: order.business_user_id, location: order.location_id, cents: row.netPaid / MICRO });
    }
  }
  const charged = new Set(charges.map((row) => row.need));
  for (const fact of facts.needs) {
    const order = orderOf.get(fact.id);
    const when = order && (order.completed_at || order.closed_at);
    if (!charged.has(fact.id) && !during(when)) continue;
    const pays = groups.get(order.id)?.pays || [];
    const completed = fact.outcome === 'completed';
    needs.set(fact.id, {
      id: fact.id, kind: 'pickup', outcome: completed && !during(when) ? 'completed_earlier' : fact.outcome === 'declined' ? 'refused' : fact.outcome, confirmed: fact.confirmed,
      household: fact.household, provider: fact.provider, source: fact.source, paidMail: fact.source === 'paid', incremental: null, firstForProvider: null, introductionConfirmed: null,
      path: assisted({ pays }) ? 'assisted' : 'manual', ...(completed && during(when) && fact.refunded > 0 && fact.netPaid === 0 ? { fullyReversed: true } : {}),
    });
  }

  // ── Plans by location ────────────────────────────────────────
  const started = await pages(() => from('CrewDaySeasonCycle', 'id, location_id, source, tier, starts_at, price_cents, refunded_cents').gte('starts_at', range.from).lt('starts_at', range.to));
  // One that went back in full was no paid month, and may have been bought again.
  const cycles = started.filter((cycle) => cycle.refunded_cents < cycle.price_cents);
  const planOf = new Map();
  for (const cycle of cycles.sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))) push(planOf, cycle.location_id, cycle);
  for (const sale of sales) if (!locations.has(sale.location)) sale.location = placesOf.get(sale.business)?.length === 1 ? placesOf.get(sale.business)[0] : null;
  const soldAt = new Map();
  for (const sale of sales.filter((one) => one.location)) soldAt.set(sale.location, (soldAt.get(sale.location) || 0) + sale.cents);
  const bills = unique([...[...locations.values()].filter((place) => place.is_active).map((place) => place.id), ...soldAt.keys(), ...planOf.keys()]).map((id) => {
    const own = planOf.get(id) || [];
    const collected = sum(own, (cycle) => cycle.price_cents - cycle.refunded_cents) * MICRO;
    return { location: keyOf('location', id), tier: own.at(-1)?.tier || 'core', state: collected ? 'settled' : 'none', channel: own.at(-1)?.source || null, collected, sales: (soldAt.get(id) || 0) * MICRO };
  });
  const planPayments = [...planOf.values()].flatMap((own) => own.map((cycle, i) => ({
    id: keyOf('plan', cycle.id), month, location: keyOf('location', cycle.location_id), channel: cycle.source, contract: keyOf('contract', `${cycle.source}:${cycle.location_id}`),
    tier: cycle.tier, kind: i > 0 && own[i - 1].tier === 'growth' && cycle.tier === 'pro' ? 'upgrade' : 'monthly', state: 'settled', charged: cycle.price_cents * MICRO, refunded: cycle.refunded_cents * MICRO,
  })));

  const again = [...planOf.values()].filter((own) => own.length > 2 || (own.length === 2 && !(own[0].tier === 'growth' && own[1].tier === 'pro' && own[0].source === own[1].source)));

  // ── Payouts, the assistant, mail and promotions ──────────────
  const arrived = await pages(() => from('Payout', 'id, stripe_account_id, amount').eq('payout_status', 'paid').gte('arrival_date', days.from).lt('arrival_date', days.to));
  const [requestCount, calls] = await Promise.all([
    taking(db.from('AIRequestLog').select('id', { count: 'exact', head: true })), pages(() => taking(from('AIRequestLog', 'id, status, latency_ms, input_tokens, output_tokens, agent_request_id')))]);
  check(!requestCount.error && Number.isSafeInteger(requestCount.count), "The assistant's calls couldn't be counted");
  const requests = by(await rowsWhere('AgentRequest', 'id, attempt_id', 'id', calls.map((call) => call.agent_request_id)));
  const attempts = by(await rowsWhere('AgentAttempt', 'id, payment_id', 'id', [...requests.values()].map((one) => one.attempt_id)));
  const needOfPayment = new Map([...groups].flatMap(([id, group]) => group.pays.map((p) => [p.id, keyOf('need', id)])));
  const needOfCall = (call) => {
    const need = needs.get(needOfPayment.get(attempts.get(requests.get(call.agent_request_id)?.attempt_id)?.payment_id));
    if (need) need.path = 'assisted';
    return need?.id || null;
  };
  const mail = await pickups.mailBetween(range.from, range.to);
  const moved = await pages(() => taking(from('CrewDayFundEntry', 'id, kind, cents, fund:fund_id!inner(kind)').in('kind', ['covered', 'used', 'came_back'])));
  // A sponsor's places are the sponsor's money, but for what Pantopus covered. A plan's come out of its price, which is in the plans in full:
  // there each one used costs Pantopus what didn't come back, and covering a fund only lets the next one be used.
  const movedOf = (fund, kind) => sum(moved.filter((row) => row.fund.kind === fund && row.kind === kind), (row) => row.cents);
  const season = movedOf('season', 'used') - movedOf('season', 'came_back');
  const byStaff = await pages(() => taking(from('WalletTransaction', 'id, direction, amount').eq('type', 'adjustment').eq('status', 'completed').not('metadata->>admin_user_id', 'is', null)));
  const staff = sum(byStaff, (row) => (row.direction === 'debit' ? -1 : 1) * Number(row.amount));
  const own = [['incentives', 'rewards', mail.rewards], ['incentives', 'covered', movedOf('sponsor', 'covered') * MICRO], ['incentives', 'season', season * MICRO], ['other', 'by-staff', staff * MICRO]]
    .filter(([, , amount]) => amount >= 0);
  const given = figures.costs || [];
  // Rewards and Crew Day credits are all the app itself gives away, so nothing of that kind is unknown. Of every other kind the rows don't know the whole.
  const unknown = COSTS.filter((kind) => kind !== 'incentives' && !given.some((row) => row.kind === kind));
  const costs = [...own.map(([kind, what, amount]) => ({ id: keyOf('cost', `${month}:${what}`), kind, amount })),
    ...given.map(({ kind, amount }, i) => ({ id: keyOf('cost', `${month}:figure:${i}`), kind, amount })),
    ...unknown.map((kind) => ({ id: keyOf('cost', `${month}:unknown:${kind}`), kind, amount: null }))];

  // ── What isn't in it ─────────────────────────────────────────
  const feeOf = (list) => dollars(sum(list, (p) => moneyOf(p).fee));
  const listed = [...needs.values()];
  const count = async (table, also = (query) => query) => {
    const { count: n, error } = await also(taking(db.from(table).select('id', { count: 'exact', head: true })));
    check(!error, `${table} couldn't be counted`);
    return { length: n };
  };
  const loads = taken.filter((p) => sold(p) === 'gift_card');
  // Money that went back in this month on a sale or a plan of an earlier one.
  const [refunds, onGift, onPlan] = await Promise.all([
    pages(() => from('Refund', 'id, payment_id').eq('refund_status', 'succeeded').gte('refund_succeeded_at', range.from).lt('refund_succeeded_at', range.to)),
    pages(() => taking(from('BusinessGiftCardLedger', 'id, order_id').eq('entry_kind', 'refund_credit'))),
    pages(() => from('CrewDaySeasonCycle', 'id, starts_at').gte('refunded_at', range.from).lt('refunded_at', range.to)),
  ]);
  const refunded = (await rowsWhere('Payment', PAYMENT, 'id', unique(refunds.map((row) => row.payment_id)))).filter((p) => !TIPS.includes(sold(p)) && sold(p) !== 'gift_card');
  const regifted = await rowsWhere('BusinessOrder', 'id, accepted_at', 'id', unique(onGift.map((row) => row.order_id)));
  const earlier = new Set([...refunded.map((p) => p.captured_at), ...regifted.map((order) => order.accepted_at), ...onPlan.map((cycle) => cycle.starts_at)]
    .filter((at) => at && Date.parse(at) < start).map((at) => DateTime.fromISO(at, { zone: range.time_zone }).toFormat('yyyy-MM')));
  if (!figures.payoutRates) missing.push('payoutRates: what a payout costs. The report stops without it.');
  if (figures.recoveries == null) missing.push('recoveries: losses that came back. The report stops without it.');
  if (figures.fixed == null) missing.push('fixed: the fixed costs of the month.');
  missing.push(`Costs the rows don't know: ${unknown.join(', ')}.`);
  missing.push('reconciled and aiReconciled: false until a person has matched the ledgers, so the report names no contribution.');
  missing.push("incremental, firstForProvider and introductionConfirmed: the rows don't say whether a need would have been met anyway, or a whole household's first time with a provider. The report counts no introductions.");
  missing.push("sellerCosts, matched and minutes of the locations: nobody records what an item or an hour costs the business.");
  name(listed.filter((need) => need.household === null), 'needs without a household: a guest, or a person without exactly one proven home since before they asked.');
  name(listed.filter((need) => need.kind === 'booking' && need.outcome === 'completed'), "bookings are completed because their time passed or the business said so. The rows don't say which.");
  name(listed.filter((need) => need.outcome === 'paid'), 'needs were paid and nothing records that they were met (bills, payment links, packages, plan spots): not completions.');
  name(listed.filter((need) => need.outcome === 'unconfirmed' || (need.kind === 'pickup' && need.outcome === 'completed' && !need.confirmed)), 'needs ended without a word from the customer or the shop: not completions.');
  if (sending) missing.push(`What cards paid to have orders brought or sent, ${dollars(sending)}: an order counts for its goods, as its fee does.`);
  name(unsettled, `payments with the bank or on their way back are left out, with a fee of ${feeOf(unsettled)}.`);
  name(loads, `gift cards were sold. The report has no place for the fee on them, ${feeOf(loads)}.`);
  name([...groups.values()].filter((group) => group.kind === 'extra' && group.pays.some((p) => during(p.captured_at))), 'payments were priced unlike the first one for the same work, so they stand as needs of their own.');
  name(twice, 'orders were marked paid at the counter and paid there by QR code: counted once, as the QR payment.');
  name(sales.filter((sale) => !sale.location && placesOf.has(sale.business)), 'payments to a business with several locations name none of them, so the sales of the locations are without them.');
  name(calls, `calls to the assistant without a cost (the log has tokens, no price), ${calls.filter((call) => !call.agent_request_id).length} of them without a request that could name a need. All are listed as free: nobody pays for one.`);
  name(listed.filter((need) => need.path === 'manual'), "needs are 'manual' because no step of the assistant is recorded on them.");
  name(arrived.filter((row) => row.amount <= 0), 'bank events took money from an account instead of paying it out: left out.');
  if (arrived.length) missing.push('newSingleMerchant of the payouts: an account may hold money from before or from elsewhere.');
  if (mail.disputed) missing.push(`Mail reads of ${dollars(mail.disputed / MICRO)} whose campaign payment is or was lost with the bank: not in settledMail.`);
  name(byStaff, `wallet corrections by staff ${staff < 0 ? `took ${dollars(-staff)} more than they gave: left out` : `gave ${dollars(staff)} more than they took: in 'other'`}. The rows don't say what each was for.`);
  if (season < 0) missing.push(`Crew Day credits out of plans: ${dollars(-season)} more came back than was used, from an earlier month. Left out.`);
  name(started.filter((cycle) => !cycles.includes(cycle)), 'plan payments went back in full: left out.');
  name(again, 'locations have more than one plan payment that is no upgrade. The report stops on them until a person has settled which one counts.');
  // A Crew Day visit with its own tax terms keeps the whole card fee, whatever goes back.
  const ownCard = sum(taken, (p) => (hasVisitTerms(p.metadata) ? business.lineOf(p).card : keptOf(p, business.lineOf(p).card)));
  if (ownCard) missing.push(`Card fees the businesses paid themselves, ${dollars(ownCard)}: take them off Stripe's fees before those are entered as 'processing'.`);
  missing.push(`${earlier.size ? `Money went back in this month on sales of earlier ones. Write these again: ${[...earlier].sort().join(', ')}. ` : ''}A dispute the bank decided isn't seen here: write its month again too.`);
  name(await count('MailStampPurchase', (query) => query.eq('revoked', false)), 'books of stamps were sold in the app stores: what the stores paid out is not in the database.');
  name(await count('AppealPacketPurchase', (query) => query.eq('revoked', false)), 'appeal packets were sold: the report has no place for them.');

  const sorted = (rows, key = 'id') => rows.sort((a, b) => (a[key] < b[key] ? -1 : 1));
  const statement = {
    month, timeZone: range.time_zone, closed: true, reconciled: false, aiReconciled: false,
    needs: sorted([...needs.values()]), charges: sorted(charges), locations: sorted(bills, 'location'),
    planReview: { month, paymentCount: planPayments.length, collected: sum(bills, (bill) => bill.collected), payments: sorted(planPayments) },
    payouts: sorted(arrived.filter((row) => row.amount > 0).map((row) => ({ id: keyOf('payout', row.id), account: keyOf('account', row.stripe_account_id), volume: row.amount * MICRO, settled: true }))),
    payoutRates: figures.payoutRates ?? null, settledMail: mail.settledMail, recoveries: figures.recoveries ?? null, fixed: figures.fixed ?? null,
    ...(figures.additionalLabor == null ? {} : { additionalLabor: figures.additionalLabor }), costs: sorted(costs),
    aiReview: { requestCount: requestCount.count, calls: sorted(calls.map((call) => ({ id: keyOf('call', call.id), need: needOfCall(call), amount: null, free: true,
      failed: !['ok', 'success'].includes(call.status), latencyMs: call.latency_ms, inputTokens: call.input_tokens, outputTokens: call.output_tokens }))) },
  };
  return { statement, missing };
}

/** Where the file goes, if that is in no repository, this one or another. */
function outside(path) {
  const folder = attempt(() => realpathSync(dirname(resolve(path))), "The folder for --out doesn't exist");
  for (let at = folder; ; at = dirname(at)) {
    check(!existsSync(join(at, '.git')), 'The file would be in a Git repository. Give --out a folder outside it');
    if (at === dirname(at)) return join(folder, basename(path));
  }
}

async function main() {
  const options = { zone: { type: 'string' }, figures: { type: 'string' }, out: { type: 'string' } };
  const { values, positionals: [month, ...rest] } = attempt(() => parseArgs({ allowPositionals: true, options }), 'Give a month, as 2026-11, and only --zone, --figures and --out');
  check(/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '') && !rest.length, 'Say which month, as 2026-11');
  const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: access, MONTHLY_EXPORT_KEY: secret = '' } = process.env;
  // Named for this run, never whatever a settings file here happens to say.
  check(url && access, 'Point it at a database: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
  check(secret.length >= 32, 'Set MONTHLY_EXPORT_KEY to the key the ids are made with, 32 characters or more, the same every month');
  const out = values.out && outside(values.out);
  const figures = values.figures ? attempt(() => JSON.parse(readFileSync(values.figures, 'utf8')), "The figures can't be read as JSON") : {};
  check(figures && typeof figures === 'object', 'The figures are one JSON object');
  check(Object.keys(figures).every((key) => FIGURES.includes(key)), `The figures can only be ${FIGURES.join(', ')}`);
  check((figures.costs || []).every((row) => COSTS.includes(row.kind) && Number.isSafeInteger(row.amount) && row.amount >= 0), 'A cost is a kind the report knows and an amount in whole microdollars');
  const keyOf = (kind, id) => createHmac('sha256', secret).update(`${kind}:${String(id).toLowerCase()}`).digest('base64url').slice(0, 22);

  readOnly(url);
  process.env.DOTENV_CONFIG_QUIET = 'true';
  // The services want the public key to load. Nothing here reads with it.
  process.env.SUPABASE_ANON_KEY = access;
  // Standard output is the statement's alone, and what a service logs about a failed read can quote a row.
  require('../../utils/logger').silent = true;
  const { statement, missing } = await statementOf({ month, zone: values.zone || 'UTC', figures, keyOf });
  const text = `${JSON.stringify(statement, null, 1)}\n`;
  if (out) {
    // A new file each time: one left from before would keep who may read it.
    rmSync(`${out}.part`, { force: true });
    writeFileSync(`${out}.part`, text, { mode: 0o600, flag: 'wx' });
    renameSync(`${out}.part`, out);
  } else await new Promise((done) => { process.stdout.write(text, done); });
  console.error(`${month}, ${statement.timeZone}: ${statement.needs.length} needs, ${statement.charges.length} charges. Not in it:\n${missing.map((line) => ` - ${line}`).join('\n')}`);
}

main().then(() => process.exit(0), (error) => {
  console.error(`No statement was written. ${error instanceof Refused ? error.message : "The database didn't answer as expected, or the file couldn't be written."}`);
  process.exit(1);
});
