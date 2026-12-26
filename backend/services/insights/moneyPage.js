'use strict';

/**
 * Pay & Wallet's summary: one sentence about a period, then what makes it up (docs/product/insights-2026-12-25, part 3).
 * The sums are moneyFacts's; this file only chooses and writes the words. Money is shown here and nowhere else: never on
 * a profile, not even the person's own.
 */

const logger = require('../../utils/logger');
const P = require('./page');
const periods = require('./period');
const { moneyFor } = require('./moneyFacts');

const { cash, line, card } = P;
const HOME_MS = 2500;

// In the order they are listed; a kind with nothing in it has no row.
const EARNED = [['task', 'Tasks'], ['tip', 'Tips'], ['booking', 'Bookings'], ['person', 'People who paid you'], ['invoice', 'Invoices'], ['listing', 'Things you sold'],
  ['plan', 'Plans'], ['order', 'Orders'], ['request', 'Requests you did'], ['reward', 'Reading local offers'], ['gift_card', 'Gift cards'], ['other', 'Other']];
const SPENT = [['order', 'Orders'], ['booking', 'Bookings'], ['task', 'Tasks you hired for'], ['plan', 'Plans'], ['listing', 'Things you bought'], ['invoice', 'Invoices'],
  ['person', 'People you paid'], ['request', 'Requests'], ['gift_card', 'Gift cards'], ['stamps', 'Cards and stamps'], ['other', 'Other']];
const DISCOUNTS = [['mail_coupon', 'Mail coupons'], ['coupon', 'Other coupons'], ['reward', 'Punch-card rewards'], ['plan_deal', 'Plan deals']];

/** Under a row: how much of it was paid between the two of them, when any was. */
const partText = (part, whole, how) => (!(part > 0) ? null : part === whole ? P.sentence(how) : `${cash(part)} ${how}`);
const rowsOf = (order, kinds, subs = {}) => order.filter(([key]) => kinds[key] > 0).map(([key, label]) => line(label, cash(kinds[key]), subs[key] || null));

function answer(facts, period) {
  const { earned, spent, discounts, good } = facts;
  const off = discounts.total_cents > 0
    ? `${P.sentence(P.listed([(discounts.kinds.mail_coupon || discounts.kinds.coupon) && 'coupons', discounts.kinds.reward && 'rewards', discounts.kinds.plan_deal && 'plan deals'].filter(Boolean)))} `
      + `took ${cash(discounts.total_cents)} off.` : null;
  const said = [earned.total_cents > 0 && `earned ${cash(earned.total_cents)}`, spent.total_cents > 0 && `spent ${cash(spent.total_cents)}`].filter(Boolean);
  if (said.length) {
    return { title: `You ${said.join(' and ')}.`, body: off, nothing: false,
      // The balance beside it only ever holds what came through Pantopus.
      note: earned.in_person_cents > 0 ? `${earned.in_person_cents === earned.total_cents ? 'What you earned' : `${cash(earned.in_person_cents)} of what you earned`} was settled in person, not through your wallet.` : null };
  }
  if (spent.refunded_cents > 0) return { title: 'You spent nothing, after refunds.', body: [`${cash(spent.refunded_cents)} came back to you.`, off].filter(Boolean).join(' '), nothing: false };
  if (off) return { title: off, body: discounts.in_store_cents > 0 ? 'What you paid in the store isn’t counted here.' : null, nothing: false };
  if (good.people_helped + good.given_away + good.helpful_answers > 0) return { title: 'No money in or out.', body: null, nothing: false };
  return { title: period.empty, body: 'What you earn, spend and save on Pantopus adds up here, after fees and refunds.', nothing: true };
}

function clearingRow(clearing, zone, now) {
  if (!(clearing.cents > 0)) return [];
  const waits = clearing.cents - clearing.disputed_cents;
  const ready = !clearing.ready_at || waits <= 0 ? '' : new Date(clearing.ready_at) <= now ? ' On its way to your wallet now.' : ` Ready ${periods.readyText(clearing.ready_at, zone, now)}.`;
  const held = clearing.disputed_cents > 0 ? ` ${cash(clearing.disputed_cents)} is held while a bank looks at a payment.` : '';
  return [P.RULE, line('Still clearing', cash(clearing.cents), `Part of the total.${ready}${held}`)];
}

/** Their home and how one of its bills compares, as Home money says it. Null without a home they can open. */
async function atHome(userId) {
  const { home } = await require('../homeListService').read(userId, { primary: true });
  if (!home) return null;
  const action = { kind: 'home_money', label: 'Open Home money', id: home.id };
  const plain = card('home', { column: 'trailing', kicker: 'At home', body: 'Compare your bills with similar homes nearby.', actions: [action] });
  const access = await require('../../utils/homePermissions').getUserAccess(home.id, userId);
  if (!access.hasAccess || !(access.permissions || []).includes('finance.view')) return plain;
  const [bills] = await require('../placeIntelligenceService').composeBillBenchmark({ id: home.id }, access, userId);
  const data = bills?.data;
  if (!data || data.your_amount == null) return plain;
  const pct = Math.abs(data.comparison_pct);
  const beside = data.comparison === 'typical' ? 'About the same as similar homes' : `${pct}% ${data.comparison === 'higher' ? 'above' : 'below'} similar homes`;
  return card('home', { column: 'trailing', kicker: 'At home', rows: [line(`${P.sentence(data.utility)} bill`, beside)], actions: [action] });
}

/** The part about home never holds the money up: past its time, or on an error, the page goes without it. */
async function atHomeInTime(userId) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), HOME_MS); timer.unref?.(); });
  try {
    return await Promise.race([atHome(userId), late]);
  } catch (error) {
    logger.warn('insights.money_home_unread', { userId, error: error.message });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Whether they can already be paid: then "Set up how you get paid" has nothing to offer. Unknown counts as set up. */
async function canBePaid(userId) {
  try {
    return Boolean(await require('../businessMoney/shared').payoutAccountReady(userId));
  } catch (_) {
    return true;
  }
}

/** GET /api/insights/money?period=month|last|90|year|all */
async function moneyPage(userId, key = 'month', { now = new Date() } = {}) {
  const zone = await periods.zoneOf(userId);
  const period = periods.periodOf(key, zone, now);
  if (!period) throw P.fail(400, 'INVALID_PERIOD', 'Choose a period from the list.');
  const [facts, home, paid] = await Promise.all([moneyFor(userId, period), atHomeInTime(userId), canBePaid(userId)]);
  const { earned, spent, discounts, good } = facts;
  const said = answer(facts, period);
  const cards = [
    card('answer', { wide: true, kicker: period.title, title: said.title, size: 'large', body: said.body, note: said.note || null,
      actions: said.nothing ? [{ kind: 'find_order', label: 'Find something to order' }, paid ? null : { kind: 'payouts', label: 'Set up how you get paid' }] : [] }),
    earned.total_cents > 0 && card('earned', { kicker: 'Earned', total: { text: cash(earned.total_cents), tone: 'success' }, note: 'After fees.',
      rows: [...rowsOf(EARNED, earned.kinds, { listing: partText(earned.in_person_cents, earned.kinds.listing, 'settled in person') }),
        ...clearingRow(earned.clearing, zone, now)] }),
    (spent.total_cents > 0 || spent.refunded_cents > 0) && card('spent', { kicker: 'Spent', total: { text: cash(spent.total_cents), tone: 'neutral' },
      note: spent.refunded_cents > 0 ? `After ${cash(spent.refunded_cents)} in refunds.` : null,
      rows: rowsOf(SPENT, spent.kinds, { order: partText(spent.at_counter_cents, spent.kinds.order, 'paid at the counter'),
        listing: partText(spent.in_person_cents, spent.kinds.listing, 'settled in person') }) }),
    discounts.total_cents > 0 && card('discounts', { column: 'trailing', kicker: 'Discounts', total: { text: cash(discounts.total_cents), tone: 'neutral' },
      note: discounts.in_store_cents > 0 ? 'Already taken off what you paid. What you paid at a store’s own counter isn’t in Spent.' : 'Already taken off what you spent. Not money you earned.',
      rows: rowsOf(DISCOUNTS.map(([k, label]) => [k, k === 'reward' && discounts.rewards === 1 ? 'Punch-card reward' : label]), discounts.kinds) }),
    good.people_helped + good.given_away + good.helpful_answers > 0 && card('good', { column: 'trailing', kicker: 'Good you did', rows: [
      good.people_helped > 0 && line('People helped', P.num(good.people_helped)),
      good.given_away > 0 && line('Things given away', P.num(good.given_away)),
      good.helpful_answers > 0 && line('Helpful answers', P.num(good.helpful_answers)),
    ] }),
    home,
  ];
  return P.page({ title: 'Your money', sub: 'What came in, what went out, and what you saved', tabs: periods.tabsOf(period.key), cards,
    footer: [{ icon: 'lock', text: 'Only you can see this, never on your profile. Days follow your own time zone.' }] });
}

module.exports = { moneyPage };
