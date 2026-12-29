'use strict';

/**
 * "Remind me next season. We ask first. Nothing is ever booked for you." (docs/product/crew-day/README.md): one reminder for
 * a paid visit, some weeks before the same time a year later, or half a year when the home chose that.
 *
 *  - Once for each visit, written down before it is sent, and never for one after which that home had the same work again:
 *    so a home with several visits hears about the last one alone.
 *  - It names the day of the same crew when one is open near that home, and says so when there is none.
 *  - Nothing goes to a home that blocked the crew, for a crew that is gone, or after a refund in full. A visit that stays
 *    unreminded for 30 days after its time isn't reminded any more.
 *  - At most fifty in one run, in the daytime where the home is, and only while CREW_DAY_SEASON_REMINDERS is on.
 *  - "Stop reminders" in the email stops them for every visit of that person, without signing in.
 */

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
const PAGE = 1000;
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
    const { data, error } = await supabaseAdmin.from('CrewDayBooking').select('id, crew_day_id, household_user_id, contact_email, address_key, latitude, longitude, service_date, status, day:crew_day_id!inner(id, business_user_id, service, timezone)') // eslint-disable-line no-await-in-loop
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

/** The next day of the same crew and work near that home which still has room and which anybody may see. */
async function nextDay(booking) {
  const { data, error } = await supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').eq('status', 'open').eq('discoverable', true).eq('business_user_id', booking.day.business_user_id).eq('service', booking.day.service)
    .gt('booking_closes_at', new Date().toISOString()).order('service_date').limit(100);
  if (error) throw store.unavailable('season_days', error);
  const near = (data || []).filter((day) => rules.inArea(day, booking) && require('./bookings').isTaking(day));
  if (!near.length) return null;
  const rows = await store.bookingsByDay(near.map((day) => day.id));
  return near.find((day) => rows.get(String(day.id)).filter((b) => rules.COMMITTED.includes(b.status) || rules.doneFree(b)).length < day.capacity) || null;
}

/** Written down first. Of two servers at once, the first one sends. */
async function claim(booking) {
  const { data: mine, error } = await supabaseAdmin.from('CrewDayEvent').insert({ crew_day_id: booking.crew_day_id, booking_id: booking.id, actor_role: 'system', kind: SENT, data: {}, visible_to: 'operator' }).select('id').single();
  if (error) throw store.unavailable(SENT, error);
  return (await notesOf([booking.id])).get(String(booking.id)).sent === mine.id ? mine.id : null;
}

async function remind(booking, crew) {
  if (booking.household_user_id && await blockService.isBlocked(booking.household_user_id, booking.day.business_user_id)) return 'skipped';
  if (await hadItSince(booking)) return 'skipped';
  const day = await nextDay(booking);
  const mark = await claim(booking);
  if (!mark) return 'skipped';
  const told = await require('./notices').season(booking, { crew, day, stopToken: guests.tokenOf(PURPOSE, booking) }).catch((err) => {
    logger.warn('crewDay.season_failed', { error: err.message });
    return false;
  });
  // Nobody was told: the next run tries again.
  if (!told) await supabaseAdmin.from('CrewDayEvent').delete().eq('id', mark);
  return told ? 'reminded' : 'failed';
}

async function run({ now = DateTime.now() } = {}) {
  const result = { reminded: 0, failed: 0 };
  if (!isOn()) return result;
  const visits = await asked(now);
  if (!visits.length) return result;
  const [notes, crews] = [await notesOf(visits.map((b) => b.id)), await store.crewFacts(visits.map((b) => b.day.business_user_id))];
  const due = visits.filter((b) => personOf(b) && !notes.get(String(b.id)).sent && crews.get(String(b.day.business_user_id))?.published).map((b) => ({ b, on: dueOn(b, b.day, notes.get(String(b.id)).months) }))
    .filter(({ b, on }) => { const there = now.setZone(b.day.timezone); return on <= there && there < on.plus({ days: LATE_DAYS }) && there.hour >= FROM_HOUR && there.hour < TO_HOUR; }).sort((x, y) => x.on - y.on);
  for (const { b } of due) {
    if (result.reminded >= AT_ONCE || result.failed >= FAILS_AT_ONCE) break;
    const became = await remind(b, crews.get(String(b.day.business_user_id))).catch((err) => { // eslint-disable-line no-await-in-loop -- few, and no faster than mail goes
      logger.warn('crewDay.season_failed', { error: err.message });
      return 'failed';
    });
    if (became !== 'skipped') result[became] += 1;
  }
  return result;
}

module.exports = { view, set, owns, stopView, stop, run };
