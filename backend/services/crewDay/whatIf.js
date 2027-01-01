'use strict';

/**
 * What if there were no paid visit at all, or many more: for staff alone (docs/product/crew-day/README.md). Scenarios, not forecasts. It reads no visit, keeps
 * nothing and changes nothing, no limit, setting, price or page asks it, and no crew and no home reads it.
 *
 *  - One example visit goes through the sums of ./economics.js, with the rates the payments use and its allowances. Nothing is worked out a second way.
 *  - `spare`: a place that is free on a route that runs anyway. `shared`: with its part of a route, of one that didn't run, and of the payout.
 *  - What would be at risk stands beside what would be left, and in no sum with it: it is no loss that anybody expects. It counts by ./commitment.js.
 *  - The company's own figures are never kept here. Staff hand them in, and only then it is said what is left without any paid visit.
 */

const commitment = require('./commitment');
const economics = require('./economics');
const rules = require('./rules');

const { CrewDayError } = rules;
/** Introduced visits a month, beside what there is. */
const VISITS = [0, 150, 250, 350];
/** Examples: the work before tax and its tax, the stops of a route, and after how many routes that ran one didn't. */
const EXAMPLE = { price_cents: 20000, tax_rate_bp: 880, stops: 4, routes_for_a_failed_one: 4 };
const MONTH_DAYS = 30;
const COMPANY = ['contribution_cents', 'households', 'introduced', 'own'];
/** What the page asks staff for, in its words. `money`: typed in dollars, sent in whole cents. All four are of the same month. */
const FIELDS = [
  { key: 'contribution_cents', label: 'What the company has left in a month', hint: 'After its direct costs, with the paid visits of that month in it.', money: true },
  { key: 'households', label: 'Paying households', hint: 'At least one.', money: false },
  { key: 'introduced', label: 'Paid visits from homes Pantopus introduced', hint: 'In that month. 0 when there were none.', money: false },
  { key: 'own', label: 'Paid visits from crews\' own customers', hint: 'In that month. 0 when there were none.', money: false },
];
const NOT_A_FORECAST = 'A scenario, not a forecast. Nobody has shown that so many homes want this, or that crews have the time.';

const m = (cents) => `${cents < 0 ? '-' : ''}${rules.formatReceipt(Math.abs(Math.round(cents)))}`;
const n = (number) => number.toLocaleString('en-US');

/** The example as a charge of ./economics.js. `rate`: { pct, card_by_crew }. */
function chargeOf({ rate, basis, card_fee_cents: card }) {
  const tax = Math.round((EXAMPLE.price_cents * EXAMPLE.tax_rate_bp) / 10000);
  const fee = Math.round((EXAMPLE.price_cents * rate.pct) / 100);
  return { cents: EXAMPLE.price_cents + tax, back_cents: 0, crew_cents: EXAMPLE.price_cents - fee - (rate.card_by_crew ? card : 0) + tax, card_fee_cents: card, card_by_crew: rate.card_by_crew, basis };
}

/** Pure. `rates`: { introduced, own }, each { pct, card_by_crew }. `config`: what ./commitment.js says today. `company`: { contribution_cents, households, introduced, own } or null. */
function whatIf({ rates, card_fee_cents: card, config, company = null }) {
  const charge = chargeOf({ rate: rates.introduced, basis: 'pantopus', card_fee_cents: card });
  // As many whole routes as belong to one that didn't run.
  const visit = economics.visitOf([charge], EXAMPLE.tax_rate_bp);
  const round = economics.linesOf(Array(EXAMPLE.stops * EXAMPLE.routes_for_a_failed_one).fill(visit), { routes: EXAMPLE.routes_for_a_failed_one, failed: 1 });
  const [spare, shared] = [round.stops_each_cents, round.each_cents];
  const own = economics.linesOf([economics.visitOf([chargeOf({ rate: rates.own, basis: 'own', card_fee_cents: card })], EXAMPLE.tax_rate_bp)], { routes: 0, failed: 0 }).stops_each_cents;
  const each = charge.cents + config.extra_cents;
  const months = config.count_days / MONTH_DAYS;
  const room = config.on ? commitment.ceiling(config) : 0;
  const first = commitment.RULES.sets.first.max_cents;
  const scenarios = VISITS.map((visits) => {
    const charges = Math.ceil(visits * months);
    return { visits, leaves_cents: Math.round(visits * shared), at_risk: { cents: charges * each, charges }, fits_today: charges * each <= room,
      text: visits ? `${n(visits)} more a month leave ${m(visits * shared)} a month. ${n(charges)} charges, ${m(charges * each)}, would be at risk at once.` : 'No paid visit at all: nothing is earned, and nothing new is at risk.' };
  });
  const without = company && company.contribution_cents - company.introduced * spare - company.own * own;
  return {
    changes_nothing: true, text: NOT_A_FORECAST, company_fields: FIELDS,
    example: { price_cents: EXAMPLE.price_cents, tax_cents: charge.cents - EXAMPLE.price_cents, total_cents: charge.cents, stops: EXAMPLE.stops, text: `One visit of ${m(EXAMPLE.price_cents)} and ${m(charge.cents - EXAMPLE.price_cents)} tax, ${EXAMPLE.stops} on a route, and one route that didn't run for every ${EXAMPLE.routes_for_a_failed_one} that did.` },
    spare: { cents: spare, text: `${m(spare)} from a place that is free on a route that runs anyway` }, shared: { cents: shared, text: `${m(shared)} once it bears its part of the route` }, own: { cents: own, text: `${m(own)} from a visit of a crew's own customer` },
    scenarios,
    at_risk: { each_cents: each, days: config.count_days, text: `Each charge counts ${m(each)} for ${n(config.count_days)} days. That is no loss anybody expects, and it is in no sum here.` },
    today: { room_cents: room, charges: Math.floor(room / each), first_limit_charges: Math.floor(first / each), text: `${room ? `Today's limit of ${m(room)} holds ${n(Math.floor(room / each))} such charges` : 'Today nothing new may be at risk'}. The first limit, ${m(first)}, holds ${n(Math.floor(first / each))}.` },
    without_any: company ? { contribution_cents: Math.round(without), each_household_cents: Math.round(without / company.households), before_cents: Math.round(company.contribution_cents / company.households),
      text: `Without any paid visit, ${m(company.contribution_cents / company.households)} for each paying household becomes ${m(without / company.households)}, if they all stay for something else.` } : null,
  };
}

/** The company's figures as staff typed them, or null when there are none. */
function companyFrom(body) {
  if (body.company === undefined || body.company === null) return null;
  const typed = typeof body.company === 'object' ? body.company : {};
  for (const key of COMPANY) if (!Number.isSafeInteger(typed[key]) || typed[key] < (key === 'households' ? 1 : 0) || typed[key] > 1e10) throw new CrewDayError(422, 'VALIDATION', 'Enter all four figures as whole numbers.', { field: `company.${key}` });
  return Object.fromEntries(COMPANY.map((key) => [key, typed[key]]));
}

/** POST /api/admin/street-days/what-if { company? }: it writes nothing. The figures come in the body, so that they stand in no address and no log of one. */
function page(body = {}, now = Date.now()) {
  const { sales } = require('../businessMoney/publicFees').publicFees();
  const invoices = sales.find((sale) => sale.key === 'invoices');
  const rate = (one) => ({ pct: one.standard_pct, card_by_crew: one.card_fee_by === 'business' });
  const total = EXAMPLE.price_cents + Math.round((EXAMPLE.price_cents * EXAMPLE.tax_rate_bp) / 10000);
  return whatIf({ rates: { introduced: rate(invoices.pantopus_customer), own: rate(invoices.own_customer) }, card_fee_cents: require('../../stripe/stripeService').estimateCardFeeCents(total), config: commitment.configured(process.env, now), company: companyFrom(body || {}) });
}

module.exports = { VISITS, EXAMPLE, whatIf, page };
