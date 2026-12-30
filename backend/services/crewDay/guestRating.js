'use strict';

/**
 * How a guest found a paid visit (docs/product/crew-day/README.md). Somebody with an account writes a review as everywhere else
 * (services/businessReviews.js); that needs an account, so a guest says it here, by its private link, for the crew alone.
 *
 *  - One word for each visit, that its guest may change or take back. Only once it was paid, never with an open case, within 60 days, and
 *    none is read any more once everything went back.
 *  - The crew reads the ratings of three different guests or more, with no home, day, name, time, number or order that points at one. What it
 *    reads changes at 9 AM and 5 PM only (./publicly.js), a change and a taking back too: else a list that gets shorter for an hour would tell who.
 *    So the word that stood at the last of these times is kept until the next, for nobody else, and then it is gone.
 *  - Staff read each one from the first, with the visit: a low one can stand for a problem that nobody reported.
 *  - It isn't public and counts in no stars. The page says so before the first tap.
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { checkBusinessPermission } = require('../../utils/businessPermissions');
const rules = require('./rules');
const store = require('./store');
const publicly = require('./publicly');

const { CrewDayError } = rules;
const [KIND, LATER] = ['visit_rated', 'visit_rating_later'];
const DAYS = 60;
const LEAST_GUESTS = 3;
const LOW = 2;
const LONGEST = 1000;
const PRIVATE = 'Only the crew and Pantopus read this. It isn\'t on their public page and doesn\'t count in their stars.';
const refuse = (code, message) => new CrewDayError(409, code, message);

const byTime = (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at);
/** The newest word, as its guest and staff read it: null when there is none or it was taken back. */
const standing = (events) => { const last = [...events].sort(byTime).pop(); return last && !last.data.gone ? last.data : null; };
/** The word the crew reads: the newest one that was there at the last fixed time. */
const forTheCrew = (events, timezone, now) => { const at = publicly.lastTime(timezone, now); return standing(events.filter((e) => Date.parse(e.created_at) <= at)); };

async function eventsOf(bookingIds, kinds = [KIND]) {
  const { data, error } = bookingIds.length ? await store.inParts(bookingIds, 100, (some) => supabaseAdmin.from('CrewDayEvent').select('id, booking_id, kind, data, created_at').in('booking_id', some).in('kind', kinds)) : { data: [] };
  if (error) throw store.unavailable(KIND, error);
  return data;
}

const allBack = (booking) => (booking.refunded_cents || 0) >= (booking.price_cents || 0);
const closesAt = (booking) => new Date(Date.parse(booking.paid_at) + DAYS * 86400000).toISOString();
/** Why this visit can't be rated now, or null. */
function why(booking, now = Date.now()) {
  if (!['paid', 'refunded'].includes(booking.status) || !booking.paid_at) return refuse('NOT_PAID', 'You can rate a visit once it\'s paid.');
  if (allBack(booking)) return refuse('REFUNDED', 'You got everything back, so this visit can\'t be rated.');
  if (booking.problem_status === 'open') return refuse('CASE_OPEN', 'You can rate this visit once what you reported is settled.');
  return now >= Date.parse(closesAt(booking)) ? refuse('REVIEW_CLOSED', `Ratings close ${DAYS} days after the payment.`) : null;
}

/** For the visit's own page. Null for an account that never rated it as a guest: it writes a review instead. */
async function view(booking, day) {
  if (!['paid', 'refunded'].includes(booking.status) || !booking.paid_at || allBack(booking)) return null;
  const events = await eventsOf([booking.id], [KIND, LATER]);
  const mine = standing(events.filter((e) => e.kind === KIND));
  if (booking.household_user_id && !mine) return null;
  const no = why(booking);
  return {
    can: !no, ask: !no && !mine && !events.some((e) => e.kind === LATER), mine: mine && { stars: mine.stars, comment: mine.comment, changed: Boolean(mine.changed) },
    until_text: no ? null : `You can change it until ${rules.formatDay(closesAt(booking).slice(0, 10), { long: true })}.`, why: no ? no.message : null, text: PRIVATE,
    // Said once beside a low one, by whoever draws it, and never pressed.
    report: Boolean(mine && mine.stars <= LOW && !booking.problem_kind && require('./problems').reportable(booking, day)),
  };
}

async function write(booking, day, data) {
  const { error } = await supabaseAdmin.from('CrewDayEvent').insert({ crew_day_id: day.id, booking_id: booking.id, actor_role: 'household', kind: KIND, visible_to: 'operator', data });
  if (error) throw store.unavailable(KIND, error);
  await settle(await eventsOf([booking.id]), day.timezone).catch((err) => logger.warn('crewDay.rating_unsettled', { bookingId: booking.id, error: err.message }));
}

/** PUT /visits/:id/rating { stars, comment? }: the first time, or a change. The same again changes nothing. */
async function rate(booking, day, body = {}) {
  const no = why(booking);
  if (no) throw no;
  if (!Number.isInteger(body.stars) || body.stars < 1 || body.stars > 5) throw new CrewDayError(422, 'VALIDATION', 'Pick one to five stars.', { field: 'stars' });
  const comment = require('./bookings').text(body.comment, LONGEST) || null;
  const mine = standing(await eventsOf([booking.id]));
  if (booking.household_user_id && !mine) throw refuse('HAS_ACCOUNT', 'Write a review of this crew instead. You find it with your receipt.');
  if (!mine || mine.stars !== body.stars || mine.comment !== comment) await write(booking, day, { stars: body.stars, comment, ...(mine ? { changed: true } : {}) });
  return booking;
}
/** DELETE /visits/:id/rating */
async function takeBack(booking, day) {
  if (standing(await eventsOf([booking.id]))) await write(booking, day, { gone: true });
  return booking;
}
/** POST /visits/:id/rating-later: the question goes for good, the way to rate stays. */
async function later(booking, day) {
  if (!(await eventsOf([booking.id], [LATER])).length) await store.addEvent({ day, booking, actorRole: 'household', kind: LATER, visibleTo: 'operator' });
  return booking;
}

/** Of one visit's words only the one that the crew reads and newer ones stay. A taking back that has reached the crew leaves nothing. */
async function settle(events, timezone, now = Date.now()) {
  const at = publicly.lastTime(timezone, now);
  const past = events.filter((e) => Date.parse(e.created_at) <= at).sort(byTime);
  const last = past.pop();
  const over = [...past, ...(last?.data.gone ? [last] : [])];
  if (!over.length) return 0;
  const { error } = await supabaseAdmin.from('CrewDayEvent').delete().in('id', over.map((e) => e.id));
  if (error) throw store.unavailable(KIND, error);
  return over.length;
}
/** The clock. */
async function run() {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('id, booking_id, data, created_at, day:crew_day_id!inner(timezone)').eq('kind', KIND).or('data->>changed.eq.true,data->>gone.eq.true').order('created_at', { ascending: false }).limit(200);
  if (error) throw store.unavailable(KIND, error);
  const zoneOf = new Map(data.map((e) => [e.booking_id, e.day.timezone]));
  const all = await eventsOf([...zoneOf.keys()]);
  let gone = 0;
  for (const [id, timezone] of zoneOf) gone += await settle(all.filter((e) => e.booking_id === id), timezone); // eslint-disable-line no-await-in-loop -- few change
  return { ratings_settled: gone };
}

/** GET /business/:id/guest-ratings, for whoever may see its reviews. */
async function forBusiness(businessId, userId, now = Date.now()) {
  if (!/^[0-9a-f-]{36}$/i.test(String(businessId)) || !(await checkBusinessPermission(businessId, userId, 'reviews.view', { throwOnError: true })).hasAccess) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that business.");
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('booking_id, data, created_at, day:crew_day_id!inner(business_user_id, timezone), visit:booking_id!inner(contact_email, household_user_id, price_cents, refunded_cents)')
    .eq('kind', KIND).eq('day.business_user_id', businessId).order('created_at', { ascending: false }).limit(1000);
  if (error) throw store.unavailable(KIND, error);
  const byVisit = new Map();
  for (const e of data.filter((one) => !allBack(one.visit))) byVisit.set(e.booking_id, [...(byVisit.get(e.booking_id) || []), e]);
  const said = [...byVisit].map(([id, events]) => ({ id, guest: String(events[0].visit.contact_email || events[0].visit.household_user_id || id).toLowerCase(), word: forTheCrew(events, events[0].day.timezone, now) })).filter((one) => one.word);
  const enough = new Set(said.map((one) => one.guest)).size >= LEAST_GUESTS;
  // In an order that says nothing: the same each time, and not when or by whom.
  const place = (id) => crypto.createHash('sha256').update(`${businessId}:${id}`).digest('hex');
  return {
    ratings: enough ? said.sort((a, b) => place(a.id).localeCompare(place(b.id))).map(({ word }) => ({ stars: word.stars, comment: word.comment, changed: Boolean(word.changed) })) : [],
    text: 'From guests without an account. Private: they aren\'t on your public page and don\'t count in your stars.', empty_text: enough ? null : `Ratings show here once ${LEAST_GUESTS} different guests have given one, so that nobody can tell who said what.`,
  };
}

/** For staff, by visit: the newest word, from the first one on. */
async function forStaff(rows) {
  const events = await eventsOf(rows.map((b) => b.id));
  return new Map(rows.map((b) => [String(b.id), standing(events.filter((e) => e.booking_id === b.id))]).filter(([, word]) => word).map(([id, word]) => [id, { stars: word.stars, comment: word.comment, changed: Boolean(word.changed) }]));
}

module.exports = { KIND, LEAST_GUESTS, view, rate, takeBack, later, settle, run, forBusiness, forStaff };
