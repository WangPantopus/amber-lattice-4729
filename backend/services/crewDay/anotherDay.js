'use strict';

/**
 * A home moves to another open day of the same crew (docs/product/crew-day/README.md). It stays the same visit all the time: counted once, with one hold at most.
 *
 *  - Only with the home's own yes, to the exact day, hours and total it was shown, and to what happens with its card: the one yes that every way has which asks a card
 *    (./paymentYes.js, `instead`). The crew names nothing and moves nobody.
 *  - Only for the same work at the same total. The database moves a visit with the price it has (crew_day_booking_move), so a day where this work costs
 *    something else isn't offered.
 *  - The order: the bank's side has to be known; the yes is written down; the visit moves, or nothing does; only then the old hold is let go, and only once it
 *    is gone a card is asked again. A hold that lasts long enough for the new day is kept, and the bank is asked nothing.
 *  - That the old hold is still to be let go is written by the move itself, as `proposal.letting_go`. Until the bank confirms it the visit's hold stays on record as it
 *    was, so that nobody asks for a second one. The one clock for every visit goes on with it (./askDate.js, finishMoves), also after a server that stopped halfway, and
 *    right after it the run of the holds decides whether the new day needs one.
 *  - After the move the visit has its place, whatever a bank says. A card that is refused is repaired as after any refused hold.
 *  - A credit was put aside for the day it was promised on, so a visit that has one stays there. One that its bank account pays moves only to a day that goes ahead
 *    whoever else books: the bank is asked for no other (./debitBank.js, ask).
 *  - Off. It isn't in the pilot, so its setting alone opens nothing (./switches.js). It needs the database's step for it, and goes on after that.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const cards = require('./cards');
const money = require('./money');
const pilot = require('./pilot');
const rules = require('./rules');
const store = require('./store');
const switches = require('./switches');

const { CrewDayError } = rules;
const bookings = () => require('./bookings');
const paidRoutes = () => require('./paidRoutes');
const places = () => require('./places');
const KINDS = { moved: 'other_day_moved', hidden: 'other_day_hidden' };
const MOST = { shown: 3 };
const OPEN_HOLDS = ['authorized', 'authorize_pending', 'capture_pending'];
// What belongs to the day a visit leaves: dates it was offered, its question about another one, a late crew's question, and how that day's route went.
const OF_THE_DAY = ['id', 'reason', 'dates', 'deadline_at', 'note', 'sent_at', 'date_ask', 'late_ask', 'cant_reach', 'route', 'other_day'];

const m = (cents) => rules.formatReceipt(cents);
const isOn = () => switches.on('another_day');
const CHANGED = () => new CrewDayError(409, 'CHANGED', 'This visit just changed. Refresh and try again.');
// The other day, not this visit. Never a 404: the apps take that for the visit itself, whatever the code says, and close its page.
const NO_SUCH_DAY = () => new CrewDayError(409, 'OTHER_DAY_GONE', 'We couldn\'t find that day.');
const NOT_NOW = () => new CrewDayError(409, 'NOT_MOVABLE', 'This visit can\'t move to another day now. You can still cancel free, or write to the crew.');
const HAS_CREDIT = () => new CrewDayError(409, 'NOT_MOVABLE', 'The credit for this visit belongs to this day, so the visit can\'t move to another one. You can still cancel free, or write to the crew.');
const BANK_PAYS = () => new CrewDayError(409, 'NOT_MOVABLE', 'Your bank account can pay only for a day that goes ahead whoever else books, and that one isn\'t certain yet. Go back to your card first, then move.');
const GONE = (code, message) => new CrewDayError(409, code, message);
const UNSURE = () => new CrewDayError(503, 'HOLD_UNSURE', 'We couldn\'t check with your bank, so nothing moved. Please try again in a few minutes.');

// ── What fits ──────────────────────────────────────────────────

/** 6 PM the evening before the visit: after that its route is made. */
const lastMoment = (b, day) => DateTime.fromISO(b.service_date, { zone: day.timezone }).minus({ days: 1 }).set({ hour: 18, minute: 0 });

// A matching total does not establish the destination's package and tax terms.
// No cross-day move until it can price those terms and collect a fresh agreement.
const needsNewTerms = (b, day) => day.price_options?.some((o) => o && Object.hasOwn(o, 'package'))
  || b.line_items?.some((line) => line && (Object.hasOwn(line, 'scope') || Object.hasOwn(line, 'tax_basis')));

/** Whether this visit may move now: it has to pick a date, couldn't be reached, or its day stands and its route isn't made yet. */
function mayMove(b, day, now = DateTime.now()) {
  if (!['booked', 'new_dates'].includes(b.status) || b.started_at || !b.address_key || !b.price_cents) return false;
  if (needsNewTerms(b, day)) return false;
  // Something about it is open or being decided this moment.
  if (b.problem_status === 'open' || b.proposal?.stop || b.proposal?.claim || b.proposal?.walk_up || b.proposal?.walk_unsure || b.proposal?.letting_go || b.proposal?.late_holds || rules.betweenCards(b) || rules.extraOpen(b) || b.extra?.claim || rules.extraHolds(b).length) return false;
  if (b.hold_state === 'failed' || money.claimLive(b.hold_claimed_at) || money.claimLive(b.charge_claimed_at)) return false;
  if (b.status === 'new_dates') return !b.proposal?.deadline_at || Date.parse(b.proposal.deadline_at) > now.toMillis();
  if (b.missed_at || b.cant_get_in_at) return true;
  // A trip that isn't decided yet: whoever leaves it cancels, and isn't led away from its neighbors.
  return Boolean(day.confirmed_at) && now < lastMoment(b, day);
}

/**
 * The same work on the other day's list: { option_id, add_on_ids }, or null when it isn't there at this very price. A price the crew worked out for this home alone
 * is for the home and not for a day: it goes along as it is.
 */
function sameWork(b, there) {
  const items = b.line_items || [];
  // A price before tax has its own total on each day, which its home would have to agree to anew.
  if (require('./taxAdded').itemOf(b) || require('./taxAdded').has(there.price_options)) return null;
  if (items.length && items.every((item) => item.kind === 'quote')) return { option_id: b.option_id, add_on_ids: b.add_on_ids };
  if (items.some((item) => !['option', 'add_on'].includes(item.kind)) || items.filter((item) => item.kind === 'option').length !== 1) return null;
  const like = (list, item) => (list || []).find((one) => !one.needs_look && one.label === item.label && one.price_cents === item.price_cents);
  const found = items.map((item) => ({ kind: item.kind, id: like(item.kind === 'option' ? there.price_options : there.add_ons, item)?.id }));
  if (found.some((one) => !one.id)) return null;
  return { option_id: found.find((one) => one.kind === 'option').id, add_on_ids: found.filter((one) => one.kind === 'add_on').map((one) => one.id) };
}

/** What hangs on these visits beside their card: { credits, banks }, two Sets of ids. Nothing moves on a read that failed. */
async function tiesOf(ids) {
  const [credits, debits] = await Promise.all([require('./funds').promisedTo(ids), require('./debits').ofMany(ids)]);
  return { credits, banks: new Set(debits.keys()) };
}
/** Whether its bank account keeps this visit from going to that day. */
const bankStays = (ties, b, there) => ties.banks.has(String(b.id)) && there.commitment !== 'guaranteed';
async function mustBeUntied(b, there) {
  const ties = await tiesOf([b.id]);
  if (ties.credits.has(String(b.id))) throw HAS_CREDIT();
  if (bankStays(ties, b, there)) throw BANK_PAYS();
}

/** Places for somebody new there, as the crew's calendar leaves them (./places.js). */
const placesLeft = (there, rows) => places().leftOf(there, rows.filter((one) => require('./moved').holds(one, there)).length);

/** Why this home can't go to that day, or null. `rows`: the visits that day has. What only the database can say, the last place, it says when the visit moves. */
function whyNot(b, here, there, rows, now = Date.now()) {
  if (there.id === here.id || there.kind !== 'offer' || String(there.business_user_id) !== String(here.business_user_id) || there.service !== here.service) return 'other';
  if (there.status !== 'open' || !(Date.parse(there.booking_closes_at) > now) || (!there.confirmed_at && there.decide_by && Date.parse(there.decide_by) <= now)) return 'closed';
  if (needsNewTerms(b, here) || needsNewTerms(b, there)) return 'price';
  if (!rules.inArea(there, b)) return 'area';
  if ((there.tax_rate_bp || 0) !== (here.tax_rate_bp || 0) || !sameWork(b, there)) return 'price';
  if (rows.some((one) => one.address_key === b.address_key && !['unverified', 'question', 'cancelled', 'declined', 'refunded'].includes(one.status))) return 'there';
  if (!placesLeft(there, rows)) return 'full';
  try {
    pilot.mustTake('household', there, b);
  } catch (err) {
    if (err instanceof CrewDayError) return 'pilot';
    throw err;
  }
  return null;
}

/**
 * Whether a card is asked right after the move: that day goes ahead, or has enough homes with this one and is decided by cards that hold, and it is near enough by its own rule
 * (rules.holdHours). `rows`: the visits that day has, without this one.
 */
const asksSoon = (there, rows) => rules.holdsCards(there) && (Boolean(there.confirmed_at) || rows.filter((one) => rules.COMMITTED.includes(one.status)).length + 1 >= there.min_homes) && soon(there);
const soon = (there) => rules.hoursUntil(there.service_date, there.window_start, there.timezone) <= rules.holdHours(there);
/** What becomes of its hold on that day: `kept`, `again`, `now` (none stands, and the day is near) or `later`. */
function holdOn(b, there, rows, now = Date.now()) {
  // Kept by the same rule as for a new date (./money.js, moveVisit).
  if (b.hold_state === 'placed' && Date.parse(b.hold_expires_at) > now) return money.covers({ ...b, service_date: there.service_date, window_start: there.window_start, window_end: there.window_end }, there, { spare: rules.MOVED_SPARE_HOURS }) ? 'kept' : 'again';
  return asksSoon(there, rows) ? 'now' : 'later';
}
/** Whether moving asks the bank for a hold right away. */
const asksNow = (there, rows, hold) => hold === 'now' || (hold === 'again' && asksSoon(there, rows));
function cardText(b, there, rows, hold) {
  const later = cards.holdFrom(there).replace(/,$/, '').replace('before the visit', 'before that visit');
  const [sum, card] = [m(b.price_cents), cards.label(b)];
  if (hold === 'kept') return `The hold of ${sum} on ${card} stays. Nothing is charged before the work is done.`;
  if (hold === 'again') return `We cancel the hold of ${sum} on ${card}, and only then hold the same amount on it for that date, ${asksNow(there, rows, hold) ? 'now' : later}. Your bank may still show the old hold for a while.`; // As cards.MOVES says it.
  return `We'll hold ${sum} on ${card} ${hold === 'now' ? 'now' : later}. Nothing is charged before the work is done.`;
}

/** The days this crew has open for the same work that `suits` says yes to, the soonest first. All of them are looked at: a number of days that don't suit hides none that does. */
async function openDays(here, suits) {
  const since = new Date().toISOString();
  const days = await require('./clock').everyRow(() => supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').eq('business_user_id', here.business_user_id).eq('service', here.service).eq('status', 'open').neq('id', here.id)
    .gt('booking_closes_at', since), 'other_days');
  const at = (one) => `${one.service_date} ${one.window_start} ${one.id}`;
  return days.filter(suits).sort((a, b) => (at(a) < at(b) ? -1 : 1));
}
async function hiddenFrom(ids) {
  const { data, error } = await store.inParts(ids, 100, (some) => supabaseAdmin.from('CrewDayEvent').select('booking_id, day:data->>day_id').eq('kind', KINDS.hidden).in('booking_id', some).limit(1000));
  if (error) throw store.unavailable('other_days_hidden', error);
  return new Set(data.map((e) => `${e.booking_id} ${e.day}`));
}
/** Whether that day has a place that isn't kept for a group. */
const hasRoom = async (there, rows) => placesLeft(there, rows) > await require('./moved').kept(there.id);

/** Whether that day goes ahead, and what it means for this home if it doesn't: it would give up a visit for it. */
function certainText(there) {
  if (there.confirmed_at) return 'This day goes ahead.';
  if (!there.min_homes || !there.decide_by) return 'This day isn\'t certain yet. If it doesn\'t go ahead, you pay nothing, but you have no visit.';
  if (rules.byHeldCards(there)) return `This day isn't certain yet. It goes ahead if ${there.min_homes} homes' cards hold by ${rules.formatDeadline(there.decide_by, there.timezone)}. If not, you pay nothing, but you have no visit.`;
  return `This day isn't certain yet. It needs ${there.min_homes} ${there.min_homes === 1 ? 'home' : 'homes'} by ${rules.formatDeadline(there.decide_by, there.timezone)}. If it falls short, you pay nothing, but you have no visit.`;
}
/** What the home reads and agrees to. */
function view(b, there, rows) {
  const hold = holdOn(b, there, rows);
  return { code: there.share_code, date: there.service_date, date_text: rules.formatDay(there.service_date, { long: true }), window_start: rules.hhmm(there.window_start), window_end: rules.hhmm(there.window_end),
    window_text: rules.formatWindow(there.window_start, there.window_end), total_cents: b.price_cents, price_text: `The same ${m(b.price_cents)}`, same_price: true, hold, card_text: cardText(b, there, rows, hold),
    text: `${certainText(there)} Same work, same total.` };
}
/** That day as its yes names it, and keeps it on record. */
const dayOf = (there) => ({ day_id: there.id, date: there.service_date, window_start: rules.hhmm(there.window_start), window_end: rules.hhmm(there.window_end), certain: certainText(there) });
/** For ./paymentYes.js: what a yes to that day asks this visit's card for, or null while the visit can't go there. `about`: whatever of it the home read and the visit itself doesn't have. */
function forCard(b, here, { there, rows }) {
  if (String(b.crew_day_id) !== String(here.id) || !mayMove(b, here) || whyNot(b, here, there, rows)) return null;
  const { hold, card_text: text } = view(b, there, rows);
  return { does: 'move', cents: b.price_cents, text, about: [here.id, there.id, hold, text, certainText(there)] };
}

/** What the household's page shows: at most three days, each with its `yes` (./paymentYes.js), [] when there is none or this visit can't move. */
async function offered({ booking, day }) {
  if (!isOn() || !mayMove(booking, day) || !(await paidRoutes().mayMove())) return [];
  const ties = await tiesOf([booking.id]);
  const days = await openDays(day, (one) => !bankStays(ties, booking, one) && !whyNot(booking, day, one, []));
  if (!days.length || ties.credits.has(String(booking.id))) return [];
  const paymentYes = require('./paymentYes');
  const [rows, hidden, { yeses, full }] = await Promise.all([store.bookingsByDay(days.map((one) => one.id)), hiddenFrom([booking.id]), paymentYes.together(booking.id)]);
  const out = [];
  if (full) return out;
  for (const there of days) {
    const homes = rows.get(String(there.id)) || [];
    const yes = hidden.has(`${booking.id} ${there.id}`) ? null : paymentYes.offer('instead', booking, day, yeses.length, dayOf(there), { there, rows: homes });
    // eslint-disable-next-line no-await-in-loop -- three at most are asked about places that are kept
    if (yes && await hasRoom(there, homes)) out.push({ ...view(booking, there, homes), yes });
    if (out.length === MOST.shown) break;
  }
  return out;
}

/** "Not this one": it hides that day from this home's page. It books nothing, ends nothing and answers nothing else. */
async function hide({ booking, day, code, who }) {
  const there = await store.getDayByCode(String(code || ''));
  if (!there || String(there.business_user_id) !== String(day.business_user_id)) throw NO_SUCH_DAY();
  if ((await hiddenFrom([booking.id])).has(`${booking.id} ${there.id}`)) return { hidden: true };
  const { error } = await supabaseAdmin.from('CrewDayEvent').insert({ crew_day_id: day.id, booking_id: booking.id, actor_user_id: who.userId || null, actor_role: 'household', kind: KINDS.hidden, visible_to: 'operator', data: { day_id: there.id } });
  if (error) throw store.unavailable(KINDS.hidden, error);
  return { hidden: true };
}

/** For the crew: the one day of its own that has room for the most of these homes, { homes, date, text }, or null. Nobody is moved by it, and no home is named. */
async function couldGo({ day, rows }) {
  if (!isOn()) return null;
  const asking = rows.filter((b) => (b.status === 'new_dates' || b.missed_at || b.cant_get_in_at) && mayMove(b, day));
  if (!asking.length || !(await paidRoutes().mayMove())) return null;
  const ties = await tiesOf(asking.map((b) => b.id));
  const waiting = asking.filter((b) => !ties.credits.has(String(b.id)));
  if (!waiting.length) return null;
  const days = await openDays(day, (one) => waiting.some((b) => !bankStays(ties, b, one) && !whyNot(b, day, one, [])));
  if (!days.length) return null;
  const [there, hidden] = await Promise.all([store.bookingsByDay(days.map((one) => one.id)), hiddenFrom(waiting.map((b) => b.id))]);
  const found = await Promise.all(days.map(async (one) => {
    const homes = there.get(String(one.id)) || [];
    const fit = waiting.filter((b) => !hidden.has(`${b.id} ${one.id}`) && !bankStays(ties, b, one) && !whyNot(b, day, one, homes)).length;
    const free = fit ? placesLeft(one, homes) - await require('./moved').kept(one.id) : 0;
    return { day: one, homes: Math.max(0, Math.min(fit, free)) };
  }));
  const best = found.sort((a, b) => b.homes - a.homes || (a.day.service_date < b.day.service_date ? -1 : 1))[0];
  return best.homes ? { homes: best.homes, date: best.day.service_date, text: `Your day on ${rules.formatDay(best.day.service_date, { long: true })} has room for ${best.homes} of these homes. We show it to them.` } : null;
}

// ── Moving ─────────────────────────────────────────────────────

async function openHolds(bookingId) {
  const { data, error } = await supabaseAdmin.from('Payment').select('payment_status, invoice:metadata->>invoice_id').eq('metadata->>crew_day_booking_id', String(bookingId)).in('payment_status', OPEN_HOLDS);
  if (error) throw store.unavailable('other_day_holds', error);
  return data;
}
/**
 * Whether the bank's side of this visit is known: its hold stands with the bank as it does here, or there is none, and no other of its holds is on its way or still to
 * be let go. Without that nothing moves, or two holds could stand for one home.
 */
async function bankIsKnown(b) {
  const open = await openHolds(b.id);
  return b.hold_state === 'placed' ? open.length === 1 && open[0].payment_status === 'authorized' && open[0].invoice === String(b.invoice_id) : open.length === 0;
}

const without = (proposal, keys) => {
  const rest = Object.fromEntries(Object.entries(proposal || {}).filter(([key]) => !keys.includes(key)));
  return Object.keys(rest).length ? rest : null;
};
/** Whether the visit is where the home moved it itself, to another open day. The mark lasts as long as it is there: for whoever looks whether its hold does (./proof.js). */
const movedHere = (b) => Boolean(b.proposal?.other_day) && String(b.proposal.other_day.day_id) === String(b.crew_day_id) && b.proposal.other_day.date === b.service_date;
/** What the visit takes along, that it came to this day by its home's own move, and, where its hold doesn't last, that it is to be let go. */
const takenAlong = (b, plan, there) => ({ ...without(b.proposal, OF_THE_DAY), other_day: { day_id: there.id, date: there.service_date, at: new Date().toISOString() }, ...(plan === 'again' ? { letting_go: { invoice_id: b.invoice_id, since: new Date().toISOString() } } : {}) });

/** The hold after the move: { booking, hold, approve }. The visit has its place by now, so nothing here takes that back, and nothing is asked before the old hold is gone. */
async function afterwards(moved, there, agreed) {
  let now = moved;
  if (now.proposal?.letting_go) {
    const free = await money.letGoForSure(now).catch((err) => { logger.warn('crewDay.other_day_letting_go', { bookingId: moved.id, error: err.message }); return null; });
    if (!free?.gone) return { booking: await money.readBooking(moved.id), hold: 'letting_go', approve: null };
    now = free.booking;
  }
  if (now.hold_state === 'placed') return { booking: now, hold: 'kept', approve: null };
  if (!soon(there) || !await money.enoughHomes(there)) return { booking: now, hold: 'later', approve: null };
  const held = await money.placeHold(now, there, { quiet: true, yes: agreed });
  if (held.hold_state === 'placed') return { booking: held, hold: 'placed', approve: null };
  if (held.hold_state === 'failed' && held.hold_failure === 'authentication_required') {
    const { booking, approve } = await money.approval(held, there);
    return { booking, hold: 'approve', approve };
  }
  return { booking: held, hold: held.hold_state === 'failed' ? 'repair' : 'later', approve: null };
}

/**
 * The home's own yes to that day: { booking, day, hold, approve, moved }. `booking` and `day` as they were just read for this household; `to`: the other day's code;
 * `yes` { shown, total_cents }: as `offered` showed it with that day. The same tap twice moves it once.
 */
async function move({ booking, day, to, yes, who }) {
  if (!isOn()) throw NOT_NOW();
  let there = await store.getDayByCode(String(to || ''));
  if (!there || String(there.business_user_id) !== String(day.business_user_id)) throw NO_SUCH_DAY();
  if (String(booking.crew_day_id) === String(there.id)) return { booking, day: there, hold: booking.hold_state === 'placed' ? 'placed' : 'later', approve: null, moved: false };
  if (!mayMove(booking, day)) throw NOT_NOW();
  await paidRoutes().mustNotBeStopped('household');
  // Another job may have come onto the crew's calendar since this day was shown.
  there = await places().keep(there);
  const rows = (await store.bookingsByDay([there.id])).get(String(there.id)) || [];
  const why = whyNot(booking, day, there, rows);
  // The same tap a moment earlier may have moved it: then it is this very visit that has the place there.
  if (why && rows.some((one) => one.id === booking.id)) return { booking: await money.readBooking(booking.id), day: there, hold: 'later', approve: null, moved: false };
  if (why === 'full') throw GONE('DAY_FULL', 'That day filled up. Your visit stays as it is.');
  if (why) throw GONE('DAY_CLOSED', 'That day doesn\'t take this visit any more. Your visit stays as it is.');
  await mustBeUntied(booking, there);
  // Which attempt of its card was read has to be known: a missing one is never taken for none.
  if (!Number.isInteger(booking.hold_attempts)) throw CHANGED();
  if (!(await bankIsKnown(booking))) throw UNSURE();
  // Last, and also where that day was insured when it opened: a policy can end meanwhile. The home reads that the day isn't possible, never why.
  await require('./insured').mustStillReach(there, there.service_date, 'Your visit stays as it is.');
  let moved = null;
  const agreed = await require('./paymentYes').take('instead', { booking, day, who, body: { yes }, to: dayOf(there), on: { there, rows } }).catch((err) => {
    // The same tap once more, and the first one has moved it by now.
    if (err.now && String(err.now.crew_day_id) === String(there.id)) { moved = err.now; return null; }
    if (err.code === 'QUOTE_CHANGED' && !err.extra?.card_changed) throw Object.assign(GONE('QUOTE_CHANGED', 'That day, the total or what happens with your card changed, so nothing moved. Look at them again.'), { now: err.now });
    throw err;
  });
  if (moved) return { booking: moved, day: there, hold: 'later', approve: null, moved: false };
  // From here on the visit as its yes found it.
  const visit = agreed.booking;
  const shown = view(visit, there, rows);
  // Once more: a credit or a bank account can have come to it while the home read that day.
  await mustBeUntied(visit, there);

  const { data: answer, error } = await supabaseAdmin.rpc('crew_day_booking_move', { p_booking: visit.id, p_updated_at: visit.updated_at, p_hold_attempts: visit.hold_attempts, p_to: there.id, p_proposal: takenAlong(visit, shown.hold, there) });
  if (error) {
    // It may have moved and only the answer is lost: the row says it.
    const now = await money.readBooking(booking.id);
    if (String(now?.crew_day_id) !== String(there.id)) throw store.unavailable('other_day_move', error);
  } else if (answer === 'full') throw GONE('DAY_FULL', 'That day filled up. Your visit stays as it is.');
  else if (answer === 'closed') throw GONE('DAY_CLOSED', 'That day doesn\'t take this visit any more. Your visit stays as it is.');
  else if (answer !== 'moved') throw CHANGED();

  // From here on it has moved, and no error may say that it hasn't.
  const work = sameWork(visit, there);
  const on = await money.patch(booking.id, work, (q) => q.eq('crew_day_id', there.id)).catch((err) => { logger.error('crewDay.other_day_work', { bookingId: booking.id, error: err.message }); return null; }) || await money.readBooking(booking.id);
  const today = await store.getDay(there.id) || there;
  const after = await afterwards(on, today, agreed).catch((err) => { logger.warn('crewDay.other_day_hold_later', { bookingId: booking.id, error: err.message }); return { booking: on, hold: on.proposal?.letting_go ? 'letting_go' : 'later', approve: null }; });
  const data = { from: { day_id: day.id, date: booking.service_date }, to: { day_id: there.id, date: there.service_date, window_start: shown.window_start, window_end: shown.window_end } };
  await store.addEvent({ day, actorRole: 'household', kind: KINDS.moved, data, visibleTo: 'crew' });
  await store.addEvent({ day: today, booking: after.booking, actorUserId: who.userId || null, actorRole: 'household', kind: KINDS.moved, data, visibleTo: 'both' });
  if (!there.confirmed_at && today.confirmed_by === 'minimum') await require('./days').announceConfirmed(today, { except: booking.id }).catch(() => {});
  // With this home that trip has enough: the others' cards are asked now too, as when somebody reserves (./bookings.js, place).
  if (rules.byHeldCards(today) && !today.confirmed_at) money.holdDay(today).catch((err) => logger.warn('crewDay.holds_next_run', { crewDayId: today.id, error: err.message }));
  // Its old place is free for whoever waits there.
  if (day.status === 'open') await bookings().offerSpots(day.id).catch((err) => logger.warn('crewDay.waitlist_later', { crewDayId: day.id, error: err.message }));
  return { ...after, day: today, moved: true };
}

module.exports = { KINDS, mayMove, sameWork, whyNot, holdOn, movedHere, forCard, offered, hide, couldGo, move };
