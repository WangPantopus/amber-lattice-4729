'use strict';

/**
 * A business's gross sales of a month, for its own taxes: every sale through Pantopus before any fee, by place and tax, and beside them what went
 * back in that month. Read only, over the payments, refunds and disputes that are there.
 *
 * It isn't the statement (../businessStatement.js). That one shows each sale as it stands today, so a refund changes the month of its sale. Here
 * each thing stands in the month it happened in: a February refund of a January visit is February's, and January stays as it was filed.
 *
 *  - A place is known only where it was determined for the sale: a visit's accepted terms (BusinessInvoice.crew_visit_terms), or those of a shop
 *    order (BusinessOrder.tax_terms), which keep the code and no name or rate. Any other sale says that it has none on record: never the day's
 *    rate, a city or a guess.
 *  - Beside a single payment a place says in which town a customer lives. Who may not open homes, or orders, gets the sums by place without it.
 *  - What a bank took stands apart from refunds, in the month it took it. The day of a take that it gave back later is no longer on record, so that
 *    month names it in `unclear` instead of adding it up.
 *  - Tax that Pantopus holds and tax the business collects itself are sums of their own. Tax that Pantopus collected reads "collected". That it was sent to the state is said nowhere here: nothing on record shows it.
 *  - A sale is counted in its month whenever what was agreed adds up. What went back of it without a day on record is in no sum: `unclear` names it, with
 *    its amount, in each month it can have happened in. A sale that doesn't add up is named there with what was charged.
 */

const supabaseAdmin = require('../../config/supabaseAdmin');
const shared = require('./shared');
const chargePosition = require('./chargePosition');

const COLLECTORS = { pantopus: 'Pantopus', crew: 'You', shop: 'You' };
const SUMS = ['sales', 'gross_cents', 'work_cents', 'other_cents', 'tip_cents', 'tax_cents', 'tax_held_cents', 'adjustments', 'returned_cents', 'bank_takes', 'bank_taken_cents', 'work_back_cents', 'other_back_cents', 'tip_back_cents', 'tax_back_cents', 'tax_held_back_cents'];
const TREATED = { taxable: 'Taxable', exempt: 'Exempt', none_confirmed: 'None, confirmed' };
const PARTS = ['work', 'other', 'tip', 'tax'];
const zero = () => Object.fromEntries(SUMS.map((key) => [key, 0]));
const add = (to, from) => { for (const key of SUMS) to[key] += from[key] || 0; return to; };
const WHY = { refund_day: 'Refunded, and the day isn\'t on record', sums: 'What was agreed doesn\'t add up', sums_back: 'Went back this month, and what is left doesn\'t add up', bank_gave_back: 'A bank gave this back. The month it took it no longer shows that' };
const inside = (at, range) => Date.parse(at) >= Date.parse(range.from) && Date.parse(at) < Date.parse(range.to);

/** Whose payments a business's own are, as filters read one after the other. */
const ofBusiness = (businessId) => [(q) => q.eq('payee_id', businessId), (q) => q.eq('metadata->>business_user_id', businessId).neq('payee_id', businessId)];

/** The ids of the payments that `whose` picks with money that moved in the month: taken, given back, or taken by a bank. */
async function movedIn(whose, range) {
  const mine = (query) => Promise.all(whose.map((filter) => shared.readAllRows((from, to) => query(filter).range(from, to)))).then((rows) => rows.flat());
  const payments = () => supabaseAdmin.from('Payment').select('id', { count: 'exact' });
  const [taken, refunded, disputed] = await Promise.all([
    mine((whose) => whose(payments()).gte('captured_at', range.from).lt('captured_at', range.to).order('id')),
    // Of any month, and had something back: few. Their own receipts say when.
    mine((whose) => whose(payments()).gt('refunded_amount', 0).lt('captured_at', range.to).order('id')),
    mine((whose) => whose(payments()).not('dispute', 'is', null).lt('captured_at', range.to).order('id')),
  ]);
  return [...new Set([...taken, ...refunded, ...disputed].map((one) => one.id))];
}

/** What an order's own tax terms say, in the words of a visit's: no name and no rate is kept there. */
const orderTerms = (terms) => (terms ? { jurisdiction_code: terms.jurisdiction_code, jurisdiction_name: null, tax_rate_bp: null, treatment: terms.zero_tax_confirmed ? 'none_confirmed' : 'taxable', tax_collected_by: terms.tax_collected_by } : null);

/** Pure: the report from the rows read. `positions`: chargePosition.ofPayments. `placeOf`: the accepted terms of a payment, or null. `seesPlace`: whether the reader may read where that one sale was. */
function reportOf({ payments, positions, placeOf, range, whatOf = () => 'A sale', beside = {}, corrected = 0, seesPlace = () => false }) {
  const groups = new Map();
  const totals = zero();
  const lines = [];
  const unclear = [];
  const fees = { commission_cents: 0, card_cents: 0 };
  const put = (payment, position, sums, line) => {
    const terms = placeOf(payment);
    const collector = terms?.tax_collected_by || position.tax_collected_by || 'crew';
    const place = { place_code: terms?.jurisdiction_code || null, place: terms?.jurisdiction_name || null, tax_rate_bp: terms?.tax_rate_bp ?? null,
      treatment: terms?.treatment || (position.original.tax_cents ? 'taxable' : 'not_said'), collected_by: terms || position.original.tax_cents ? COLLECTORS[collector] || 'You' : null };
    const key = JSON.stringify(Object.values(place));
    const group = groups.get(key) || { ...place, ...zero() };
    groups.set(key, add(group, sums));
    add(totals, sums);
    lines.push({ payment_id: payment.id, what: whatOf(payment), ...place, ...(terms?.jurisdiction_code && !seesPlace(payment) ? { place_code: null, place: null, tax_rate_bp: null, place_hidden: true } : {}), ...line });
  };
  for (const payment of payments) {
    const position = positions.get(payment.id);
    const sold = inside(payment.captured_at, range);
    const doubt = (why, cents) => unclear.push({ payment_id: payment.id, what: whatOf(payment), sold_at: payment.captured_at, why, cents });
    // Without its receipts: after the sale, and before the payment was last written.
    if (payment.refunded_amount > 0 && !position?.steps && !(Date.parse(payment.updated_at) < Date.parse(range.from))) doubt('refund_day', payment.refunded_amount);
    if (!position?.original) {
      if (sold) doubt('sums', payment.amount_total);
      for (const step of position?.steps || []) if (inside(step.at, range)) doubt('sums_back', step.returned_cents);
      continue;
    }
    if (sold) {
      const was = position.original;
      put(payment, position, { sales: 1, ...Object.fromEntries(['gross', ...PARTS].map((part) => [`${part}_cents`, was[`${part}_cents`]])), tax_held_cents: was.tax_withheld_cents },
        { kind: 'sale', at: payment.captured_at, gross_cents: was.gross_cents, work_cents: was.work_cents, other_cents: was.other_cents, tip_cents: was.tip_cents, tax_cents: was.tax_cents });
      fees.commission_cents += was.commission_cents;
      fees.card_cents += was.business_processing_cents;
    }
    let before = position.original;
    for (const step of position.steps || []) {
      // After one that can't be split the next ones can't either. Each is named in its month.
      if (!step.remaining || !before) { if (inside(step.at, range)) doubt('sums_back', step.returned_cents); before = null; continue; }
      if (inside(step.at, range)) {
        const back = Object.fromEntries(PARTS.map((part) => [part, before[`${part}_cents`] - step.remaining[`${part}_cents`]]));
        const bank = step.kind === 'dispute';
        put(payment, position, { ...(bank ? { bank_takes: 1, bank_taken_cents: step.returned_cents } : { adjustments: 1, returned_cents: step.returned_cents }),
          tax_held_back_cents: before.tax_withheld_cents - step.remaining.tax_withheld_cents, ...Object.fromEntries(PARTS.map((part) => [`${part}_back_cents`, back[part]])) },
          { kind: step.kind, at: step.at, sold_at: payment.captured_at, gross_cents: -step.returned_cents, work_cents: -back.work, other_cents: -back.other, tip_cents: -back.tip, tax_cents: -back.tax,
            // By the older rules a part of a refund never took its tax along: nobody decided how much of it is tax.
            ...(position.terms === 'legacy' && before.tax_cents && step.remaining.gross_cents && !back.tax ? { tax_not_split: true } : {}) });
        fees.commission_cents -= before.commission_cents - step.remaining.commission_cents;
        fees.card_cents -= before.business_processing_cents - step.remaining.business_processing_cents;
      }
      before = step.remaining;
    }
    for (const one of position.dispute.returns) if (!one.at || inside(one.at, range)) doubt('bank_gave_back', one.cents);
  }
  const left = (one) => ({ ...one, ...Object.fromEntries(['gross', ...PARTS].map((part) => [`${part}_left_cents`, one[`${part}_cents`] - (part === 'gross' ? one.returned_cents + one.bank_taken_cents : one[`${part}_back_cents`])])), tax_held_left_cents: one.tax_held_cents - one.tax_held_back_cents });
  return {
    v: 1, month: range.month, time_zone: range.time_zone, totals: left(totals),
    by_place: [...groups.values()].map(left).sort((a, b) => Number(!a.place_code) - Number(!b.place_code) || String(a.place_code).localeCompare(String(b.place_code)) || b.gross_cents - a.gross_cents),
    // What the sales and refunds of this month brought or took back of it, beside the gross and never off it. At the fee each was sold at: what Pantopus corrected
    // in this month, of a sale of any month, is `corrected_cents`, the statement's sum.
    fees: { ...fees, ...(corrected ? { corrected_cents: corrected } : {}) }, beside, lines: lines.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)), unclear,
  };
}

/** What was agreed about the tax of these payments' sales: Map(sold_id => terms or null). */
async function termsBySale(rows) {
  const visits = rows.filter((one) => one.metadata?.crew_day_booking_id && one.sold_type === 'invoice');
  const sales = rows.filter((one) => one.sold_type === 'catalog_order' && one.sold_id);
  const [bills, placed] = await Promise.all([shared.readByIds(visits.map((one) => one.sold_id), (some) => supabaseAdmin.from('BusinessInvoice').select('id, crew_visit_terms').in('id', some)),
    shared.readByIds(sales.map((one) => one.sold_id), (some) => supabaseAdmin.from('BusinessOrder').select('id, tax_terms').in('id', some))]);
  return new Map([...bills.map((one) => [one.id, one.crew_visit_terms?.tax || null]), ...placed.map((one) => [one.id, orderTerms(one.tax_terms)])]);
}

/** The month of a business, or null for a month that isn't YYYY-MM. Throws when any of it can't be read. `homes`, `orders`: whether the reader may open those. */
async function grossSales(businessId, month, { homes = false, orders = false } = {}) {
  const { monthRange, featureOf, FEATURE_LABELS, recordedSales, corrections } = require('../businessStatement');
  const range = monthRange(month, await require('../businessInsights').timezoneOf(businessId));
  if (!range) return null;
  const ids = await movedIn(ofBusiness(businessId), range);
  const [rows, positions, giftCardOrders, recorded, fixed] = await Promise.all([shared.readByIds(ids, (some) => supabaseAdmin.from('Payment').select('*').in('id', some), 50), chargePosition.ofPayments(ids),
    require('../businessCommerce/orderTender').statementPart(businessId, range), recordedSales(businessId, range), corrections(businessId, range)]);
  const termsOf = await termsBySale(rows);
  const giftCards = rows.filter((one) => featureOf(one) === 'gift_card' && inside(one.captured_at, range));
  // Sales that are no payment of this month, as on the statement, and gift cards sold, which are one and will be a sale again.
  const beside = { ...(giftCards.length ? { gift_cards_sold_cents: giftCards.reduce((sum, one) => sum + one.amount_total, 0) } : {}), ...(giftCardOrders ? { gift_card_orders: giftCardOrders } : {}),
    ...(recorded.length ? { recorded_by_you: { sales: recorded.length, paid_cents: recorded.reduce((sum, one) => sum + one.total_cents, 0), tax_cents: recorded.reduce((sum, one) => sum + (one.tax_cents || 0), 0) } } : {}) };
  return reportOf({ beside, corrected: fixed.reduce((sum, one) => sum + require('./feeCorrection').correctedCents(one), 0), payments: rows.filter((one) => one.captured_at), positions, range, placeOf: (one) => termsOf.get(one.sold_id) || null, seesPlace: (one) => (one.sold_type === 'catalog_order' ? orders : homes),
    whatOf: (one) => (one.metadata?.way_in === 'crew_day' ? 'Crew Day visit' : FEATURE_LABELS[featureOf(one)] || 'Other sale') });
}

/** The report as a spreadsheet: the places first, then each sale and each refund. */
function grossSalesCsv(report) {
  const { csvCell } = require('../businessStatement');
  const money = (cents) => (cents / 100).toFixed(2);
  const place = (one) => [one.place_code ?? '', one.place ?? (one.place_hidden ? 'Not shown to you' : one.place_code ? '' : 'No place on record'), one.tax_rate_bp === null ? '' : (one.tax_rate_bp / 100).toFixed(2), TREATED[one.treatment] || 'Not said', one.collected_by ?? ''];
  const { DateTime } = require('luxon');
  const day = (at) => (at ? DateTime.fromISO(String(at).replace(' ', 'T'), { zone: report.time_zone }).toISODate() : '');
  const t = report.totals;
  const b = report.beside;
  const sums = (one) => [one.sales, ...[one.gross_cents, one.work_cents, one.other_cents, one.tip_cents, one.tax_held_cents, one.tax_cents - one.tax_held_cents].map(money), one.adjustments, money(one.returned_cents), one.bank_takes,
    ...[one.bank_taken_cents, one.work_back_cents, one.other_back_cents, one.tip_back_cents, one.tax_back_cents, one.work_left_cents, one.tax_held_left_cents, one.tax_left_cents - one.tax_held_left_cents].map(money)];
  const rows = [[`Gross sales of ${report.month}`, `Days in ${report.time_zone}`], ['Before any fee. What went back stands in the month it went back.'], ['A record for your books. It is no tax form and no return.'], [],
    ['Place code', 'Place', 'Rate %', 'Tax', 'Tax collected by', 'Sales', 'Gross with tax', 'Work and goods', 'Delivery', 'Tips', 'Sales tax Pantopus holds', 'Sales tax you collected', 'Refunds', 'Refunded', 'Taken by a bank (times)',
      'Taken by a bank', 'Gone back of work and goods', 'Gone back of delivery', 'Gone back of tips', 'Gone back of sales tax', 'Work and goods left', 'Sales tax left at Pantopus', 'Sales tax left with you'],
    ...report.by_place.map((one) => [...place(one), ...sums(one)]), ['All', '', '', '', '', ...sums(t)], [],
    ['Pantopus fee of these sales, after refunds', money(report.fees.commission_cents)], ['Card fee you paid of them', money(report.fees.card_cents)],
    ...(report.fees.corrected_cents ? [['Fees corrected this month', money(report.fees.corrected_cents)]] : []), [],
    ...(b.gift_cards_sold_cents ? [['Gift cards sold (in the sums above)', money(b.gift_cards_sold_cents)]] : []),
    ...(b.gift_card_orders ? [['Orders paid with gift cards, less what has gone back by today (not in the sums above)', money(b.gift_card_orders.paid_cents)], ['Sales tax in those orders', money(b.gift_card_orders.tax_cents)]] : []),
    ...(b.recorded_by_you ? [['Paid to you directly and recorded by you (not in the sums above)', money(b.recorded_by_you.paid_cents)], ['Sales tax in it', money(b.recorded_by_you.tax_cents)]] : []), ...(Object.keys(b).length ? [[]] : []),
    ['Date', 'What', 'Sold on', 'Payment', 'Place code', 'Place', 'Rate %', 'Tax', 'Tax collected by', 'Gross with tax', 'Work and goods', 'Delivery', 'Tips', 'Sales tax', 'Note'],
    ...report.lines.map((one) => [day(one.at), one.kind === 'sale' ? one.what : one.kind === 'dispute' ? 'Taken by a bank' : 'Refund', day(one.sold_at || one.at), one.payment_id, ...place(one), money(one.gross_cents), money(one.work_cents), money(one.other_cents), money(one.tip_cents), money(one.tax_cents), one.tax_not_split ? 'The sales tax in this refund wasn\'t worked out' : '']),
    ...(report.unclear.length ? [[], ['Not in the sums above. Ask us about these.'], ['Sold on', 'What', 'Payment', 'Amount', 'Why'], ...report.unclear.map((one) => [day(one.sold_at), one.what, one.payment_id, money(one.cents), WHY[one.why]])] : [])];
  return `${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

module.exports = { grossSales, grossSalesCsv, reportOf, movedIn, termsBySale, WHY };
