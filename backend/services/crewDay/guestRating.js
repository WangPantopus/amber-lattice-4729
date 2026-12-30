'use strict';

/**
 * How a guest found a paid visit (docs/product/crew-day/README.md). Somebody with an account writes a review as everywhere else
 * (services/businessReviews.js); that needs an account, so a guest says it here, by its private link, for the crew alone.
 *
 *  - One word for each visit, that its guest may change, or take back at any time. Only once it was paid, not with an open case, not once
 *    everything went back, within 60 days.
 *  - The crew must not be able to tell whose a rating is, also not by comparing what it read yesterday and today:
 *      · it reads new ratings in groups, each of three different guests or more, never one alone;
 *      · a changed word reaches it with the next group and isn't marked as changed; until then it reads the one from before;
 *      · all that happens at 9 AM and 5 PM only (./publicly.js), the going of one that was taken back too;
 *      · no home, day, month, name, time or number stands there, nothing is new, and the order is that of the stars and words themselves;
 *      · money that goes back changes nothing there: the crew knows whom it paid back.
 *  - One record for each visit: { first_at, guest, at, word, before?, drop? }. `guest` tells the same guest again, whatever address it uses later. `word` is what stands since `at`, null once it was taken back. `before` is what
 *    the crew still reads instead, kept for nobody else; `drop`: when that was taken back, so it goes at the next fixed time. Then the clock takes it out.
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
const PRIVATE = 'Only the crew and Pantopus read this. The crew sees it together with others, later, without your name. It isn\'t on their public page and doesn\'t count in their stars.';
const TAKE_BACK = 'You can take it back any time. The crew may notice that one is missing.';
const refuse = (code, message) => new CrewDayError(409, code, message);
/** For the guest and staff. The crew reads no `changed`: it would point at one. */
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
const upTo = (iso, at) => Boolean(iso) && Date.parse(iso) <= at;
/** What the crew reads of a record in an open group. `opened`: when the newest group opened. `last`: the last fixed time. */
function forTheCrew(record, { opened, last }) {
  if (record.word && upTo(record.at, opened)) return record.word;
  return record.before && !upTo(record.drop, last) ? record.before : null;
}

const allBack = (booking) => (booking.refunded_cents || 0) >= (booking.price_cents || 0);
const paid = (booking) => ['paid', 'refunded'].includes(booking.status) && Boolean(booking.paid_at);
const closesAt = (booking) => Date.parse(booking.paid_at) + DAYS * 86400000;
/** Why this visit can't be rated now, or its rating changed, or null. */
function why(booking, mine = null, now = Date.now()) {
  if (!paid(booking)) return refuse('NOT_PAID', 'You can rate a visit once it\'s paid.');
  if (allBack(booking)) return refuse('REFUNDED', `You got everything back, so this ${mine ? 'can\'t be changed any more' : 'visit can\'t be rated'}.`);
  if (booking.problem_status === 'open') return refuse('CASE_OPEN', `You can ${mine ? 'change this' : 'rate this visit'} once what you reported is settled.`);
  return now >= closesAt(booking) ? refuse('REVIEW_CLOSED', `Ratings close ${DAYS} days after the payment.`) : null;
}

const byAccount = () => refuse('HAS_ACCOUNT', 'Write a review of this crew instead. You find it with your receipt.');

/** For the visit's own page. Null for an account that was never asked as a guest: it writes a review instead. */
async function view(booking, day) {
  if (!paid(booking)) return null;
  const { rated, later } = await recordsOf(booking);
  if (!rated && ((booking.household_user_id && !later) || allBack(booking))) return null;
  const mine = shown(rated?.word) || null;
  const no = booking.household_user_id && !mine ? byAccount() : why(booking, mine);
  const closes = DateTime.fromMillis(closesAt(booking), { zone: day.timezone || rules.DEFAULT_TIMEZONE });
  return {
    can: !no, ask: !no && !rated && !later, mine,
    until_text: no ? null : `You can change it until ${rules.formatDay(closes.toISODate(), { long: true })}. The crew reads a change later, with the next ones.`, back_text: mine ? TAKE_BACK : null, why: no ? no.message : null, text: PRIVATE,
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
/** Who it is, for the groups below: by the address of the first rating. A mark this crew's ratings already have for the same guest stays, also from an older key. */
async function guestOf(booking, day) {
  const marks = require('./guests').guestMarks(day.business_user_id, booking.contact_email || booking.household_user_id || booking.id);
  const before = marks.length > 1 ? (await ofBusiness(day.business_user_id)).map((row) => row.data.guest) : [];
  return marks.find((mark) => before.includes(mark)) || marks[0];
}
/** The record after a change: with what the crew still reads instead of the new word, or of none. */
async function changed(booking, day, rated, { at, word, last }) {
  const { opened, ids } = groupsOf(await ofBusiness(day.business_user_id), Date.parse(at));
  const open = ids.has(idOf(KIND, booking.id));
  // One that is taken back while its group still waits was never said: it counts for no group, and begins anew if its guest rates again.
  const next = { first_at: open ? rated.first_at : word ? rated.first_at || at : null, guest: rated.guest, at, word };
  const before = open ? forTheCrew(rated, { opened, last }) : null;
  if (!before) return next;
  // One that was taken back goes at the next fixed time, also when its guest rates anew meanwhile.
  const drop = before === rated.before && rated.drop ? rated.drop : word ? null : at;
  return { ...next, before, ...(drop ? { drop } : {}) };
}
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
      const { error } = await supabaseAdmin.from('CrewDayEvent').insert(rowOf(booking, day, KIND, { first_at: at, guest: await guestOf(booking, day), at, word }));
      if (!error) return booking;
      if (error.code !== '23505') throw store.unavailable(KIND, error);
    } else {
      // Later than the one before in any case: the time is also what tells one version from the next.
      const at = new Date(Math.max(now, Date.parse(rated.at) + 1)).toISOString();
      const to = { at, word, last: publicly.lastTime(day.timezone, now) };
      if (await replace(booking, rated, await changed(booking, day, rated, to))) return booking;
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

/** Every record of this crew, or of all that keep an older word, however many. */
async function records(only) {
  const rows = [];
  for (;;) {
    const { data, error } = await only(supabaseAdmin.from('CrewDayEvent').select('id, booking_id, data, day:crew_day_id!inner(business_user_id, timezone)').eq('kind', KIND)).order('id').range(rows.length, rows.length + PAGE - 1); // eslint-disable-line no-await-in-loop -- page after page
    if (error) throw store.unavailable(KIND, error);
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}
const ofBusiness = (businessId) => records((all) => all.eq('day.business_user_id', businessId));

/** The first fixed time from then on. No two are nearer than some hours. */
function nextTime(timezone, from) {
  for (let hour = 0; ; hour += 1) { const at = publicly.lastTime(timezone, from + hour * 3600000); if (at >= from) return at; }
}
/**
 * The groups that are open by now: { ids, opened }. The visits stand in the order in which each first rating could be read, by the clock of its own
 * place, cut into groups that hold three different guests or more; the last one waits until it is full. One that is taken back later keeps its place,
 * so no group is ever cut anew. `opened`: when the newest one opened, 0 without any.
 */
function groupsOf(rows, now = Date.now()) {
  const [ids, group] = [new Set(), []];
  let opened = 0;
  const rated = rows.filter((row) => row.data.first_at).map((row) => ({ row, first: Date.parse(row.data.first_at), read: nextTime(row.day.timezone, Date.parse(row.data.first_at)) }));
  for (const { row, read } of rated.filter((one) => one.read <= now).sort((a, b) => a.read - b.read || a.first - b.first || a.row.id.localeCompare(b.row.id))) {
    group.push(row);
    if (new Set(group.map((one) => one.data.guest)).size >= LEAST_GUESTS) {
      opened = read;
      for (const one of group.splice(0)) ids.add(one.id);
    }
  }
  return { ids, opened };
}
/** What the crew may read by now. */
function readable(rows, now = Date.now()) {
  const { ids, opened } = groupsOf(rows, now);
  const said = rows.filter((row) => ids.has(row.id)).map((row) => ({ guest: row.data.guest, word: forTheCrew(row.data, { opened, last: publicly.lastTime(row.day.timezone, now) }) })).filter((one) => one.word);
  return new Set(said.map((one) => one.guest)).size >= LEAST_GUESTS ? said.map(({ word }) => ({ stars: word.stars, comment: word.comment })) : [];
}

/** The clock: takes out each older word that the crew doesn't read any more. */
async function run(now = Date.now()) {
  const older = await records((all) => all.not('data->before', 'is', null));
  let settled = 0;
  for (const businessId of new Set(older.map((row) => row.day.business_user_id))) {
    const { opened } = groupsOf(await ofBusiness(businessId), now); // eslint-disable-line no-await-in-loop -- few crews at a time
    for (const { booking_id: id, data: record, day } of older.filter((row) => row.day.business_user_id === businessId)) {
      const { before, drop, ...rest } = record;
      const over = (record.word && upTo(record.at, opened)) || upTo(drop, publicly.lastTime(day.timezone, now));
      if (before && over && await replace({ id }, record, rest)) settled += 1; // eslint-disable-line no-await-in-loop -- few change
    }
  }
  return { ratings_settled: settled };
}

/** GET /business/:id/guest-ratings, for whoever may see its reviews. */
async function forBusiness(businessId, userId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(businessId)) || !(await checkBusinessPermission(businessId, userId, 'reviews.view', { throwOnError: true })).hasAccess) throw new CrewDayError(404, 'NOT_FOUND', "We couldn't find that business.");
  const words = readable(await ofBusiness(businessId));
  return {
    // By what is read anyway: any other order could be worked out again.
    ratings: words.sort((a, b) => b.stars - a.stars || String(a.comment || '').localeCompare(String(b.comment || ''))),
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

/**
 * For whoever asks for reviews (services/businessReviews.js): which of these invoices belong to a visit whose guest was asked already, by its private link, and answered:
 * it rated the visit, took that back, or said "Not now". Set of invoice ids. Says nothing of what it said.
 */
async function saidOf(invoiceIds) {
  const ids = [...new Set((invoiceIds || []).filter(Boolean).map(String))];
  if (!ids.length) return new Set();
  // A visit has one invoice, and one more for each extra that was held apart.
  const { data: invoices, error } = await store.inParts(ids, 50, (some) => supabaseAdmin.from('BusinessInvoice').select('id, crew_day_booking_id').in('id', some).not('crew_day_booking_id', 'is', null));
  if (error) throw store.unavailable('rating_visits', error);
  const recordOf = new Map(invoices.flatMap(({ crew_day_booking_id: visit }) => [[idOf(KIND, visit), String(visit)], [idOf(LATER, visit), String(visit)]]));
  const { data, error: unread } = await store.inParts([...recordOf.keys()], 100, (some) => supabaseAdmin.from('CrewDayEvent').select('id').in('id', some));
  if (unread) throw store.unavailable('rating_said', unread);
  const said = new Set(data.map((one) => recordOf.get(String(one.id))));
  return new Set(invoices.filter((one) => said.has(String(one.crew_day_booking_id))).map((one) => String(one.id)));
}

module.exports = { KIND, LEAST_GUESTS, saidOf, view, rate, takeBack, later, run, readable, forBusiness, forStaff };
