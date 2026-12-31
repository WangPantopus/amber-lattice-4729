'use strict';

/**
 * Money that was put aside before it is promised: a crew's season credits and a sponsor's (docs/product/crew-day/README.md). ./seasonPlan.js and
 * ./sponsors.js set a fund up; everything a home, a crew and the clock have to do with one is here.
 *
 *  - A place is offered only when its money is in the fund and set aside. The database refuses what isn't there.
 *  - One credit for a visit whoever pays it, one for a home and one for a person in each fund. Nobody of the crew's own team gets one.
 *  - It changes no price, no hold and no charge, and it is no permission to charge. It goes back to the card once the visit is paid and the
 *    time to report a problem is over (./creditBank.js).
 *  - Whoever pays is named. They get no address and no list of homes, and nothing that orders crews or days reads a fund.
 *  - What was promised stays promised, also when whoever pays takes the money back: then Pantopus covers it.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const creditBank = require('./creditBank');
const rules = require('./rules');
const store = require('./store');
const switches = require('./switches');

const { CrewDayError } = rules;
const PART = { season: 'season_plan', sponsor: 'sponsor' };
/** A server that asked the bank and went away: another one may ask after this long. */
const STALE_MS = 15 * 60 * 1000;

const DAYS_AFTER = 45;
/** How a reason begins when staff took a credit away for good. */
const FRAUD = 'fraud';
const LIVE = ['claimed', 'used', 'reversed'];
const m = (cents) => rules.formatMoney(cents);
const nowIso = () => new Date().toISOString();

const partsOn = () => Object.keys(PART).filter((kind) => switches.on(PART[kind]));
const on = () => partsOn().length > 0;
/** Whether a credit could be paid at all. Without that none is promised. */
const mayPromise = () => creditBank.RULES.agreed === true;

const WORDS = {
  CREW_DAY_FUND_GONE: [404, 'NOT_FOUND', 'We couldn\'t find this budget.'],
  CREW_DAY_FUND_EMPTY: [409, 'FUND_EMPTY', 'There isn\'t enough money left in this budget.'],
  CREW_DAY_FUND_STOPPED: [409, 'FUND_STOPPED', 'This budget takes nothing new.'],
  CREW_DAY_FUND_FULL: [409, 'FUND_FULL', 'That is more homes than this budget is for.'],
  CREW_DAY_FUND_PROMISED: [409, 'FUND_PROMISED', 'A home still has a promised credit from it. It can end once that visit is paid or called off.'],
  CREW_DAY_FUND_CLOSED: [409, 'FUND_CLOSED', 'This budget has ended.'],
  CREW_DAY_FUND_REF_USED: [409, 'REFERENCE_USED', 'This reference is written down already with another amount.'],
  CREW_DAY_CREDIT_TWICE: [409, 'CREDIT_TWICE', 'This home already had a credit from this budget.'],
  CREW_DAY_CREDIT_STATE: [409, 'CREDIT_CHANGED', 'This credit has changed. Look at it again.'],
  CREW_DAY_CREDIT_GONE: [404, 'NOT_FOUND', 'We couldn\'t find this credit.'],
  CREW_DAY_CYCLE_CHANGED: [409, 'CYCLE_CHANGED', 'This month is written down already in another way.'],
  crew_day_season_cycle_one_plan: [409, 'PLAN_TWICE', 'This location already has a paid plan for this time.'],
};
async function call(fn, args) {
  const { data, error } = await supabaseAdmin.rpc(fn, args);
  if (!error) return data;
  const known = Object.keys(WORDS).find((name) => error.message?.includes(name));
  if (known) throw new CrewDayError(...WORDS[known]);
  throw store.unavailable(fn, error);
}
const read = async (query, where) => { const { data, error } = await query; if (error) throw store.unavailable(where, error); return data; };
const move = (fundId, kind, cents, ref, { actor = null, note = null } = {}) => call('crew_day_fund_move', { p_fund: fundId, p_kind: kind, p_cents: cents, p_ref: ref, p_actor: actor, p_note: note });
const set = (fundId, state, reason = null) => call('crew_day_fund_set', { p_fund: fundId, p_state: state, p_reason: reason });
const end = (creditId, to, reason = null, back = null, actor = null) => call('crew_day_credit_end', { p_credit: creditId, p_to: to, p_reason: reason, p_back: back, p_actor: actor });
const freeOf = (fund) => fund.funded_cents + fund.covered_cents - fund.returned_cents - fund.cost_cents - fund.held_cents - fund.used_cents;

/** A number of homes a day has credits for: all of them, or none and why. */
async function places(fundId, dayId, homes, actor) {
  if (homes > 0 && !mayPromise()) throw new CrewDayError(409, 'CREDITS_NOT_READY', 'Credits can\'t be given yet.');
  return call('crew_day_credit_places', { p_fund: fundId, p_day: dayId, p_places: homes, p_actor: actor });
}

// ── Who has one ────────────────────────────────────────────────

const code = (...parts) => crypto.createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 40);
const homeKey = (b) => code('home', b.home_id || b.address_key);
const personKey = (b) => (b.household_user_id ? code('person', b.household_user_id) : code('email', String(b.contact_email || '').trim().toLowerCase()));
/** A visit that a place may go to: reserved, not begun, worth at least the credit, and not the crew's own people. */
const mayHave = (b, credit) => ['booked', 'new_dates'].includes(b.status) && !b.started_at && !rules.asking(b) && b.price_cents >= credit.home_cents && Boolean(b.address_key || b.home_id);

/** The funds that still have a free place on this day, a sponsor's first. */
async function openOn(dayId) {
  const parts = partsOn();
  if (!parts.length || !mayPromise()) return [];
  const rows = await read(supabaseAdmin.from('CrewDayCredit').select('id, fund_id, home_cents, crew_cents, fund:fund_id!inner(id, kind, state, payer_name)').eq('crew_day_id', dayId).eq('state', 'open').eq('fund.state', 'funded').in('fund.kind', parts).limit(1000), 'funds_open');
  const byFund = new Map();
  for (const row of rows) { const one = byFund.get(row.fund_id) || { ...row.fund, home_cents: row.home_cents, crew_cents: row.crew_cents, left: 0 }; one.left += 1; byFund.set(row.fund_id, one); }
  return [...byFund.values()].sort((a, b) => Number(b.kind === 'sponsor') - Number(a.kind === 'sponsor'));
}

/** Gives a visit that was reserved one of its day's places, or nothing. Safe to ask again: a visit has one. */
async function claim(day, booking) {
  for (const fund of await openOn(day.id)) {
    if (!mayHave(booking, fund)) continue;
    // eslint-disable-next-line no-await-in-loop -- one or two funds
    if (booking.household_user_id && (await require('./days').crewAccess(day.business_user_id, booking.household_user_id)).hasAccess) return null;
    // Taken away by staff: neither this home nor this person gets another one from the same fund.
    const gone = await read(supabaseAdmin.from('CrewDayCredit').select('id').eq('fund_id', fund.id).eq('state', 'released').like('reason', `${FRAUD}:%`).or(`home_key.eq.${homeKey(booking)},person_key.eq.${personKey(booking)}`).limit(1), 'credit_gone'); // eslint-disable-line no-await-in-loop
    if (gone.length) continue;
    try {
      const [mine] = await call('crew_day_credit_claim', { p_fund: fund.id, p_booking: booking.id, p_home_key: homeKey(booking), p_person_key: personKey(booking) }); // eslint-disable-line no-await-in-loop
      if (mine) return mine;
    } catch (err) {
      if (err.code !== 'CREDIT_TWICE') throw err;
    }
  }
  return null;
}
/** Right after a home reserved. It never fails the reservation: what is missed here, the clock finds, the earliest home first. */
async function reserved(day, booking) {
  if (!on()) return;
  await claim(day, booking).catch((err) => logger.warn('crewDay.credit_next_run', { bookingId: booking.id, error: err.message }));
}

// ── What each side reads ───────────────────────────────────────

const byWhom = (fund) => (fund.kind === 'sponsor' ? `paid by ${fund.payer_name}` : 'paid by Pantopus with this crew\'s plan');
const NAMED = 'It doesn\'t change which crews or days you see, and whoever pays it gets no address.';
/** On an invitation: { cents, left, payer_name, text, note } of the fund a next home would get, or null. */
async function offerOn(day) {
  if (!on() || !['open', 'in_progress'].includes(day.status)) return null;
  const [fund] = await openOn(day.id);
  if (!fund) return null;
  return { cents: fund.home_cents, left: fund.left, payer_name: fund.kind === 'sponsor' ? fund.payer_name : null, text: `${m(fund.home_cents)} back for the next ${fund.left === 1 ? 'home' : `${fund.left} homes`} that reserve${fund.left === 1 ? 's' : ''}, ${byWhom(fund)}.`,
    note: `Your card is held and charged for the full price. The credit goes back to it after your visit is paid. ${NAMED}` };
}
const HOME_TEXT = {
  claimed: (c) => `${m(c.home_cents)} goes back to what you paid with after your visit is paid and the time to report a problem is over, ${byWhom(c.fund)}.`,
  used: (c) => (c.home_sent_at ? `${m(c.home_cents)} went back to what you paid with, ${byWhom(c.fund)}. Your bank decides when it shows.` : `${m(c.home_cents)} is on its way back to what you paid with, ${byWhom(c.fund)}.`),
  reversed: (c) => (c.reason === 'refunded' ? 'Your whole payment went back, so there is no credit on top.' : null),
};
/** On a home's own page: { state, cents, payer_name, text, note } or null. */
async function ofVisit(booking) {
  if (!on()) return null;
  const credit = await read(supabaseAdmin.from('CrewDayCredit').select('*, fund:fund_id(kind, payer_name)').eq('booking_id', booking.id).in('state', LIVE).maybeSingle(), 'funds_visit');
  const text = credit && HOME_TEXT[credit.state](credit);
  return text ? { state: credit.state === 'used' ? (credit.home_sent_at ? 'sent' : 'on_its_way') : credit.state === 'claimed' ? 'promised' : 'none', cents: credit.home_cents, payer_name: credit.fund.kind === 'sponsor' ? credit.fund.payer_name : null, text,
    note: credit.state === 'claimed' ? `Your card is still held and charged for the full price. ${NAMED}` : null } : null;
}
/** On the crew's day, one line for each fund: counts and sums, never which home. `money` false: without the bonus. */
async function ofDay(day, { money = true } = {}) {
  if (!on()) return [];
  const rows = await read(supabaseAdmin.from('CrewDayCredit').select('state, home_cents, crew_cents, crew_sent_at, fund_id, fund:fund_id!inner(id, kind, state, payer_name)').eq('crew_day_id', day.id).neq('state', 'released').in('fund.kind', partsOn()).limit(1000), 'funds_day');
  const out = new Map();
  for (const row of rows) {
    const one = out.get(row.fund_id) || { kind: row.fund.kind, payer_name: row.fund.kind === 'sponsor' ? row.fund.payer_name : null, home_cents: row.home_cents, crew_cents: row.crew_cents, places: 0, taken: 0, given: 0, bonus_sent_cents: 0 };
    one.places += 1; if (row.state !== 'open') one.taken += 1; if (row.state === 'used') { one.given += 1; if (row.crew_sent_at) one.bonus_sent_cents += row.crew_cents; }
    out.set(row.fund_id, one);
  }
  return [...out.values()].map((one) => ({ ...one, crew_cents: money ? one.crew_cents : null, bonus_sent_cents: money ? one.bonus_sent_cents : null,
    text: `${one.kind === 'sponsor' ? `${one.payer_name} pays` : 'Your plan pays'} ${m(one.home_cents)} back to ${one.places === 1 ? 'one home' : `each of ${one.places} homes`}. ${one.taken} of ${one.places} taken.`,
    note: `${money && one.crew_cents ? `You get ${m(one.crew_cents)} more for each of these homes, once its visit is paid out to you. ` : ''}Homes pay your full price, and your share stays as it is.` }));
}

// ── The clock ──────────────────────────────────────────────────

const payable = (p) => ['captured_hold', 'transfer_scheduled', 'transfer_pending', 'transferred', 'refunded_partial'].includes(p.payment_status) || Boolean(p.captured_at);
/** Paid, with no case, no dispute and no hold, and the time to report a problem over. */
function settled(booking, payments, now = Date.now()) {
  if (booking.status !== 'paid' || booking.problem_status === 'open' || !payments.length) return false;
  return payments.every((p) => payable(p) && (!p.dispute_status || ['won', 'warning_closed'].includes(p.dispute_status)) && String(p.payout_after) !== 'infinity'
    && [p.cooling_off_ends_at, p.payout_after].filter(Boolean).every((at) => Date.parse(at) <= now));
}
const wentBack = (booking, payments) => booking.status === 'refunded' || (payments.length > 0 && payments.every((p) => (p.refunded_amount || 0) >= p.amount_total));
/** The payment that a credit goes back to: the one with most left on it. Null where none has enough. */
const payingBack = (credit, payments) => payments.filter((p) => p.stripe_payment_intent_id && p.amount_total - (p.refunded_amount || 0) >= credit.home_cents).sort((a, b) => (b.amount_total - (b.refunded_amount || 0)) - (a.amount_total - (a.refunded_amount || 0)))[0] || null;

/** One server at a time asks the bank for a credit. Null: another one does. */
async function take(credit, now = Date.now()) {
  const rows = await read(supabaseAdmin.from('CrewDayCredit').update({ asked_at: new Date(now).toISOString(), updated_at: nowIso() }).eq('id', credit.id).eq('state', 'used').or(`asked_at.is.null,asked_at.lt.${new Date(now - STALE_MS).toISOString()}`).select('*'), 'credit_take');
  return rows[0] || null;
}
const note = (credit, fields) => read(supabaseAdmin.from('CrewDayCredit').update({ ...fields, updated_at: nowIso() }).eq('id', credit.id).eq('state', 'used').select('*').maybeSingle(), 'credit_note');

/** Sends what a used credit still owes. A part the bank gave no answer about keeps its mark, and is looked for before it is asked again. */
async function pay(credit, day, payments) {
  const mine = await take(credit);
  if (!mine) return 0;
  let sent = 0;
  if (!mine.home_sent_at) {
    const payment = payingBack(mine, payments);
    if (payment) { await note(mine, { home_ref: await creditBank.toHome(mine, payment), home_sent_at: nowIso() }); sent += 1; }
  }
  if (mine.crew_cents > 0 && !mine.crew_sent_at) {
    // The bonus goes after the visit's own payout: a crew whose money is looked at gets none meanwhile.
    const views = require('../businessMoney/paymentViews');
    await require('../businessStatement').markInWallet(day.business_user_id, payments);
    const account = payments.every((p) => views.payoutState(p) === 'paid_out') ? await read(supabaseAdmin.from('StripeAccount').select('stripe_account_id').eq('user_id', day.business_user_id).eq('payouts_enabled', true).maybeSingle(), 'credit_account') : null;
    if (account) { await note(mine, { crew_ref: await creditBank.toCrew(mine, account.stripe_account_id), crew_sent_at: nowIso() }); sent += 1; }
  }
  await note(mine, { asked_at: null });
  return sent;
}

/** Takes a used credit back: `reason` refunded, or what staff wrote. The home's part is back only when the whole payment went back to its card. */
async function reverse(credit, day, payments, { reason, refunded, actor = null }) {
  const mine = await take(credit);
  if (!mine) throw new CrewDayError(409, 'TRY_AGAIN', 'This credit is being paid at this moment. Try again in a few minutes.');
  // An answer that got lost: what is out is out.
  const out = mine.home_sent_at && (mine.crew_sent_at || !mine.crew_cents) ? {} : (await Promise.all((payments.length ? payments : [null]).map((p) => creditBank.look(mine, p)))).reduce((all, one) => ({ home: all.home || one.home, crew: all.crew || one.crew }), {});
  const homeOut = Boolean(mine.home_sent_at || out.home);
  const crewRef = mine.crew_ref || out.crew || null;
  if (homeOut !== Boolean(mine.home_sent_at) || crewRef !== mine.crew_ref) await note(mine, { ...(homeOut && !mine.home_sent_at ? { home_ref: out.home, home_sent_at: nowIso() } : {}), ...(crewRef && !mine.crew_ref ? { crew_ref: crewRef, crew_sent_at: nowIso() } : {}) });
  const back = (homeOut && !refunded ? 0 : mine.home_cents) + (crewRef ? await creditBank.fromCrew({ ...mine, crew_ref: crewRef }) : mine.crew_cents);
  return end(mine.id, 'reversed', reason, back, actor);
}

/** Pure: what becomes of a claimed or used credit now: keep, open, released, used, pay, reverse. */
function nextOf(credit, booking, day, payments, now = Date.now()) {
  if (credit.state === 'claimed') {
    if (booking && wentBack(booking, payments)) return 'released';
    if (!booking || rules.ENDED.includes(booking.status) || rules.doneFree(booking)) return day && ['open', 'in_progress'].includes(day.status) ? 'open' : 'released';
    return settled(booking, payments, now) ? 'used' : 'keep';
  }
  if (booking && wentBack(booking, payments)) return 'reverse';
  if (!booking) return 'keep';
  const owes = !credit.home_sent_at || (credit.crew_cents > 0 && !credit.crew_sent_at);
  return owes && settled(booking, payments, now) ? 'pay' : 'keep';
}

async function step(credit, booking, day) {
  const payments = booking ? (await require('./money').paymentsOf([booking])).get(String(booking.id)) || [] : [];
  const next = nextOf(credit, booking, day, payments);
  if (next === 'open' || next === 'released') { await end(credit.id, next, 'the visit ended'); return next; }
  if (next === 'reverse') { await reverse(credit, day, payments, { reason: 'refunded', refunded: true }); return 'reversed'; }
  if (next === 'keep') return null;
  const used = next === 'used' ? await end(credit.id, 'used') : credit;
  return await pay(used, day, payments) || next === 'used' ? 'paid' : null;
}

const later = new Set();
/**
 * With Crew Day's charges, every ten minutes. Places nobody has on a day that is over are free again; a visit that reserved while a place was
 * free and got none gets it now, the earliest first; then each credit goes on. A switch that is off stops all of it: to end an offer and keep
 * what was promised, stop the fund.
 */
async function run() {
  const result = { credits_claimed: 0, credits_paid: 0, credits_reversed: 0, credits_freed: 0 };
  if (!on()) return result;
  const clock = require('./clock');
  const kinds = partsOn();
  const open = await clock.everyRow(() => supabaseAdmin.from('CrewDayCredit').select('id, crew_day_id, fund:fund_id!inner(kind)').eq('state', 'open').in('fund.kind', kinds), 'credits_open');
  const days = await store.daysById(open.map((c) => c.crew_day_id));
  for (const c of open) {
    const day = days.get(String(c.crew_day_id));
    if (day && ['open', 'in_progress', 'draft', 'awaiting_crew', 'pending_review'].includes(day.status)) continue;
    await end(c.id, 'released', 'the day ended'); // eslint-disable-line no-await-in-loop -- few
    result.credits_freed += 1;
  }
  const taking = [...new Set(open.map((c) => String(c.crew_day_id)))].map((id) => days.get(id)).filter((day) => day && ['open', 'in_progress'].includes(day.status));
  if (taking.length && mayPromise()) {
    const rowsOf = await store.bookingsByDay(taking.map((day) => day.id));
    const waiting = taking.flatMap((day) => rowsOf.get(String(day.id)).filter((b) => ['booked', 'new_dates'].includes(b.status) && b.quote_accepted_at).map((booking) => ({ id: booking.id, booking, day }))).sort((a, b) => Date.parse(a.booking.quote_accepted_at) - Date.parse(b.booking.quote_accepted_at));
    const { data: had, error } = await store.inParts(waiting.map((one) => one.id), 100, (some) => supabaseAdmin.from('CrewDayCredit').select('booking_id').in('booking_id', some).in('state', LIVE));
    if (error) throw store.unavailable('credits_had', error);
    const has = new Set((had || []).map((c) => String(c.booking_id)));
    for (const { booking, day } of waiting.filter((one) => !has.has(String(one.id)))) if (await claim(day, booking)) result.credits_claimed += 1; // eslint-disable-line no-await-in-loop -- in their order
  }
  if (!mayPromise()) return result;
  const since = new Date(Date.now() - DAYS_AFTER * 86400000).toISOString();
  const rows = await clock.everyRow(() => supabaseAdmin.from('CrewDayCredit').select('*, fund:fund_id!inner(kind)').in('state', ['claimed', 'used']).in('fund.kind', kinds).or(`state.eq.claimed,used_at.gt.${since},home_sent_at.is.null`), 'credits_run');
  const [visits, onDays] = [new Map(), await store.daysById(rows.map((c) => c.crew_day_id))];
  const { data: found, error } = await store.inParts(rows.map((c) => c.booking_id).filter(Boolean), 100, (some) => supabaseAdmin.from('CrewDayBooking').select('*').in('id', some));
  if (error) throw store.unavailable('credits_visits', error);
  for (const b of found || []) visits.set(String(b.id), b);
  await clock.through('credit', rows, async (credit) => {
    const became = await step(credit, visits.get(String(credit.booking_id)) || null, onDays.get(String(credit.crew_day_id)) || null);
    if (became) result[{ paid: 'credits_paid', reversed: 'credits_reversed' }[became] || 'credits_freed'] += 1;
  }, { ms: 60000, later });
  return result;
}

module.exports = { on, mayPromise, call, read, move, set, end, freeOf, places, claim, reserved, offerOn, ofVisit, ofDay, settled, nextOf, reverse, run, LIVE, FRAUD };
