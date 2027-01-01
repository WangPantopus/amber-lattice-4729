'use strict';

/**
 * "Remind me next season. We ask first. Nothing is ever booked for you." (docs/product/crew-day/README.md): one reminder for
 * a paid visit, some weeks before the same time a year later, or half a year when the home chose that.
 *
 *  - Once for each visit, written down before it is sent, and never for one after which that home had the same work again:
 *    so a home with several visits hears about the last one alone.
 *  - The home's yes is read anew for each one right before it goes out: whoever took it back, got all their money back, left that home or
 *    blocked the crew since the run began hears nothing.
 *  - Never twice. The mark has one id for a visit, so of any number of servers one sends. Once a delivery began, only a clear yes makes it
 *    `sent`. Everything else, an error, no answer or a server that stopped, stays as not known, for staff, and isn't sent again.
 *  - It names the day of the same crew when one is open near that home, and says so when there is none.
 *  - Nothing goes to a home that blocked the crew, for a crew that is gone, or after a refund in full. A visit that stays
 *    unreminded for 30 days after its time isn't reminded any more.
 *  - At most fifty in one run, in the daytime where the home is, and only while CREW_DAY_SEASON_REMINDERS is on.
 *  - "Stop reminders" in the email stops them for every visit of that person, without signing in.
 */

const crypto = require('crypto');
const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const blockService = require('../blockService');
const rules = require('./rules');
const store = require('./store');
const guests = require('./guests');
const { personOf } = require('./hearAgain');

const { CrewDayError } = rules;
const MONTHS = 'remind_in';
const SENT = 'season_reminded';
const CHOICES = [{ months: 6, label: 'In 6 months' }, { months: 12, label: 'In a year' }];
const A_YEAR = 12;
const WEEKS_AHEAD = 4;
// Booked long before they hang.
const LIGHTS_WEEKS_AHEAD = 8;
const LATE_DAYS = 30;
const AT_ONCE = 50;
// Those that can't be told don't take a place from the others; when nothing gets through, a run ends all the same.
const FAILS_AT_ONCE = 200;
const [FROM_HOUR, TO_HOUR] = [9, 18];
const VISIT = 'id, crew_day_id, household_user_id, contact_email, home_id, address_key, address_state, latitude, longitude, service_date, status, price_cents, refunded_cents, remind_next_season, day:crew_day_id!inner(id, business_user_id, service, timezone)';
const PAGE = 1000;
// A delivery that says nothing for this long isn't waited for any more: the others are to hear too.
const RULES = { no_answer_ms: 60 * 1000, lost_after_ms: 10 * 60 * 1000 };
const IDS_AT_ONCE = 100;

const isOn = () => String(process.env.CREW_DAY_SEASON_REMINDERS || '').trim() === 'on';
/** The day a reminder is for, where the home is. */
function dueOn(booking, day, months) {
  const weeks = day.service === 'holiday_lights' && months === A_YEAR ? LIGHTS_WEEKS_AHEAD : WEEKS_AHEAD;
  return DateTime.fromISO(booking.service_date, { zone: day.timezone }).plus({ months }).minus({ weeks });
}

/** What was chosen for these visits, and which were reminded: Map of id → { months, sent }. */
async function notesOf(ids) {
  const notes = new Map(ids.map((id) => [String(id), { months: A_YEAR, sent: null }]));
  const chunks = Array.from({ length: Math.ceil(ids.length / IDS_AT_ONCE) }, (_, i) => ids.slice(i * IDS_AT_ONCE, (i + 1) * IDS_AT_ONCE));
  for (const some of chunks) {
    const { data, error } = await supabaseAdmin.from('CrewDayEvent').select('id, booking_id, kind, data, created_at').in('booking_id', some).in('kind', [MONTHS, SENT]).order('created_at').order('id').limit(PAGE); // eslint-disable-line no-await-in-loop
    if (error) throw store.unavailable('season_notes', error);
    for (const e of data || []) {
      const note = notes.get(String(e.booking_id));
      if (e.kind === MONTHS && CHOICES.some((c) => c.months === e.data?.months)) note.months = e.data.months;
      if (e.kind === SENT && !note.sent) note.sent = e.id;
    }
  }
  return notes;
}

// ── The home's choice ──────────────────────────────────────────

/** What can still be promised for this visit: a time that has come already is no choice. */
const ahead = (booking, day) => CHOICES.filter((c) => dueOn(booking, day, c.months).startOf('day') > DateTime.now());
const aroundText = (on) => `We'll write around ${rules.formatDay(on.toISODate(), { long: true })}, ${on.year}.`;

/**
 * On the household's page of a paid visit: { on, months, choices, text }, or null when nothing can be promised any more. A
 * reminder whose time has come and that goes out in one of the next runs still stands there, so it can be taken back. The
 * page never waits for it.
 */
async function view(booking, day) {
  if (booking.status !== 'paid' || !personOf(booking)) return null;
  try {
    const { months, sent } = (await notesOf([booking.id])).get(String(booking.id));
    if (sent) return null;
    const left = ahead(booking, day);
    const waits = booking.remind_next_season && !left.some((c) => c.months === months) && dueOn(booking, day, months).plus({ days: LATE_DAYS }) > DateTime.now();
    const choices = CHOICES.filter((c) => left.includes(c) || (waits && c.months === months)).map((c) => ({ ...c, text: left.includes(c) ? aroundText(dueOn(booking, day, c.months)) : 'We\'ll write in the next days.' }));
    if (!choices.length) return null;
    const chosen = choices.some((c) => c.months === months);
    return { on: booking.remind_next_season && chosen, months: chosen ? months : choices[0].months, choices, text: 'We ask first. Nothing is ever booked for you.' };
  } catch (err) {
    logger.warn('crewDay.season_unread', { error: err.message });
    return null;
  }
}

/** POST /visits/:id/reminder { on, months? }, and the older switch, which names no months. A no always goes through. */
async function set(booking, day, body = {}) {
  if (typeof body.on !== 'boolean') throw new CrewDayError(422, 'VALIDATION', 'Choose yes or no.', { field: 'on' });
  if (body.months !== undefined && !CHOICES.some((c) => c.months === body.months)) throw new CrewDayError(422, 'VALIDATION', 'Choose 6 months or a year.', { field: 'months' });
  if (booking.status !== 'paid') throw new CrewDayError(409, 'NOT_EDITABLE', 'We can remind you once this visit is paid.');
  if (body.on) {
    const { months, sent } = (await notesOf([booking.id])).get(String(booking.id));
    const left = ahead(booking, day);
    const wanted = left.find((c) => c.months === (body.months ?? months)) || (body.months === undefined ? left[0] : null);
    // Never a yes to a reminder that will not come.
    if (sent || !wanted) throw new CrewDayError(409, 'REMINDER_PASSED', left.length && !sent ? 'The time for that reminder has passed. Choose the other one.' : 'The time for this reminder has passed. Your next visit can have its own.', { field: 'months' });
    if (wanted.months !== months) {
      const { error } = await supabaseAdmin.from('CrewDayEvent').insert({ crew_day_id: booking.crew_day_id, booking_id: booking.id, actor_user_id: booking.household_user_id, actor_role: 'household', kind: MONTHS, data: { months: wanted.months }, visible_to: 'household' });
      if (error) throw store.unavailable(MONTHS, error);
    }
  }
  return booking.remind_next_season === body.on ? booking : require('./bookings').transition(booking, ['paid'], { remind_next_season: body.on });
}

// ── Stopping from an email ─────────────────────────────────────

const PURPOSE = 'season';
const owns = (token) => Boolean(guests.idFor(PURPOSE, token));
const STOPPED = { stopped: true, title: 'You won\'t get reminders for next season', text: 'Emails about visits you\'ve booked still come.', button: null };
const theirs = (query, booking) => (booking.household_user_id ? query.eq('household_user_id', booking.household_user_id) : query.is('household_user_id', null).eq('contact_email', booking.contact_email));

async function byToken(token) {
  const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('id, household_user_id, contact_email').eq('id', guests.idFor(PURPOSE, token)).maybeSingle();
  if (error) throw store.unavailable('season_stop', error);
  return data;
}
/** GET /hear-again/stop with a token of a reminder: reading it stops nothing. */
async function stopView(token) {
  const booking = await byToken(token);
  if (!booking || !personOf(booking)) return STOPPED;
  const { count, error } = await theirs(supabaseAdmin.from('CrewDayBooking').select('id', { count: 'exact', head: true }).eq('remind_next_season', true), booking);
  if (error) throw store.unavailable('season_stop', error);
  return count ? { stopped: false, title: 'Stop reminders for next season?', text: STOPPED.text, button: 'Stop reminders' } : STOPPED;
}
/** POST /hear-again/stop: every reminder this person asked for. */
async function stop(token) {
  const booking = await byToken(token);
  if (booking && personOf(booking)) {
    const { error } = await theirs(supabaseAdmin.from('CrewDayBooking').update({ remind_next_season: false }).eq('remind_next_season', true), booking);
    if (error) throw store.unavailable('season_stop', error);
  }
  return STOPPED;
}

// ── The hourly run ─────────────────────────────────────────────

/** Paid visits with a reminder asked for, old enough that one may be due, with their day. */
async function asked(now) {
  const out = [];
  const [oldest, newest] = [now.minus({ months: A_YEAR, days: LATE_DAYS }).toISODate(), now.minus({ months: 6 }).plus({ weeks: WEEKS_AHEAD, days: 1 }).toISODate()];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabaseAdmin.from('CrewDayBooking').select(VISIT) // eslint-disable-line no-await-in-loop
      .eq('status', 'paid').eq('remind_next_season', true).gte('service_date', oldest).lte('service_date', newest).order('service_date').order('id').range(from, from + PAGE - 1);
    if (error) throw store.unavailable('season_asked', error);
    out.push(...(data || []));
    if ((data || []).length < PAGE) return out;
  }
}

/** That home had the same work again after this visit, or has it booked, with whatever crew. */
async function hadItSince(booking) {
  const { data, error } = await theirs(supabaseAdmin.from('CrewDayBooking').select('id, address_key, service_date, day:crew_day_id!inner(service)').eq('day.service', booking.day.service)
    .in('status', [...new Set([...rules.COMMITTED, 'paid'])]).gte('service_date', booking.service_date).neq('id', booking.id), booking).limit(200);
  if (error) throw store.unavailable('season_since', error);
  return (data || []).some((b) => (!b.address_key || !booking.address_key || b.address_key === booking.address_key) && (b.service_date > booking.service_date || String(b.id) > String(booking.id)));
}

/**
 * The next day of the same crew and work near that home that its letter may name: one anybody may see, and whose own page would take this home now. The letter
 * goes out once, so it asks all that the page asks: booking is open, new homes are taken, nothing is paused, and it isn't full, on the page or in truth.
 */
async function nextDay(booking) {
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').eq('status', 'open').eq('discoverable', true).eq('business_user_id', booking.day.business_user_id).eq('service', booking.day.service)
    .gt('booking_closes_at', new Date().toISOString()).order('service_date').limit(100);
  if (error) throw store.unavailable('season_days', error);
  const near = (data || []).filter((day) => rules.inArea(day, booking) && require('./bookings').isTaking(day));
  if (!near.length) return null;
  const [rows, routes] = await Promise.all([store.bookingsByDay(near.map((day) => day.id)), require('./paidRoutes').view('household')]);
  const [publicly, pilot] = [require('./publicly'), require('./pilot')];
  const takes = (day, homes) => pilot.within(routes, 'household', day, booking).open && publicly.forNew(day, homes).key !== 'closed' && !publicly.isFull(day, homes)
    && homes.filter((b) => rules.COMMITTED.includes(b.status) || rules.doneFree(b)).length < day.capacity;
  return near.find((day) => takes(day, rows.get(String(day.id)))) || null;
}

/** Whether a reminder is to go out at this moment: its time has come, isn't long gone, and it is daytime at that home. */
function isDue(booking, months, at) {
  const [on, there] = [dueOn(booking, booking.day, months), at.setZone(booking.day.timezone)];
  return on <= there && there < on.plus({ days: LATE_DAYS }) && there.hour >= FROM_HOUR && there.hour < TO_HOUR;
}

/** One mark for a visit, whoever writes it. */
function markOf(booking) {
  const h = crypto.createHash('sha256').update(`pantopus:${SENT}:v1:${booking.id}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
/** Written down first. Of any number of servers at once, one sends. */
async function claim(booking) {
  const { error } = await supabaseAdmin.from('CrewDayEvent').insert({ id: markOf(booking), crew_day_id: booking.crew_day_id, booking_id: booking.id, actor_role: 'system', kind: SENT, data: { state: 'sending' }, visible_to: 'operator' });
  if (error && error.code !== '23505') throw store.unavailable(SENT, error);
  return !error;
}
/** Only while nothing was given to anybody to deliver. */
async function giveBack(booking) {
  const { error } = await supabaseAdmin.from('CrewDayEvent').delete().eq('id', markOf(booking)).eq('data->>state', 'sending');
  if (error) logger.warn('crewDay.season_mark_left', { bookingId: booking.id, error: error.message });
}
async function settle(booking, state) {
  const { error } = await supabaseAdmin.from('CrewDayEvent').update({ data: { state } }).eq('id', markOf(booking));
  // It stays as `sending`, which says as much: nobody knows, and it isn't sent again.
  if (error) logger.warn('crewDay.season_mark_unwritten', { bookingId: booking.id, state, error: error.message });
}

/** The visit as it is now, with its crew, when its home still wants this reminder now; else null. */
async function wanted(id, at) {
  if (!isOn()) return null;
  const { data: booking, error } = await supabaseAdmin.from('CrewDayBooking').select(VISIT).eq('id', id).maybeSingle();
  if (error) throw store.unavailable('season_visit', error);
  if (booking?.status !== 'paid' || booking.remind_next_season !== true || !personOf(booking) || (booking.price_cents > 0 && booking.refunded_cents >= booking.price_cents)) return null;
  const { months, sent } = (await notesOf([booking.id])).get(String(booking.id));
  if ((sent && sent !== markOf(booking)) || !isDue(booking, months, at)) return null;
  const crew = (await store.crewFacts([booking.day.business_user_id])).get(String(booking.day.business_user_id));
  if (!crew?.published || await hadItSince(booking)) return null;
  if (booking.household_user_id) {
    // Not what this server remembers of a minute ago.
    blockService.invalidateBlockCache(booking.household_user_id, booking.day.business_user_id);
    if (await blockService.isBlocked(booking.household_user_id, booking.day.business_user_id)) return null;
    // An address that was only typed belongs to no home here, so nobody can have left it.
    if (booking.home_id && !(await store.myHomes(booking.household_user_id, { pricing: true })).some((home) => String(home.id) === String(booking.home_id))) return null;
  }
  return { booking, crew };
}

/** One that said nothing for too long, until it does: every letter after it would wait behind it, and be lost as not known. */
let hanging = null;

/** `clock`: what time it is now, for each step. Answers skipped, failed (nothing went out, the next run tries again), reminded, or unknown (never tried again). */
async function remind(id, clock) {
  const before = await wanted(id, clock());
  if (!before || !await claim(before.booking)) return 'skipped';
  let now; let day;
  try {
    // The last thing before it goes out: whether its home still wants it, and which day still takes it.
    [day, now] = await Promise.all([nextDay(before.booking), wanted(id, clock())]);
  } catch (err) {
    await giveBack(before.booking);
    throw err;
  }
  if (!now) {
    await giveBack(before.booking);
    return 'skipped';
  }
  const { booking, crew } = now;
  let timer;
  const silence = new Promise((resolve) => { timer = setTimeout(resolve, RULES.no_answer_ms, 'silent'); });
  const sending = require('./notices').season(booking, { crew, day, stopToken: guests.tokenOf(PURPOSE, booking) }).catch((err) => {
    logger.warn('crewDay.season_failed', { error: err.message });
    return false;
  });
  const said = await Promise.race([sending, silence]);
  clearTimeout(timer);
  const told = said === true;
  await settle(booking, told ? 'sent' : 'unknown');
  // A late yes is still a yes.
  if (said === 'silent') hanging = sending.then((late) => (late === true ? settle(booking, 'sent') : null)).finally(() => { hanging = null; });
  if (!told) logger.error('crewDay.season_unknown', { bookingId: booking.id });
  return told ? 'reminded' : 'unknown';
}

/** { reminded, failed, unknown }. `unknown`: nobody can say whether it arrived; staff finds each by its mark, and none is sent again. */
async function run({ now = DateTime.now() } = {}) {
  const result = { reminded: 0, failed: 0, unknown: 0 };
  if (!isOn() || hanging) return result;
  const began = Date.now();
  const clock = () => now.plus({ milliseconds: Date.now() - began });
  const visits = await asked(now);
  if (!visits.length) return result;
  const notes = await notesOf(visits.map((b) => b.id));
  const due = visits.filter((b) => personOf(b)).map((b) => ({ b, ...notes.get(String(b.id)) })).filter(({ b, months, sent }) => !sent && isDue(b, months, now))
    .sort((x, y) => dueOn(x.b, x.b.day, x.months) - dueOn(y.b, y.b.day, y.months));
  if (!due.length) return result;
  // Without mail a guest can't be told at all: that is known before, so nothing is begun.
  const mail = (await require('../emailService').checkDeliveryAvailability()).available;
  for (const { b } of due) {
    if (hanging || result.reminded >= AT_ONCE || result.failed + result.unknown >= FAILS_AT_ONCE) break;
    const became = !mail && !b.household_user_id ? 'failed' : await remind(b.id, clock).catch((err) => { // eslint-disable-line no-await-in-loop -- few, and no faster than mail goes
      logger.warn('crewDay.season_failed', { error: err.message });
      return 'failed';
    });
    if (became !== 'skipped') result[became] += 1;
  }
  return result;
}

/** For staff's queue: reminders of the last thirty days that may not have arrived: { count, text, visits: [{ booking_id, day_id, at }] }, the newest first. None is sent again. */
async function notKnown(now = Date.now()) {
  const rows = await require('./clock').everyRow(() => supabaseAdmin.from('CrewDayEvent').select('id, booking_id, crew_day_id, data, created_at').eq('kind', SENT).in('data->>state', ['sending', 'unknown'])
    .gte('created_at', new Date(now - LATE_DAYS * 24 * 60 * 60 * 1000).toISOString()), 'season_not_known');
  // One that is on its way at this moment isn't lost.
  const lost = rows.filter((e) => e.data.state === 'unknown' || Date.parse(e.created_at) < now - RULES.lost_after_ms).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  return { count: lost.length, text: lost.length ? `${lost.length} season ${lost.length === 1 ? 'reminder' : 'reminders'} may not have arrived.` : null, visits: lost.map((e) => ({ booking_id: e.booking_id, day_id: e.crew_day_id, at: e.created_at })) };
}

module.exports = { RULES, view, set, owns, stopView, stop, run, notKnown };
