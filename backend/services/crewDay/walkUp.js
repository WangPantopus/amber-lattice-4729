'use strict';

/**
 * A home that joins at the truck, on the day itself (docs/product/crew-day/README.md). The same code and link as before.
 *
 *  - Only while the crew has it switched on for this very day, a place is free, and one free stretch is long enough after every
 *    home still to do and every other job. The minutes are the crew's own for a home, its way there included, and what it keeps
 *    spare. Everything is looked at anew at every step.
 *  - No hold, no visit. A home that is being asked for its card has its place, and nobody at the crew sees it anywhere until the
 *    money is held (`rules.asking`).
 *  - The database counts places, not minutes. So the last stretch is given away in one write on the day itself: of two homes
 *    whose cards hold, on however many servers, one is kept and the other's hold is let go.
 *  - Each attempt has a mark of its own, and only it ends or finishes itself. While the bank hasn't said what became of one, no
 *    other card is asked for that visit: never two holds, and never a new one in place of one nobody knows of.
 *  - What was left in the middle, by a page that closed, a bank that never answered or a server that stopped, is finished or
 *    undone by the clock within minutes (`run`).
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');
const store = require('./store');
const money = require('./money');
const dayTime = require('./dayTime');
const pilot = require('./pilot');

const { CrewDayError } = rules;
const PRICE_MINUTES = 15;
const APPROVE_MINUTES = 5;
// Where the clock begins to look after a home: a tap that is still under way is left alone.
const LEFT_ALONE_MS = 90 * 1000;
const KEEP_TRIES = 6;
const LAST_ON_ROUTE = 2000000;
const SPARE_MOST = 120;
const SWITCH_TEXT = 'Neighbors who scan your code on the day can join if a visit still fits. Their card is held right away and you get their address at once.';

const bookings = () => require('./bookings');
const days = () => require('./days');
const nowIso = () => new Date().toISOString();
const minutesText = (n) => `${n} ${n === 1 ? 'minute' : 'minutes'}`;
const mark = (booking) => booking.proposal?.walk_up || null;

// ── The crew's switch ──────────────────────────────────────────

/** It belongs to the date it was switched on for: a day that moves, or is set up again from this one, starts without it. One that Pantopus called off has none. */
const switchOf = (day) => (!pilot.calledOff(day) && day.pilot?.walk_ups?.on === true && day.pilot.walk_ups.date === day.service_date ? day.pilot.walk_ups : null);
const mayHave = (day) => !pilot.calledOff(day) && ['open', 'in_progress'].includes(day.status) && Boolean(day.confirmed_at) && Boolean(day.minutes_per_home) && day.service_date >= rules.todayIn(day.timezone);

/** On the day, for its crew. */
function crewView(day, canEdit) {
  const on = switchOf(day);
  const why = !day.minutes_per_home ? 'Say how long a home takes first.' : !day.confirmed_at ? 'This trip has to go ahead first.' : null;
  return { on: Boolean(on), spare_minutes: on?.spare_minutes ?? 0, can_change: canEdit && (mayHave(day) || Boolean(on)), title: 'Homes that join on the day', text: SWITCH_TEXT, why: mayHave(day) ? null : why };
}

/** The day's `pilot` as it is now, changed in one write that nothing else got between. */
async function writeOn(dayId, change) {
  for (let i = 0; i < KEEP_TRIES; i += 1) {
    /* eslint-disable no-await-in-loop -- one after the other is the point */
    const day = await store.getDay(dayId, { kind: 'offer' });
    const pilot = await change(day);
    if (!pilot) return null;
    const { data, error } = await supabaseAdmin.from('CrewDay').update({ pilot, updated_at: nowIso() }).eq('id', day.id).eq('updated_at', day.updated_at).select('*').maybeSingle();
    if (error) throw store.unavailable('walk_up_day', error);
    if (data) return data;
    await new Promise((resolve) => { setTimeout(resolve, 20 + Math.floor(Math.random() * 80)); });
    /* eslint-enable no-await-in-loop */
  }
  throw new CrewDayError(503, 'UNAVAILABLE', 'Many homes are joining right now. Please try again in a moment.');
}

/** PUT /:id/walk-ups { on, spare_minutes? } */
async function setSwitch(dayId, userId, body = {}) {
  await days().requireCrew(await store.getDay(dayId, { kind: 'offer' }), userId, 'profile.edit');
  if (typeof body.on !== 'boolean') throw new CrewDayError(422, 'VALIDATION', 'Choose on or off.', { field: 'on' });
  const spare = body.spare_minutes ?? null;
  if (spare !== null && !(Number.isInteger(spare) && spare >= 0 && spare <= SPARE_MOST)) throw new CrewDayError(422, 'VALIDATION', `Keep up to ${SPARE_MOST} minutes spare.`, { field: 'spare_minutes' });
  if (body.on) await require('./alarms').mustBeTested();
  const saved = await writeOn(dayId, (day) => {
    if (body.on && !mayHave(day)) throw new CrewDayError(409, day.minutes_per_home ? 'DAY_NOT_OPEN' : 'NO_MINUTES', crewView(day, true).why || 'This day doesn\'t take homes any more.');
    const was = day.pilot?.walk_ups;
    return { ...(day.pilot || {}), walk_ups: { ...(was?.date === day.service_date ? { kept: was.kept || [] } : {}), on: body.on, date: day.service_date, spare_minutes: spare ?? (was?.date === day.service_date ? was.spare_minutes : 0) ?? 0, by: userId, at: nowIso() } };
  });
  await store.addEvent({ day: saved, actorUserId: userId, actorRole: 'crew', kind: body.on ? 'walk_ups_on' : 'walk_ups_off', data: {}, visibleTo: 'crew' });
  return saved;
}

// ── Whether one more fits ──────────────────────────────────────

/** The homes that take the crew's time today: every one still on the route, and of those being asked only the ones counted. */
const onRoute = (day, rows, counted) => rows.filter((b) => b.service_date === day.service_date && (rules.ON_ROUTE.includes(b.status) || rules.workDone(b)) && !b.missed_at && (b.hold_state !== 'failed' || rules.workDone(b)) && (!rules.asking(b) || counted(b)));

/**
 * { open, reason, minutes, needs, at } for one more home after everything on `rows`. `at`: when the crew would be there, as an
 * instant. Pure but for the crew's other jobs, which come from its calendar.
 */
async function room(day, rows, { counted = () => true, now = Date.now() } = {}) {
  const jobs = await require('./teams').only(day, (await days().jobsFor(day.business_user_id, day.service_date, day.timezone)).jobs);
  // Coming back to a home the same day, agreed or offered, takes the hours it was given (./cases.js).
  const back = require('./duty').returnsOn(rows, day.service_date).map(({ proposal: { case: { return: visit, offer } } }) => (visit?.status === 'booked' ? visit : offer)).map((to) => ({ start: to.window_start, end: to.window_end }));
  const busy = [...(day.busy || []), ...back, ...jobs.filter((job) => job.id !== day.id && job.crew_day_id !== day.id)];
  const needs = day.minutes_per_home + (switchOf(day)?.spare_minutes || 0);
  const free = dayTime.stretchesAfter(day.service_date, onRoute(day, rows, counted), { ...day, busy }, now);
  const longest = Math.max(0, ...free.map((one) => one.minutes));
  const fits = free.find((one) => one.minutes >= needs);
  const total = free.reduce((sum, one) => sum + one.minutes, 0);
  return { open: Boolean(fits), reason: fits ? null : total >= needs ? 'split' : 'late', minutes: longest, needs, at: fits?.from || null };
}

/** Whether today is about walk-ups at all for this day. */
const applies = (day, now = Date.now()) => Boolean(switchOf(day)) && mayHave(day) && day.service_date === rules.todayIn(day.timezone, new Date(now)) && now < rules.localInstant(day.service_date, day.window_end, day.timezone).toMillis();
/** Whether this day takes a walk-up now: { open, reason, minutes, needs, at }. Null when it isn't about walk-ups at all. */
async function look(day, { exceptId = null, now = Date.now() } = {}) {
  if (!applies(day, now)) return null;
  const rows = (await store.bookingsByDay([day.id])).get(String(day.id)).filter((b) => b.id !== exceptId);
  const taken = require('./reads').committedIn(rows, day);
  // A place offered to a home that waited in line is promised until its price ends.
  const promised = await bookings().offeredFromLine(rows.filter((b) => b.status === 'price_offered' && Date.parse(b.quote_expires_at) > now).map((b) => b.id));
  const found = await room(day, rows, { now });
  // A walk-up is counted with the longest kind.
  const mixed = require('./lengths').kept(day) && !await require('./lengths').takes(day, { id: exceptId, option_id: null }, { asked: true });
  if (taken + promised >= day.capacity || mixed) return { ...found, open: false, reason: 'taken', at: null };
  return found;
}

const REFUSED = { late: 'It\'s too late for a visit today.', split: 'There isn\'t one free stretch long enough for a visit today.', taken: 'Today\'s last opening isn\'t available any more.' };
/** Whether this home is a walk-up: false while ordinary booking is open. Refuses when the day takes nobody. */
async function mustTake(day, { exceptId = null, optionId = null } = {}) {
  if (bookings().isTaking(day)) return false;
  const found = await look(day, { exceptId });
  if (!found) bookings().mustBeTaking(day);
  if (!found.open) throw new CrewDayError(409, 'NO_TIME_TODAY', REFUSED[found.reason], { reason: found.reason });
  if (optionId && (day.price_options || []).find((one) => one.id === optionId)?.needs_look) throw new CrewDayError(409, 'NEEDS_LOOK', 'The crew has to look at this one first, so it can\'t join today. Ask for another day.');
  if (!pilot.within(await require('./paidRoutes').view('household'), 'household', day).open) bookings().mustBeTaking(day);
  return true;
}
/** A walk-up's price stands for a quarter of an hour, and never past the day. */
const priceUntil = (day) => DateTime.min(DateTime.now().plus({ minutes: PRICE_MINUTES }), rules.localInstant(day.service_date, day.window_end, day.timezone)).toUTC().toISO();

const about = (instant, day, plus = 0) => `About ${rules.formatTime(DateTime.fromMillis(Math.round((instant + plus * 60000) / 300000) * 300000).toUTC().toISO(), day.timezone)}`;

/** On the invitation, beside everything it says today: null when the day isn't about walk-ups. Nothing about any other home. */
async function invitationView(day, crewName) {
  if (bookings().isTaking(day)) return null;
  const found = await look(day);
  // Nothing paid is taken, on this day or at all: `paid_routes` says so, and nobody is told that a visit fits.
  if (!found || !pilot.within(await require('./paidRoutes').view('household'), 'household', day).open) return null;
  const options = (day.price_options || []).filter((one) => !one.needs_look).map((one) => one.id);
  const open = found.open && options.length > 0;
  const until = `${crewName} is on ${day.street_label} until ${rules.formatTime(rules.localInstant(day.service_date, day.window_end, day.timezone).toUTC().toISO(), day.timezone)}`;
  const [title, text] = open ? ['A visit still fits today', `${minutesText(found.minutes)} are left. A visit needs ${found.needs}.`]
    : found.reason === 'taken' ? ['Today\'s last opening isn\'t available', 'Pick another date, or ask for one.'] : found.reason === 'split' ? ['No visit fits today', REFUSED.split]
      : ['It\'s too late for a visit today', found.minutes ? `${minutesText(found.minutes)} are left. A visit needs ${found.needs}.` : 'The crew\'s day is taken up.'];
  return { open, title, text, until_text: until, option_ids: open ? options : [] };
}

/** What the home ticks, and what is kept of it word for word. */
const consentText = (booking) => `Hold ${rules.formatReceipt(booking.price_cents)} now and charge it after my 24 hours to look, unless I report a problem. The crew may see my address now.`;

/** Homes still to be visited before this one today. */
async function before(booking, day) {
  const rows = (await store.bookingsByDay([day.id])).get(String(day.id));
  const place = (b) => [b.route_position ?? 1e6, String(b.created_at)];
  const [mine, at] = place(booking);
  return onRoute(day, rows, () => false).filter((b) => b.id !== booking.id && !rules.workDone(b)).filter((b) => { const [theirs, then] = place(b); return theirs < mine || (theirs === mine && then < at); }).length;
}
const joinedTitle = (ahead) => (ahead ? 'You\'re on today\'s route' : 'You\'re next');

/** The time it was told when it joined holds until its crew runs late, says another time or moves the visit: those are told in the visit's own words. */
const asJoined = (booking, day) => booking.service_date === day.service_date && rules.hhmm(booking.window_start) === rules.hhmm(day.window_start) && rules.hhmm(booking.window_end) === rules.hhmm(day.window_end) && !booking.eta_start;

/** On the household's page: beside its price, while its card is asked, and once it has joined. */
async function homeView(booking, day) {
  const own = mark(booking);
  if (own) {
    const waits = rules.asking(booking);
    return { state: waits ? 'asking' : 'joined', title: waits ? askingWords(booking)[0] : booking.status === 'booked' && !booking.missed_at && booking.service_date === day.service_date ? joinedTitle(await before(booking, day)) : null, total_cents: booking.price_cents, card_text: require('./cards').label(booking), ...(asJoined(booking, day) ? { arrives_text: own.arrives_text, done_by_text: own.done_by_text } : { arrives_text: null, done_by_text: null }), text: waits ? askingWords(booking)[1] : (asJoined(booking, day) && own.arrives_text ? 'The crew has your address now. These times are its estimate.' : 'The crew has your address now.') };
  }
  if (booking.status !== 'price_offered' || bookings().isTaking(day)) return null;
  const found = await look(day, { exceptId: booking.id });
  // Switched off, or the day's hours are over, with this price still in hand.
  if (!found) return day.service_date === rules.todayIn(day.timezone) ? { state: 'closed', title: 'No more visits today', arrives_text: null, done_by_text: null, text: applies({ ...day, pilot: { ...day.pilot, walk_ups: { on: true, date: day.service_date } } }) ? 'The crew isn\'t taking more homes today.' : REFUSED.late } : null;
  const paid = pilot.within(await require('./paidRoutes').view('household'), 'household', day, booking);
  if (!paid.open) return { state: 'closed', title: 'No more visits today', arrives_text: null, done_by_text: null, text: paid.text };
  return found.open ? { state: 'price', title: 'A visit still fits today', ...arrival(found, day), text: `We check the time once more, then hold ${rules.formatReceipt(booking.price_cents)}.`,
    consent_text: consentText(booking) }
    : { state: 'closed', title: 'No visit fits today any more', arrives_text: null, done_by_text: null, text: REFUSED[found.reason] };
}
/** While its card is asked: a title and a sentence. */
const askingWords = (booking) => (booking.hold_state === 'failed' ? ['Your bank wants your approval', 'Approve it with your bank, or try another card. There\'s no visit until your card is held.'] : ['Your card is being checked', 'There\'s no visit until your card is held.']);
const arrival = (found, day) => ({ arrives_text: about(found.at, day), done_by_text: about(found.at, day, day.minutes_per_home) });

// ── The card, and the place ────────────────────────────────────

/** What a reservation of a walk-up writes with it: its place, while its card is asked. */
const asked = (booking) => ({ ...(require('./claims').without(booking.proposal) || {}), walk_up: { state: 'asking', try: crypto.randomUUID(), since: nowIso(), arrives_text: null, done_by_text: null } });

/** Only the attempt it was read with: another one that began since is none of its business. */
const thisTry = (booking) => (q) => {
  const asks = q.eq('status', 'booked').eq('proposal->walk_up->>state', 'asking');
  return mark(booking).try ? asks.eq('proposal->walk_up->>try', mark(booking).try) : asks.is('proposal->walk_up->>try', null);
};

/** Back to its price, as if nothing had been tapped. `unsure`: the bank hasn't said what became of its card. */
async function undo(given, { ended = null, unsure = false, turns = 5 } = {}) {
  if (!mark(given)) return false;
  // As it is now: whatever else was written on it since stays. Another try is somebody else's to end.
  const read = await money.readBooking(given.id);
  const booking = mark(read) && mark(read).try === mark(given).try ? { ...read, invoice_id: read.invoice_id || given.invoice_id } : given;
  const { walk_up: _gone, ...rest } = booking.proposal || {};
  // Its room is free only once the bank says that nothing is held (./claims.js): until then it counts, also after the visit ended.
  const proposal = unsure || booking.invoice_id ? { ...rest, walk_unsure: rest.walk_unsure || { since: nowIso() } } : rest;
  const fields = ended ? { status: 'cancelled', cancelled_by: 'system', cancelled_at: nowIso(), cancel_reason: ended, ...require('./accessNote').NONE } : { status: 'price_offered', quote_accepted_at: null, consent_at: null, payment_method_id: null, card_brand: null, card_last4: null };
  const back = await money.patch(booking.id, { ...fields, proposal: Object.keys(proposal).length ? proposal : null, route_position: null, hold_state: null, hold_failure: null, hold_fix_by: null, hold_expires_at: null, hold_claimed_at: null, invoice_id: null }, (q) => money.asRead(booking)(thisTry(booking)(q)));
  if (!back) return turns > 1 && booking !== given ? undo(given, { ended, unsure, turns: turns - 1 }) : false;
  if (booking.invoice_id) await money.closeInvoice(booking.invoice_id).catch((err) => logger.warn('crewDay.hold_left_for_sweep', { bookingId: booking.id, error: err.message }));
  return (!unsure && back.proposal?.walk_unsure && await money.allKnown(back).catch(() => false) && await cleared(back)) || back;
}

/**
 * Its card holds: now it gets the stretch, or another home has it. Homes already kept count, those still being asked don't: the
 * first whose hold stands is the first. Answers { booking } or { taken: true }.
 */
async function keep(booking, now = Date.now()) {
  let place = null;
  const day = await writeOn(booking.crew_day_id, async (fresh) => {
    const kept = new Set((fresh.pilot?.walk_ups?.kept || []).map(String));
    if (kept.has(String(booking.id))) { place = place || { at: now }; return { ...fresh.pilot }; }
    const rows = (await store.bookingsByDay([fresh.id])).get(String(fresh.id)).filter((b) => b.id !== booking.id);
    const found = await room(fresh, rows, { counted: (b) => kept.has(String(b.id)), now });
    if (!found.open) { place = null; return null; }
    place = found;
    return { ...(fresh.pilot || {}), walk_ups: { ...(fresh.pilot?.walk_ups || {}), kept: [...kept, String(booking.id)] } };
  });
  if (!day || !place) return { taken: true };
  let current = booking;
  for (let attempt = 0; attempt < 5 && mark(current)?.try === mark(booking).try; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only when something else was written on the visit in between */
    const read = current;
    const held = await money.patch(read.id, { route_position: LAST_ON_ROUTE, proposal: { ...(read.proposal || {}), walk_up: { ...mark(read), state: 'joined', held_at: nowIso(), ...arrival({ at: place.at }, day) } } },
      (q) => money.asRead(read)(thisTry(booking)(q).eq('hold_state', 'placed').eq('invoice_id', booking.invoice_id)));
    if (held) return { booking: held, day };
    current = await money.readBooking(booking.id);
    if (mark(current)?.state === 'joined' || current.hold_state !== 'placed') break;
    /* eslint-enable no-await-in-loop */
  }
  if (current.status === 'booked' && mark(current)?.state === 'joined') return { booking: current, day, before: true };
  // Still this try, and its card holds: only the write didn't get through. The clock finishes it (run).
  return current.hold_state === 'placed' && mark(current)?.try === mark(booking).try ? { later: true } : { gone: true };
}

/** The crew and the home hear, once, when it has joined. */
async function tell(day, booking, who = {}) {
  const notices = require('./notices');
  await store.addEvent({ day, booking, actorUserId: who.userId || booking.household_user_id || null, actorRole: 'household', kind: 'quote_accepted', visibleTo: 'both', data: { quote_no: booking.quote_no, total_cents: booking.price_cents, consent: booking.consent_text, walk_up: true } });
  await notices.walkUpJoined(day, booking, joinedTitle(await before(booking, day).catch(() => 1))).catch(() => {});
  await notices.homeJoined(day, booking).catch(() => {});
}

const LATER = () => new CrewDayError(503, 'HOLD_UNSURE', 'Your card holds, but we couldn\'t finish your visit just now. We try again by ourselves in a few minutes. Refresh to see where it stands.');
const UNSURE = () => new CrewDayError(503, 'HOLD_UNSURE', 'We couldn\'t reach your bank. There\'s no visit yet. Try again in a moment.');

/**
 * Before a card is asked: the bank has answered for every earlier attempt of this home today, or none is asked. It counts a visit
 * that ended because its card wasn't held in time as well, since the same person may have scanned again.
 */
async function mustBeKnown(booking) {
  const same = supabaseAdmin.from('CrewDayBooking').select('*').eq('crew_day_id', booking.crew_day_id).eq('cancel_reason', 'walk_up_not_held');
  const { data, error } = await (booking.household_user_id ? same.eq('household_user_id', booking.household_user_id) : same.is('household_user_id', null).eq('contact_email', booking.contact_email)).limit(20);
  if (error) throw store.unavailable('walk_up_known', error);
  for (const one of [booking, ...(data || [])]) {
    /* eslint-disable no-await-in-loop -- few */
    if (!await money.allKnown(one)) throw UNSURE();
    if (one.proposal?.walk_unsure) await cleared(one);
    /* eslint-enable no-await-in-loop */
  }
}
/** Takes the open question off, on the visit as it is now: its bank was asked in between, and whatever was written meanwhile stays. */
async function cleared(booking) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only when something else changed the visit in between */
    const now = await money.readBooking(booking.id);
    if (now?.proposal?.walk_unsure?.since !== booking.proposal.walk_unsure.since) return null;
    const { walk_unsure: _known, ...proposal } = now.proposal;
    const done = await money.patch(now.id, { proposal: Object.keys(proposal).length ? proposal : null }, money.asRead(now));
    if (done) return done;
    /* eslint-enable no-await-in-loop */
  }
  return null;
}
const TAKEN = () => new CrewDayError(409, 'TIME_TAKEN', 'Another home just took the last opening today. Nothing was charged.');

/** The rest of a reservation, from its place to its hold: { booking, approve }. Every way out leaves both or neither. */
async function finish(reserved, day, who) {
  const held = await money.placeHold(reserved, day, { quiet: true, first: true }).catch((err) => {
    logger.warn('crewDay.walk_up_bank', { bookingId: reserved.id, error: err.message });
    return null;
  });
  // Ended, or begun anew, while the bank was asked: whatever it answered isn't this attempt's any more.
  if (held && (held.status !== 'booked' || mark(held)?.try !== mark(reserved).try)) throw UNSURE();
  if (held?.hold_state === 'failed' && held.hold_failure === 'authentication_required') {
    const opened = await money.approval(held, day).catch(() => null);
    if (opened) return opened;
  } else if (held?.hold_state === 'failed') {
    await undo(held);
    throw new CrewDayError(402, 'CARD_DECLINED', `${require('./cards').label(reserved)} was declined. There's no visit yet and nothing is held. Try another card.`);
  }
  if (held?.hold_state !== 'placed') {
    await undo(held || reserved, { unsure: true });
    throw UNSURE();
  }
  return { booking: await settle(held, who), approve: null };
}

/**
 * Another card while the first one waits for its bank (POST /visits/:id/card): a new attempt. What was asked before is let go
 * first, and it ends as every attempt does: with a visit, or with neither visit nor hold.
 */
async function anotherCard(booking, day, card, who) {
  if (money.claimLive(booking.hold_claimed_at)) throw new CrewDayError(409, 'CHANGED', 'Your card is being checked right now. Refresh in a moment to see where it stands.');
  let next = null;
  for (let attempt = 0, now = booking; attempt < 5 && !next && mark(now)?.try === mark(booking).try && (now.hold_attempts || 0) === (booking.hold_attempts || 0); attempt += 1) {
    /* eslint-disable no-await-in-loop -- the next try only when something else was written on the visit in between */
    const read = now;
    next = await money.patch(read.id, { ...card, invoice_id: null, hold_state: null, hold_failure: null, hold_fix_by: null, hold_expires_at: null, consent_at: nowIso(), proposal: { ...read.proposal, walk_up: { ...mark(read), try: crypto.randomUUID(), since: nowIso() } } }, (q) => money.asRead(read)(thisTry(booking)(q)));
    if (!next) now = await money.readBooking(booking.id);
    /* eslint-enable no-await-in-loop */
  }
  if (!next) return { booking: await checked(await money.readBooking(booking.id), who), approve: null };
  if (!await money.allKnown(next).catch(() => false)) {
    await undo(next, { unsure: true });
    throw UNSURE();
  }
  return finish(next, day, who);
}

/** From a hold that stands to a visit, or to neither. */
async function settle(held, who = {}) {
  const became = await keep(held);
  if (became.taken) {
    await undo(held);
    throw TAKEN();
  }
  if (became.later) throw LATER();
  if (became.gone) throw UNSURE();
  if (!became.before) {
    await tell(became.day, became.booking, who);
    await require('./orBusiness').reserved(became.booking, became.day);
  }
  return became.booking;
}

/** After the bank asked the home itself (POST /visits/:id/card-check): what the bank says now decides. */
async function checked(booking, who) {
  if (!rules.asking(booking)) return booking;
  const now = await money.checkCard(booking.id);
  return rules.asking(now) && now.hold_state === 'placed' ? settle(now, who) : now;
}

/** Every minute: homes left in the middle. One whose bank said yes joins after all; any other is undone, and hears so. */
async function run({ now = Date.now() } = {}) {
  const result = { joined: 0, undone: 0, known: 0 };
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('*').eq('status', 'booked').eq('proposal->walk_up->>state', 'asking').order('created_at').limit(100);
  if (error) throw store.unavailable('walk_ups', error);
  for (const booking of data || []) {
    const age = now - Date.parse(mark(booking).since);
    // A bank that is still being asked has its time, but not more than the home has.
    if (age < LEFT_ALONE_MS || (age < APPROVE_MINUTES * 60 * 1000 && money.claimLive(booking.hold_claimed_at))) continue; // eslint-disable-line no-continue
    /* eslint-disable no-await-in-loop -- few */
    try {
      const current = await checked(booking, {});
      if (rules.asking(current) && age >= APPROVE_MINUTES * 60 * 1000) {
        if (await undo(current, { ended: 'walk_up_not_held' })) {
          result.undone += 1;
          await require('./notices').walkUpOver(await store.getDay(current.crew_day_id), current).catch(() => {});
        }
      } else if (!rules.asking(current) && mark(current)) result.joined += 1;
    } catch (err) {
      if (err.code === 'TIME_TAKEN') result.undone += 1;
      else logger.warn('crewDay.walk_up_later', { bookingId: booking.id, error: err.message });
    }
    /* eslint-enable no-await-in-loop */
  }
  // Attempts the bank never answered for: asked again until it does, so the home can go on.
  const { data: open, error: unread } = await supabaseAdmin.from('CrewDayBooking').select('*').not('proposal->walk_unsure', 'is', null).order('created_at').limit(100);
  if (unread) throw store.unavailable('walk_ups_unsure', unread);
  for (const booking of open || []) if (await money.allKnown(booking).catch(() => false)) { await cleared(booking); result.known += 1; } // eslint-disable-line no-await-in-loop
  return result;
}

module.exports = { applies, crewView, setSwitch, look, mustTake, priceUntil, invitationView, homeView, mustBeKnown, consentText, askingWords, anotherCard, asked, finish, checked, run };
