'use strict';

/**
 * Revenue in a business's Insights (spec 4.4 `revenue`), for staff with finance.view only (F-INV-4; the caller decides).
 *
 * The same payments, read the same way, as the monthly statement (services/businessStatement.js monthPayments: every
 * captured payment to or for the business, deduplicated), and the same per-payment figures (its lineOf). Nothing is
 * priced here, so a window's revenue and the statement for the same days agree to the cent:
 *   gross_cents        Σ amount_total                         (the statement's paid_cents)
 *   refunded_cents     Σ refunded                             (refunded_cents)
 *   fees_cents         Σ Pantopus fee + card fee              (pantopus_fee_cents + card_fee_cents)
 *   net_cents          Σ share = gross − refunded − fees      (yours_cents)
 *   tips_cents         Σ tip                                  (tips_cents)
 *   paid_transactions  payments captured in the window        (sales)
 *   avg_order_cents    gross ÷ paid_transactions, rounded; null with none
 *   by_basis           gross by who brought the customer (fee_basis 'own' → own, otherwise pantopus)
 *   trend              gross against the previous window, whole percent; null when that window had none
 */

const { monthPayments, lineOf } = require('../businessStatement');
const { trendPct } = require('./funnel');

function inRange(at, from, to) {
  const t = Date.parse(at);
  return t >= Date.parse(from) && t < Date.parse(to);
}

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

async function revenueSection(businessId, w) {
  // The two windows read side by side, each exactly as the statement reads a month.
  const [now, before] = await Promise.all([
    monthPayments(businessId, { from: w.from, to: w.to }),
    monthPayments(businessId, { from: w.prevFrom, to: w.prevTo }),
  ]);
  const current = totalsOf(now.filter((p) => inRange(p.captured_at, w.from, w.to)));
  const previous = totalsOf(before.filter((p) => inRange(p.captured_at, w.prevFrom, w.prevTo)));
  return {
    gross_cents: current.gross,
    net_cents: current.net,
    refunded_cents: current.refunded,
    fees_cents: current.fees,
    tips_cents: current.tips,
    paid_transactions: current.count,
    avg_order_cents: current.count ? Math.round(current.gross / current.count) : null,
    trend: trendPct(current.gross, previous.gross),
    by_basis: { pantopus_cents: current.pantopus, own_cents: current.own },
  };
}

module.exports = { revenueSection, totalsOf };
