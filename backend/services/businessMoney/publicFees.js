'use strict';

/**
 * What Pantopus charges a business, for the public pricing pages and the apps (Phase A, PA-25): GET
 * /api/public/business-fees. Every rate is asked of stripeService.saleRate, which prices the payments themselves, so a
 * page that shows these numbers can't promise one the payment doesn't keep.
 *
 * The standard rate is the most a business pays; a sole proprietor, a franchise location, a verified nonprofit or other
 * reduced type, and a rate Pantopus agreed with a business, are lower. Someone who pays by a business's own link or at its
 * counter is always its own customer; a house on the link Pantopus makes for a Crew Day it arranged (crewDayLinks) is one
 * Pantopus brought. The words (`text`, `summary`) are made from the same numbers.
 */

const { FOUNDING_FEE_CAP_PCT } = require('../../utils/businessConstants');

const FOUNDING_PLACES = 50;
const SALES = [
  { key: 'invoices', label: 'Invoices', sold_types: ['invoice'] },
  { key: 'orders', label: 'Orders for pickup paid by card', sold_types: ['catalog_order'] },
  { key: 'pay_links', label: 'Payment links and the counter QR', sold_types: ['pay_link'], own_only: true },
  { key: 'bookings', label: 'Paid bookings', sold_types: ['booking'] },
  { key: 'packages', label: 'Session packages', sold_types: ['package'] },
  { key: 'plan_spots', label: 'Paid plan spots', sold_types: ['plan_spot'] },
  { key: 'plan_checks', label: 'Checks paid at a plan', sold_types: ['plan_bill'] },
];
const CARD_FEE = { pct: 2.9, fixed_cents: 30, text: '2.9% + 30¢' };

const ratesOf = (svc, soldType, basis) => {
  const standard = svc.saleRate({ soldType, basis, businessRate: svc.standardRatePct });
  const founding = svc.saleRate({ soldType, basis, businessRate: FOUNDING_FEE_CAP_PCT, founding: true });
  return { standard_pct: standard.feePct, founding_pct: founding.feePct, card_fee_by: standard.cardFeeBorneBy };
};

/** What a person pays: on work they were paid for, and on a thing they sold by card. From the rates the payments use, as above. */
function peopleFees(svc) {
  const { pct, fixed_cents: fixed } = svc.personItemRate;
  const example = svc.itemFee(10000, svc.personItemRate).you_receive_cents;
  return {
    tasks: { pct: svc.standardRatePct, text: `${svc.standardRatePct}% of what a task pays, card processing included. It comes out of what the helper receives.` },
    items: { pct, fixed_cents: fixed, text: `${pct}% of a sale paid by card, plus $${(fixed / 100).toFixed(2)}, card processing included. It comes out of what the seller receives: $100 leaves $${(example / 100).toFixed(2)}.` },
  };
}

function publicFees() {
  const svc = require('../../stripe/stripeService');
  const sales = SALES.map(({ key, label, sold_types: types, own_only: ownOnly }) => {
    const own = ratesOf(svc, types[0], 'own');
    const brought = ownOnly ? null : ratesOf(svc, types[0], 'pantopus');
    const card = (rate) => (rate.card_fee_by === 'business' ? 'plus card processing' : 'card processing included');
    return {
      key, label, sold_types: types, own_customer: own, pantopus_customer: brought,
      own_text: `${own.standard_pct}% ${card(own)}; ${own.founding_pct}% in a founding business's first year`,
      pantopus_text: !brought ? 'Always your own customer. The one exception is the link Pantopus makes for a Crew Day it arranges: it is charged as an invoice to a customer Pantopus brings' : `Up to ${brought.standard_pct}% ${card(brought)}${brought.founding_pct < brought.standard_pct ? `; ${brought.founding_pct}% for founding businesses` : ''}`,
    };
  });
  const by = Object.fromEntries(sales.map((sale) => [sale.key, sale]));
  const { invoices, orders, pay_links: links, bookings, packages, plan_spots: spots } = by;
  return {
    currency: 'USD',
    card_fee: CARD_FEE,
    sales,
    tips: { pct: 0, card_fee_by: 'business', text: 'Pantopus takes 0% of tips; a tip bears its share of card processing.' },
    free_bookings: { cents: 0, text: 'Bookings without a price cost $0.' },
    pickup_paid_there: { cents: 0, text: 'Orders paid at pickup cost $0.' },
    customer_added_fee_cents: 0,
    people: peopleFees(svc),
    founding: { places: FOUNDING_PLACES, months: 12, own_customer_pct: 0, pantopus_customer_pct: FOUNDING_FEE_CAP_PCT },
    payout: { hours_after: 48, text: 'Paid out 48 hours after the payment; a booking or a plan, 48 hours after it ends.' },
    summary: {
      own_customers: `For your own customers, you pay ${invoices.own_customer.standard_pct}% on invoices, ${orders.own_customer.standard_pct}% on pickup orders paid by card, ${links.own_customer.standard_pct}% on payment links and the counter QR, `
        + `${bookings.own_customer.standard_pct}% on paid bookings, ${packages.own_customer.standard_pct}% on session packages and ${spots.own_customer.standard_pct}% on plan spots, plus card processing (${CARD_FEE.text}).`,
      founding: `The first ${FOUNDING_PLACES} founding businesses pay 0% on their own customers for their first year, plus card processing.`,
      pantopus_customers: `A new customer Pantopus brings you: up to ${invoices.pantopus_customer.standard_pct}%, or ${invoices.pantopus_customer.founding_pct}% for founding businesses, card processing included.`,
      tips: 'Tips: 0% to Pantopus.',
      free_bookings: 'Bookings without a price: $0.',
      pickup_paid_there: 'Orders paid at pickup: $0.',
      customers: 'Your customers pay the amount on the bill. No fee is added.',
    },
  };
}

module.exports = { publicFees };
