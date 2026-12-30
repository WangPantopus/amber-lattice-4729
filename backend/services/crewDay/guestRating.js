'use strict';

/**
 * How a guest found a paid visit (docs/product/crew-day/README.md). Somebody with an account writes a review as everywhere else
 * (services/businessReviews.js); that needs an account, so a guest says it here, by its private link, for the crew alone.
 *
 *  - One word for each visit, that its guest may change, or take back at any time. Only once it was paid, not with an open case, not once
 *    everything went back, within 60 days.
 *  - The crew must not be able to tell whose a rating is, also not by comparing what it read yesterday and today:
 *      · it reads new ratings in groups, each of three different guests or more, never one alone;
 *      · what it reads changes at 9 AM and 5 PM only (./publicly.js), a change and a taking back too;
 *      · no home, day, name, time or number stands there, and the order is that of the stars and words themselves;
 *      · money that goes back changes nothing there: the crew knows whom it paid back.
 *  - One record for each visit: { first_at, at, word, before }. `word` is what stands since `at`, null once it was taken back. `before` is what the
 *    crew still reads until the next fixed time, kept for nobody else; then the clock takes it out, and nothing of it is left.
 *  - Staff read each one from the first, with the visit: a low one can stand for a problem that nobody reported.
 *  - It isn't public and counts in no stars. The page says so before the first tap.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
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
const PAGE = 500;
const PRIVATE = 'Only the crew and Pantopus read this. It isn\'t on their public page and doesn\'t count in their stars.';
const refuse = (code, message) => new CrewDayError(409, code, message);
const shown = (word) => word && { stars: word.stars, comment: word.comment, changed: Boolean(word.changed) };

/** One record of a kind for each visit, whoever presses twice. */
const idOf = (kind, bookingId) => { const h = crypto.createHash('sha256').update(`${kind}|${bookingId}`).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const rowOf = (booking, day, kind, data) => ({ id: idOf(kind, booking.id), crew_day_id: day.id, booking_id: booking.id, actor_role: 'household', kind, visible_to: 'operator', data });
/** { rated, later }: the visit's record, and whether it isn't to be asked any more. */
async function recordsOf(booking) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('kind, data').in('id', [idOf(KIND, booking.id), idOf(LATER, booking.id)]);
  if (error) throw store.unavailable(KIND, error);
  return { rated: data.find((one) => one.kind === KIND)?.data || null, later: data.some((one) => one.kind === LATER) };
}
/** What the crew reads of a record whose word is newer than the last fixed time: the one before. */
const forTheCrew = (record, at) => (Date.parse(record.at) <= at ? record.word : record.before || null);

const allBack = (booking) => (booking.refunded_cents || 0) >= (booking.price_cents || 0);
const paid = (booking) => ['paid', 'refunded'].includes(booking.status) && Boolean(booking.paid_at);
const closesAt = (booking) => Date.parse(booking.paid_at) + DAYS * 86400000;
/** Why this visit can't be rated now, or null. */
function why(booking, now = Date.now()) {
  if (!paid(booking)) return refuse('NOT_PAID', 'You can rate a visit once it\'s paid.');
  if (allBack(booking)) return refuse('REFUNDED', 'You got everything back, so this visit can\'t be rated.');
  if (booking.problem_status === 'open') return refuse('CASE_OPEN', 'You can rate this visit once what you reported is settled.');
  return now >= closesAt(booking) ? refuse('REVIEW_CLOSED', `Ratings close ${DAYS} days after the payment.`) : null;
}

const byAccount = () => refuse('HAS_ACCOUNT', 'Write a review of this crew instead. You find it with your receipt.');

/** For the visit's own page. Null for an account that was never asked as a guest: it writes a review instead. */
async function view(booking, day) {
  if (!paid(booking)) return null;
  const { rated, later } = await recordsOf(booking);
  if (!rated && ((booking.household_user_id && !later) || allBack(booking))) return null;
  const mine = shown(rated?.word) || null;
  const no = booking.household_user_id && !mine ? byAccount() : why(booking);
  const closes = DateTime.fromMillis(closesAt(booking), { zone: day.timezone || rules.DEFAULT_TIMEZONE });
  return {
    can: !no, ask: !no && !rated && !later, mine,
    until_text: no ? null : `You can change it until ${rules.formatDay(closes.toISODate(), { long: true })}.`, why: no ? no.message : null, text: PRIVATE,
    // Said once beside a low one, by whoever draws it, and never pressed.
    report: Boolean(mine && mine.stars <= LOW && !booking.problem_kind && require('./problems').reportable(booking, day)),
  };
}

/** Writes over exactly the record that was read. False: somebody else was first. */
async function replace(booking, was, data) {
  const { data: rows, error } = await supabaseAdmin.from('CrewDayEvent').update({ data }).eq('id', idOf(KIND, booking.id)).eq('data->>at', was.at).select('id');
  if (error) throw store.unavailable(KIND, error);
  return rows.length === 1;
}
/** One that was taken back before any fixed time was never said, for the groups below: it begins anew if its guest rates again. */
const firstAt = (rated, { at, word, last }) => (word ? rated.first_at || at : Date.parse(rated.first_at) <= last ? rated.first_at : null);
/** `next`: the word from the record that stands, or undefined when nothing changes. */
async function change(booking, day, next) {
  for (let i = 0; i < 4; i += 1) {
    /* eslint-disable no-await-in-loop -- another try only after somebody else wrote */
    const { rated } = await recordsOf(booking);
    const word = next(rated);
    if (word === undefined) return booking;
    const now = Date.now();
    if (!rated) {
      const at = new Date(now).toISOString();
      const { error } = await supabaseAdmin.from('CrewDayEvent').insert(rowOf(booking, day, KIND, { first_at: at, at, word }));
      if (!error) return booking;
      if (error.code !== '23505') throw store.unavailable(KIND, error);
    } else {
      const last = publicly.lastTime(day.timezone, now);
      const before = forTheCrew(rated, last);
      // Later than the one before in any case: the time is also what tells one version from the next.
      const at = new Date(Math.max(now, Date.parse(rated.at) + 1)).toISOString();
      if (await replace(booking, rated, { first_at: firstAt(rated, { at, word, last }), at, word, ...(before ? { before } : {}) })) return booking;
    }
    /* eslint-enable no-await-in-loop */
  }
  throw refuse('CHANGED', 'This was changed somewhere else just now. Please try again.');
}

/** PUT /visits/:id/rating { stars, comment? }: the first time, or a change. The same again changes nothing. */
async function rate(booking, day, body = {}) {
  const no = why(booking);
  if (no) throw no;
  if (!Number.isInteger(body.stars) || body.stars < 1 || body.stars > 5) throw new CrewDayError(422, 'VALIDATION', 'Pick one to five stars.', { field: 'stars' });
  const comment = require('./bookings').text(body.comment, LONGEST) || null;
  return change(booking, day, (rated) => {
    const mine = rated?.word;
    if (booking.household_user_id && !mine) throw byAccount();
    return mine && mine.stars === body.stars && mine.comment === comment ? undefined : { stars: body.stars, comment, ...(mine ? { changed: true } : {}) };
  });
}
/** DELETE /visits/:id/rating: at any time. The page doesn't ask again. */
async function takeBack(booking, day) {
  return change(booking, day, (rated) => (rated?.word ? null : undefined));
}
/** POST /visits/:id/rating-later: the question goes for good, the way to rate stays. */
async function later(booking, day) {
  const { error } = await supabaseAdmin.from('CrewDayEvent').upsert([rowOf(booking, day, LATER, {})], { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw store.unavailable(LATER, error);
  return booking;
}

/** The clock: takes out each word that the crew doesn't read any more. */
async function run(now = Date.now()) {
  const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('booking_id, data, day:crew_day_id!inner(timezone)').eq('kind', KIND).not('data->before', 'is', null).order('data->>at').limit(200);
  if (error) throw store.unavailable(KIND, error);
  let settled = 0;
  for (const { booking_id: id, data: record, day } of data) {
    const { before, ...rest } = record;
    if (before && Date.parse(record.at) <= publicly.lastTime(day.timezone, now) && await replace({ id }, record, rest)) settled += 1; // eslint-disable-line no-await-in-loop -- few change
  }
  return { ratings_settled: settled };
}

/** Every record of this crew, however many. */
async function ofBusiness(businessId) {
  const rows = [];
  for (;;) {
    const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('id, booking_id, data, day:crew_day_id!inner(business_user_id, timezone), visit:booking_id!inner(contact_email, household_user_id)') // eslint-disable-line no-await-in-loop -- page after page
      .eq('kind', KIND).eq('day.business_user_id', businessId).order('id').range(rows.length, rows.length + PAGE - 1);
    if (error) throw store.unavailable(KIND, error);
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}
/**
 * What the crew may read by now. The visits stand in the order in which each was rated first, cut into groups that hold three different guests or
 * more; the last group waits until it is full. One that was taken back keeps its place, so no group is ever cut anew.
 */
function readable(rows, now = Date.now()) {
  const guestOf = (row) => String(row.visit.contact_email || row.visit.household_user_id || row.booking_id).toLowerCase();
  const at = (row) => publicly.lastTime(row.day.timezone, now);
  const [open, group] = [[], []];
  for (const row of rows.filter((one) => Date.parse(one.data.first_at) <= at(one)).sort((a, b) => Date.parse(a.data.first_at) - Date.parse(b.data.first_at) || a.id.localeCompare(b.id))) {
    group.push(row);
    if (new Set(group.map(guestOf)).size >= LEAST_GUESTS) open.push(...group.splice(0));
  }
  const said = open.map((row) => ({ guest: guestOf(row), word: forTheCrew(row.data, at(row)) })).filter((one) => one.word);
  return new Set(said.map((one) => one.guest)).size >= LEAST_GUESTS ? said.map((one) => shown(one.word)) : [];
}

/** GET /business/:id/guest-ratings, for whoever may see its reviews. */
async function forBusiness(businessId, userId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(businessId)) || !(await checkBusinessPermission(businessId, userId, 'reviews.view', { throwOnError: true })).hasAccess) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that business.");
  const words = readable(await ofBusiness(businessId));
  return {
    // By what is read anyway: any other order could be worked out again.
    ratings: words.sort((a, b) => b.stars - a.stars || String(a.comment || '').localeCompare(String(b.comment || '')) || a.changed - b.changed),
    text: `From guests without an account. Private: they aren't on your public page and don't count in your stars. New ones come in groups of ${LEAST_GUESTS} guests or more, so that nobody can tell who said what.`,
    empty_text: words.length ? null : `Ratings show here once ${LEAST_GUESTS} different guests have given one, so that nobody can tell who said what.`,
  };
}

/** For staff, by visit: the word that stands, from the first one on. */
async function forStaff(rows) {
  const { data, error } = rows.length ? await store.inParts(rows.map((b) => idOf(KIND, b.id)), 100, (some) => supabaseAdmin.from('CrewDayEvent').select('booking_id, data').in('id', some)) : { data: [] };
  if (error) throw store.unavailable(KIND, error);
  return new Map(data.filter((one) => one.data.word).map((one) => [String(one.booking_id), shown(one.data.word)]));
}

module.exports = { KIND, LEAST_GUESTS, view, rate, takeBack, later, run, readable, forBusiness, forStaff };
