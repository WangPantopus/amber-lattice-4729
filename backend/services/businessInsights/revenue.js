'use strict';

/**
 * Revenue in a business's Insights (spec 4.4 `revenue`), for staff with finance.view only (F-INV-4; the caller decides).
 *
 * The same payments as the monthly statement (services/businessStatement.js linePayments: monthPayments' set, every
 * captured payment to or for the business, with only the fields lineOf uses; the previous window as its paid total), and the same
 * per-payment figures (its lineOf). Nothing is priced here, so a window's revenue and the statement for the same days
 * agree to the cent:
 *   gross_cents        Σ amount_total                         (the statement's paid_cents)
 *   refunded_cents     Σ refunded                             (refunded_cents)
 *   fees_cents         Σ Pantopus fee + card fee              (pantopus_fee_cents + card_fee_cents)
 *   net_cents          Σ share = gross − refunded − fees      (yours_cents)
 *   tips_cents         Σ tip                                  (tips_cents)
 *   paid_transactions  payments captured in the window        (sales)
 *   avg_order_cents    gross ÷ paid_transactions, rounded; null with none
 *   by_basis           gross by who brought the customer (fee_basis 'own' → own, otherwise pantopus)
 * A fee that Pantopus corrected is counted as on the statement: the sale at the fee it was sold at, and what came back in the window in which it was decided
 * (linePayments' `corrected`; in fees_cents and net_cents).
 *   trend              gross against the previous window, whole percent; null when that window had none
 *
 * Beside them, what no card payment shows (business_insights_other_sales). None of it is in the figures above, so
 * they and every payout stay exact:
 *   pickup_cents, pickup_orders  orders paid at the counter, when they were picked up
 *   covered_orders     orders a gift card or a reward paid for in full. Their money came in when the gift card was sold,
 *                      so they count as sales and add no dollars
 *   sales_cents        everything customers paid: gross + pickup
 *   sales_count        payments, pickup orders and covered orders
 *   sales_trend        sales_cents against the previous window
 */

const { linePayments, lineOf } = require('../businessStatement');
const { rpc } = require('./db');
const { trendPct } = require('./funnel');

function totalsOf(payments) {
  const out = { gross: 0, refunded: 0, fees: 0, net: 0, tips: 0, count: 0, pantopus: 0, own: 0 };
  for (const p of payments) {
    const l = lineOf(p);
    out.count += 1;
    out.gross += p.amount_total;
    out.refunded += l.refunded;
    out.fees += l.fee + l.card;
    out.net += l.share;
    out.tips += l.tip;
    if (p.fee_basis === 'own') out.own += p.amount_total;
    else out.pantopus += p.amount_total;
  }
  return out;
}

async function otherSales(businessId, w) {
  const { data, error } = await rpc('business_insights_other_sales', {
    p_business_user_id: businessId, p_from: w.from, p_to: w.to, p_prev_from: w.prevFrom, p_prev_to: w.prevTo,
  });
  if (error) throw new Error(error.message);
  const n = (key) => Number(data?.[key]) || 0;
  return { pickup: n('pickup_cents'), pickupOrders: n('pickup_orders'), covered: n('covered_orders'), previousPickup: n('previous_pickup_cents') };
}

async function revenueSection(businessId, w) {
  // One read: this window's payments (aggregated in SQL via business_insights_payments), and the previous window's paid total for the trend.
  const [payments, other] = await Promise.all([linePayments(businessId, w), otherSales(businessId, w)]);
  const current = { ...(payments.summary || totalsOf(payments.current)) };
  for (const [key, cents] of Object.entries(payments.corrected || {})) current[key] += cents;
  return {
    gross_cents: current.gross,
    net_cents: current.net,
    refunded_cents: current.refunded,
    fees_cents: current.fees,
    tips_cents: current.tips,
    paid_transactions: current.count,
    avg_order_cents: current.count ? Math.round(current.gross / current.count) : null,
    trend: trendPct(current.gross, payments.previousPaidCents),
    by_basis: { pantopus_cents: current.pantopus, own_cents: current.own },
    pickup_cents: other.pickup,
    pickup_orders: other.pickupOrders,
    covered_orders: other.covered,
    sales_cents: current.gross + other.pickup,
    sales_count: current.count + other.pickupOrders + other.covered,
    sales_trend: trendPct(current.gross + other.pickup, payments.previousPaidCents + other.previousPickup),
  };
}

module.exports = { revenueSection, totalsOf };
