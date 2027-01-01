'use strict';

/**
 * Money that was put aside before it is promised: a crew's season credits and a sponsor's (docs/product/crew-day/credits-and-ways-to-pay.md). ./seasonPlan.js and
 * ./sponsors.js set a fund up; everything a home, a crew and the clock have to do with one is here.
 *
 *  - A place is offered only when its money is in the fund and set aside. The database refuses what isn't there.
 *  - One credit for a visit whoever pays it, one for a home and one for a person in each fund. Nobody of the crew's own team gets one.
 *  - It changes no price, no hold and no charge, and it is no permission to charge. It goes back to the card once the visit is paid and the
 *    time to report a problem is over (./creditBank.js).
 *  - Whoever pays is named. They get no address and no list of homes, and nothing that orders crews or days reads a fund.
 *  - What was promised stays promised, also when whoever pays takes the money back: then Pantopus covers it.
 */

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
/** A bank can still refuse what it took: for this long it is asked again, this often. */
const REFUSE_DAYS = 30;
/** Most that fail do so within minutes: in the first hour every run looks, on the first day each hour, then four times a day. */
const HOUR = 60 * 60 * 1000;
const lookEvery = (age) => (age < HOUR ? 0 : (age < 24 * HOUR ? HOUR : 6 * HOUR) - STALE_MS);
const NOT_TAKEN = 'card_refused';
/** No payment of the visit has as much left, because money of it went back already. That never gets better by itself. */
const NO_ROOM = 'no_payment_left';
const KEPT = [NOT_TAKEN, NO_ROOM];
/** How a reason begins once staff wrote down how such a credit was settled with its home. */
const BY_STAFF = 'paid by staff';
const GIVEN_UP = 'given up';
const begins = (c, how) => String(c.reason || '').startsWith(`${how}:`);
/** Nothing more is sent to its card: it refused, too little is left on it, or the home gave the credit up. */
const noMore = (c) => KEPT.includes(c.reason) || begins(c, GIVEN_UP) || begins(c, BY_STAFF);
/** Pure: a used credit that only a person can settle: its card refused it, no payment has enough left, or its visit is gone with the crew. */
const toSettle = (c) => c.state === 'used' && !c.home_sent_at && !c.home_ref && !begins(c, GIVEN_UP) && !begins(c, BY_STAFF) && (KEPT.includes(c.reason) || !c.booking_id);
/** Pure: whether the clock still sends something of it by itself. */
const stillSends = (c) => c.state === 'used' && Boolean(c.booking_id) && ((!c.home_sent_at && !noMore(c)) || (c.crew_cents > 0 && !c.crew_sent_at));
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

// Marks made with the server's key: nobody who reads the table can try an address or an email against one, or tell the same home in two funds.
// The first is for new credits; an older key still finds what was given with it.
const marks = (fundId, what) => require('./guests').guestMarks(`fund:${fundId}`, what);
// The address first: one home is one home, whether its member or a guest reserved it.
const homeMarks = (fundId, b) => marks(fundId, `home:${b.address_key || b.home_id}`);
const personMarks = (fundId, { userId, email }) => (userId ? marks(fundId, `person:${userId}`) : email ? marks(fundId, `email:${String(email).trim()}`) : []);
const whoOf = (b) => ({ userId: b.household_user_id, email: b.contact_email });
/** Whether this home or this person had a credit from the fund already, on whichever day, or staff took one away from them. */
async function hadOne(fundId, { booking = null, who }) {
  const [home, person] = [booking ? homeMarks(fundId, booking) : [], personMarks(fundId, who)];
  const either = [home.length && `home_key.in.(${home.join(',')})`, person.length && `person_key.in.(${person.join(',')})`].filter(Boolean);
  if (!either.length) return false;
  return (await read(supabaseAdmin.from('CrewDayCredit').select('id').eq('fund_id', fundId).or(`state.in.(${LIVE.join(',')}),and(state.eq.released,reason.like."${FRAUD}:*")`).or(either.join(',')).limit(1), 'credit_had')).length > 0;
}
const ofCrew = async (day, userId) => Boolean(userId) && (await require('./days').crewAccess(day.business_user_id, userId)).hasAccess;
const worthIt = (b, credit) => b.price_cents >= credit.home_cents && Boolean(b.address_key || b.home_id);
/** A visit that a place may go to: reserved, not begun, worth at least the credit, and not the crew's own people. */
const mayHave = (b, credit) => ['booked', 'new_dates'].includes(b.status) && !b.started_at && !rules.asking(b) && worthIt(b, credit);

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
  const open = await openOn(day.id);
  if (!open.length || await ofCrew(day, booking.household_user_id)) return null;
  for (const fund of open) {
    if (!mayHave(booking, fund)) continue;
    if (await hadOne(fund.id, { booking, who: whoOf(booking) })) continue; // eslint-disable-line no-await-in-loop -- one or two funds
    try {
      const [mine] = await call('crew_day_credit_claim', { p_fund: fund.id, p_booking: booking.id, p_home_key: homeMarks(fund.id, booking)[0], p_person_key: personMarks(fund.id, whoOf(booking))[0] || homeMarks(fund.id, booking)[0] }); // eslint-disable-line no-await-in-loop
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
/**
 * On an invitation, and beside a home's price (`booking`): { cents, left, payer_name, text, note } of the credit it would get, or null. Who is known never reads of one
 * they can't have: the crew's own people, a home or a person that had one from this fund, a visit that costs less.
 */
async function offerOn(day, { booking = null, userId = null } = {}) {
  if (!on() || !['open', 'in_progress'].includes(day.status)) return null;
  const open = await openOn(day.id);
  const who = booking ? whoOf(booking) : { userId };
  if (!open.length || await ofCrew(day, who.userId)) return null;
  let fund = null;
  for (const one of open) if (!fund && (!booking || worthIt(booking, one)) && !await hadOne(one.id, { booking, who })) fund = one; // eslint-disable-line no-await-in-loop -- one or two funds
  if (!fund) return null;
  return { cents: fund.home_cents, left: fund.left, payer_name: fund.kind === 'sponsor' ? fund.payer_name : null, text: `${m(fund.home_cents)} back for the next ${fund.left === 1 ? 'home' : `${fund.left} homes`} that reserve${fund.left === 1 ? 's' : ''}, ${byWhom(fund)}.`,
    note: `${booking ? '' : `Once for each home, for a visit of ${m(fund.home_cents)} or more. `}Your card is held and charged for the full price. The credit goes back to it after your visit is paid. ${NAMED}` };
}
const HOME_TEXT = {
  claimed: (c) => `${m(c.home_cents)} goes back to what you paid with after your visit is paid and the time to report a problem is over, ${byWhom(c.fund)}.`,
  used: (c) => {
    if (begins(c, GIVEN_UP)) return null;
    if (begins(c, BY_STAFF)) return `Pantopus sent you the ${m(c.home_cents)} another way, ${byWhom(c.fund)}.`;
    if (c.reason === NOT_TAKEN) return `Your bank didn't take the ${m(c.home_cents)} back, ${byWhom(c.fund)}. Pantopus gets in touch with you about it.`;
    if (c.reason === NO_ROOM) return `The ${m(c.home_cents)} couldn't go back to what you paid with, ${byWhom(c.fund)}. Pantopus gets in touch with you about it.`;
    return c.home_sent_at ? `${m(c.home_cents)} went back to what you paid with, ${byWhom(c.fund)}. Your bank decides when it shows.` : `${m(c.home_cents)} is on its way back to what you paid with, ${byWhom(c.fund)}.`;
  },
  reversed: (c) => (c.reason === 'refunded' ? 'Your whole payment went back, so there is no credit on top.' : null),
};
/** On a home's own page: { state, cents, payer_name, text, note } or null. */
async function ofVisit(booking) {
  if (!on()) return null;
  const credit = await read(supabaseAdmin.from('CrewDayCredit').select('*, fund:fund_id(kind, payer_name)').eq('booking_id', booking.id).in('state', LIVE).maybeSingle(), 'funds_visit');
  const text = credit && HOME_TEXT[credit.state](credit);
  return text ? { state: credit.state === 'used' ? (credit.home_sent_at && credit.reason !== NOT_TAKEN ? 'sent' : 'on_its_way') : credit.state === 'claimed' ? 'promised' : 'none', cents: credit.home_cents, payer_name: credit.fund.kind === 'sponsor' ? credit.fund.payer_name : null, text,
    note: credit.state === 'claimed' ? `Your card is still held and charged for the full price. ${NAMED}` : null } : null;
}
/** Which of these visits were promised a credit, as a Set of ids. Also with the switch off: what was promised stands. */
async function promisedTo(ids) {
  if (!ids.length) return new Set();
  const { data, error } = await store.inParts(ids, 100, (some) => supabaseAdmin.from('CrewDayCredit').select('booking_id').in('booking_id', some).in('state', LIVE));
  if (error) throw store.unavailable('credits_promised', error);
  return new Set((data || []).map((one) => String(one.booking_id)));
}
/** On the crew's day, one line for each fund: counts and sums, never which home. `money` false: without the bonus. */
async function ofDay(day, { money = true } = {}) {
  if (!on()) return [];
  const rows = await read(supabaseAdmin.from('CrewDayCredit').select('state, reason, home_cents, crew_cents, crew_sent_at, fund_id, fund:fund_id!inner(id, kind, state, payer_name)').eq('crew_day_id', day.id).neq('state', 'released').in('fund.kind', partsOn()).limit(1000), 'funds_day');
  const out = new Map();
  for (const row of rows) {
    const one = out.get(row.fund_id) || { kind: row.fund.kind, payer_name: row.fund.kind === 'sponsor' ? row.fund.payer_name : null, home_cents: row.home_cents, crew_cents: row.crew_cents, places: 0, taken: 0, given: 0, bonus_sent_cents: 0 };
    one.places += 1; if (row.state !== 'open') one.taken += 1; if (row.state === 'used') one.given += 1; if (row.crew_sent_at && (row.state === 'used' || begins(row, GIVEN_UP))) one.bonus_sent_cents += row.crew_cents;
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
  const rows = await read(supabaseAdmin.from('CrewDayCredit').update({ asked_at: new Date(now).toISOString(), updated_at: nowIso() }).eq('id', credit.id).eq('state', 'used').eq('updated_at', credit.updated_at).or(`asked_at.is.null,asked_at.lt.${new Date(now - STALE_MS).toISOString()}`).select('*'), 'credit_take');
  return rows[0] || null;
}
async function note(credit, fields) {
  const saved = await read(supabaseAdmin.from('CrewDayCredit').update({ ...fields, updated_at: nowIso() })
    .eq('id', credit.id).eq('state', 'used').eq('asked_at', credit.asked_at).select('*').maybeSingle(), 'credit_note');
  if (!saved) throw new CrewDayError(409, 'CREDIT_CHANGED', 'This credit is already being checked.');
  return saved;
}

/** The home's part stays kept until staff settle it: said once, when it is written down. */
const notTaken = async (credit, day, why = NOT_TAKEN) => {
  logger.error('crewDay.credit_not_taken', { why });
  if (!day) return;
  await store.addEvent({ day, booking: credit.booking_id ? { id: credit.booking_id } : null, actorRole: 'system', kind: 'credit_not_taken', data: { cents: credit.home_cents, why }, visibleTo: 'operator' });
  await require('./notices').creditNotTaken(day, credit, { noRoom: why === NO_ROOM }).catch(() => logger.warn('crewDay.credit_notice'));
};
/** What was sent to a card can still fail days later, and its money is back here then: it counts as not sent, and goes on from there. */
async function lookAgain(credit, day) {
  const mine = await take(credit);
  if (!mine) return null;
  // The mark says when this was looked at, and is old enough that nobody else has to wait for it.
  const how = await creditBank.stands(mine, mine.home_ref);
  if (how) return note(mine, { asked_at: new Date(Date.now() - STALE_MS - 1000).toISOString(), ...(how === 'arrived' && !mine.home_sent_at ? { home_sent_at: nowIso() } : {}) });
  // A late refusal is terminal too. Record it in the same write that clears
  // the reference, so neither a second worker nor a restart can resend it.
  const refused = await note(mine, { home_ref: null, home_sent_at: null, asked_at: null, reason: NOT_TAKEN });
  await notTaken(refused, day);
  return refused;
}

/** Sends what a used credit still owes. A part the bank gave no answer about keeps its mark, and is looked for before it is asked again. */
async function pay(credit, day, payments) {
  const mine = await take(credit);
  if (!mine) return 0;
  const fund = await read(supabaseAdmin.from('CrewDayFund').select('business_user_id, state, home_cents, crew_cents, used_cents, funded_cents, covered_cents, returned_cents, cost_cents')
    .eq('id', mine.fund_id).maybeSingle(), 'credit_backing');
  const cost = mine.home_cents + mine.crew_cents;
  if (!day || !fund || fund.state === 'draft' || fund.business_user_id !== day.business_user_id ||
      mine.crew_day_id !== day.id || mine.home_cents !== fund.home_cents || mine.crew_cents !== fund.crew_cents ||
      !(fund.used_cents >= cost && fund.funded_cents + fund.covered_cents - fund.returned_cents - fund.cost_cents >= fund.used_cents)) {
    throw new CrewDayError(409, 'CREDIT_CHANGED', 'We need to check the funding for this credit.');
  }
  let sent = 0;
  let unanswered = null;
  if (!mine.home_ref && !mine.home_sent_at && !noMore(mine)) {
    const payment = payingBack(mine, payments);
    if (payments.length) {
      // No answer from the bank about the home's part never keeps the crew's bonus back.
      let [ref, how, why] = [null, false, NOT_TAKEN];
      try { ref = await creditBank.toHome(mine, payment, payments); how = ref && await creditBank.stands(mine, ref); } catch (err) { if (err.code === 'CREDIT_NO_ROOM') why = NO_ROOM; else unanswered = err; }
      // It counts as sent once it arrived. To a bank account that takes days, and until then it is looked at again. One that isn't taken is for a person at Pantopus.
      if (how) { await note(mine, { home_ref: ref, home_sent_at: how === 'arrived' ? nowIso() : null }); sent += 1; } else if (!unanswered) { await note(mine, { reason: why }); await notTaken(mine, day, why); }
    }
  }
  if (mine.crew_cents > 0 && !mine.crew_sent_at) {
    // The bonus goes after the visit's own payout: a crew whose money is looked at gets none meanwhile.
    const views = require('../businessMoney/paymentViews');
    await require('../businessStatement').markInWallet(day.business_user_id, payments);
    const account = payments.every((p) => views.payoutState(p) === 'paid_out') ? await read(supabaseAdmin.from('StripeAccount').select('stripe_account_id').eq('user_id', day.business_user_id).eq('payouts_enabled', true).maybeSingle(), 'credit_account') : null;
    if (account) { await note(mine, { crew_ref: await creditBank.toCrew(mine, account.stripe_account_id), crew_sent_at: nowIso() }); sent += 1; }
  }
  if (unanswered) throw unanswered;
  // When its refund was looked at last stays on it.
  await note(mine, { asked_at: credit.home_ref ? credit.asked_at : null });
  return sent;
}

/** Takes a used credit back: `reason` refunded, or what staff wrote. The home's part is back only when the whole payment went back to its card. */
async function reverse(credit, day, payments, { reason, refunded, actor = null }) {
  const mine = await take(credit);
  if (!mine) throw new CrewDayError(409, 'TRY_AGAIN', 'This credit is being paid at this moment. Try again in a few minutes.');
  // An answer that got lost, or a card that refused it later: what the bank has counts, and not our mark.
  let out;
  try { out = await creditBank.look(mine, payments); } catch (err) {
    // Only looked: nothing was sent or taken back, so nobody has to wait for the mark.
    await note(mine, { asked_at: credit.asked_at }).catch(() => logger.warn('crewDay.credit_mark_left'));
    if (err.code === 'CREDIT_PENDING') throw new CrewDayError(409, 'REFUND_PENDING', 'This credit is still on its way to the home\'s bank, so it can\'t be taken back yet. Nothing was changed. Try again once the bank has answered, which can take a few days.');
    if (err.code === 'CREDIT_UNCERTAIN') throw new CrewDayError(409, 'CREDIT_UNCLEAR', 'What the bank has for this credit doesn\'t match what we wrote down, so nothing was changed. Look at the visit\'s payment at the bank first.');
    throw err;
  }
  // What staff paid another way is out, and no refund of the visit brings it back.
  const byHand = begins(mine, BY_STAFF);
  const homeOut = byHand || Boolean(out.home);
  const crewRef = mine.crew_ref || out.crew || null;
  if (homeOut !== Boolean(mine.home_sent_at) || crewRef !== mine.crew_ref) await note(mine, { ...(homeOut && !mine.home_sent_at ? { home_ref: out.home, home_sent_at: nowIso() } : {}), ...(crewRef && !mine.crew_ref ? { crew_ref: crewRef, crew_sent_at: nowIso() } : {}) });
  const back = (byHand || (homeOut && !refunded) ? 0 : mine.home_cents) + (crewRef ? await creditBank.fromCrew({ ...mine, crew_ref: crewRef }) : mine.crew_cents);
  return end(mine.id, 'reversed', reason, back, actor);
}

/** GET /credits/to-settle, for staff: credits that no card takes, of plans and sponsors, the oldest first. */
async function unsettled() {
  if (!on()) throw new CrewDayError(404, 'NOT_FOUND', 'This isn\'t available.');
  const rows = await read(supabaseAdmin.from('CrewDayCredit').select('id, state, reason, booking_id, crew_day_id, home_cents, crew_cents, home_ref, home_sent_at, crew_sent_at, used_at, fund:fund_id!inner(id, kind, payer_name)').eq('state', 'used').is('home_sent_at', null).in('fund.kind', partsOn()).order('used_at').limit(1000), 'credits_unsettled');
  return { credits: rows.filter(toSettle).map((c) => ({ id: c.id, booking_id: c.booking_id, crew_day_id: c.crew_day_id, cents: c.home_cents, kind: c.fund.kind, payer_name: c.fund.payer_name, since: c.used_at,
    text: `${m(c.home_cents)} ${byWhom(c.fund)}. ${!c.booking_id ? 'The visit is gone, so no card can be asked.' : c.reason === NO_ROOM ? 'Money of this visit went back already, so no payment has enough left for it.' : 'The card refused it.'} Ask the home, then write down how it was settled.` })) };
}
/**
 * POST /credits/:creditId/settled { how: paid | given_up, note }, for staff. `paid`: the home has its money another way, and nothing here sends it. `given_up`: it doesn't
 * want it. Then the home's part goes back to whoever paid; a bonus the crew has stays with the crew, and Pantopus bears it. Once, and the same again changes nothing.
 */
async function settle(creditId, userId, { how, note: said } = {}) {
  if (!on()) throw new CrewDayError(404, 'NOT_FOUND', 'This isn\'t available.');
  const word = { paid: BY_STAFF, given_up: GIVEN_UP }[how];
  if (!word) throw new CrewDayError(422, 'VALIDATION', 'Say whether the home was paid another way or gave the credit up.', { field: 'how' });
  const text = String(said || '').trim().slice(0, 200);
  if (text.length < 3) throw new CrewDayError(422, 'VALIDATION', 'Write down how it was settled, for whoever looks at it next.', { field: 'note' });
  const get = () => (/^[0-9a-f-]{36}$/i.test(String(creditId)) ? read(supabaseAdmin.from('CrewDayCredit').select('*').eq('id', creditId).maybeSingle(), 'credit_settle') : null);
  let credit = await get();
  if (!credit) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find that credit.');
  if (!begins(credit, word)) {
    if (credit.asked_at && Date.now() - Date.parse(credit.asked_at) < STALE_MS) throw new CrewDayError(409, 'CREDIT_CHANGED', 'This credit is being checked. Try again shortly.');
    if (!toSettle(credit) || begins(credit, GIVEN_UP)) throw new CrewDayError(409, 'CREDIT_CHANGED', 'There is nothing to settle for this credit any more. Look at it again.');
    if (how === 'given_up' && stillSends(credit)) throw new CrewDayError(409, 'BONUS_WAITS', 'The crew\'s bonus isn\'t sent yet. Write this down once it is.');
    const same = credit.reason === null ? (q) => q.is('reason', null) : (q) => q.eq('reason', credit.reason);
    credit = await read(same(supabaseAdmin.from('CrewDayCredit').update({ reason: `${word}: ${text}`, ...(how === 'paid' ? { home_sent_at: nowIso(), home_ref: null } : {}), updated_at: nowIso() }).eq('id', credit.id).eq('state', 'used').eq('updated_at', credit.updated_at).is('home_sent_at', null).is('home_ref', null)).select('*').maybeSingle(), 'credit_settled') || await get();
    if (!begins(credit, word)) throw new CrewDayError(409, 'CREDIT_CHANGED', 'This credit was settled just now in another way. Look at it again.');
    logger.info('crewDay.credit_settled', { creditId: credit.id, how, by: userId });
    if (credit.crew_day_id) await store.addEvent({ day: { id: credit.crew_day_id }, booking: credit.booking_id ? { id: credit.booking_id } : null, actorUserId: userId, actorRole: 'operator', kind: 'credit_settled', data: { how, note: text, cents: credit.home_cents }, visibleTo: 'operator' });
  }
  if (how === 'given_up' && credit.state === 'used') await end(credit.id, 'reversed', credit.reason, credit.home_cents + (credit.crew_sent_at ? 0 : credit.crew_cents), userId);
  return { settled: true, how };
}

const bonusOwed = (credit) => credit.crew_cents > 0 && !credit.crew_sent_at;
/** Pure: what becomes of a claimed or used credit now: keep, open, released, used, look, pay, reverse. */
function nextOf(credit, booking, day, payments, now = Date.now()) {
  if (!['claimed', 'used'].includes(credit.state) || begins(credit, GIVEN_UP)) return 'keep';
  if (credit.state === 'claimed') {
    if (booking && wentBack(booking, payments)) return 'released';
    if (!booking || rules.ENDED.includes(booking.status) || rules.doneFree(booking)) return day && ['open', 'in_progress'].includes(day.status) ? 'open' : 'released';
    return settled(booking, payments, now) ? 'used' : 'keep';
  }
  if (booking && wentBack(booking, payments)) return 'reverse';
  const age = now - Date.parse(credit.home_sent_at || credit.used_at);
  if (credit.home_ref && (!credit.home_sent_at || age < REFUSE_DAYS * 86400000) && !(now - Date.parse(credit.asked_at || credit.home_sent_at) < lookEvery(age))) return 'look';
  if (!booking) return 'keep';
  const owes = (!credit.home_ref && !credit.home_sent_at && !noMore(credit)) || (credit.crew_cents > 0 && !credit.crew_sent_at);
  return owes && settled(booking, payments, now) ? 'pay' : 'keep';
}

async function step(credit, booking, day) {
  const payments = booking ? (await require('./money').paymentsOf([booking])).get(String(booking.id)) || [] : [];
  const next = nextOf(credit, booking, day, payments);
  if (next === 'open' || next === 'released') { await end(credit.id, next, 'the visit ended'); return next; }
  if (next === 'reverse') {
    try { await reverse(credit, day, payments, { reason: 'refunded', refunded: true }); } catch (err) {
      // Its own refund isn't there yet. A later run finds it.
      if (err.code === 'REFUND_PENDING') return null;
      throw err;
    }
    return 'reversed';
  }
  if (next === 'keep') return null;
  if (next === 'look') {
    const after = await lookAgain(credit, day);
    if (!after || !bonusOwed(after)) return null;
    if (!booking || !settled(booking, payments)) return null;
    return await pay(after, day, payments) ? 'paid' : null;
  }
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

module.exports = { toSettle, stillSends, unsettled, settle, on, mayPromise, call, read, move, set, end, freeOf, places, claim, reserved, offerOn, ofVisit, promisedTo, ofDay, settled, nextOf, reverse, run, LIVE, FRAUD };
