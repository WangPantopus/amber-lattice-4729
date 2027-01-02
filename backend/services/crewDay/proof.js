'use strict';

/**
 * Whether the hold on a home's card still covers its visit (docs/product/crew-day/README.md). For staff only.
 *
 * A sum, never a guess and never a person's choice: when the bank ends the hold, less what is still to come before the money can
 * be taken. That is the rest of the visit's hours, 12 hours in which a report may still come, and the home's 24 hours to look.
 * What is over isn't taken off any more. With an open case it is the time support answers by.
 *
 * Nothing here charges, holds or lets go of anything. Staff can send the notice that the work is done again, and write down that
 * they reached a home another way. That never begins its 24 hours: only a notice that arrived or its own look does (./review.js).
 */

const crypto = require('crypto');

const supabaseAdmin = require('../../config/supabaseAdmin');
const again = require('./again');
const review = require('./review');
const rules = require('./rules');
const store = require('./store');

const { CrewDayError, ON_ROUTE } = rules;
const HOUR = 60 * 60 * 1000;
const COVERS_HOURS = 36;
const CHECK_HOURS = 6;
const WATCHES_MOVED = true;
// A notice is on its way for a moment after the report, so a home counts as untold only after this.
const UNTOLD_MS = 5 * 60 * 1000;
const KINDS = ['work_reported', 'review_not_told', 'review_reached'];

const bookings = () => require('./bookings');
async function load(id) {
  const b = await bookings().loadBooking(id);
  if (!b) throw new CrewDayError(404, 'NOT_FOUND', 'We couldn\'t find that visit.');
  return b;
}
const hours = (n) => (n === 1 ? '1 hour' : `${n} hours`);
const isOpen = (b) => b.problem_status === 'open';
/** Something is held and still has to be paid from it. A visit that hasn't come yet gets its hold by the clock (money.runHolds). */
const counts = (b, day, now) => Boolean(again.endsAt(b)) && !b.missed_at && (b.status === 'done' || (ON_ROUTE.includes(b.status) && (moved(b) || b.service_date <= rules.todayIn(day.timezone, new Date(now)))));
/** It got another date, or its home took another open day (./anotherDay.js), and it kept its hold: whether that lasts is looked at on the same day, not only when the visit comes (D14). */
const moved = (b) => WATCHES_MOVED && b.status === 'booked' && (require('./askDate').movedByItself(b) || b.new_date_choice?.date === b.service_date || require('./anotherDay').movedHere(b));

/** What still has to pass before this visit's money can be taken: [{ key, hours, text }], each with its hours, rounded. */
function toCome(b, day, now) {
  const part = (key, ms, text) => (ms > 0 ? { key, ms, hours: Math.max(1, Math.round(ms / HOUR)), text } : null);
  if (b.status === 'done') {
    if (isOpen(b)) return [part('answer', Date.parse(b.problem_due_at) - now, 'Until support answers')].filter(Boolean);
    if (b.household_confirmed_at) return [];
    return [part('look', review.waits(b) ? rules.CHARGE_DELAY_HOURS * HOUR : Date.parse(b.charge_due_at) - now, 'The home looks')].filter(Boolean);
  }
  const end = rules.localInstant(b.service_date, b.window_end, day.timezone).toMillis();
  return [part('work', end - now, 'Until the visit\'s hours are over'), part('report', end + rules.LATE_REPORT_HOURS * HOUR - Math.max(now, end), 'A late report'),
    part('look', rules.CHARGE_DELAY_HOURS * HOUR, 'The home looks')].filter(Boolean);
}

/** The sum: { ends_at, ends_text, parts, left_hours, verdict, text }, or null when nothing is held. */
function sum(b, day, now = Date.now()) {
  const ends = again.endsAt(b);
  if (!ends) return null;
  const parts = toCome(b, day, now);
  const left = Date.parse(ends) - now - parts.reduce((total, one) => total + one.ms, 0);
  const leftHours = Math.floor(left / HOUR);
  const verdict = leftHours >= COVERS_HOURS ? 'covers' : leftHours >= CHECK_HOURS ? 'check' : 'not_enough';
  const over = Date.parse(ends) <= now;
  const text = over ? 'The hold has ended. The home has to approve its payment.'
    : verdict === 'covers' ? `The hold covers it, with ${hours(leftHours)} to spare.`
      : verdict === 'check' ? `${hours(leftHours)} to spare. A person has to check today.`
        : left > 0 ? `Not enough: only ${leftHours ? hours(leftHours) : 'less than an hour'} to spare.` : 'Not enough: it can end before the money is taken.';
  return { ends_at: ends, ends_text: `The hold ${over ? 'ended' : 'ends'} ${rules.formatDeadline(ends, day.timezone)}`, parts: parts.map(({ ms: _ms, ...one }) => one), left_hours: leftHours, verdict, text };
}

/** What happened when: [{ key, label, at, text }]. `at` is null for what hasn't happened. */
function steps(b, day, events) {
  const when = (at) => (at ? rules.formatDeadline(at, day.timezone) : null);
  const end = rules.localInstant(b.service_date, b.window_end, day.timezone).toUTC().toISO();
  const taken = events.filter((e) => e.kind === 'work_reported').map((e) => e.data?.captured_at).filter(Boolean).pop() || null;
  const failed = events.filter((e) => e.kind === 'review_not_told');
  // A late report tells its household by itself the moment it comes in, and only what failed is written down.
  const told = b.proposal?.told || (b.proposal?.case?.late && b.done_at && !failed.length ? { at: b.done_at } : null);
  const untold = review.waits(b) && failed.length > 0;
  const row = (key, label, at, text = when(at)) => ({ key, label, at, text });
  return [row('hours_over', 'Hours over', end),
    row('photos_taken', 'Photos taken', taken, taken ? when(taken) : b.done_at ? 'The phone didn\'t say' : null),
    row('received', 'Report received', b.done_at || null),
    row('told', 'Home told', told?.at || null, told ? `${told.how === 'opened' ? 'Opened it' : 'Told'} ${when(told.at)}` : untold ? `Bounced ${failed.length === 1 ? 'once' : `${failed.length} times`}, last ${when(failed[failed.length - 1].created_at)}. Sent again by itself every 15 minutes.` : null)];
}

/** Everything a page shows: { sum, steps, untold, reached, can }. */
function view(b, day, events, names, now = Date.now()) {
  const waits = review.waits(b);
  const last = events.filter((e) => e.kind === 'review_reached').pop();
  return { sum: counts(b, day, now) ? sum(b, day, now) : null, steps: steps(b, day, events), untold: waits && untoldFor(b, events, now),
    reached: last ? { at: last.created_at, note: last.data?.note || null, text: `${names.get(String(last.actor_user_id)) || 'Staff'} reached the home ${rules.formatDeadline(last.created_at, day.timezone)}. Its 24 hours begin when it opens the visit or a notice arrives.` } : null,
    can: { tell: waits, reached: waits } };
}
const untoldFor = (b, events, now) => events.some((e) => e.kind === 'review_not_told') || now - Date.parse(b.done_at) >= UNTOLD_MS;

async function eventsOf(ids) {
  const found = new Map(ids.map((id) => [String(id), []]));
  for (let i = 0; i < ids.length; i += 100) {
    // eslint-disable-next-line no-await-in-loop -- a few pages at most
    const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('booking_id, actor_user_id, kind, data, created_at').in('booking_id', ids.slice(i, i + 100)).in('kind', KINDS).order('created_at', { ascending: true }).limit(1000);
    if (error) throw store.unavailable('proof_events', error);
    data.forEach((e) => found.get(String(e.booking_id)).push(e));
  }
  return found;
}
const namesOf = async () => new Map((await require('./caseFile').staff()).map((one) => [String(one.id), one.name]));

/** GET /visits/:id/proof */
async function page(bookingId) {
  const b = await load(bookingId);
  const [day, events, names] = await Promise.all([store.getDay(b.crew_day_id), eventsOf([b.id]), namesOf()]);
  return { case_no: require('./caseFile').numberOf(b), ...view(b, day, events.get(String(b.id)), names) };
}

/** Visits that need a person's eye: work whose home wasn't told, and holds with little to spare. The least time first: [{ booking, day, proof }]. */
async function queue(now = Date.now()) {
  const read = async (query, where) => { const { data, error } = await query; if (error) throw store.unavailable(where, error); return data; };
  const all = () => supabaseAdmin.from('CrewDayBooking').select('*');
  const [held, movedOnes, untold] = await Promise.all([
    // The first to end come first, so the ones that are short are always among them.
    read(all().in('status', [...ON_ROUTE, 'done']).eq('hold_state', 'placed').lte('service_date', new Date(now + 24 * HOUR).toISOString().slice(0, 10)).order('hold_expires_at').limit(300), 'proof_held'),
    // Moved to a later date, or to another open day, with the hold it had.
    read(all().eq('status', 'booked').eq('hold_state', 'placed').gt('service_date', new Date(now + 24 * HOUR).toISOString().slice(0, 10)).or('proposal->date_ask->>state.eq.answered,new_date_choice.not.is.null,proposal->other_day->>date.not.is.null').order('hold_expires_at').limit(300), 'proof_moved'),
    read(all().eq('status', 'done').is('charge_due_at', null).is('household_confirmed_at', null).order('done_at').limit(200), 'proof_untold'),
  ]);
  const rows = [...new Map([...held, ...movedOnes, ...untold].map((b) => [String(b.id), b])).values()];
  if (!rows.length) return [];
  const [days, events] = await Promise.all([store.daysById(rows.map((b) => b.crew_day_id)), eventsOf(rows.map((b) => b.id))]);
  const found = rows.map((booking) => {
    const day = days.get(String(booking.crew_day_id));
    return day ? { booking, day, proof: view(booking, day, events.get(String(booking.id)), new Map(), now) } : null;
  }).filter((one) => one && (one.proof.untold || (one.proof.sum && one.proof.sum.verdict !== 'covers')));
  if (found.some((one) => one.proof.reached)) {
    const names = await namesOf();
    found.forEach((one) => { one.proof = view(one.booking, one.day, events.get(String(one.booking.id)), names, now); }); // eslint-disable-line no-param-reassign -- its own rows
  }
  return found.sort((x, y) => (x.proof.sum?.left_hours ?? Infinity) - (y.proof.sum?.left_hours ?? Infinity) || Date.parse(x.booking.done_at) - Date.parse(y.booking.done_at));
}

const record = (day, booking, userId, kind, data, more = {}) => ({ crew_day_id: day.id, booking_id: booking.id, actor_user_id: userId, actor_role: 'operator', kind, visible_to: 'operator', data, ...more });
function mustWait(b) {
  if (review.waits(b)) return;
  throw new CrewDayError(409, 'ALREADY_TOLD', b.status === 'done' && b.proposal?.told ? 'This home knows already. Its 24 hours have begun.' : 'No notice waits for this home any more.');
}

/** POST /visits/:id/proof/tell: the same notice again, now. Its 24 hours begin only when it arrives. */
async function tell(bookingId, userId) {
  const b = await load(bookingId);
  mustWait(b);
  const day = await store.getDay(b.crew_day_id);
  const after = await review.tell(day, b.id);
  if (!after) throw store.unavailable('proof_tell', { message: 'the notice could not be tried' });
  const told = !review.waits(after);
  if (!told && after.proposal?.telling_at) throw new CrewDayError(409, 'CHANGED', 'The notice is being sent right now. Look again in a moment.');
  const { error } = await supabaseAdmin.from('CrewDayEvent').insert(record(day, b, userId, 'review_sent_again', { arrived: told }));
  if (error) throw store.unavailable('proof_tell_record', error);
  return { told, text: told ? 'It arrived. The home has 24 hours to look.' : require('./again').truly(after, 'It didn\'t arrive this time either. Reach the home another way. Nothing is charged meanwhile.', 'crew'), proof: await page(b.id) };
}

/** POST /visits/:id/proof/reached { note }: staff told the home another way. Written down once, and nothing begins by it. */
async function reached(bookingId, userId, body = {}) {
  const note = bookings().text(body.note, 300);
  if (!note) throw new CrewDayError(422, 'VALIDATION', 'Say how you reached them.', { field: 'note' });
  const b = await load(bookingId);
  mustWait(b);
  const day = await store.getDay(b.crew_day_id);
  const h = crypto.createHash('sha256').update(['review_reached', b.id, b.done_at, userId, note].join('|')).digest('hex');
  const id = `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
  const { error } = await supabaseAdmin.from('CrewDayEvent').upsert(record(day, b, userId, 'review_reached', { note }, { id }), { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw store.unavailable('proof_reached', error);
  return { proof: await page(b.id) };
}

module.exports = { COVERS_HOURS, CHECK_HOURS, sum, page, queue, tell, reached };
