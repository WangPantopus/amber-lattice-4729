'use strict';

/**
 * A crew's statement over one paid month of its plan, and the same as a file for accounting (docs/product/crew-day/credits-and-ways-to-pay.md).
 *
 *  - Every movement of a visit stands on the date it happened: paid in one month and given back in the next, it is in both. So a month that is
 *    over stays as it was, and months without a gap are together what the days' own statements say (./statement.js). Only money of the plan
 *    itself that went back stands in the month it was paid for.
 *  - Each line of the file is one amount. They add up to `net` to the cent, or nothing is answered.
 *  - What Pantopus gave homes as credits is no money of the crew's: it is counted beside the sum and in none of it.
 *  - Homes are A, B and C, as in the day's statement: no name and no address.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const clock = require('./clock');
const reconcile = require('./reconcile');
const rules = require('./rules');
const store = require('./store');
const fees = require('../businessMoney/feeCorrection');

const m = rules.formatReceipt;
const signed = (cents) => (cents < 0 ? `-${m(-cents)}` : m(cents));
const letter = (n) => (n < 26 ? String.fromCharCode(65 + n) : `${letter(Math.floor(n / 26) - 1)}${String.fromCharCode(65 + (n % 26))}`);
const ZONE = 'America/Los_Angeles';
const KINDS = {
  paid: ['Homes paid', 'Paid by a home'], refunded: ['Went back to homes', 'Went back to a home'], fee: ['Pantopus fees', 'Pantopus fee'], fee_corrected: ['Fees corrected', 'Fee corrected'], card_fee: ['Card fees you pay', 'Card fee'], tax: ['Sales tax Pantopus pays for you', 'Sales tax Pantopus pays for you'],
  bonus: ['From sponsors', 'Bonus from a sponsor'], plan: ['Your plan', 'Plan'], plan_refund: ['Plan money that went back to you', 'Plan refund'],
};

/**
 * Pure: the movements of one payment, each on its own date: [{ at, kind, cents }]. `receipts`: what went back, as the bank said it, oldest first.
 * `kept`: what is left for the crew now, as the day's statement counts it (./money.js, keptOf). The last movement ends exactly there.
 * A fee that was corrected since stands on the day it was decided, and the visit at the fee it was sold at (businessMoney/feeCorrection.js).
 */
function movesOf({ payment: row, invoice, receipts = [], kept: now }) {
  const corrected = now.corrected ?? fees.correctedCents(row);
  if (fees.correctionOf(row)) {
    const payment = fees.asSold(row);
    const { fee_correction: fixed, ...metadata } = payment.metadata; // `kept.platform` is at the fee it was sold at already.
    const kept = { ...now, net: now.net - corrected };
    return [...movesOf({ payment: { ...payment, metadata }, invoice, receipts, kept }), ...(corrected ? [{ at: fixed.at, kind: 'fee_corrected', cents: corrected }] : [])];
  }
  const [payment, kept] = [row, now];
  const terms = reconcile.termsOf({ payment, invoice });
  const start = reconcile.share(terms, 0);
  if (!start) throw store.unavailable('season_statement', new Error('a payment that cannot be divided'));
  const cardOf = (s) => (s.left - s.tax - s.commission - s.crew);
  const out = [{ at: payment.captured_at, kind: 'paid', cents: start.left }, { at: payment.captured_at, kind: 'fee', cents: -start.commission }, { at: payment.captured_at, kind: 'card_fee', cents: -cardOf(start) }, { at: payment.captured_at, kind: 'tax', cents: -start.tax }];
  const back = payment.refunded_amount || 0;
  const list = receipts.map((r) => ({ at: r.provider_created_at, cents: r.amount_cents }));
  const known = list.reduce((sum, r) => sum + r.cents, 0);
  // What a bank took by a dispute has no receipt: it stands where our own record of it was written (entriesOf, back_at).
  if (back > known) list.push({ at: payment.back_at || payment.updated_at, cents: back - known });
  let [was, gone] = [start, 0];
  for (const [index, one] of list.entries()) {
    gone += one.cents;
    const last = index === list.length - 1;
    const now = reconcile.share(terms, gone) || (last ? { left: terms.total - gone, tax: was.tax, commission: was.commission, crew: null } : { ...was, left: was.left - one.cents, crew: was.crew - one.cents });
    if (last) { now.commission = kept.left === now.left ? kept.platform : now.commission; now.crew = kept.net; now.tax = Math.min(now.tax, Math.max(0, now.left - now.commission - now.crew)); }
    out.push({ at: one.at, kind: 'refunded', cents: -one.cents }, { at: one.at, kind: 'fee', cents: was.commission - now.commission }, { at: one.at, kind: 'card_fee', cents: cardOf(was) - cardOf(now) }, { at: one.at, kind: 'tax', cents: was.tax - now.tax });
    was = now;
  }
  const all = out.filter((one) => one.cents !== 0);
  if (all.reduce((sum, one) => sum + one.cents, 0) !== was.crew) throw store.unavailable('season_statement', new Error('a payment does not add up'));
  return all;
}

/** Pure: the movements of a payment of which its home is still owed `cents`, as if it had never paid those. Once they are back, they stand on the day they went. */
function withoutOwed({ payment, cents, receipts, ...rest }) {
  const at = payment.captured_at;
  const all = movesOf({ ...rest, payment: { ...payment, refunded_amount: (payment.refunded_amount || 0) + cents }, receipts: [{ provider_created_at: at, amount_cents: cents }, ...receipts] });
  const first = all.filter((one) => one.at === at).reduce((map, one) => { const kind = one.kind === 'refunded' ? 'paid' : one.kind; return map.set(kind, (map.get(kind) || 0) + one.cents); }, new Map());
  return [...[...first].map(([kind, sum]) => ({ at, kind, cents: sum })), ...all.filter((one) => one.at !== at)].filter((one) => one.cents !== 0);
}

/** Pure: lines and sum of `entries`, each { kind, cents }. */
function linesOf(entries) {
  const lines = Object.entries(KINDS).map(([key, [label]]) => ({ key, label, amount_cents: entries.filter((one) => one.kind === key).reduce((sum, one) => sum + one.cents, 0) })).filter((line) => line.key === 'paid' || line.amount_cents !== 0);
  const net = lines.reduce((sum, line) => sum + line.amount_cents, 0);
  if (net !== entries.reduce((sum, one) => sum + one.cents, 0)) throw store.unavailable('season_statement', new Error('the lines do not add up'));
  return { lines: [...lines, { key: 'net', label: 'Left after fees and your plan', amount_cents: net }], net };
}

const byIds = async (ids, table, columns, by, where) => {
  const { data, error } = await store.inParts([...new Set(ids.filter(Boolean).map(String))], 100, (some) => supabaseAdmin.from(table).select(columns).in(by, some));
  if (error) throw store.unavailable(where, error);
  return data || [];
};

/** Every movement of a business's Crew Days from `from` to before `to`, the oldest first. */
async function entriesOf(businessId, from, to) {
  const mine = () => supabaseAdmin.from('Payment').select('*').eq('payee_id', businessId).not('metadata->>crew_day_booking_id', 'is', null).not('captured_at', 'is', null).lt('captured_at', to);
  // Taken in this time, or taken before and something went back: what went back when is told by the receipts.
  const [taken, returned] = await Promise.all([clock.everyRow(() => mine().gte('captured_at', from), 'season_payments'), clock.everyRow(() => mine().lt('captured_at', from).gt('refunded_amount', 0), 'season_refunds')]);
  const payments = [...taken, ...returned];
  const back = payments.filter((p) => p.refunded_amount > 0).map((p) => p.id);
  const [invoices, receipts, recoveries, visits] = await Promise.all([
    byIds(payments.map((p) => p.metadata.invoice_id), 'BusinessInvoice', 'id, total_cents, tax_cents', 'id', 'season_invoices'),
    byIds(back, 'PaymentRefundReceipt', 'provider_refund_id, payment_id, amount_cents, status, provider_created_at', 'payment_id', 'season_receipts'),
    byIds(back, 'PaymentRefundRecovery', 'payment_id, target_amount, updated_at', 'payment_id', 'season_recoveries'),
    byIds(payments.map((p) => p.metadata.crew_day_booking_id), 'CrewDayBooking', 'id, crew_day_id', 'id', 'season_visits')]);
  const credits = await supabaseAdmin.from('CrewDayCredit').select('id, crew_day_id, booking_id, home_cents, crew_cents, home_sent_at, crew_sent_at, fund:fund_id!inner(kind, payer_name), day:crew_day_id!inner(business_user_id)')
    .eq('day.business_user_id', businessId).in('state', ['used', 'reversed']).or(`and(home_sent_at.gte.${from},home_sent_at.lt.${to}),and(crew_sent_at.gte.${from},crew_sent_at.lt.${to})`).limit(1000);
  if (credits.error) throw store.unavailable('season_credits', credits.error);
  const dayIds = [...new Set([...visits, ...credits.data].map((one) => String(one.crew_day_id)))];
  const [days, rowsOf] = await Promise.all([store.daysById(dayIds), store.bookingsByDay(dayIds)]);
  const [invoiceOf, recoveryOf, visitOf] = [new Map(invoices.map((i) => [i.id, i])), new Map(recoveries.map((r) => [r.payment_id, r])), new Map(visits.map((b) => [String(b.id), b]))];
  const { keptAfter, positionsOf } = require('./money');
  const wholeOf = new Map([...rowsOf.values()].flat().map((b) => [String(b.id), b]));
  const keptOf = keptAfter(payments, await positionsOf(payments), (p) => wholeOf.get(String(p.metadata.crew_day_booking_id)));
  const working = new Set();
  const waits = { homes: new Set(), cents: 0 };
  const where = (bookingId, dayId) => { const day = days.get(String(dayId)); const index = (rowsOf.get(String(dayId)) || []).findIndex((b) => String(b.id) === String(bookingId)); return { crew_day_id: day?.id || null, day_title: day?.title || null, service_date: day?.service_date || null, home: index < 0 ? null : `Home ${letter(index)}` }; };
  const inside = (at) => Date.parse(at) >= Date.parse(from) && Date.parse(at) < Date.parse(to);
  const out = [];
  for (const payment of payments) {
    const visit = visitOf.get(String(payment.metadata.crew_day_booking_id));
    const got = receipts.filter((r) => r.payment_id === payment.id && r.status === 'succeeded').sort((a, b) => Date.parse(a.provider_created_at) - Date.parse(b.provider_created_at));
    const recovery = recoveryOf.get(payment.id);
    // Nothing on record says when a dispute was lost: the last change of what was taken back is the nearest there is, and it can move.
    const [kept, invoice] = [keptOf.get(payment.id), invoiceOf.get(payment.metadata.invoice_id) || null];
    // Nobody can say yet what its crew gets after what went back: its payment stands as it was made, and the refund in no sum until it is known.
    if (kept.unknown && [payment.captured_at, ...got.map((r) => r.provider_created_at), recovery?.updated_at].some((at) => at && inside(at))) working.add(payment.id);
    // A bank still decides about it: none of it is in a sum until then, and what there is of it is said beside.
    if (kept.disputed && kept.unknown) { if (inside(payment.captured_at)) working.add(payment.id); continue; }
    const moves = kept.unknown ? movesOf({ payment: { ...payment, refunded_amount: 0 }, invoice, kept }) : (kept.goes_back ? withoutOwed : movesOf)({ payment: { ...payment, back_at: recovery?.updated_at }, cents: kept.goes_back, invoice, receipts: got, kept });
    if (kept.disputed) { const cents = moves.filter((one) => inside(one.at)).reduce((sum, one) => sum + one.cents, 0); if (cents > 0) { waits.homes.add(String(payment.metadata.crew_day_booking_id)); waits.cents += cents; } continue; }
    out.push(...moves.map((one) => ({ ...one, ref: payment.id, ...where(visit?.id, visit?.crew_day_id) })));
  }
  for (const c of credits.data.filter((one) => one.crew_sent_at && one.crew_cents)) out.push({ at: c.crew_sent_at, kind: 'bonus', cents: c.crew_cents, ref: c.id, ...where(c.booking_id, c.crew_day_id), payer_name: c.fund.payer_name });
  const given = credits.data.filter((c) => c.home_sent_at && inside(c.home_sent_at));
  return { entries: out.filter((one) => inside(one.at)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)), given: { homes: given.length, cents: given.reduce((sum, c) => sum + c.home_cents, 0) }, working: working.size, waiting: require('./money').waitingFor(waits.homes.size, waits.cents) };
}

/** One cycle's statement. `cycle`: a row of "CrewDaySeasonCycle". */
async function of(cycle, { now = Date.now() } = {}) {
  const [from, to] = [cycle.starts_at, cycle.ends_at];
  const { entries, given, working, waiting } = await entriesOf(cycle.business_user_id, from, to);
  const plan = [{ at: cycle.paid_at, kind: 'plan', cents: -cycle.price_cents, ref: cycle.id }, ...(cycle.refunded_cents ? [{ at: cycle.refunded_at, kind: 'plan_refund', cents: cycle.refunded_cents, ref: cycle.id }] : [])];
  // The plan's own money belongs to its month, whenever it was paid or came back.
  const all = [...plan, ...entries];
  const { lines, net } = linesOf(all);
  const dateOf = (iso) => DateTime.fromISO(iso, { zone: ZONE }).toISODate();
  const last = DateTime.fromISO(to, { zone: ZONE }).minus({ milliseconds: 1 }).toISODate();
  const over = Date.parse(to) <= now;
  return {
    id: cycle.id, label: `${rules.formatDay(dateOf(from), { long: true })} to ${rules.formatDay(last, { long: true })}`, starts_on: dateOf(from), ends_on: last, over, tier: cycle.tier, net_cents: net, net_text: signed(net), lines,
    text: `${over ? 'What happened in this month, on the date it happened. A refund that comes later stands in its own month.' : 'This month isn\'t over: more can come.'}${working ? ` Money went back to ${working === 1 ? '1 home' : `${working} homes`}, and what that leaves you is still being worked out. It isn't counted here yet.` : ''}${waiting ? ` ${waiting.text} It isn't counted here.` : ''}`,
    waiting,
    credits: given.homes ? { ...given, text: `${m(given.cents)} went back to ${given.homes === 1 ? '1 home' : `${given.homes} homes`} as credits. It isn't your money, so it is in no sum here.` } : null,
    entries: all.map((one) => ({ date: dateOf(one.at), date_text: rules.formatDay(dateOf(one.at)), kind: one.kind, label: KINDS[one.kind][1], crew_day_id: one.crew_day_id || null, day_title: one.day_title || null, home: one.home || null, amount_cents: one.cents, ref: one.ref })),
  };
}

const dollars = (cents) => `${cents < 0 ? '-' : ''}${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, '0')}`;
/** One row for each movement and a last one with the sum. */
function csvOf(statement) {
  const { csvCell } = require('../businessStatement');
  const rows = [['Date', 'Type', 'Crew Day', 'Home', 'Amount', 'Reference'], ...statement.entries.map((one) => [one.date, one.label, one.day_title || '', one.home || '', dollars(one.amount_cents), one.ref]), [statement.ends_on, 'Left after fees and your plan', '', '', dollars(statement.net_cents), '']];
  return { name: `crew-day-season-${statement.starts_on}.csv`, text: `${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n` };
}

module.exports = { ZONE, movesOf, linesOf, entriesOf, of, csvOf };
