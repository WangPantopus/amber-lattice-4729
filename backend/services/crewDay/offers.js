'use strict';

/**
 * A crew's offer to a street that asked (docs/product/crew-day/README.md): a day, its hours, prices and terms, good for 24
 * hours. It holds nobody's calendar and nobody's money, and no crew sees another's.
 *
 *  - The home that asked chooses first; from three quarters of the offer's time any home that joined may. Before that a
 *    neighbor can only recommend one.
 *  - Choosing opens nothing. The crew has a few staffed hours to check its calendar, phone jobs included. Its yes opens the
 *    day, and every home still books for itself. Its no, or its silence, leaves the request open.
 *  - Other offers run out on their own terms and are never brought back: a crew whose offer ended can be asked once whether
 *    it is still free, and answers with a fresh one.
 *  - Homes need 48 whole hours to book before a trip that needs a minimum is counted, 48 hours before the work. Time already
 *    gone is never given back: with too little left the day can't be offered, chosen or opened.
 *  - A crew that opens a day closes its own other offers over those hours, and nobody else's.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const calendars = require('./calendars');
const teams = require('./teams');
const logger = require('../../utils/logger');
const rules = require('./rules');
const store = require('./store');
const clock = require('./clock');
const streetBlocks = require('./streetBlocks');
const days = require('./days');
const interest = require('./interest');
const requests = require('./requests');
const notices = require('./notices');
const paidRoutes = require('./paidRoutes');
const publicly = require('./publicly');
const pool = require('./pool');
const tripGroups = () => require('./tripGroups');
const pilot = require('./pilot');

const { CrewDayError } = rules;
const invalid = (message, field) => new CrewDayError(422, 'VALIDATION', message, field ? { field } : {});
const refuse = (code, message, extra = {}) => new CrewDayError(409, code, message, extra);
const notFound = () => new CrewDayError(404, 'NOT_FOUND', "We couldn't find that offer.");
const nowIso = () => new Date().toISOString();
const OFFER_HOURS = { min: 12, usual: 24 };
const [REMIND_AT, NEIGHBORS_AT] = [0.5, 0.75];
// Someone answers between these hours. A choice later than the last start waits for the next morning.
const STAFFED = { from: 9, to: 20 };
const CHECK_HOURS = { usual: 5, least: 4 };
// Counted 48 hours before the work, after 48 hours in which homes could book. A trip that goes anyway only needs a day.
const BOOKING_HOURS = 48;
const NEEDS_HOURS = { conditional: rules.DECIDE_BEFORE_HOURS + BOOKING_HOURS, guaranteed: 24 };
const CLAIM_MS = 2 * 60 * 1000;
const LIVE = ['pending', 'chosen'];

// ── Time ───────────────────────────────────────────────────────

/** Until when a crew chosen at `at` checks its calendar: about five staffed hours, the last at 8 PM. */
function confirmBy(at, timezone) {
  const chosen = DateTime.fromJSDate(at).setZone(timezone);
  const morning = chosen.set({ hour: STAFFED.from, minute: 0, second: 0, millisecond: 0 });
  const evening = morning.set({ hour: STAFFED.to });
  const start = chosen < morning ? morning : chosen > evening.minus({ hours: CHECK_HOURS.least }) ? morning.plus({ days: 1 }) : chosen;
  const by = start.plus({ hours: CHECK_HOURS.usual });
  const whole = by.minute || by.second || by.millisecond ? by.startOf('hour').plus({ hours: 1 }) : by;
  return DateTime.min(whole, start.set({ hour: STAFFED.to, minute: 0, second: 0, millisecond: 0 }));
}

const startsAt = (offer, timezone) => rules.localInstant(offer.service_date, offer.window_start, timezone);
/** Hours homes would have to book if the day opened at `at`, before it is counted (or, for one that goes anyway, before the work). */
const hoursToBook = (offer, timezone, at) => startsAt(offer, timezone).diff(at, 'hours').hours - (offer.commitment === 'conditional' ? rules.DECIDE_BEFORE_HOURS : 0);
const fits = (offer, timezone, at) => startsAt(offer, timezone).diff(at, 'hours').hours >= NEEDS_HOURS[offer.commitment];
function tooLittle(offer, timezone, at) {
  const left = Math.max(0, Math.floor(hoursToBook(offer, timezone, at)));
  return refuse('TOO_LITTLE_TIME', offer.commitment === 'conditional' ? `Homes need ${BOOKING_HOURS} hours to book before the trip is counted. This day would leave ${left}. Pick a later day.`
    : `Homes need a day to book. This one would leave ${left} hours. Pick a later day.`, { hours_left: left });
}

const windowMinutes = (offer) => Math.round((Date.parse(`2000-01-01T${rules.hhmm(offer.window_end)}Z`) - Date.parse(`2000-01-01T${rules.hhmm(offer.window_start)}Z`)) / 60000);
const fitsNow = (offer, timezone) => fits(offer, timezone, DateTime.now());
const neighborsFrom = (offer) => new Date(Date.parse(offer.created_at) + (Date.parse(offer.expires_at) - Date.parse(offer.created_at)) * NEIGHBORS_AT);
/** Where an offer stands by this server's clock, whatever the row still says. */
function standing(offer, now = Date.now()) {
  if (offer.status === 'pending' && Date.parse(offer.expires_at) <= now) return 'expired';
  if (offer.status === 'chosen' && Date.parse(offer.confirm_by) <= now) return 'expired';
  return offer.status;
}
const isLive = (offer) => LIVE.includes(standing(offer));

// ── Rows ───────────────────────────────────────────────────────

async function load(offerId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(offerId || ''))) return null;
  const { data, error } = await supabaseAdmin.from('CrewDayProposal').select('*').eq('id', offerId).maybeSingle();
  if (error) throw store.unavailable('offer', error);
  return data;
}

/** Every offer to these requests by request id, oldest first. */
async function rowsOf(requestIds) {
  const map = new Map(requestIds.map((id) => [String(id), []]));
  for (let i = 0; i < requestIds.length; i += 100) {
    // eslint-disable-next-line no-await-in-loop -- a page or two
    const { data, error } = await supabaseAdmin.from('CrewDayProposal').select('*').in('request_id', requestIds.slice(i, i + 100)).order('created_at').limit(1000);
    if (error) throw store.unavailable('offers', error);
    for (const row of data) map.get(String(row.request_id)).push(row);
  }
  return map;
}

/** Moves an offer from one of `from`; null when it moved meanwhile. The database's own refusals by code. */
async function move(offer, from, fields, guard = (q) => q) {
  const { data, error } = await guard(supabaseAdmin.from('CrewDayProposal').update({ ...fields, updated_at: nowIso() }).eq('id', offer.id).in('status', from)).select('*').maybeSingle();
  if (error) throw refusalOf(error) || store.unavailable('offer_write', error);
  return data;
}

function refusalOf(error) {
  if (/CREW_DAY_OFFERS_FULL/.test(error.message)) return refuse('OFFERS_FULL', 'This street has as many offers as it can compare right now. Try again tomorrow.');
  if (/CREW_DAY_REQUEST_CLOSED/.test(error.message)) return refuse('REQUEST_CLOSED', 'This street already has its day, or took its request back.');
  if (/one_live/.test(error.message)) return refuse('ALREADY_OFFERED', 'You already have an offer open for this street. Withdraw it to send another.');
  if (/one_chosen/.test(error.message)) return refuse('CREW_IS_CHECKING', 'Another crew is checking its calendar for this street right now.');
  return null;
}

/** The offer and its request, for someone who sets up days for that business. */
async function forCrew(offerId, userId) {
  const offer = await load(offerId);
  if (!offer) throw notFound();
  if (!(await days.crewAccess(offer.business_user_id, userId, 'profile.edit')).hasAccess) {
    throw (await days.crewAccess(offer.business_user_id, userId)).hasAccess ? new CrewDayError(403, 'NOT_ALLOWED', "Only the business's owners and editors can answer for it.") : notFound();
  }
  return { offer, request: await store.getDay(offer.request_id, { kind: 'request' }) };
}

/** The offer and its request, for the home that asked or one that joined and that the offer reaches. */
async function forHome(offerId, userId) {
  const offer = await load(offerId);
  const request = offer && await store.getDay(offer.request_id, { kind: 'request' });
  if (!request) throw notFound();
  const starter = String(request.created_by) === String(userId);
  // Across a block it isn't there, whatever the page had shown.
  if (await streetBlocks.across(userId, offer.business_user_id)) throw notFound();
  // In a pool everybody of the street is reached by every offer, whoever's request it was sent to.
  if (pool.isPooled(request)) {
    const homes = await pool.homesOf(await pool.street(request), userId);
    if (!homes.length) throw notFound();
    return { offer, request, starter, rows: homes, reached: homes.some((home) => pool.reaches(offer, request, home)) };
  }
  const rows = (await interest.rowsOf([request.id])).get(String(request.id)).filter((row) => String(row.user_id) === String(userId));
  if (!starter && !rows.length) throw notFound();
  return { offer, request, starter, rows, reached: starter || rows.some((row) => interest.suits(row, placeOf(offer, request))) };
}
/** An offer as the day it would become, for the pilot's limits. */
const dayOf = (offer, request) => ({ business_user_id: offer.business_user_id, service: request.service, state: request.state, timezone: request.timezone, radius_m: offer.radius_m, service_date: offer.service_date, window_start: offer.window_start, window_end: offer.window_end, pilot: { rain_date: offer.rain_date } });
const placeOf = (offer, request) => ({ center_latitude: request.center_latitude, center_longitude: request.center_longitude, radius_m: offer.radius_m, service_date: offer.service_date });

// ── What each side reads ───────────────────────────────────────

const option = (o) => ({ id: o.id, label: o.label, needs_look: Boolean(o.needs_look), price_cents: o.needs_look ? null : o.price_cents });
/** The last moment at which this offer's day could still open. */
const lastMoment = (offer, timezone) => startsAt(offer, timezone).minus({ hours: NEEDS_HOURS[offer.commitment] });
/** Only somebody on duty at Pantopus is missing: then the crew's time to answer doesn't run. */
const lacksDuty = (offer, request) => pilot.takesPart(offer.business_user_id) && !pilot.dutyStands(request, offer.service_date);
/** It ended because nobody at Pantopus was there, not because its crew didn't answer. */
const missedByUs = (offer, request) => Boolean(offer.chosen_at) && ((request.pilot?.duty?.[offer.service_date]?.missed || []).includes(offer.id) || (offer.status === 'chosen' && standing(offer) === 'expired' && lacksDuty(offer, request)));
const rainOf = ({ rain_date: rain }) => (rain ? { ...rain, date_text: rules.formatDay(rain.date, { long: true }), window_text: rules.formatWindow(rain.window_start, rain.window_end) } : null);
function terms(offer, request) {
  const waits = standing(offer) === 'chosen' && lacksDuty(offer, request);
  const { timezone } = request;
  return {
    id: offer.id, request_id: offer.request_id, status: standing(offer), service_date: offer.service_date, window_start: rules.hhmm(offer.window_start), window_end: rules.hhmm(offer.window_end),
    date_text: rules.formatDay(offer.service_date, { long: true }), window_text: rules.formatWindow(offer.window_start, offer.window_end), commitment: offer.commitment, min_homes: offer.min_homes,
    needs_text: offer.commitment === 'conditional' ? `Goes ahead with ${offer.min_homes} homes` : 'Comes for one home', capacity: offer.capacity, tax_included: offer.tax_rate_bp > 0,
    price_options: offer.price_options.map(option), add_ons: offer.add_ons.map(option), included: offer.included, excluded: offer.excluded, outside_only: offer.outside_only, prep_note: offer.prep_note, note: offer.note,
    rain_date: rainOf(offer),
    expires_at: offer.expires_at, expires_text: `Offer ends ${rules.formatDeadline(offer.expires_at, timezone)}`,
    confirm_by: waits ? null : offer.confirm_by, confirm_by_text: offer.confirm_by && !waits ? rules.formatDeadline(offer.confirm_by, timezone) : null, waits_for_pantopus: waits,
  };
}

/**
 * These offers in the order one home reads them: the one being checked, then the running ones before the ended. Among them what fits this home comes
 * first: its day, its area and a listed price for a home like it, then a private price, then the rest. Then those there is still time for, then
 * what neighbors recommend. Equal ones stay in the order they came. Nobody can pay for a place, and a price is never compared.
 */
function inOrder(request, offers, { home, recommended }) {
  const fitsHome = require('./fits');
  const rank = (o) => {
    const status = standing(o);
    const place = { ...placeOf(o, request), service: request.service, price_options: o.price_options };
    const reaches = home && interest.suits(home, place);
    const fit = !home ? 0 : fitsHome.fits(home, place) ? 0 : !reaches ? 3 : o.price_options.some((one) => one.needs_look) ? 1 : 2;
    return [status === 'chosen' ? 0 : isLive(o) ? 1 : 2, fit, status !== 'pending' || fits(o, request.timezone, confirmBy(new Date(), request.timezone)) ? 0 : 1, recommended(o.id) ? 0 : 1];
  };
  return offers.map((o) => [rank(o), o]).sort(([a], [b]) => a.reduce((sum, value, i) => sum || value - b[i], 0)).map(([, o]) => o);
}

/**
 * A request's offers as a home compares them: the live ones, and the ended ones that can be asked again. `rows`: this
 * person's own interest rows (none for the home that asked). `paid`: whether paid routes are open (paidRoutes.view), since
 * nobody can choose while they aren't. `busy`: the street has chosen an offer that isn't among these (./streetBlocks.js).
 */
function forHomes(request, offers, facts, { starter, rows = [], everyone = [], asked = new Set(), untaxed = new Set(), paid, starterKey = null, busy = false, pooled = null }) {
  if (pooled) return forPool(request, offers, facts, { untaxed, paid, ...pooled });
  const at = publicly.lastTime(request.timezone);
  const own = new Set([starterKey, ...rows.map((row) => row.address_key)]);
  // From two other homes on, by address, without whoever asked for the day, and only at the fixed times: one home's word is never shown.
  const neighborsFor = (id) => new Set(everyone.filter((row) => row.recommends_id === id && !own.has(row.address_key) && publicly.before(row.updated_at, at)).map((row) => row.address_key)).size >= publicly.NEIGHBORS;
  const checking = busy || offers.find((o) => standing(o) === 'chosen');
  const open = request.status === 'requested';
  const crews = new Set(offers.filter(isLive).map((o) => String(o.business_user_id)));
  const latest = new Map(offers.map((o) => [String(o.business_user_id), o]));
  const home = starter ? { months: request.request_months, fit: request.pilot?.fit, latitude: request.center_latitude, longitude: request.center_longitude } : rows[0] || null;
  return inOrder(request, offers.filter((o) => isLive(o) || (open && latest.get(String(o.business_user_id)) === o && standing(o) === 'expired' && !crews.has(String(o.business_user_id)))), { home, recommended: neighborsFor }).map((o) => {
    const status = standing(o);
    const reached = starter || rows.some((row) => interest.suits(row, placeOf(o, request)));
    const mayChoose = open && status === 'pending' && reached && !checking;
    const from = neighborsFrom(o);
    const turn = mayChoose && (starter || !request.created_by || Date.now() >= from.getTime());
    const taken = pilot.within(paid, 'household', dayOf(o, request), null, { duty: false });
    const late = turn && !fits(o, request.timezone, confirmBy(new Date(), request.timezone));
    const why = busy && open && status === 'pending' && reached ? 'Another crew is checking its calendar for this street right now.' : !mayChoose ? null : !turn ? `The home that asked chooses first. From ${rules.formatDeadline(from.toISOString(), request.timezone)} any interested home can.`
      : !taken.open ? taken.text : late ? 'It is too late to open this day: homes need time to book.' : null;
    return {
      ...terms(o, request), not_taxed: untaxed.has(o.id), crew: store.publicCrew(facts.get(String(o.business_user_id))), fits_my_home: reached,
      recommended_text: neighborsFor(o.id) ? 'Neighbors recommend this' : null, recommended_by_me: rows.some((row) => row.recommends_id === o.id),
      can: { choose: turn && !why, recommend: open && !starter && status === 'pending' && !checking, change_mind: status === 'chosen' && (starter || rows.some((row) => String(row.user_id) === String(o.chosen_by))), ask_again: open && status === 'expired' && reached && !checking && !asked.has(o.id) },
      choose_text: why, asked_again: asked.has(o.id),
    };
  });
}

/**
 * The same in a pooled street (./pool.js): nobody chooses for the others, and every home says for itself what works. `homes`: this
 * person's own there; `yeses`: everybody's, by offer.
 */
function forPool(request, offers, facts, { viewer, homes, yeses, dayOfOffer, visits, untaxed, paid }) {
  const own = new Set(homes.map((home) => home.address_key));
  // Those that run, and those whose day is open and can be confirmed.
  const openDay = (o) => { const day = o.status === 'opened' && dayOfOffer.get(String(o.crew_day_id)); return day && day.status === 'open' ? { code: day.share_code, title: day.title, booking_id: visits.get(String(day.id)) || null } : null; };
  return offers.filter((o) => ['pending', 'chosen'].includes(standing(o)) || openDay(o)).map((o) => {
    const [status, all] = [standing(o), yeses.get(String(o.id)) || []];
    const near = homes.find((home) => pool.reaches(o, request, home));
    const reached = Boolean(near);
    // This person's own, and never what somebody else of the same home said.
    const theirs = all.find((row) => homes.some((home) => pool.isOf(row, viewer, home.address_key) && String(home.home_id) === String(row.home_id))) || null;
    const says = status === 'pending' && reached;
    // Whether it could be confirmed at all: paid days are open for this crew, and the crew can be paid.
    const crew = facts.get(String(o.business_user_id));
    // Who is on duty is asked of Pantopus when the crew opens its day, not of a home.
    const open = pilot.within(paid, 'household', dayOf(o, request), null, { duty: false }).open && Boolean(crew?.payouts_enabled);
    return {
      ...terms(o, request), not_taxed: untaxed.has(o.id), crew: store.publicCrew(crew), fits_my_home: reached, price_for_me: pool.priceForMe(o, near || homes[0], request.service),
      // It only means that the date suits others too: nobody judged the crew.
      recommended_text: pool.neighborsSay(all, own, request.timezone) ? 'Works for other homes too' : null,
      works: pool.mine(theirs, o), open_day: openDay(o), booking_open: open, booking_text: open ? pool.FREE_TEXT : pool.CLOSED_TEXT,
      // An app from before the pool shows its own words for a recommendation. Its tap is this home's yes.
      recommended_by_me: Boolean(theirs), can: { works: says, choose: false, recommend: says, change_mind: false, ask_again: false }, choose_text: pool.EACH_TEXT, asked_again: false,
    };
  });
}

/** For these offers of one crew in a pool, by id: { works_text, enough, can_open, open_text }. */
async function worksFor(offers, paid) {
  const out = new Map();
  if (!offers.length || !pool.setting.on()) return out;
  const fits = require('./fits');
  const requestOf = await store.daysById(offers.map((o) => o.request_id));
  // Only these are asked for: elsewhere there may be no table to ask.
  const running = offers.filter((o) => pool.isPooled(requestOf.get(String(o.request_id))) && standing(o) === 'pending');
  if (!running.length) return out;
  const [all, facts] = await Promise.all([pool.yesesTo(running.map((o) => o.id)), store.crewFacts([offers[0].business_user_id])]);
  // A home with a block between it and this crew doesn't count any more. The crew sees that at the fixed times only, like everybody else.
  const yeses = await pool.withoutBlocked(all, running, (offer) => requestOf.get(String(offer.request_id)).timezone);
  const paidOut = Boolean(facts.get(String(offers[0].business_user_id))?.payouts_enabled);
  const bands = await require('./reservations').bandsFor(running, (offer) => requestOf.get(String(offer.request_id)).timezone);
  for (const offer of running) {
    const request = requestOf.get(String(offer.request_id));
    // eslint-disable-next-line no-await-in-loop -- a few offers of one crew
    const { homes, text } = await pool.countFor(offer, await pool.street(request), yeses.get(String(offer.id)), fits.roomFor(offer.capacity, windowMinutes(offer), offer.minutes_per_home));
    const needs = offer.commitment === 'conditional' ? offer.min_homes : 0;
    const booking = { open: paidOut && pilot.within(paid, 'crew', dayOf(offer, request), null, { duty: false }).open };
    const waits = lacksDuty(offer, request);
    // eslint-disable-next-line no-await-in-loop -- a few offers of one crew
    const { clash, late } = await check(offer, request);
    out.set(String(offer.id), { pooled: true, works_text: text ? `${text} say this works` : null, ...(bands.size ? { reserved_text: bands.get(String(offer.id)) } : {}), enough: homes >= 2 && homes >= needs, booking_open: booking.open, can_open: booking.open && !late && !clash,
      open_text: !booking.open ? pool.CREW_CLOSED_TEXT : clash ? `You have a job then, ${clash.time_text}. You can't open this day.` : late ? 'It is too late to open this day: homes need time to book.' : waits ? 'Pantopus needs somebody on duty that day: when you open it, we look for somebody and tell you.' : [needs ? `You can open this day whenever you like. It goes ahead once ${needs} homes reserve.` : 'You can open this day whenever you like.',
        bands.size ? 'Homes that reserved this day are on it at once. The others hear it and confirm for themselves.' : needs ? null : 'Each home then confirms for itself.'].filter(Boolean).join(' ') });
  }
  return out;
}

/** For these offers of one crew, by id: "5+ homes fit this offer", or nothing. Only while an offer runs. */
async function fitting(offers, requests, rows, keys) {
  const fits = require('./fits');
  const out = new Map();
  for (const offer of offers.filter(isLive)) {
    const request = requests.find((r) => String(r.id) === String(offer.request_id));
    if (!request) continue; // eslint-disable-line no-continue
    const place = { ...placeOf(offer, request), service: request.service, price_options: offer.price_options };
    // eslint-disable-next-line no-await-in-loop -- three streets at most have one
    const { text } = await fits.count(place, { requests: requests.filter((r) => r.service === request.service), rows, keys, room: fits.roomFor(offer.capacity, windowMinutes(offer), offer.minutes_per_home) });
    if (text) out.set(String(offer.id), `${text} fit this offer`);
  }
  return out;
}

/** An offer as its own crew reads it. */
// Never the other crew's name, price or date.
const STAYS = 'Your offer stays in case that day is called off, and you can take it back.';
const ANSWERED = { chosen: ['Another crew was chosen', `Another crew was chosen for this street. ${STAYS}`], opened: ['Another crew comes to this street', `Another crew opened a day for this street. ${STAYS}`] };
/**
 * Which of these streets have the day of another crew than `businessUserId`: Map of request id → `chosen` (from an offer they chose) or `opened` (a day that was open to
 * them anyway). One that is called off counts no more, also before the clock has put its street back in line. `offers`: rowsOf these requests.
 */
async function answeredByOthers(requests_, businessUserId, offers) {
  const tied = requests_.filter((r) => r?.fulfilled_by && !pool.isPooled(r));
  if (!tied.length) return new Map();
  const dayOf_ = await store.daysById(tied.map((r) => r.fulfilled_by));
  return new Map(tied.filter((r) => { const day = dayOf_.get(String(r.fulfilled_by)); return day && ['open', 'in_progress', 'done'].includes(day.status) && String(day.business_user_id) !== String(businessUserId); })
    .map((r) => [String(r.id), (offers.get(String(r.id)) || []).some((o) => o.status === 'opened') ? 'chosen' : 'opened']));
}
/** A street has its day: each other crew whose offer there still runs hears it once. */
async function tellOthers(request, day) {
  if (pool.isPooled(request)) return;
  const rows = (await rowsOf([request.id])).get(String(request.id)) || [];
  const how = rows.some((o) => o.status === 'opened') ? 'other_chosen' : 'other_opened';
  // eslint-disable-next-line no-await-in-loop -- three at most
  for (const offer of rows.filter((o) => standing(o) === 'pending' && String(o.business_user_id) !== String(day.business_user_id))) await notices.offerForCrew(request, offer, how).catch(() => {});
}

function forItsCrew(offer, request, given) {
  const said = saidToItsCrew(offer, request, given);
  return teams.on() ? { ...said, team_id: offer.team_id || null } : said;
}
function saidToItsCrew(offer, request, { answered = null } = {}) {
  const status = standing(offer);
  const at = (iso) => rules.formatDeadline(iso, request.timezone);
  // In a pool nobody chooses for the others: the crew opens its day by itself.
  const pooled = pool.isPooled(request);
  const [title, text] = {
    pending: answered && !pooled ? ANSWERED[answered] : pooled ? ['Sent', `Homes say whether this day works for them. Your calendar stays free until you open the day. Ends ${at(offer.expires_at)}.`] : ['Sent', `Your calendar stays free until they choose you. Ends ${at(offer.expires_at)}.`],
    chosen: lacksDuty(offer, request) ? ['They chose you', 'Pantopus still looks for somebody on duty that day. Your time to answer begins once somebody is there, and we tell you. Check your calendar meanwhile, phone jobs too.'] : ['They chose you', `Check your calendar, phone jobs too. The day isn't open and nobody is booked. Answer by ${at(offer.confirm_by || nowIso())}.`],
    opened: ['Your day is open', 'Homes can check their price and reserve.'],
    declined: ['You said you can\'t come', 'The homes were told.'], withdrawn: ['You took it back', 'Nobody was booked.'],
    closed: ['Closed', 'You opened another day over these hours.'],
    expired: missedByUs(offer, request) ? ['Pantopus had nobody that day', 'So the day couldn\'t open. It doesn\'t count against you. You can offer another day.'] : offer.chosen_at ? ['Time to confirm ran out', 'The homes can look at other offers now. Nobody was booked.'] : ['This offer has ended', pooled ? 'It wasn\'t opened in time. Your calendar was never blocked.' : 'The homes chose another day, or time ran out. Your calendar was never blocked.'],
  }[status];
  return { ...terms(offer, request), title, text, crew_day_id: offer.crew_day_id, can: { withdraw: status === 'pending', confirm: status === 'chosen' && !offer.pooled && !lacksDuty(offer, request), decline: status === 'chosen' } };
}

// ── The crew sends one ─────────────────────────────────────────

/** POST /requests/:id/offers { business_id, service_date, window_start, window_end, price_options, … as a day, note?, rain_date?, hours? } */
async function send(requestId, userId, body = {}) {
  const businessUserId = String(body.business_id || '');
  await days.editorOf(businessUserId, userId);
  const ready = await store.readiness(businessUserId);
  const asked = await store.getDay(requestId, { kind: 'request' }).catch(() => null);
  const pooled = pool.isPooled(asked);
  // Only crews the founder named offer to a pool. One of them may do it before it can take payments; its page and its documents still count.
  if (pooled && !pool.takesPart(businessUserId)) throw refuse('POOL_CREW', 'A few crews offer days on this street for now. We tell you when it opens to more.');
  const missing = pooled ? ready.offer_missing.filter((one) => one !== 'set_up_payouts') : ready.offer_missing;
  if (missing.length) throw refuse('BUSINESS_NOT_READY', ready.offer_text, { missing });
  const request = await requests.forCrew(requestId, businessUserId);
  const hours = pooled || body.hours == null ? OFFER_HOURS.usual : Number(body.hours);
  const lasts = pooled && body.days != null ? Number(body.days) : pool.OFFER_DAYS.usual;
  if (!Number.isInteger(lasts) || lasts < pool.OFFER_DAYS.least || lasts > pool.OFFER_DAYS.usual) throw invalid(`An offer lasts ${pool.OFFER_DAYS.least} to ${pool.OFFER_DAYS.usual} days.`, 'days');
  if (!Number.isInteger(hours) || hours < OFFER_HOURS.min || hours > OFFER_HOURS.usual) throw invalid(`An offer lasts ${OFFER_HOURS.min} to ${OFFER_HOURS.usual} hours.`, 'hours');
  const note = body.note == null ? null : rules.withoutContact(String(body.note).trim());
  if (note && note.length > 300) throw invalid('Keep the note to 300 characters.', 'note');
  const now = DateTime.now();
  let expires = now.plus(pooled ? { days: lasts } : { hours });
  const commitment = body.commitment === 'guaranteed' ? 'guaranteed' : 'conditional';
  const wanted = { service_date: String(body.service_date || ''), window_start: body.window_start, commitment };
  const start = /^\d{4}-\d{2}-\d{2}$/.test(wanted.service_date) ? startsAt(wanted, request.timezone) : null;
  if (!start) throw invalid('Pick the date and hours.', 'service_date');
  // In a pool an offer ends with the last moment its day could still open, and lives three days at least.
  if (pooled) {
    const last = start.minus({ hours: NEEDS_HOURS[commitment] });
    if (last < now.plus({ days: pool.OFFER_DAYS.least })) throw refuse('TOO_LITTLE_TIME', `Pick ${rules.formatDay(now.setZone(request.timezone).plus({ days: pool.OFFER_DAYS.least + 1, hours: NEEDS_HOURS[commitment] }).toISODate())} or later. Homes need a few days to say what works for them, and then time to book.`, { field: 'service_date' });
    expires = DateTime.min(expires, last);
  }
  // Before the form's own checks, which would only say that the date is too near.
  const latest = pooled ? expires : confirmBy(expires.toJSDate(), request.timezone);
  if (!fits(wanted, request.timezone, latest)) throw refuse('TOO_LITTLE_TIME', `Pick ${rules.formatDay(earliest(request, commitment, latest))} or later. That covers the offer, your calendar check and the time homes need to book.`,
    { field: 'service_date', earliest_date: earliest(request, commitment, latest) });
  const form = days.parseForm({ ...body, ...wanted, ...dayFrom(request), decide_by: commitment === 'conditional' ? start.minus({ hours: rules.DECIDE_BEFORE_HOURS }).toUTC().toISO() : undefined, booking_closes_at: undefined, title: undefined }, { timezone: request.timezone });
  days.mustSayTax(form, 'offer');
  await require('./packages').mayBeSeen(form);
  paidRoutes.mustHavePrice(form);
  if (!interest.wants(request.request_months, form.service_date)) throw invalid(`This street asked for ${interest.monthsText(request.request_months)}.`, 'service_date');
  if (pilot.takesPart(businessUserId)) await require('./trials').offerMustFit({ ...form, business_user_id: businessUserId });
  // Which team would go. Nothing is held for an offer; whether it fits is asked now and again when the day opens.
  const its = await teams.pick(businessUserId, body);
  if (its || require('./places').inPilot(businessUserId)) require('./places').mustSayMinutes(form);
  if (its) await teams.mustFit({ ...form, business_user_id: businessUserId, ...its });
  const row = Object.fromEntries(['service_date', 'window_start', 'window_end', 'capacity', 'radius_m', 'commitment', 'min_homes', 'minutes_per_home', 'tax_rate_bp', 'add_ons', 'included', 'excluded', 'outside_only', 'prep_note'].map((key) => [key, form[key]]));
  // An offer whose time passed is no longer live, whatever the clock's last run says.
  await end({ business: businessUserId, request: request.id });
  const before = (await rowsOf([request.id])).get(String(request.id)).filter((o) => String(o.business_user_id) === businessUserId).pop();
  const { data: offer, error } = await supabaseAdmin.from('CrewDayProposal').insert({ ...row, request_id: request.id, business_user_id: businessUserId, created_by: userId, follows_id: before?.id || null,
    price_options: await days.withUsualPrices(businessUserId, form.price_options, form), rain_date: form.pilot.rain_date, note, expires_at: expires.toUTC().toISO(), ...(its ? { team_id: its.team_id } : {}) }).select('*').single();
  if (error) throw refusalOf(error) || store.unavailable('offer_send', error);
  await store.addEvent({ day: request, actorUserId: userId, actorRole: 'crew', kind: 'offer_sent', data: { offer_id: offer.id, business_user_id: businessUserId, follows_id: offer.follows_id, terms: termsOf(offer), ...(offer.tax_rate_bp > 0 ? {} : { not_taxed: true }) }, visibleTo: 'operator' });
  // So that Pantopus has as long as the offer runs to find somebody.
  if (pilot.takesPart(businessUserId)) await require('./duty').want(request, offer.service_date).catch((err) => logger.warn('crewDay.duty_unasked', { offerId: offer.id, error: err.message }));
  await tellHomes(request, offer, pooled ? 'pooled' : 'sent').catch((err) => logger.warn('crewDay.offer_not_told', { offerId: offer.id, error: err.message }));
  return forItsCrew(offer, request);
}

/** What a day for a request is and where, from the request: the street's middle to the nearest hundred meters, never the house. */
const dayFrom = (request) => ({ service: request.service, street_label: request.street_label, city: request.city, state: request.state,
  center: { latitude: Math.round(request.center_latitude * 1000) / 1000, longitude: Math.round(request.center_longitude * 1000) / 1000 } });

/** The first date an offer sent now can name. */
function earliest(request, commitment, latest) {
  return latest.plus({ hours: NEEDS_HOURS[commitment] }).setZone(request.timezone).plus({ days: 1 }).toISODate();
}

/** The first dates an offer sent now with its usual 24 hours can name, in a month the street asked for: { conditional, guaranteed }. */
function firstDates(request, now = DateTime.now()) {
  const latest = confirmBy(now.plus({ hours: OFFER_HOURS.usual }).toJSDate(), request.timezone);
  const months = (request.request_months || []).filter((month) => month !== 'any').sort();
  return Object.fromEntries(['conditional', 'guaranteed'].map((commitment) => {
    const from = earliest(request, commitment, latest);
    const month = months.find((one) => one >= from.slice(0, 7));
    return [commitment, month && month > from.slice(0, 7) ? `${month}-01` : from];
  }));
}

/** The last crew that was chosen and then couldn't come, or never answered, by request id: { offer, note }. */
async function lastNo(requestIds, offers) {
  const last = new Map();
  for (const id of requestIds) {
    const no = (offers.get(String(id)) || []).filter((o) => o.status === 'declined' || (o.chosen_at && standing(o) === 'expired')).sort((a, b) => Date.parse(a.chosen_at) - Date.parse(b.chosen_at)).pop();
    if (no) last.set(String(id), { offer: no, note: null, ours: null });
  }
  if (!last.size) return last;
  const ours = await tripGroups().endedByUs([...last.values()].map((one) => one.offer));
  for (const one of last.values()) one.ours = ours.get(String(one.offer.id)) || null;
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('crew_day_id, data').eq('kind', 'offer_declined').in('crew_day_id', [...last.keys()]).limit(1000);
  if (error) throw store.unavailable('offer_notes', error);
  for (const one of last.values()) one.note = data.find((e) => e.data.offer_id === one.offer.id)?.data.note || null;
  return last;
}

/** The same as a home reads it: who, which day and the crew's own words. */
const forHomesNo = (no, request, facts) => {
  const crew = facts.get(String(no.offer.business_user_id));
  const day = rules.formatDay(no.offer.service_date, { long: true });
  if (missedByUs(no.offer, request)) return { offer_id: no.offer.id, crew: store.publicCrew(crew), date_text: day, answered: false, by_pantopus: true, note: null, text: `Pantopus had nobody on duty ${day}, so ${crew?.name || 'the crew'} couldn't come. Nothing was reserved or charged. We're still looking.` };
  if (no.ours) return { offer_id: no.offer.id, crew: store.publicCrew(crew), date_text: day, answered: false, by_pantopus: true, note: null, text: `${no.ours === 'no_room' ? 'New paid visits were paused' : 'Something went wrong'} at Pantopus, so ${crew?.name || 'the crew'} couldn't come ${day}. Nothing was reserved or charged. We're still looking.` };
  return { offer_id: no.offer.id, crew: store.publicCrew(crew), date_text: day, answered: no.offer.status === 'declined', note: no.note,
    text: no.offer.status === 'declined' ? `${crew?.name || 'The crew'} can't come ${day}. Nothing was reserved or charged.` : `${crew?.name || 'The crew'} didn't confirm ${day} in time. Nothing was reserved or charged.` };
};

/** POST /offers/:id/withdraw: before anyone chose it. */
async function withdraw(offerId, userId) {
  const { offer, request } = await forCrew(offerId, userId);
  if (offer.status === 'withdrawn') return forItsCrew(offer, request);
  const gone = standing(offer) === 'pending' && await move(offer, ['pending'], { status: 'withdrawn', ended_at: nowIso() });
  if (!gone) throw refuse('OFFER_ENDED', offer.status === 'chosen' ? 'They chose you. Say that you can\'t come instead.' : 'This offer has already ended.');
  await store.addEvent({ day: request, actorUserId: userId, actorRole: 'crew', kind: 'offer_withdrawn', data: { offer_id: offer.id }, visibleTo: 'operator' });
  return forItsCrew(gone, request);
}

// ── The homes choose ───────────────────────────────────────────

/** POST /offers/:id/choose: asks the crew to check its calendar. Books nothing, for anyone. */
/** Both are on duty for this date of a street's request now, or not any more: the crew that was chosen has its whole time again, or none that runs. */
async function dutyChanged(request, date) {
  const { data, error } = await supabaseAdmin.from('CrewDayProposal').select('*').eq('request_id', request.id).eq('service_date', date).eq('status', 'chosen').gt('confirm_by', nowIso());
  if (error) throw store.unavailable('offer_duty', error);
  for (const offer of data) {
    const waits = lacksDuty(offer, request);
    const last = lastMoment(offer, request.timezone);
    const by = waits ? last : DateTime.min(confirmBy(new Date(), request.timezone), last);
    const moved = await move(offer, ['chosen'], { confirm_by: by.toUTC().toISO() }); // eslint-disable-line no-await-in-loop -- one at most
    if (moved?.pooled) await tripGroups().timeChanged(moved).catch((err) => logger.warn('crewDay.group_later', { offerId: moved.id, error: err.message })); // eslint-disable-line no-await-in-loop
    if (moved && !waits) await notices.offerForCrew(request, moved, 'ready').catch(() => {}); // eslint-disable-line no-await-in-loop
  }
}
async function choose(offerId, userId) {
  const { offer, request, starter, reached } = await forHome(offerId, userId);
  if (pool.isPooled(request)) throw refuse('EACH_DECIDES', pool.EACH_TEXT);
  if (standing(offer) === 'chosen' && String(offer.chosen_by) === String(userId)) return offer.request_id;
  if (request.status !== 'requested') throw refuse('REQUEST_CLOSED', 'A day is already open for this street.');
  if (!reached) throw refuse('NOT_YOUR_HOME', 'This offer doesn\'t reach your home, or isn\'t in a month you asked for.');
  if (standing(offer) !== 'pending') throw refuse('OFFER_ENDED', 'This offer has ended. You can ask the crew if it is still free.');
  if (!starter && request.created_by && Date.now() < neighborsFrom(offer).getTime()) {
    throw refuse('STARTER_FIRST', `The home that asked chooses first. From ${rules.formatDeadline(neighborsFrom(offer).toISOString(), request.timezone)} any interested home can.`);
  }
  await paidRoutes.mustHoldLeast('household', offer, { about: { day: request }, business: offer.business_user_id });
  // Whoever is on duty is asked of Pantopus, not of the home: the crew's yes waits for it.
  pilot.mustTake('household', dayOf(offer, request), null, { duty: false });
  const by = confirmBy(new Date(), request.timezone);
  if (!fits(offer, request.timezone, by)) throw tooLittle(offer, request.timezone, by);
  await end({ request: request.id });
  await liftBlocked((await rowsOf([request.id])).get(String(request.id)), new Map([[String(request.id), request]]));
  const waits = lacksDuty(offer, request);
  const chosen = await move(offer, ['pending'], { status: 'chosen', chosen_by: userId, chosen_at: nowIso(), confirm_by: (waits ? lastMoment(offer, request.timezone) : by).toUTC().toISO() }, (q) => q.gt('expires_at', nowIso()));
  if (!chosen) throw refuse('CHANGED', 'This offer just changed. Refresh and look again.');
  // A block in this very moment: nobody has heard of the choice yet, so it is as if it never was.
  if (await streetBlocks.across(userId, offer.business_user_id)) {
    await move(chosen, ['chosen'], streetBlocks.unchosen(chosen));
    throw notFound();
  }
  await store.addEvent({ day: request, actorUserId: userId, actorRole: 'household', kind: 'offer_chosen', data: { offer_id: offer.id, business_user_id: offer.business_user_id }, visibleTo: 'operator' });
  await notices.offerForCrew(request, chosen, waits ? 'chosen_waits' : 'chosen').catch(() => {});
  // Somebody may have accepted, or withdrawn, in this very moment.
  const newest = await store.getDay(request.id, { kind: 'request' });
  if (newest && lacksDuty(offer, newest) !== waits) await dutyChanged(newest, offer.service_date);
  return offer.request_id;
}

/** POST /offers/:id/change-mind: takes the choice back before the crew answers. The offer goes on with the time it had. */
async function changeMind(offerId, userId) {
  const { offer, request, starter } = await forHome(offerId, userId);
  if (!starter && String(offer.chosen_by) !== String(userId)) throw notFound();
  if (standing(offer) !== 'chosen') throw refuse('OFFER_ENDED', 'The crew already answered, or its time ran out.');
  const back = await move(offer, ['chosen'], streetBlocks.unchosen(offer));
  if (!back) throw refuse('CHANGED', 'The crew just answered. Refresh and look again.');
  await store.addEvent({ day: request, actorUserId: userId, actorRole: 'household', kind: 'offer_unchosen', data: { offer_id: offer.id }, visibleTo: 'operator' });
  await notices.offerForCrew(request, back, 'unchosen').catch(() => {});
  return offer.request_id;
}

/** POST /offers/:id/works { on?, first?, home_id? }: what works for this home (./pool.js). Answers the page of its own request. */
async function works(offerId, userId, body = {}) {
  const { offer, request } = await forHome(offerId, userId);
  // In a pool the page of the home that was tapped comes back, also when somebody has two on the street.
  return pool.works({ offer, request, live: standing(offer) === 'pending' }, userId, body);
}
/**
 * Takes back each choice of these offers whose home has a block with the crew by now (./streetBlocks.js): how many. The crew reads what it reads whenever homes change
 * their mind, and nobody reads why. `requestOf`: their requests, by id.
 */
async function liftBlocked(offers, requestOf) {
  const chosen = offers.filter((o) => o.status === 'chosen');
  if (!chosen.length) return 0;
  const blocks = await streetBlocks.between(chosen.map((o) => o.chosen_by), chosen.map((o) => o.business_user_id));
  let lifted = 0;
  for (const offer of chosen.filter((o) => streetBlocks.isLifted(o, blocks))) {
    /* eslint-disable no-await-in-loop -- hardly ever one */
    const request = requestOf.get(String(offer.request_id));
    // Only this choice: chosen anew meanwhile, it is somebody else's.
    const back = request && await move(offer, ['chosen'], streetBlocks.unchosen(offer), (q) => q.eq('chosen_by', offer.chosen_by));
    if (!back) continue; // eslint-disable-line no-continue
    await store.addEvent({ day: request, actorRole: 'system', kind: 'offer_unchosen', data: { offer_id: offer.id, again: true }, visibleTo: 'operator' });
    await notices.offerForCrew(request, back, 'unchosen').catch(() => {});
    lifted += 1;
    /* eslint-enable no-await-in-loop */
  }
  return lifted;
}

/** POST /offers/:id/recommend { on }: a neighbor's word to the others. It chooses nothing. */
async function recommend(offerId, userId, body = {}) {
  const { offer, request, rows } = await forHome(offerId, userId);
  if (pool.isPooled(request)) return works(offerId, userId, { on: body.on });
  if (!rows.length) throw refuse('NOT_ALLOWED', 'You asked for this day, so you can choose. Neighbors recommend.');
  // A word for an offer is for a street that still looks. Taking one back always goes.
  if (body.on !== false && request.status !== 'requested') throw refuse('REQUEST_CLOSED', 'This street isn\'t looking for a crew any more.');
  if (body.on !== false && standing(offer) !== 'pending') throw refuse('OFFER_ENDED', 'This offer has ended.');
  const { error } = await supabaseAdmin.from('CrewDayInterest').update({ recommends_id: body.on === false ? null : offer.id, updated_at: nowIso() }).eq('request_id', request.id).eq('user_id', userId);
  if (error) throw store.unavailable('recommend', error);
  return offer.request_id;
}

/** POST /offers/:id/ask-again: "Still free?", once for an offer that ended by time. The crew answers with a fresh offer, or not at all. */
async function askAgain(offerId, userId) {
  const { offer, request, reached } = await forHome(offerId, userId);
  if (request.status !== 'requested' || !reached) throw refuse('REQUEST_CLOSED', 'This street isn\'t looking for a crew any more.');
  const all = (await rowsOf([request.id])).get(String(request.id));
  if (standing(offer) !== 'expired' || all.some((o) => isLive(o) && String(o.business_user_id) === String(offer.business_user_id))) throw refuse('OFFER_LIVE', 'This crew has an offer open, or already said no.');
  if ((await askedAgain([request.id])).has(offer.id)) return offer.request_id;
  await store.addEvent({ day: request, actorUserId: userId, actorRole: 'household', kind: 'offer_asked_again', data: { offer_id: offer.id, business_user_id: offer.business_user_id }, visibleTo: 'operator' });
  await notices.offerForCrew(request, offer, 'asked_again').catch(() => {});
  return offer.request_id;
}

/** The ended offers whose crews were asked if they are still free. */
async function askedAgain(requestIds) {
  if (!requestIds.length) return new Set();
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('kind', 'offer_asked_again').in('crew_day_id', requestIds).limit(1000);
  if (error) throw store.unavailable('asked_again', error);
  return new Set(data.map((e) => e.data.offer_id));
}

// ── The crew answers ───────────────────────────────────────────

const overlap = (a, b) => a.service_date === b.service_date && rules.hhmm(a.window_start) < rules.hhmm(b.window_end) && rules.hhmm(a.window_end) > rules.hhmm(b.window_start) && sameTeam(a, b);

/** Whether two offers would take the same team. One that names none takes the whole business. */
function sameTeam(a, b) { return !teams.on() || !a.team_id || !b.team_id || a.team_id === b.team_id; }

/** The day this offer would be, with who goes. It has no id yet: what its crew says of a calendar is kept when the day opens. */
async function dayThatGoes(offer, request) {
  const its = calendars.on() && offer.team_id ? await teams.pick(offer.business_user_id, { team_id: offer.team_id }) : null;
  return { ...dayOf(offer, request), business_user_id: offer.business_user_id, timezone: request.timezone, assigned_user_ids: [], team_id: null, ...its, id: null };
}

/** What stands in the way of opening the day now: { clash, late }, and with teams (./teams.js) { not }: why its team can't go, in words. */
async function check(offer, request) {
  const all = (await days.jobsFor(offer.business_user_id, offer.service_date, request.timezone)).jobs;
  const its = offer.team_id ? await teams.pick(offer.business_user_id, { team_id: offer.team_id }).catch((err) => { if (err.code !== 'TEAM_NEEDED') throw err; return { not: err.message }; }) : null;
  const as = { ...dayOf(offer, request), timezone: request.timezone };
  const jobs = (its?.team_id ? await teams.only({ ...as, ...its }, all) : calendars.others(as, all)).map(days.toShow);
  const told = its?.team_id ? await teams.tell({ id: null, busy: [], ...dayOf(offer, request), ...placeOf(offer, request), ...its }) : null;
  return { jobs, not: its?.not || (told?.free === false ? told.text : null), clash: jobs.find((job) => job.start < rules.hhmm(offer.window_end) && job.end > rules.hhmm(offer.window_start)) || null, late: !fits(offer, request.timezone, DateTime.now()) };
}

/** GET /offers/:id/calendar: the crew's own day beside this trip, read now. */
async function calendar(offerId, userId) {
  const { offer: row, request } = await forCrew(offerId, userId);
  const [offer] = streetBlocks.afterBlocks([row], await streetBlocks.between([row.chosen_by], [row.business_user_id]));
  const [{ jobs, clash, late, not }, view] = await Promise.all([check(offer, request), paidRoutes.view('crew')]);
  // Who is on duty stands on the street's request, not on the offer: it is asked apart.
  const paid = pilot.within(view, 'crew', dayOf(offer, request), null, { duty: false });
  const waits = lacksDuty(offer, request);
  const left = Math.max(0, Math.floor(hoursToBook(offer, request.timezone, DateTime.now())));
  const status = standing(offer);
  if (pool.isPooled(request) && status === 'pending') {
    // The same as the crew's list says, and what its yes would answer. Asking for somebody on duty is part of that yes.
    const works = (await worksFor([offer], view)).get(String(offer.id));
    return { offer: { ...forItsCrew(offer, request), ...works, ...(await require('./yesAhead').forCrew([offer], new Map([[String(request.id), request]]))).get(String(offer.id)) }, jobs, clash, hours_left: left, can_confirm: works.can_open && !not,
      text: !works.can_open ? works.open_text : not || (waits ? 'You\'re free then. Pantopus needs somebody on duty that day: when you open it, we look for somebody and tell you.' : 'You\'re free then. Check your phone jobs too: we can\'t see those.') };
  }
  if (offer.pooled) {
    const mine = (await tripGroups().forCrew([offer], new Map([[String(request.id), request]]))).get(String(offer.id));
    const { group } = mine;
    return { offer: { ...forItsCrew(offer, request), ...mine }, jobs, clash, hours_left: left, can_confirm: Boolean(group) && !waits && !clash && !late && paid.open,
      text: !group ? mine.text || forItsCrew(offer, request).text : clash ? `You have a job then, ${clash.time_text}. You can't open this day.` : late ? 'It is too late to open this day.' : !paid.open ? paid.text : waits || group.state === 'short' ? group.text : 'You\'re free then. Check your phone jobs too: we can\'t see those.' };
  }
  const mine = forItsCrew(offer, request, { answered: status === 'pending' ? (await answeredByOthers([request], offer.business_user_id, await rowsOf([request.id]))).get(String(request.id)) : null });
  const text = status !== 'chosen' ? mine.text : clash ? `${clash.calendar ? clash.what : 'You have a job then'}, ${clash.time_text}. You can't open this day.`
    : late ? `There isn't time to fill this day. Homes need ${BOOKING_HOURS} hours to book, and opening now leaves ${left}.` : not ? not : !paid.open ? paid.text : waits ? forItsCrew(offer, request).text : 'You\'re free then. Check your phone jobs too: we can\'t see those.';
  return { offer: mine, jobs, clash, hours_left: left, can_confirm: status === 'chosen' && !clash && !late && !not && !waits && paid.open, text };
}

/** Another team of the crew can go than the one it offered: from here on the offer is that team's. */
const whoGoes = (read, { team_id: teamId } = {}) => (teams.on() && teamId ? { ...read, offer: { ...read.offer, team_id: String(teamId).toLowerCase() } } : read);
/** POST /offers/:id/confirm { discoverable? }: the crew's yes. Only now a day opens, at the terms it offered. `ahead`: it was given beforehand (./yesAhead.js), and is recorded as that, never as a tap. `tapped`: the reservation whose home
 * opened it in its own tap. At `night` that home alone hears at once, and the clock tells everybody else in the morning. */
async function confirm(offerId, userId, body = {}, more = {}) {
  try {
    return await sayYes(offerId, userId, body, more);
  } catch (err) {
    // Refused for our money rules, or something on our side couldn't be read: either way the crew did answer.
    const why = err.code === 'PAID_ROUTES_PAUSED' ? 'no_room' : !(err.status < 500) ? 'went_wrong' : null;
    // By a yes given beforehand nobody of the crew has tapped yet: it is asked now, and can be silent.
    if (why && !more.ahead) await tripGroups().refusedByUs(offerId, why).catch((again) => logger.warn('crewDay.group_refusal_unkept', { offerId, error: again.message }));
    throw err;
  }
}
async function sayYes(offerId, userId, body, { ahead = null, tapped = null, night = false } = {}) {
  const { offer, request } = whoGoes(await forCrew(offerId, userId), body);
  if (offer.status === 'opened' && offer.crew_day_id) return offer.crew_day_id;
  // In a pool the crew opens its day by itself; nobody chose it for the others.
  const pooled = pool.isPooled(request);
  // With a group the crew says yes to exactly the homes it read.
  const group = pooled && tripGroups().isGroup(offer);
  const from = pooled && !group ? 'pending' : 'chosen';
  if (standing(offer) !== from) throw refuse('OFFER_ENDED', pooled ? 'This offer has ended. Send a fresh one.' : offer.chosen_at ? 'The time to confirm ran out. Offer another day.' : 'Nobody chose this offer.');
  await calendars.mustRead(await dayThatGoes(offer, request), { checked: body.calendar_checked, userId });
  if (!pooled && await liftBlocked([offer], new Map([[String(request.id), request]]))) throw refuse('CHANGED', 'This offer just changed. Refresh and look again.');
  const { fewer, homes } = group ? await tripGroups().mustBeRead(offer, request, body) : { fewer: false, homes: null };
  const { clash, late } = await check(offer, request);
  if (clash) throw refuse('CALENDAR_CLASH', `${clash.calendar ? clash.what : 'You have a job then'}, ${clash.time_text}. Offer another day, or say that you can't come.`);
  if (late) throw tooLittle(offer, request.timezone, DateTime.now());
  // As it will open: for fewer homes than it said it comes in any case. A group asks for the homes that are in it, here and as its day opens.
  await paidRoutes.mustHoldLeast('crew', fewer ? { ...offer, commitment: 'guaranteed', min_homes: null } : offer, { homes, about: { day: request }, business: offer.business_user_id, sent: true });
  pilot.mustTake('crew', dayOf(offer, request), null, { duty: false });
  await require('./insured').must(offer.business_user_id, offer.service_date, 'offer');
  if (pilot.takesPart(offer.business_user_id)) await require('./duty').must(request, offer.service_date, 'crew', 'offer');
  // A yes from beforehand has to be there still, in this very step: whoever took it back is first. What opened by it says so from here on.
  // A server that stopped in the middle of such an opening leaves its marks behind: a tap after that isn't told as one by itself, and nobody waits for the morning.
  const { opened: stale, night: _gone, ...kept } = offer.worth?.yes_ahead || {};
  const taken = await move(offer, [from], { status: 'opened', ...(ahead ? { worth: { ...offer.worth, yes_ahead: { ...ahead, opened: nowIso(), ...(night ? { night: true } : {}) } } } : stale ? { worth: { ...offer.worth, yes_ahead: kept } } : {}) }, (q) => {
    const open = q.gt(from === 'pending' ? 'expires_at' : 'confirm_by', nowIso());
    return ahead ? open.eq('worth->yes_ahead->>id', ahead.id).eq('worth->yes_ahead->>used', ahead.used) : open;
  });
  if (!taken) throw refuse('CHANGED', 'This offer just changed. Refresh and look again.');
  let day;
  try {
    // Two yeses of one crew over the same hours, at once: each sees the other here, and neither goes on.
    const { data: others, error } = await supabaseAdmin.from('CrewDayProposal').select('*').eq('business_user_id', offer.business_user_id).eq('status', 'opened').is('crew_day_id', null)
      .neq('id', offer.id).gte('updated_at', new Date(Date.now() - CLAIM_MS).toISOString());
    if (error) throw store.unavailable('offer_overlap', error);
    if (others.some((other) => overlap(other, offer))) throw refuse('CHANGED', 'You are opening another day over these hours right now. Try again in a moment.');
    // For fewer homes than it said it comes all the same.
    day = await openFrom(fewer ? { ...taken, commitment: 'guaranteed', min_homes: null } : taken, request, userId, body, { homes, ahead });
  } catch (err) {
    await move(taken, ['opened'], { status: from, ...(pooled ? { crew_day_id: null } : {}), ...(ahead ? { worth: offer.worth } : {}) }).catch((again) => logger.error('crewDay.offer_left_open', { offerId: offer.id, error: again.message }));
    throw err;
  }
  await finish(taken, request, day, ahead);
  // One that waits for Pantopus's check first gives nobody a visit yet: its homes stay with it (./days.js, review).
  if (pooled && day.status === 'open') await bringHomes({ ...taken, crew_day_id: day.id }, request, day, { tapped, night });
  return day.id;
}
/** Who reserved a pool's day before it was open has its visit now, and isn't asked to confirm anything. Then the street hears of it, at `night` by the clock from 8 AM on (./yesAhead.js). */
async function bringHomes(offer, request, day, { tapped = null, night = false } = {}) {
  await require('./reservations').takeAll(offer, day, { opening: true, tapped }).catch((err) => logger.warn('crewDay.reservations_later', { offerId: offer.id, error: err.message }));
  if (!night) await tellPool(offer, request, day).catch((err) => logger.warn('crewDay.pool_not_told', { offerId: offer.id, error: err.message }));
}
/** The pool's offer that a day came of, or null for any other day. */
async function pooledOf(day) {
  const { data, error } = await supabaseAdmin.from('CrewDayProposal').select('*').eq('crew_day_id', day.id).eq('pooled', true).eq('status', 'opened').limit(1).maybeSingle();
  if (error) throw store.unavailable('offer_of_day', error);
  return data;
}
/** What a home read about the work before it said yes, the same way for an offer and for the day that came of it. */
const WORDS = ['included', 'excluded', 'outside_only', 'prep_note'];
const linesOf = (lines) => (lines || []).map((line) => String(line).trim()).filter(Boolean);
const wordsOf = (one) => JSON.stringify([linesOf(one.included), linesOf(one.excluded), one.outside_only ?? true, (one.prep_note || '').trim()]);
/** All that a home says yes to in an offer, in a few letters: the day, the hours, the work with what is in it and what isn't, the prices and the tax. */
const termsOf = (offer) => crypto.createHash('sha256').update(JSON.stringify([offer.service_date, rules.hhmm(offer.window_start), rules.hhmm(offer.window_end), offer.rain_date || null, offer.commitment, offer.min_homes || null, offer.tax_rate_bp || 0, wordsOf(offer),
  ...[offer.price_options, offer.add_ons].map((list) => (list || []).map((one) => Object.entries(one).sort(([a], [b]) => a.localeCompare(b))))])).digest('hex').slice(0, 20);
/** Whether the offer is still what its crew sent. Then it is what every home that reserved it read. One without that record isn't known to be. */
async function asSent(offer) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('data').eq('crew_day_id', offer.request_id).eq('kind', 'offer_sent').eq('data->>offer_id', String(offer.id)).limit(1);
  if (error) throw store.unavailable('offer_as_sent', error);
  return data[0]?.data.terms === termsOf(offer);
}
/**
 * Whether the day that came of an offer isn't what the offer said any more: a crew may change a day that waits for Pantopus, or that Pantopus sent back. Another date, other hours, another
 * kind of work than `service`, the one the street asked for, other words about it, a minimum that wasn't there, or another one. Without a minimum it comes in any case, which is never
 * less than what a home agreed to. `words`: false for a home that only waits for a place on a day that is open. There a crew may correct what it wrote, as for the homes it has.
 */
const changedSince = (offer, day, service, { words = true } = {}) => day.service !== service || day.service_date !== offer.service_date || rules.hhmm(day.window_start) !== rules.hhmm(offer.window_start)
  || rules.hhmm(day.window_end) !== rules.hhmm(offer.window_end) || (words && wordsOf(day) !== wordsOf(offer))
  || (day.commitment === 'conditional' && (offer.commitment !== 'conditional' || (day.min_homes || 1) !== (offer.min_homes || 1)));
/**
 * Of these [{ offer, day }] the days, by id, that say other words than their offer because the crew changed them while the day waited for Pantopus. A home that only waits never read
 * those, so its yes isn't for that day, however late its turn comes. What a crew corrects once the day is open isn't meant.
 */
async function reworded(pairs) {
  const ids = [...new Set(pairs.filter(({ offer, day }) => offer && day && wordsOf(day) !== wordsOf(offer)).map(({ day }) => String(day.id)))];
  if (!ids.length) return new Set();
  const { data, error } = await store.inParts(ids, 50, (some) => supabaseAdmin.from('CrewDayEvent').select('crew_day_id, kind, data, created_at').in('crew_day_id', some).in('kind', ['day_edited', 'day_opened']).order('created_at').limit(1000));
  if (error) throw store.unavailable('offer_reworded', error);
  return new Set(ids.filter((id) => {
    const mine = data.filter((e) => String(e.crew_day_id) === id);
    const opened = mine.find((e) => e.kind === 'day_opened');
    return mine.some((e) => e.kind === 'day_edited' && WORDS.some((field) => e.data?.fields?.includes(field)) && (!opened || Date.parse(e.created_at) <= Date.parse(opened.created_at)));
  }));
}
/** What the homes that are kept for such a day come to, as it opens (./tripGroups.js, homesOf), or null where they don't come with it: then its own least number counts. */
async function homesKept(day) {
  const offer = await pooledOf(day);
  const request = offer && await store.getDay(offer.request_id, { kind: 'request' });
  return request && !changedSince(offer, day, request.service) ? tripGroups().homesOf(day) : null;
}
/** Pantopus approved a day that waited: the same as after the crew's yes, if it came of a pool. */
async function approved(day) {
  const offer = await pooledOf(day);
  const request = offer && await store.getDay(offer.request_id, { kind: 'request' });
  if (request) await bringHomes(offer, request, day, { night: require('./yesAhead').waits(offer, request.timezone) });
}

/** Whether its crew said that this offer's work isn't taxed. One sent before that was asked says nothing, and nobody says it for the crew. */
const saidNotTaxed = async (offer) => (await untaxedOf([offer])).has(offer.id);
/** The ids of those offers. */
async function untaxedOf(offers) {
  const some = offers.filter((offer) => !(offer.tax_rate_bp > 0));
  const { data, error } = some.length ? await supabaseAdmin.from('CrewDayEvent').select('data').in('crew_day_id', [...new Set(some.map((offer) => offer.request_id))]).eq('kind', 'offer_sent').eq('data->>not_taxed', 'true').limit(1000) : { data: [] };
  if (error) throw store.unavailable('offer_tax', error);
  const said = new Set((data || []).map((e) => e.data.offer_id));
  return new Set(some.map((offer) => offer.id).filter((id) => said.has(id)));
}

/** The day an offer becomes: a draft tied to the request first, then opened like any other, with the tax as it was sent. By a yes given beforehand it takes no more homes than that yes named. */
async function openFrom(offer, request, userId, { discoverable = false, team_id: teamId = null, calendar_checked: checked = false } = {}, { homes = null, ahead = null } = {}) {
  const start = startsAt(offer, request.timezone);
  const draft = await days.create(userId, { business_id: offer.business_user_id, ...dayFrom(request), service_date: offer.service_date, window_start: rules.hhmm(offer.window_start), window_end: rules.hhmm(offer.window_end),
    capacity: ahead ? Math.min(offer.capacity, ahead.most_homes) : offer.capacity, radius_m: offer.radius_m, commitment: offer.commitment, min_homes: offer.min_homes, minutes_per_home: offer.minutes_per_home, tax_rate_bp: offer.tax_rate_bp, not_taxed: await saidNotTaxed(offer),
    decide_by: offer.commitment === 'conditional' ? start.minus({ hours: rules.DECIDE_BEFORE_HOURS }).toUTC().toISO() : undefined, price_options: offer.price_options, add_ons: offer.add_ons, included: offer.included, excluded: offer.excluded,
    outside_only: offer.outside_only, prep_note: offer.prep_note, rain_date: offer.rain_date, show_count: offer.commitment === 'conditional', discoverable: discoverable === true, ...(teamId || offer.team_id ? { team_id: teamId || offer.team_id } : {}) }, { from: offer, ahead });
  // The street of a pool stays open: only the offer names its day.
  const pooled = pool.isPooled(request);
  const { data: tied, error } = pooled ? await supabaseAdmin.from('CrewDayProposal').update({ crew_day_id: draft.id, updated_at: nowIso() }).eq('id', offer.id).eq('status', 'opened').select('id').maybeSingle()
    : await supabaseAdmin.from('CrewDay').update({ fulfilled_by: draft.id, updated_at: nowIso() }).eq('id', request.id).eq('status', 'requested').is('fulfilled_by', null).select('id').maybeSingle();
  if (error || !tied) {
    await supabaseAdmin.from('CrewDay').delete().eq('id', draft.id).eq('status', 'draft');
    throw error ? store.unavailable('offer_tie', error) : refuse('REQUEST_CLOSED', 'This street already has its day, or took its request back.');
  }
  try {
    await require('./duty').handOver(request, draft, offer.service_date);
    return await days.openDay(draft.id, userId, { calendar_checked: checked }, { asSent: true, homes, ahead });
  } catch (err) {
    if (!pooled) await supabaseAdmin.from('CrewDay').update({ fulfilled_by: null, updated_at: nowIso() }).eq('id', request.id).eq('fulfilled_by', draft.id);
    await supabaseAdmin.from('CrewDay').delete().eq('id', draft.id).eq('status', 'draft');
    throw err;
  }
}

/** Each home of the pool hears once: who said yes is asked to confirm, everybody else it reaches reads that a day is open. */
async function tellPool(offer, request, day) {
  const requests_ = await pool.street(request);
  const rows = await interest.rowsOf(requests_.map((r) => r.id));
  const said = new Set((await pool.onStreet((await pool.yesesTo([offer.id])).get(String(offer.id)))).map((row) => String(row.user_id)));
  const crew = (await store.crewFacts([offer.business_user_id])).get(String(offer.business_user_id));
  // Those with a visit there by now have heard of it already.
  const booked = (await store.bookingsByDay([day.id])).get(String(day.id)).filter((b) => rules.COMMITTED.includes(b.status)).map((b) => String(b.household_user_id));
  const reached = new Set([...requests_.filter((r) => pool.reaches(offer, request, { months: r.request_months, latitude: r.center_latitude, longitude: r.center_longitude })).map((r) => String(r.created_by)), ...[...rows.values()].flat().filter((row) => pool.reaches(offer, request, row)).map((row) => String(row.user_id))].filter((id) => id !== 'null'));
  // Whoever has a block with this crew hears nothing of it.
  const blocks = await streetBlocks.between([...said, ...reached], [offer.business_user_id]);
  const hears = (id) => !blocks.has(id, offer.business_user_id);
  const [yes, others] = [[...said].filter((id) => hears(id) && !booked.includes(id)), [...reached].filter((id) => !said.has(id) && hears(id) && !booked.includes(id))];
  for (const id of yes) await notices.yesOpened(day, id, crew?.name || 'The crew').catch(() => {}); // eslint-disable-line no-await-in-loop -- one street
  for (const id of others) await notices.interestAnswered(request, day, id).catch(() => {}); // eslint-disable-line no-await-in-loop
}

/** The day is open: the offer names it, and the same crew's other offers over those hours close. Everyone else's run on. */
async function finish(offer, request, day, ahead = null) {
  await move(offer, ['opened'], { crew_day_id: day.id, ended_at: nowIso() });
  await store.addEvent({ day: request, actorRole: ahead ? 'system' : 'crew', kind: 'offer_opened', data: { offer_id: offer.id, crew_day_id: day.id, business_user_id: offer.business_user_id, ...(ahead ? { by_itself: true, yes_by: ahead.by, yes_at: ahead.at } : {}) }, visibleTo: 'operator' });
  const { data, error } = await supabaseAdmin.from('CrewDayProposal').select('*').eq('business_user_id', offer.business_user_id).eq('service_date', offer.service_date).in('status', LIVE).neq('id', offer.id);
  // It opened by itself at night: who waited for one of these hears in the morning (./reservations.js, run).
  const night = Boolean(ahead) && require('./yesAhead').waits(offer, request.timezone);
  if (error) return void logger.warn('crewDay.offers_not_closed', { offerId: offer.id, error: error.message });
  for (const other of data.filter((o) => overlap(o, { ...offer, team_id: day.team_id }))) {
    /* eslint-disable no-await-in-loop -- a few */
    const closed = await move(other, LIVE, { status: 'closed', ended_at: nowIso(), ...(night ? { worth: { ...other.worth, closed_night: true } } : {}) }).catch(() => null);
    if (closed && other.status === 'chosen' && other.pooled) await tripGroups().giveBack(closed, 'opened another day at that time.', { later: night }).catch((err) => logger.warn('crewDay.group_later', { offerId: other.id, error: err.message }));
    const theirs = closed && other.status === 'chosen' && !other.pooled ? await store.getDay(other.request_id, { kind: 'request' }) : null;
    if (theirs) await tellHomes(theirs, closed, 'cannot_come').catch(() => {});
    /* eslint-enable no-await-in-loop */
  }
  return undefined;
}

/** POST /offers/:id/decline { note? }: the chosen crew can't come after all. The request stays open. */
async function decline(offerId, userId, body = {}) {
  const { offer, request } = await forCrew(offerId, userId);
  if (offer.status === 'declined') return forItsCrew(offer, request);
  const no = standing(offer) === 'chosen' && await move(offer, ['chosen'], { status: 'declined', ended_at: nowIso() });
  if (!no) throw refuse('OFFER_ENDED', 'This offer has already ended.');
  const note = body.note == null ? null : rules.withoutContact(String(body.note).trim().slice(0, 300));
  await store.addEvent({ day: request, actorUserId: userId, actorRole: 'crew', kind: 'offer_declined', data: { offer_id: offer.id, ...(note ? { note } : {}) }, visibleTo: 'operator' });
  // Only the homes of its group were waiting for it. Each hears what comes next for it.
  if (no.pooled) await tripGroups().giveBack(no, `can't come on ${rules.formatDay(no.service_date, { long: true })}.`);
  else await tellHomes(request, no, 'cannot_come', note).catch(() => {});
  return forItsCrew(no, request);
}

// ── Who hears, and the clock ───────────────────────────────────

/** Tells the home that asked, and each home that joined and that the offer reaches. */
async function tellHomes(request, offer, what, note = null) {
  const all = await pool.street(request);
  const rows = [...(await interest.rowsOf(all.map((r) => r.id))).values()].flat().filter((row) => interest.suits(row, placeOf(offer, request)));
  const askers = [...new Set(all.map((r) => r.created_by && String(r.created_by)).filter(Boolean))];
  const blocks = await streetBlocks.between([...askers, ...rows.map((row) => row.user_id)], [offer.business_user_id]);
  const hears = (id) => !blocks.has(id, offer.business_user_id);
  const starter = askers.filter(hears);
  const others = [...new Set(rows.map((row) => String(row.user_id)))].filter((id) => !askers.includes(id) && hears(id));
  const crew = (await store.crewFacts([offer.business_user_id])).get(String(offer.business_user_id));
  await notices.offerForHomes(request, offer, what, { starter, others, crewName: crew?.name || 'The crew', note });
}

/** Offers whose time passed, written down. Of one request or crew when a new choice or offer needs the place, else of all. */
async function end({ request = null, business = null } = {}) {
  const at = nowIso();
  let query = supabaseAdmin.from('CrewDayProposal').update({ status: 'expired', ended_at: at, updated_at: at }).or(`and(status.eq.pending,expires_at.lte.${at}),and(status.eq.chosen,confirm_by.lte.${at})`);
  if (request) query = query.eq('request_id', request);
  if (business) query = query.eq('business_user_id', business);
  const { data, error } = await query.select('*');
  if (error) throw store.unavailable('offers_end', error);
  for (const offer of data.filter((o) => o.chosen_at)) {
    /* eslint-disable no-await-in-loop -- few run out of time */
    const theirs = await store.getDay(offer.request_id, { kind: 'request' });
    if (theirs?.status !== 'requested') continue;
    const ours = lacksDuty(offer, theirs);
    if (ours) await require('./duty').write(theirs.id, offer.service_date, (duty) => ({ ...(duty || {}), missed: [...(duty?.missed || []), offer.id] })).catch((err) => logger.warn('crewDay.offer_missed_unkept', { offerId: offer.id, error: err.message }));
    if (offer.pooled) {
      await tripGroups().ranOut(offer, theirs, { ours }).catch((err) => logger.warn('crewDay.group_later', { offerId: offer.id, error: err.message }));
      continue;
    }
    await tellHomes(theirs, offer, ours ? 'no_duty' : 'no_answer').catch(() => {});
    await notices.offerForCrew(theirs, offer, ours ? 'no_duty' : 'ran_out').catch(() => {});
    /* eslint-enable no-await-in-loop */
  }
  return data.length;
}

/** What blocks of the last while change on streets that still look: choices are lifted, and words for a crew across a block are taken off, at the fixed times. Answers the first. */
async function afterNewBlocks() {
  const chosen = await clock.everyRow(() => supabaseAdmin.from('CrewDayProposal').select('*').eq('status', 'chosen'), 'offers_chosen');
  const lifted = await liftBlocked(chosen, await store.daysById(chosen.map((o) => o.request_id)));
  const live = await clock.everyRow(() => supabaseAdmin.from('CrewDayProposal').select('id, request_id, business_user_id').in('status', LIVE), 'offers_live');
  const words = [...(await interest.rowsOf([...new Set(live.map((o) => o.request_id))])).values()].flat().filter((row) => row.recommends_id);
  const crewOf = new Map(live.map((o) => [String(o.id), o]));
  const blocks = await streetBlocks.between(words.map((row) => row.user_id), live.map((o) => o.business_user_id));
  const requestOf = await store.daysById(words.map((row) => row.request_id));
  for (const row of words) {
    const offer = crewOf.get(String(row.recommends_id));
    const since = offer && blocks.since(row.user_id, offer.business_user_id);
    const request = requestOf.get(String(row.request_id));
    if (!since || !request || !publicly.before(since, publicly.lastTime(request.timezone))) continue; // eslint-disable-line no-continue
    const { error: unwritten } = await supabaseAdmin.from('CrewDayInterest').update({ recommends_id: null }).eq('id', row.id).eq('recommends_id', offer.id); // eslint-disable-line no-await-in-loop -- hardly ever one
    if (unwritten) logger.warn('crewDay.word_left', { interestId: row.id, error: unwritten.message });
  }
  return lifted;
}

/** The clock's run: what ended, the home that asked reminded halfway, and a yes that a stop of the server left half done. */
async function run() {
  const result = { offers_ended: await end(), offers_reminded: 0, offers_repaired: 0, offers_lifted: await afterNewBlocks().catch((err) => { logger.warn('crewDay.street_blocks_later', { error: err.message }); return 0; }) };
  const { data, error } = await supabaseAdmin.from('CrewDayProposal').select('*').eq('status', 'pending').is('reminded_at', null).limit(300);
  if (error) throw store.unavailable('offers_open', error);
  const requestOf = await store.daysById(data.map((o) => o.request_id));
  /* eslint-disable no-await-in-loop -- a few offers at a time */
  const reminded = new Set();
  for (const offer of data) {
    if (Date.now() < Date.parse(offer.created_at) + (Date.parse(offer.expires_at) - Date.parse(offer.created_at)) * REMIND_AT) continue;
    const request = requestOf.get(String(offer.request_id));
    const mine = await move(offer, ['pending'], { reminded_at: nowIso() }, (q) => q.is('reminded_at', null));
    if (!mine || request?.status !== 'requested' || reminded.has(request.id) || await streetBlocks.across(request.created_by, offer.business_user_id)) continue;
    reminded.add(request.id);
    await notices.offerReminder(request, offer).catch(() => {});
    result.offers_reminded += 1;
  }
  const { data: half, error: unread } = await supabaseAdmin.from('CrewDayProposal').select('*').eq('status', 'opened').is('crew_day_id', null).lt('updated_at', new Date(Date.now() - 5 * CLAIM_MS).toISOString()).limit(20);
  if (unread) throw store.unavailable('offers_half', unread);
  for (const offer of half) {
    const request = await store.getDay(offer.request_id, { kind: 'request' });
    const day = request?.fulfilled_by ? await store.getDay(request.fulfilled_by, { kind: 'offer' }) : null;
    const opened = day && String(day.business_user_id) === String(offer.business_user_id) && day.status !== 'draft';
    if (opened) await finish(offer, request, day);
    else {
      if (day?.status === 'draft') await supabaseAdmin.from('CrewDay').update({ fulfilled_by: null, updated_at: nowIso() }).eq('id', request.id).eq('fulfilled_by', day.id);
      await move(offer, ['opened'], { status: 'chosen' }).catch(() => {});
    }
    result.offers_repaired += 1;
  }
  // The same in a pool, where only the offer names its day: a draft that never opened gives the offer back.
  const { data: stuck, error: lost } = await supabaseAdmin.from('CrewDayProposal').select('id, status, day:crew_day_id!inner(id, status)').eq('status', 'opened').eq('day.status', 'draft').is('ended_at', null).lt('updated_at', new Date(Date.now() - 5 * CLAIM_MS).toISOString()).limit(20);
  if (lost) throw store.unavailable('offers_stuck', lost);
  for (const offer of stuck || []) {
    await move(offer, ['opened'], { status: 'pending', crew_day_id: null }).catch(() => {});
    await supabaseAdmin.from('CrewDay').delete().eq('id', offer.day.id).eq('status', 'draft');
    result.offers_repaired += 1;
  }
  /* eslint-enable no-await-in-loop */
  return result;
}

module.exports = { dayThatGoes, finish, tellPool, forCrew, load, move, pooledOf, changedSince, asSent, reworded, homesKept, approved, check, windowMinutes, lacksDuty, fitting, rainOf, dayOf, fitsNow, dayFrom, firstDates, lastNo, forHomesNo, confirmBy, fits, hoursToBook, standing, isLive, rowsOf, askedAgain, untaxedOf, forHomes, forItsCrew, answeredByOthers, tellOthers, send, withdraw, choose, changeMind, recommend, askAgain, calendar, confirm, decline, run, dutyChanged, works, worksFor };
