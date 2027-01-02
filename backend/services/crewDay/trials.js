'use strict';

/**
 * The order in which the pilot's paid routes come (docs/product/crew-day/README.md). One at a time, over all crews.
 *
 *   Trial A   two guaranteed visits of one crew, no paid extra work. Again until one of them had two homes that really paid, and staff
 *             wrote down that every transaction of it was reconciled, through to the crew's payout. With one paid home it was tried, and
 *             its money is reconciled all the same
 *   Trial B   the same crew and work, three homes that all have to come, their minimum counted in cards that hold. Again until one of
 *             them ran. After each that was tried, also one that fell short, staff write the review of what is promised, what was lost,
 *             the cash and the next route
 *   Routes    like the days before, one after the other. A second crew from the sixth on. After ten, failed ones too, a review
 *
 * A number opens nothing, and neither does what staff write: the founder names how far the pilot may go, and both have to be there.
 *
 *   CREW_DAY_PILOT_STAGE=trial_a|trial_b|routes|second_crew   the farthest the founder allows. Anything else: no paid day at all
 *
 * Every other rule stays as it is: the three gates (./gates.js), the pilot's limits (./pilot.js), one day a week (./pilotWeek.js).
 *
 * A route has its number from the moment its day opens, whatever becomes of it: one record with an id made from the number, so that of
 * two days that open at the same moment, on whatever servers, one gets it. What staff write are events too, and never changed.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError } = rules;
const RULES = { required: true, trial_a: { capacity: 2, paid: 2 }, trial_b: { capacity: 3, min_homes: 3 }, second_crew_from: 6, review_every: 10 };
/** The steps are the pilot's: once the founder ended its limits (./pilot.js) no route waits for another one. */
const binds = () => RULES.required && !require('./pilot').setting.ended();
const STAGES = ['trial_a', 'trial_b', 'routes', 'second_crew'];
const KINDS = { route: 'pilot_route', written: 'pilot_checkpoint' };
// A day that took its number and isn't open yet belongs to an opening under way, or to one that died.
const OPENING_MS = 2 * 60 * 1000;
const NAMES = { trial_a: 'Trial A', trial_b: 'Trial B', routes: 'Route' };
/** What staff write, and what each has to say. */
const WRITTEN = {
  reconciled: { title: 'Every transaction was reconciled', fields: { how: 'What was compared: the bank, the tax, the crew\'s statement and its payout?', differences: 'Which differences were there, and what became of them?' } },
  after_b: { title: 'The review before the third route', fields: { promises: 'What is promised to homes and crews right now?', losses: 'What was lost, and why?', cash: 'What cash is there, and what of it is protected?', next_route: 'What would the next route add?', decision: 'What did the founder decide?' } },
  after_ten: { title: 'The review after ten routes', fields: { worked: 'What worked, and what failed?', support: 'How many minutes did a route take us, and for what?', crews: 'What did the crews earn, and did they open again?', decision: 'What did the founder decide?' } },
};

const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, { field });
const refuse = (message, extra) => Object.assign(new CrewDayError(extra ? 422 : 409, 'PILOT_STEP', message, extra), {});
/** How far the founder allows: 0 is nowhere. */
const allowed = () => STAGES.indexOf(String(process.env.CREW_DAY_PILOT_STAGE || '').trim()) + 1;
const stageOf = (key) => STAGES.indexOf(key) + 1;
/** The same id for the same thing on every server: a route's number is taken once, and what staff write about it is written once. */
function idOf(...what) {
  const h = crypto.createHash('sha256').update((what.length > 1 ? what : [KINDS.route, ...what]).join('|')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Every route there was: [{ number, id, day, rows, trial, state, payments }], the first one first. `state`: opening, active, over. `ran`: work was done at a home. */
async function routes(now = Date.now()) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('id, crew_day_id, data, created_at').eq('kind', KINDS.route).limit(1000);
  if (error) throw store.unavailable(KINDS.route, error);
  const dayIds = [...new Set(data.map((e) => e.crew_day_id))];
  const [days, rowsOf] = await Promise.all([store.daysById(dayIds), store.bookingsByDay(dayIds)]);
  const paid = await require('./money').paymentsOf([...rowsOf.values()].flat());
  return data.map((e) => {
    const day = days.get(String(e.crew_day_id));
    const rows = rowsOf.get(String(e.crew_day_id)) || [];
    const opened = Boolean(day) && ['open', 'in_progress', 'done', 'cancelled'].includes(day.status);
    // A home that still has its visit ahead keeps the route going, also when the day itself is done.
    // One that Pantopus called off can't run any more: only a home that has a new date still keeps it going (./duty.js).
    const off = opened && require('./pilot').calledOff(day);
    const going = opened && (off ? rows.some((b) => rules.ON_ROUTE.includes(b.status)) : ['open', 'in_progress'].includes(day.status) || rows.some((b) => [...rules.ON_ROUTE, 'new_dates'].includes(b.status)));
    const state = opened ? (going ? 'active' : 'over') : now - Date.parse(e.created_at) < OPENING_MS ? 'opening' : 'dead';
    return { number: e.data.number, id: e.id, at: e.created_at, trial: e.data.trial, day, rows, state, ran: rows.some((b) => rules.workDone(b) || (b.status === 'refunded' && b.done_at)), payments: rows.flatMap((b) => paid.get(String(b.id)) || []) };
  }).sort((a, b) => a.number - b.number);
}
/** Why a route that is over had no work done, for staff, or null. It was tried all the same. */
function whyNotRun({ state, ran, day }) {
  if (state !== 'over' || ran) return null;
  if (require('./pilot').calledOff(day)) return 'Pantopus didn\'t have both people on duty.';
  if (day.status === 'cancelled' && day.cancel_reason === 'minimum_not_met') return 'Too few homes came together.';
  if (day.status === 'cancelled') return day.cancelled_by === 'crew' ? 'The crew called it off.' : 'Pantopus called it off.';
  return 'No home was left on it.';
}
/** What staff wrote, the newest first. */
async function written() {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('id, crew_day_id, data, actor_user_id, created_at').eq('kind', KINDS.written).order('created_at', { ascending: false }).limit(200);
  if (error) throw store.unavailable(KINDS.written, error);
  return (data || []).map((e) => ({ ...e.data, crew_day_id: e.crew_day_id, by: e.actor_user_id, at: e.created_at }));
}

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Homes of a route whose payment was taken and didn't go back in full. */
const paidHomes = ({ rows }) => rows.filter((b) => b.status === 'paid').length;
/** Up to which ten the review was written: 1 for the first ten routes. Two for the same ten are one. */
const tensWritten = (notes) => Math.max(0, ...notes.filter((note) => note.key === 'after_ten').map((note) => note.tens || 1));
/** What keeps a route's transactions from being reconciled yet, or null. */
function unsettled({ payments, rows }) {
  if (rows.some((b) => rules.COMMITTED.includes(b.status) && b.status !== 'paid')) return 'Not every home is paid or ended yet.';
  if (rows.some((b) => b.problem_status === 'open')) return 'A report is still open.';
  const waits = payments.filter((p) => p.captured_at && p.payment_status !== 'refunded_full' && !p.transfer_completed_at).length;
  return waits ? `${count(waits, 'payment hasn\'t', 'payments haven\'t')} reached the crew yet.` : null;
}

/**
 * Where the pilot is: { number, trial, needs, text, crew, active, ... }. `needs`: sentences for staff, everything that is missing before the
 * next route. `trial`: what the next one is. `crew`: the business that has to do it, or null for any that takes part.
 */
function next(list, notes, beside = null) {
  const real = list.filter((route) => route.state !== 'dead');
  const active = real.find((route) => ['active', 'opening'].includes(route.state)) || null;
  const over = real.filter((route) => route.state === 'over');
  const reconciled = (route) => notes.some((note) => note.key === 'reconciled' && String(note.crew_day_id) === String(route.day.id));
  const charged = (route) => route.payments.some((p) => p.captured_at);
  const a = over.find((route) => route.trial === 'trial_a' && paidHomes(route) >= RULES.trial_a.paid && reconciled(route)) || null;
  const reviewed = (route) => notes.some((note) => note.key === 'after_b' && String(note.crew_day_id) === String(route.day.id));
  const b = over.find((route) => route.trial === 'trial_b' && route.ran && reviewed(route)) || null;
  const trial = !a ? 'trial_a' : !b ? 'trial_b' : 'routes';
  const attempts = real.length;
  const tens = Math.floor(attempts / RULES.review_every);
  const needs = [];
  if (active) needs.push(`${NAMES[active.trial]}, route ${active.number}, isn't over yet. One route at a time.`);
  if (beside) needs.push(`A day that was opened without the pilot's limits isn't over yet, on ${rules.formatDay(beside)}. One route at a time.`);
  // Whatever became of a trial: money that was taken on it is reconciled before the next route.
  for (const route of over.filter((one) => one.trial === 'trial_a' && charged(one) && !reconciled(one))) needs.push(`Write down that every transaction of route ${route.number} was reconciled.`);
  for (const route of over.filter((one) => one.trial === 'trial_b' && !reviewed(one))) needs.push(`Route ${route.number} was Trial B${route.ran ? '' : ' and didn\'t run'}. Write the review of promises, losses and cash before another route.`);
  if (tens > tensWritten(notes)) needs.push(`${count(attempts, 'route')} were tried. Write the review before another one.`);
  if (trial === 'trial_b' && typeof rules.byHeldCards !== 'function') needs.push('Trial B counts its minimum in cards that hold. This server can\'t do that yet.');
  if (allowed() < stageOf(trial)) needs.push(allowed() ? `The founder hasn't allowed ${trial === 'routes' ? 'routes after the trials' : NAMES[trial]} yet.` : 'The founder hasn\'t allowed any trial yet.');
  const first = real[0]?.day?.business_user_id || null;
  const second = trial === 'routes' && attempts + 1 >= RULES.second_crew_from && allowed() >= stageOf('second_crew');
  return { number: attempts + 1, attempts, trial, needs, active, a, crew: second ? null : first, service: trial === 'trial_b' ? a.day.service : null };
}

/**
 * The date of a day that was opened while the pilot's limits were ended (./pilot.js) and isn't over, or null. It has no number of its own, and no route begins beside it
 * once the limits hold again. It is over as any route is: when no home has its visit ahead. Not asked while no route waits for another.
 */
async function besideThem() {
  if (!binds()) return null;
  const mine = (query, at) => query.eq(`${at}pilot->>no_limits`, 'true').limit(1);
  const [days, homes] = await Promise.all([mine(supabaseAdmin.from('CrewDay').select('service_date').eq('kind', 'offer').in('status', ['open', 'in_progress']), ''),
    mine(supabaseAdmin.from('CrewDayBooking').select('service_date, day:crew_day_id!inner(pilot)').in('status', [...rules.ON_ROUTE, 'new_dates']), 'day.')]);
  for (const { error } of [days, homes]) if (error) throw store.unavailable('pilot_beside', error);
  return days.data[0]?.service_date || homes.data[0]?.service_date || null;
}
const standsAt = async () => next(...await Promise.all([routes(), written(), besideThem()]));
/** How many visits a day that comes in any case needs room for before it opens (./paidRoutes.js, mustHoldLeast): both of Trial A, which proves nothing with one, else the one it comes for. */
const visitsOf = (where) => (where.trial === 'trial_a' ? RULES.trial_a.paid : 1);
const visitsToHold = async () => (binds() ? visitsOf(await standsAt()) : 1);

/** Why a day of this shape can't be the next route, { message, field }, or null: in the words of its crew. */
function misfit(where, day) {
  if (where.crew && String(day.business_user_id) !== String(where.crew)) return { message: 'The pilot goes on with the crew it began with for now. You can save this day as a draft.' };
  if (where.trial === 'trial_a') {
    if (day.commitment !== 'guaranteed') return { message: 'The first paid day goes ahead whatever happens. Choose that you come in any case.', field: 'commitment' };
    if (day.capacity !== RULES.trial_a.capacity) return { message: `The first paid day is for ${RULES.trial_a.capacity} homes. Set ${RULES.trial_a.capacity} places.`, field: 'capacity' };
  }
  if (where.trial === 'trial_b') {
    if (where.service && day.service !== where.service) return { message: `The second paid day is for the same work as the first, ${rules.SERVICES[where.service].label.toLowerCase()}.`, field: 'service' };
    if (day.commitment !== 'conditional' || day.min_homes !== RULES.trial_b.min_homes) return { message: `The second paid day goes ahead once ${RULES.trial_b.min_homes} homes reserve. Set that minimum.`, field: 'min_homes' };
    if (day.capacity !== RULES.trial_b.capacity) return { message: `The second paid day is for ${RULES.trial_b.capacity} homes. Set ${RULES.trial_b.capacity} places.`, field: 'capacity' };
  }
  return null;
}
/**
 * Whether there is room for the next route, as far as anybody can say before its day is written: at the prices of the last one. { least, room, text }, or null before the first
 * route and where nothing is known. Only for what is shown: a day's own prices decide when it opens (./paidRoutes.js, mustHoldLeast). `business`: the crew whose own limit counts, the last
 * route's unless it is said.
 */
function roomNext(where, list, money, business = null) {
  // While something else is missing nobody knows yet which route is next, and with the pilot's limits ended every day is asked for its own number.
  if (where.needs.length || !binds()) return null;
  const last = where.trial === 'trial_b' ? where.a : list.filter((route) => route.state === 'over').pop();
  if (!last || !money?.config.on || money.config.missing.length) return null;
  const { leastOf, roomAhead } = require('./paidRoutes');
  const least = leastOf(where.trial === 'trial_b' ? { ...last.day, commitment: 'conditional', min_homes: RULES.trial_b.min_homes } : last.day, visitsOf(where));
  if (!Number.isFinite(least.cents)) return null;
  const room = roomAhead(money, least, business || last.day.business_user_id);
  const m = rules.formatReceipt;
  const back = room.most_cents !== null ? `That is more than the whole limit of ${m(room.most_cents)}, so waiting doesn't help. ${where.trial || last.day.commitment !== 'conditional' ? 'Lower prices would, or a higher limit, which the founder decides.' : 'A smaller minimum or lower prices would.'}` : room.from ? `There is room from ${rules.formatDay(require('luxon').DateTime.fromISO(room.from, { zone: last.day.timezone }).toISODate(), { long: true })}, if nothing else is taken by then.` : 'Nobody can say yet when there is room.';
  return { ...room, text: room.fits ? null : `At the prices of route ${last.number}, ${count(least.charges, 'home')} ${least.charges === 1 ? 'needs' : 'need'} ${m(room.needs_cents)} of room, and there is ${m(room.room_cents)}. ${back}` };
}
const WAIT = 'The pilot has one Crew Day at a time, and the next one isn\'t open yet. Save this day as a draft. Nothing is lost.';

/** Refuses a day that can't be the next route. Answers where the pilot is. */
async function mustFit(day) {
  if (!binds()) return null;
  const where = await standsAt();
  if (where.needs.length) throw refuse(WAIT);
  const wrong = misfit(where, day);
  if (wrong) throw refuse(wrong.message, wrong.field ? { field: wrong.field } : undefined);
  return where;
}
/**
 * Refuses an offer whose day couldn't open as it is: an offer that is sent can't be changed, and a home would choose it for nothing. Only while the
 * next route is open: during another one nobody knows yet which comes next, and opening decides.
 */
async function offerMustFit(offer) {
  if (!binds()) return;
  const where = await standsAt();
  if (where.needs.length) return;
  if (where.crew && String(offer.business_user_id) !== String(where.crew)) throw refuse('The pilot goes on with the crew it began with for now. You can offer again once it takes more crews.');
  const first = await require('./pilotWeek').whyNotFirst(offer.service_date);
  if (first) throw new CrewDayError(409, 'PILOT_FIRST', first, { field: 'service_date' });
  const wrong = misfit(where, offer);
  if (wrong) throw refuse(wrong.message, wrong.field ? { field: wrong.field } : undefined);
}
/** Takes the next number for a day that opens. Answers { pilot, giveBack }: what the day keeps of it, and what undoes it when the day doesn't open after all. */
async function take(day) {
  if (!binds()) return { pilot: {}, giveBack: async () => {} };
  const where = await mustFit(day);
  const id = idOf(where.number);
  // One that died while it opened never was a route: its number is free again.
  const dead = (await routes()).find((route) => route.id === id && route.state === 'dead');
  if (dead) {
    const { error } = await supabaseAdmin.from('CrewDayEvent').delete().eq('id', id).eq('created_at', dead.at);
    if (error) throw store.unavailable(KINDS.route, error);
  }
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').upsert([{ id, crew_day_id: day.id, actor_role: 'system', kind: KINDS.route, visible_to: 'operator', data: { number: where.number, trial: where.trial } }], { onConflict: 'id', ignoreDuplicates: true }).select('id');
  if (error) throw store.unavailable(KINDS.route, error);
  if (!data.length) throw refuse(WAIT);
  return { pilot: { route: { number: where.number, trial: where.trial } }, giveBack: async () => { await supabaseAdmin.from('CrewDayEvent').delete().eq('id', id).eq('crew_day_id', day.id); } };
}
/** For the crew's form: { open, text, commitment, capacity, min_homes } of the next route, or null when nothing is asked of it. What can't be read says nothing: opening decides. */
async function forCrew(businessUserId) {
  if (!binds()) return null;
  const list = await routes();
  const where = next(list, ...await Promise.all([written(), besideThem()]));
  const of = (more) => ({ open: true, text: null, commitment: null, capacity: null, min_homes: null, ...more });
  if (where.needs.length || (where.crew && String(businessUserId) !== String(where.crew))) return of({ open: false, text: WAIT });
  // At the prices of the last route: a day with other prices can get another answer when it opens. No word of our limits.
  const room = roomNext(where, list, await require('./paidRoutes').standing(), businessUserId);
  if (room && !room.fits) return of({ open: false, text: require('./paidRoutes').TEXT.crew.paused });
  if (where.trial === 'trial_a') return of({ commitment: 'guaranteed', capacity: RULES.trial_a.capacity, text: `The first paid day is for ${RULES.trial_a.capacity} homes, and you come in any case.` });
  if (where.trial === 'trial_b') return of({ commitment: 'conditional', ...RULES.trial_b, text: `The second paid day is for ${RULES.trial_b.capacity} homes and goes ahead once ${RULES.trial_b.min_homes} reserve.` });
  return null;
}
/** The places of a trial stay what they were when it opened. */
function mustKeep(day, capacity) {
  const wanted = RULES[day?.pilot?.route?.trial]?.capacity;
  if (wanted && capacity !== undefined && capacity !== wanted) throw refuse(`This day is for ${wanted} homes. The number of places stays as it is.`, { field: 'capacity' });
}
/** Trial A has no paid extra work, whatever the setting for extras says. */
const mayAddExtras = (day) => day?.pilot?.route?.trial !== 'trial_a';

/** What may be written now, and why not yet: { key: { ok, why, crew_day_id } }. */
function canWrite(list, notes) {
  const over = list.filter((route) => route.state === 'over');
  const done = (route) => notes.some((note) => note.key === 'reconciled' && String(note.crew_day_id) === String(route.day.id));
  const open = over.filter((route) => route.payments.some((p) => p.captured_at) && !done(route));
  const [first] = [...open.filter((route) => route.trial === 'trial_a'), ...open];
  const tried = over.filter((route) => route.trial === 'trial_b');
  const b = tried.filter((route) => !notes.some((note) => note.key === 'after_b' && String(note.crew_day_id) === String(route.day.id))).pop();
  const all = list.filter((route) => route.state !== 'dead');
  const real = all.length;
  const tens = Math.floor(real / RULES.review_every);
  const no = (why) => ({ ok: false, why, crew_day_id: null });
  const waits = first && unsettled(first);
  return {
    reconciled: !first ? no('No route waits for it.') : waits ? { ok: false, why: `Route ${first.number}: ${waits}`, crew_day_id: first.day.id } : { ok: true, why: null, crew_day_id: first.day.id, payments: first.payments.filter((p) => p.captured_at).length, charged_cents: first.payments.filter((p) => p.captured_at).reduce((sum, p) => sum + p.amount_total, 0) },
    after_b: !b ? no(tried.length ? 'Every Trial B that was tried has its review.' : 'Trial B hasn\'t been tried yet.') : list.some((route) => ['active', 'opening'].includes(route.state)) ? no('A route is still going.') : unsettled(b) ? no(`Route ${b.number}: ${unsettled(b)}`) : { ok: true, why: null, crew_day_id: b.day.id },
    after_ten: tens <= tensWritten(notes) ? no(`${real} of ${(tensWritten(notes) + 1) * RULES.review_every} routes ${real === 1 ? 'was' : 'were'} tried.`) : { ok: true, why: null, tens, crew_day_id: all[real - 1].day.id },
  };
}

/** GET /api/admin/street-days/pilot-steps */
async function page() {
  const [list, notes, beside] = await Promise.all([routes(), written(), besideThem()]);
  const where = next(list, notes, beside);
  const money = await require('./paidRoutes').standing().catch(() => null);
  const room = roomNext(where, list, money);
  const needs = [...where.needs, ...(room?.text ? [room.text] : [])];
  const text = needs.length ? null : `The next route is number ${where.number}: ${where.trial === 'routes' ? 'a day like the ones before' : where.trial === 'trial_a' ? 'Trial A, two guaranteed visits and no paid extra work' : 'Trial B, three homes that all have to come'}. It opens only while all three gates are open.${where.trial === 'trial_a' ? '' : ' Opening keeps no room. Prices that need a look and paid add-ons aren\'t counted then, so a day with them can still run out of room before its minimum.'}`;
  return { allowed: STAGES[allowed() - 1] || null, next: { number: where.number, trial: where.trial, needs, text, same_crew: Boolean(where.crew) }, attempts: where.attempts, required: binds(),
    routes: list.filter((route) => route.state !== 'dead').map((route) => ({ number: route.number, trial: route.trial, crew_day_id: route.day.id, title: route.day.title, date_text: rules.formatDay(route.day.service_date), state: route.state === 'opening' ? 'active' : route.state, ran: route.ran, why: whyNotRun(route),
      homes_paid: paidHomes(route), reconciled: notes.some((note) => note.key === 'reconciled' && String(note.crew_day_id) === String(route.day.id)), waits_for: route.state === 'over' ? unsettled(route) : null })),
    can_write: canWrite(list, notes), fields: Object.fromEntries(Object.entries(WRITTEN).map(([key, { title, fields }]) => [key, { title, fields }])), written: notes,
    // What the review before the third route has to look at, as it is now.
    money: money && { outstanding_cents: money.outstanding_cents, loss_cents: money.loss_cents, funding_cents: money.config.funding.cents, ceiling_cents: money.ceiling_cents, protected_cents: money.config.limits?.protected_cents ?? null } };
}
/** POST /pilot-steps { key, crew_day_id, …the fields, payments?, charged_cents? }: whole or not at all. It opens nothing by itself. */
async function write(userId, body = {}) {
  const kind = Object.hasOwn(WRITTEN, String(body.key)) ? WRITTEN[body.key] : null;
  if (!kind) throw invalid('Pick what you write down.', 'key');
  const said = {};
  for (const [key, question] of Object.entries(kind.fields)) {
    said[key] = String(body[key] || '').trim().slice(0, 2000);
    if (said[key].length < 10) throw invalid(question, key);
  }
  const may = canWrite(...await Promise.all([routes(), written()]))[body.key];
  if (!may.ok) throw new CrewDayError(409, 'NOT_YET', may.why);
  if (String(body.crew_day_id || '') !== String(may.crew_day_id)) throw new CrewDayError(409, 'CHANGED', 'The routes just changed. Refresh and look again.');
  // Whoever says that everything was reconciled says how much that was. A sum from an older look isn't this one.
  if (body.key === 'reconciled' && (Number(body.payments) !== may.payments || Number(body.charged_cents) !== may.charged_cents)) throw new CrewDayError(409, 'CHANGED', `This route has ${count(may.payments, 'payment')}, ${rules.formatReceipt(may.charged_cents)} together. Refresh and compare again.`);
  const money = await require('./paidRoutes').standing();
  // One for each route, or for each ten: of two people who write at the same moment one is heard, and the other reads it.
  const { data: mine, error } = await supabaseAdmin.from('CrewDayEvent').upsert([{ id: idOf(KINDS.written, body.key, may.tens || may.crew_day_id), crew_day_id: may.crew_day_id, actor_user_id: userId, actor_role: 'operator', kind: KINDS.written, visible_to: 'operator',
    data: { key: body.key, ...said, ...(may.tens ? { tens: may.tens } : {}), ...(body.key === 'reconciled' ? { payments: may.payments, charged_cents: may.charged_cents } : {}), outstanding_cents: money.outstanding_cents, loss_cents: money.loss_cents, funding: money.config.funding } }], { onConflict: 'id', ignoreDuplicates: true }).select('id');
  if (error) throw store.unavailable(KINDS.written, error);
  if (!mine.length) throw new CrewDayError(409, 'CHANGED', 'Somebody has just written this. Refresh to read it.');
  return page();
}

module.exports = { RULES, STAGES, allowed, next, misfit, mustFit, offerMustFit, visitsToHold, take, forCrew, mustKeep, mayAddExtras, page, write };
