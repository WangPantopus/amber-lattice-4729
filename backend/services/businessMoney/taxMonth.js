'use strict';

/**
 * A month of the sales tax that Pantopus collects, of all sellers, for the person who prepares the state's return. For staff. Read only, over the
 * payments, refunds and disputes that are there; the seller's own report of the same sales is grossSales.js, and both count alike.
 *
 *  - Days are Washington's. Each thing stands in the month it happened in: a February refund of a January visit is February's, and January stays.
 *    Into which return a refund or what a bank took belongs isn't decided here: that is the tax owner's.
 *  - It is no return, and nothing is filed by it. What was filed or sent to the state stands nowhere on record yet, so it is never said.
 *  - `held`: the tax of every month that is still with Pantopus, counted twice: by what each payment was agreed at and what went back of it
 *    (chargePosition), and by the payment alone (shared.taxHeld), as the payout keeps it back. A payment where the two differ is named. Both read the
 *    payment: neither shows that its money is really here. While a bank decides, it is at the bank (`open_dispute_tax_cents`).
 *  - A shop order paid whole by gift card has no payment, and so isn't in it.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const shared = require('./shared');
const chargePosition = require('./chargePosition');
const sales = require('./grossSales');

const ZONE = 'America/Los_Angeles';
const COLLECTED = [(q) => q.eq('metadata->>tax_collected_by', 'pantopus')];
const GIFT_CARD = 'Paid with a gift card too: that part of the taxed sale isn\'t in the sums, all of its tax is';

/** What is still with Pantopus by each way of counting, and the payments where they don't meet. Pure. */
function heldOf(payments, positions) {
  const out = { payments: payments.length, by_terms_cents: 0, by_payment_cents: 0, differ: [], open_disputes: 0, open_dispute_tax_cents: 0 };
  for (const payment of payments) {
    const position = positions.get(payment.id);
    const left = position?.remaining || position?.if_won || null;
    const kept = shared.taxHeld(payment);
    if (position?.dispute.state === 'open') {
      out.open_disputes += 1;
      out.open_dispute_tax_cents += kept;
    }
    out.by_payment_cents += kept;
    if (left) out.by_terms_cents += left.tax_withheld_cents;
    if (!left || left.tax_withheld_cents !== kept) out.differ.push({ payment_id: payment.id, by_terms_cents: left ? left.tax_withheld_cents : null, by_payment_cents: kept });
  }
  return out;
}

/** The month, or null for one that isn't YYYY-MM. Throws when any of it can't be read. */
async function taxMonth(month) {
  const range = typeof month === 'string' && month ? require('../businessStatement').monthRange(month, ZONE) : null;
  if (!range) return null;
  const moved = new Set(await sales.movedIn(COLLECTED, range));
  const all = await shared.readAllRows((from, to) => COLLECTED[0](supabaseAdmin.from('Payment').select('*', { count: 'exact' })).not('captured_at', 'is', null).order('id').range(from, to));
  const [positions, terms] = await Promise.all([chargePosition.ofPayments(all.map((one) => one.id)), sales.termsBySale(all.filter((one) => moved.has(one.id)))]);
  const payments = all.filter((one) => moved.has(one.id));
  const sellerOf = (one) => one.metadata?.business_user_id || one.payee_id;
  const names = new Map((await shared.readByIds([...new Set(payments.map(sellerOf).filter(Boolean))], (some) => supabaseAdmin.from('User').select('id, name, username').in('id', some))).map((one) => [one.id, one.name || one.username]));
  const byId = new Map(payments.map((one) => [one.id, one]));
  const { by_place: places, totals, lines, unclear, fees } = sales.reportOf({ payments, positions, range, placeOf: (one) => terms.get(one.sold_id) || null, seesPlace: () => true,
    whatOf: (one) => (one.sold_type === 'catalog_order' ? 'Shop order' : one.metadata?.way_in === 'crew_day' ? 'Crew Day visit' : 'Other sale') });
  // The card paid all of such an order's tax, and only a part of what was taxed.
  const withGift = payments.filter((one) => one.sold_type === 'catalog_order' && Date.parse(one.captured_at) >= Date.parse(range.from)).map((one) => ({ payment_id: one.id, what: 'Shop order', sold_at: one.captured_at, why: 'gift_card',
    cents: (one.metadata.taxed_goods_cents || 0) + (one.metadata.taxed_fulfillment_cents || 0) - (one.amount_total - (one.tip_cents || 0) - (one.metadata.tax_cents || 0)) })).filter((one) => one.cents > 0);
  return { v: 1, month: range.month, time_zone: ZONE, totals, by_place: places, commission_cents: fees.commission_cents, held: heldOf(all, positions),
    lines: lines.map((one) => ({ ...one, seller_id: sellerOf(byId.get(one.payment_id)), seller: names.get(sellerOf(byId.get(one.payment_id))) || null })), unclear: [...unclear, ...withGift] };
}

/** The same as a spreadsheet: the places, the check, then each sale and refund. */
function taxMonthCsv(report) {
  const { csvCell } = require('../businessStatement');
  const { DateTime } = require('luxon');
  const money = (cents) => (cents === null ? '' : (cents / 100).toFixed(2));
  const day = (at) => (at ? DateTime.fromISO(String(at).replace(' ', 'T'), { zone: report.time_zone }).toISODate() : '');
  const rate = (one) => (one.tax_rate_bp === null ? '' : (one.tax_rate_bp / 100).toFixed(2));
  const sums = (one) => [one.sales, ...[one.gross_cents, one.work_cents + one.other_cents, one.tip_cents, one.tax_held_cents].map(money), one.adjustments, money(one.returned_cents), one.bank_takes, money(one.bank_taken_cents),
    ...[one.work_back_cents + one.other_back_cents, one.tax_held_back_cents, one.work_left_cents + one.other_left_cents, one.tax_held_left_cents].map(money)];
  const rows = [[`Sales tax Pantopus collected, ${report.month}`, `Days in ${report.time_zone}`], ['A working paper. It is no return, and nothing was filed or paid by it.'],
    ['Refunds and what banks took stand in the month they happened. The tax owner decides which return they belong to.'],
    ['A shop order paid whole by gift card isn\'t in it: it has no card payment.'], [],
    ['Location code', 'Place', 'Rate %', 'Sales', 'Gross with tax', 'Sales before tax', 'Tips', 'Sales tax', 'Refunds', 'Refunded with tax', 'Taken by a bank (times)', 'Taken by a bank', 'Gone back of sales', 'Gone back of sales tax', 'Sales left', 'Sales tax left'],
    ...report.by_place.map((one) => [one.place_code ?? '', one.place ?? (one.place_code ? '' : 'No place on record'), rate(one), ...sums(one)]), ['All', '', '', ...sums(report.totals)], [],
    ['Pantopus fee of these sales, after refunds', money(report.commission_cents)], [],
    ['Sales tax still with Pantopus, of every month, as of today. What was sent to the state isn\'t on record.'], ['By what was agreed', money(report.held.by_terms_cents)], ['By the payments', money(report.held.by_payment_cents)],
    ['Payments where the two differ', report.held.differ.length], ...report.held.differ.map((one) => [one.payment_id, money(one.by_terms_cents), money(one.by_payment_cents)]), ['With an open bank dispute', report.held.open_disputes], ['Sales tax of those, in the sums above: with the bank until it decides', money(report.held.open_dispute_tax_cents)], [],
    ['Date', 'What', 'Sold on', 'Payment', 'Seller', 'Location code', 'Place', 'Rate %', 'Gross with tax', 'Sales before tax', 'Tips', 'Sales tax'],
    ...report.lines.map((one) => [day(one.at), one.kind === 'sale' ? one.what : one.kind === 'dispute' ? 'Taken by a bank' : 'Refund', day(one.sold_at || one.at), one.payment_id, one.seller ?? '', one.place_code ?? '', one.place ?? '', rate(one), ...[one.gross_cents, one.work_cents + one.other_cents, one.tip_cents, one.tax_cents].map(money)]),
    ...(report.unclear.length ? [[], ['A person has to look at these.'], ['Sold on', 'What', 'Payment', 'Amount', 'Why'], ...report.unclear.map((one) => [day(one.sold_at), one.what, one.payment_id, money(one.cents), one.why === 'gift_card' ? GIFT_CARD : sales.WHY[one.why]])] : [])];
  return `${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

module.exports = { taxMonth, taxMonthCsv, heldOf };
