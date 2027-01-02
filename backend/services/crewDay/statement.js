'use strict';

/**
 * Every dollar of one Crew Day, by home, for whoever may see money there (docs/product/crew-day/README.md).
 *
 *  - It only reads: what homes paid and what the crew keeps come from ./money.js, when it is paid out from the payments
 *    themselves (businessMoney/paymentViews), so this and the business's monthly statement never say two things.
 *  - The lines add up to `net` to the cent, and so do the homes that are counted in them. A home that hasn't paid is an estimate.
 *    Once one has paid, those that haven't stand apart (`open`) and in no line.
 *  - Money that waits for a case or a bank stands on a line of its own: how much of it goes out depends on how that ends.
 *  - Homes are A, B and C, here and in the file: no name and no address. Whoever sees the money but can't open the homes gets the sums
 *    alone: no home's own number, and no date or hours of its visit (sumsOnly).
 */

const { DateTime } = require('luxon');

const rules = require('./rules');
const store = require('./store');
const money = require('./money');
const words = require('./words');
const views = require('../businessMoney/paymentViews');

const { CrewDayError } = rules;
const m = rules.formatReceipt;
const letter = (n) => (n < 26 ? String.fromCharCode(65 + n) : `${letter(Math.floor(n / 26) - 1)}${String.fromCharCode(65 + (n % 26))}`);
const PAID = ['paid', 'refunded'];
const NO_PRICE = 'No price agreed yet';
const add = (list, key) => list.reduce((sum, one) => sum + (one[key] || 0), 0);
const homesText = (n) => (n === 1 ? '1 home' : `${n} homes`);

/** Where the money of one home is: { key, text, at }. It never says when a bank will show it. */
const LOOKED_AT = 'Waits for Pantopus';
const BANK_GAVE = 'The bank gave it back to the home';
const ALL_BACK = 'All of it went back';
function payoutOf(payments, day, b) {
  const dayText = (at) => rules.formatDay(at.slice(0, 10));
  const local = (iso) => DateTime.fromISO(iso, { zone: day.timezone }).toISODate();
  if (!payments.length) return { key: 'none', text: 'Not paid yet', at: null };
  const left = payments.filter((p) => p.payment_status !== 'refunded_full');
  // A dispute the bank decided for the home is recorded as money that went back, like a refund (stripe/stripeWebhooks.js).
  if (!left.length) return { key: 'none', text: payments.some((p) => p.dispute_status === 'lost') ? BANK_GAVE : ALL_BACK, at: null };
  const waits = left.filter((p) => views.payoutState(p) !== 'paid_out');
  if (!waits.length) {
    const at = left.map((p) => p.transfer_completed_at).filter(Boolean).sort().pop() || null;
    return { key: 'sent', text: at ? `Sent ${dayText(local(at))}` : 'Sent', at };
  }
  if (waits.some((p) => views.payoutState(p) === 'disputed')) return { key: 'disputed', text: 'Waits for the bank\'s decision', at: null };
  if (waits.some((p) => String(p.payout_after) === 'infinity')) return { key: 'paused', text: b.problem_status === 'open' ? 'Waits for the case' : LOOKED_AT, at: null };
  if (waits.every((p) => p.in_wallet)) return { key: 'waiting', text: 'On its way to your payout account', at: null };
  const times = waits.flatMap((p) => [p.cooling_off_ends_at, p.payout_after]).map((at) => Date.parse(at)).filter(Number.isFinite);
  const at = times.length ? new Date(Math.max(...times)).toISOString() : null;
  return { key: 'waiting', text: at && Date.parse(at) > Date.now() ? `From ${dayText(local(at))}` : 'Goes out next', at };
}

function homeOf(b, index, day, share, payments) {
  const base = { id: b.id, label: `Home ${letter(index)}`, visit_text: words.visitText(b, false), basis_text: share?.text || null, paid_cents: null, refunded_cents: 0, fee_cents: null, card_fee_cents: null, net_cents: null, tax_cents: null, tax_withheld_cents: 0, tax_by: null, final: false, counted: false };
  const paid = PAID.includes(b.status) && payments.length > 0;
  // Stopped work has no price until one is agreed or support decides.
  if (!paid && b.started_at && b.proposal?.case?.stopped && b.problem_status === 'open') return { ...base, state: NO_PRICE, payout: { key: 'none', text: 'Not paid yet', at: null } };
  if (b.status === 'refunded') {
    const total = add(payments, 'amount_total');
    return { ...base, state: 'Refunded', paid_cents: total, refunded_cents: total, fee_cents: 0, card_fee_cents: 0, net_cents: 0, final: true, counted: true, payout: payoutOf(payments, day, b) };
  }
  if (!share) return null;
  // Nobody can say yet what its crew gets (money.keptOf): no number at all, in no sum, and said on its own line.
  if (paid && share.unknown) return { ...base, state: money.WORKING[share.unknown], tax_by: share.tax_by, working: true, payout: { key: 'none', text: money.WORKING[share.unknown], at: null } };
  const total = paid ? add(payments, 'amount_total') : b.price_cents;
  return { ...base, state: paid ? 'Paid' : words.crewHome(b, day, { money: false }).label, paid_cents: total, refunded_cents: total - share.pays_cents, fee_cents: share.fee_cents - share.card_fee_cents, card_fee_cents: share.card_fee_cents, net_cents: share.net_cents, tax_withheld_cents: share.tax_withheld_cents, tax_by: share.tax_by,
    // After a refund the tax isn't worked out anew yet, so nothing is said about it.
    tax_cents: total === share.pays_cents ? b.tax_cents : null, final: Boolean(share.taken), counted: paid, payout: payoutOf(paid ? payments : [], day, b) };
}

const DELAYED = ['paused', 'disputed'];
const waitsFor = (late) => {
  const banks = late.filter((one) => one.payout.key === 'disputed').length;
  const looked = late.filter((one) => one.payout.text === LOOKED_AT).length;
  return [late.length > banks + looked ? 'a case' : null, banks ? 'a bank\'s dispute' : null, looked ? 'a look by Pantopus' : null].filter(Boolean).join(' and ');
};
/** Either can end with money going back, so nothing here says that what waits is the crew's. */
const untilSettled = (late, held) => {
  const what = waitsFor(late);
  const both = what.includes(' and ');
  return `${m(held)} waits until ${what} ${both ? 'are' : 'is'} settled. What goes out depends on how ${both ? 'they end' : 'it ends'}.`;
};

/**
 * Whose money is in the sums: the homes that paid, and before any has (`estimate`) every one with a price that is still of this day. The page, the
 * spreadsheet and the results (./results.js, ./worth.js) all take it from here, so one that moved to another date (./moved.js) is in none of them, nor one
 * that isn't on the route yet: the same as in the day's money (./money.js, summary). One that did both counts as moved.
 */
const inSums = (homes, estimate) => homes.filter((one) => (estimate ? one.net_cents !== null && !one.moved_text && !one.not_on_route : one.counted));
/** The homes an estimate leaves out because they aren't on the route yet, in words: { n, text }. Never why. */
const notYet = (homes) => { const n = homes.filter((one) => one.not_on_route && !one.moved_text && one.net_cents !== null).length; return n ? { n, text: `${homesText(n)} ${n === 1 ? 'isn\'t' : 'aren\'t'} on the route yet` } : null; };

/** The homes that are in no sum because nobody can say yet what their crew gets: { homes, text, all }, or null. `all`: no other home has paid, so there is no sum to show. */
const stillWorking = (homes) => { const n = homes.filter((one) => one.working).length; return n ? { homes: n, text: money.workingText(n), all: !homes.some((one) => one.counted) } : null; };

/** Pure: the statement of `homes`, as they come from homeOf. */
function statementOf(day, homes) {
  const working = stillWorking(homes);
  // One that is being worked out has paid.
  const nobodyPaid = !working && !homes.some((one) => one.counted);
  const counted = inSums(homes, nobodyPaid);
  const late = counted.filter((one) => DELAYED.includes(one.payout.key) && one.net_cents > 0);
  const held = add(late, 'net_cents');
  const net = add(counted, 'net_cents') - held;
  const open = nobodyPaid ? [] : homes.filter((one) => !one.counted && !one.working);
  const lines = [
    { key: 'paid', label: nobodyPaid ? 'Homes will pay' : 'Homes paid', amount_cents: add(counted, 'paid_cents') },
    { key: 'refunded', label: 'Went back to homes', amount_cents: -add(counted, 'refunded_cents') },
    { key: 'fee', label: 'Pantopus fees', amount_cents: -add(counted, 'fee_cents') },
    { key: 'card_fee', label: 'Card fees you pay', amount_cents: -add(counted, 'card_fee_cents') },
    { key: 'tax', label: 'Sales tax, collected by Pantopus', amount_cents: -add(counted, 'tax_withheld_cents') },
    { key: 'delayed', label: 'Waits', amount_cents: -held },
  ].filter((line) => line.key === 'paid' || line.amount_cents !== 0);
  if (lines.reduce((sum, line) => sum + line.amount_cents, 0) !== net) throw store.unavailable('statement', new Error('the lines do not add up'));
  const going = counted.filter((one) => one.net_cents > 0 && !DELAYED.includes(one.payout.key));
  const sent = going.filter((one) => one.payout.key === 'sent');
  const next = going.filter((one) => one.payout.key === 'waiting');
  const first = next.map((one) => one.payout).filter((p) => p.at && Date.parse(p.at) > Date.now()).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0];
  const key = nobodyPaid ? 'estimate' : late.length ? 'delayed' : next.length ? (sent.length ? 'on_its_way' : 'waiting') : working ? (sent.length ? 'on_its_way' : 'waiting') : 'paid_out';
  const when = nobodyPaid ? ['Nothing is paid yet. These are estimates.', notYet(homes) && `${notYet(homes).text}, and ${notYet(homes).n === 1 ? 'isn\'t' : 'aren\'t'} counted here.`].filter(Boolean).join(' ') : sent.length && next.length ? `${m(add(sent, 'net_cents'))} is sent. The rest ${first ? `goes to your payout account ${first.text.replace(/^F/, 'f')}` : 'goes out next'}.`
    : next.length ? (first ? `Goes to your payout account ${first.text.replace(/^F/, 'f')}.` : 'Goes to your payout account next.') : sent.length ? 'Sent to your payout account. Your bank decides when it lands.' : late.length ? untilSettled(late, held) : working && !counted.length ? working.text : 'Nothing goes out for this day.';
  // Inside what the crew gets only where it collects the tax itself. What Pantopus collects has its own line above.
  const taxed = counted.filter((one) => one.tax_cents > 0 && one.tax_by !== 'pantopus');
  return {
    title: day.title, visit_text: rules.formatDay(day.service_date, { long: true }), state: { key, title: nobodyPaid ? 'Estimated payout' : working ? 'Your payout so far' : 'Your payout', amount_cents: net, text: when },
    lines: [...lines, { key: 'net', label: nobodyPaid ? 'You\'d get' : 'You get', amount_cents: net }],
    tax: taxed.length ? { amount_cents: add(taxed, 'tax_cents'), text: `${m(add(taxed, 'tax_cents'))} of sales tax is inside this. ${require('./workTax').note(taxed.map((one) => one.tax_by))}${counted.some((one) => one.refunded_cents > 0) ? ' Homes that got money back aren\'t in it.' : ''}` } : null,
    delayed: late.length ? { amount_cents: held, text: `${m(held)} waits for ${waitsFor(late)}. ${counted.length > late.length && !late.some((one) => one.payout.text === LOOKED_AT) ? 'The other homes aren\'t affected.' : ''}`.trim(), homes: late.map((one) => one.id) } : null,
    open: open.length || working ? { homes: open.length, amount_cents: add(open, 'paid_cents'), text: [open.length ? `${homesText(open.length)} ${open.length === 1 ? 'hasn\'t' : 'haven\'t'} paid yet, and ${open.length === 1 ? 'isn\'t' : 'aren\'t'} counted here.` : null, working?.text].filter(Boolean).join(' ') } : null,
    working,
    homes,
  };
}

async function mustSeeMoney(businessId, userId) {
  const { crewAccess } = require('./days');
  if (!/^[0-9a-f-]{36}$/i.test(String(businessId)) || !(await crewAccess(businessId, userId)).hasAccess) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find that business.');
  const may = await Promise.all(['profile.edit', 'finance.view'].map((permission) => crewAccess(businessId, userId, permission)));
  if (!may.some((one) => one.hasAccess)) throw new CrewDayError(403, 'NOT_ALLOWED', 'You can\'t see money here. Ask the owner if you need to.');
}
const wrong = (message, field) => new CrewDayError(422, 'VALIDATION', message, { field });
const four = ({ original: one }) => ({ before_tax_cents: one.work_cents, commission_cents: one.commission_cents, card_cents: one.business_processing_cents, keeps_cents: one.work_cents - one.commission_cents - one.business_processing_cents });
/**
 * POST /business/:id/keeps { service, tax_rate_bp, price_convention, prices: [{ key, cents }] }: what this crew keeps of each price while it types it, from a customer new to it and from its own.
 * Before sales tax, whoever sends that in; the card's fee is on the whole sum, tax included. An estimate: the tax is each home's own, and the card's fee is known once it was charged. Keeps nothing.
 */
async function keepsOf(businessId, userId, body = {}) {
  await mustSeeMoney(businessId, userId);
  const { tax_rate_bp: rate, price_convention: how = 'tax_inside', prices } = body;
  if (!rules.SERVICE_KEYS.includes(body.service)) throw wrong('Pick a service.', 'service');
  if (!['tax_inside', 'tax_added'].includes(how)) throw wrong('Say whether the sales tax is inside your prices.', 'price_convention');
  if (!Number.isInteger(rate) || rate < 0 || rate > 1500) throw wrong('Enter the sales tax.', 'tax_rate_bp');
  if (!Array.isArray(prices) || !prices.length || prices.length > 10) throw wrong('Send 1 to 10 prices.', 'prices');
  const { addTax } = require('../businessMoney/visitTax');
  const { splitVisit } = require('../businessMoney/refunds');
  const { ofQuote } = require('../businessMoney/chargePosition');
  const stripe = require('../../stripe/stripeService');
  const answers = await Promise.all(prices.map(async (price, i) => {
    const cents = price?.cents;
    if (!Number.isSafeInteger(cents) || cents <= 0 || cents > 99999999) throw wrong('Enter a price.', `prices.${i}.cents`);
    const split = how === 'tax_added' ? addTax(cents, rate) : splitVisit(cents, rate);
    const [work, tax] = how === 'tax_added' ? [cents, split?.tax_cents] : [split?.work, cents - split?.work];
    const of = async (basis) => {
      const priced = await stripe.priceSale({ businessUserId: businessId, soldType: 'invoice', amountCents: work, taxCents: tax, basis, taxCollectedBy: 'crew' });
      const position = priced.amountToPayeeCents < 0 ? null : ofQuote({ terms: { tax_cents: tax }, ...priced });
      // So small that the fees are more than the price.
      return position ? four(position) : null;
    };
    return { key: String(price.key ?? i).slice(0, 60), new_customer: await of('pantopus'), own_customer: await of('own') };
  }));
  return { estimate: true, note: 'Before sales tax. An estimate.', prices: answers };
}
/** The day, for somebody who may see its money. */
async function openFor(dayId, userId) {
  const day = await store.getDay(dayId, { kind: 'offer' });
  await require('./days').requireCrew(day, userId);
  await mustSeeMoney(day.business_user_id, userId);
  return day;
}

/** The statement of a day whose homes are read already. */
async function of(day, rows) {
  await require('./debits').mark(rows.filter(b => b.status === 'done' && b.bank_debit === undefined));
  const { payments, shares } = await money.sharesOf(day, rows);
  const paidBy = (b) => payments.get(String(b.id)) || [];
  await require('../businessStatement').markInWallet(day.business_user_id, [...payments.values()].flat());
  const homes = rows.map((b, index) => (rules.COMMITTED.includes(b.status) || (b.status === 'refunded' && paidBy(b).length) ? homeOf(b, index, day, shares.get(String(b.id)), paidBy(b)) : null)).filter(Boolean);
  // On another date by now: in no estimate of this one until its work is done (./moved.js).
  for (const one of homes) { const b = rows.find((row) => row.id === one.id); one.moved_text = require('./moved').later(b, day) ? require('./moved').text(b, day) : null; one.not_on_route = rules.notHeld(b); }
  return { ...statementOf(day, homes), payout_note: await require('./payouts').noteFor(day, [...payments.values()].flat()) };
}

/** What waits, for somebody who sees the day's money and can't open its homes: how much, never what for. Their results (./results.js) say the same. */
const waitsOnly = (delayed) => `${m(delayed.amount_cents)} waits.`;

/**
 * Pure: the statement for somebody who sees the day's money and can't open its homes (days.opensHomes). What may be in it is named here, so a
 * field that is added above stays out until it is named too. Of how a visit goes it says only whether it is paid, and of money that waits or went
 * back only that: whether for a case, a bank or Pantopus is the home's affair. Of the keys the apps know, "paused" promises nothing. The apps' lists
 * need an `id` of its own for each home: this one is its letter's, and `homes_open: false` says that it opens nothing. Nobody else's answer has that field.
 * When money goes out follows the minute of the charge: here `at` is the date alone.
 */
const SUMS = ['label', 'basis_text', 'paid_cents', 'refunded_cents', 'fee_cents', 'card_fee_cents', 'net_cents', 'tax_cents', 'tax_withheld_cents', 'tax_by', 'final', 'counted'];
const SAID = ['Paid', 'Refunded', NO_PRICE];
// Who can't open the homes never reads that somebody looks at one.
const saidOf = (one) => (one.working ? { working: true, state: money.WORKING.cost_open, payout: { key: 'none', text: money.WORKING.cost_open, at: null } } : {});
const only = (keys, from) => from && Object.fromEntries(keys.map((key) => [key, from[key]]));
function sumsOnly(statement, timezone) {
  const dayOf = (at) => at && DateTime.fromISO(at, { zone: timezone }).toISODate();
  const { state, delayed } = statement;
  const waits = delayed && waitsOnly(delayed);
  // Where nothing else is sent or due, the day's own sentence (untilSettled) says what it waits for.
  const alone = delayed && !statement.homes.some((one) => one.counted && one.net_cents > 0 && ['sent', 'waiting'].includes(one.payout.key));
  return {
    ...only(['title', 'visit_text', 'payout_note'], statement),
    state: { ...only(['key', 'title', 'amount_cents', 'text'], state), ...(alone ? { text: `${waits} What goes out depends on how it ends.` } : {}) },
    lines: statement.lines.map((line) => only(['key', 'label', 'amount_cents'], line)),
    tax: only(['amount_cents', 'text'], statement.tax),
    delayed: delayed && { amount_cents: delayed.amount_cents, text: waits, homes: [] },
    open: only(['homes', 'amount_cents', 'text'], statement.open),
    working: statement.working,
    homes_open: false,
    homes: statement.homes.map((one) => ({ id: one.label.toLowerCase().replace(' ', '-'), ...only(SUMS, one),
      payout: DELAYED.includes(one.payout.key) ? { key: 'paused', text: 'Waits', at: null } : { ...only(['key', 'text'], one.payout), at: dayOf(one.payout.at), ...(one.payout.text === BANK_GAVE ? { text: ALL_BACK } : {}) },
      state: SAID.includes(one.state) ? one.state : 'Not paid yet', moved_text: one.moved_text && 'Moved to another day', ...saidOf(one) })),
  };
}

async function read(dayId, userId) {
  const day = await openFor(dayId, userId);
  const opens = await require('./days').opensHomes(day, userId);
  const rows = (await store.bookingsByDay([day.id])).get(String(day.id));
  const whole = await of(day, rows);
  return { day, opens, whole, statement: opens ? whole : sumsOnly(whole, day.timezone) };
}

const dollars = (cents) => (cents === null ? '' : `${cents < 0 ? '-' : ''}${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, '0')}`);
const cell = (value) => require('../businessStatement').csvCell(value);
/** The homes as a spreadsheet, and a last row with what is counted, by the `whole` statement. Without `opens` there is no column for the visits. */
function csvOf({ day, statement, whole, opens }) {
  const rows = [['Home', 'Visit', 'State', 'Paid', 'Went back', 'Pantopus fee', 'Card fee', 'Sales tax collected by Pantopus', 'You get', 'Sales tax inside', 'Payout', 'Estimate'],
    ...statement.homes.map((one) => [one.label, one.visit_text, one.state, ...(one.working ? Array(7).fill('') : [dollars(one.paid_cents), dollars(one.refunded_cents), dollars(one.fee_cents), dollars(one.card_fee_cents), dollars(one.tax_withheld_cents), dollars(one.net_cents), dollars(one.tax_by === 'pantopus' ? 0 : one.tax_cents)]), one.payout.text, one.final || one.working ? '' : 'yes'])];
  const estimate = statement.state.key === 'estimate';
  const counted = inSums(whole.homes, estimate);
  const moved = estimate ? whole.homes.filter((one) => one.moved_text && one.net_cents !== null).length : 0;
  const off = estimate ? notYet(whole.homes)?.n : 0;
  const without = [moved ? `${homesText(moved)} that moved to another day` : null, off ? `${homesText(off)} that ${off === 1 ? 'isn\'t' : 'aren\'t'} on the route yet` : null].filter(Boolean).join(' and ');
  const worked = stillWorking(whole.homes);
  rows.push([estimate ? `All homes, estimated${without ? `, without ${without}` : ''}` : `Homes that paid${worked ? `, without ${homesText(worked.homes)} still being worked out` : ''}`, '', '', ...['paid_cents', 'refunded_cents', 'fee_cents', 'card_fee_cents', 'tax_withheld_cents', 'net_cents'].map((key) => dollars(add(counted, key))), dollars(statement.tax?.amount_cents ?? 0), statement.delayed ? `${dollars(statement.delayed.amount_cents)} waits` : '', '']);
  return { name: `crew-day-${day.service_date}.csv`, text: `${rows.map((row) => (opens ? row : row.toSpliced(1, 1)).map(cell).join(',')).join('\r\n')}\r\n` };
}

module.exports = { read, of, mustSeeMoney, keepsOf, statementOf, sumsOnly, waitsOnly, csvOf, inSums };
