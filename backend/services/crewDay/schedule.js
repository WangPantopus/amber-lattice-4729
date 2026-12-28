'use strict';

/**
 * What the clock does for Crew Days, every fifteen minutes. Each step is what a person's own tap would do, and is safe to
 * run again: a home or a day is claimed by the change itself, so two runs at once never do a thing twice.
 */

const { DateTime } = require('luxon');

const supabaseAdmin = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const rules = require('./rules');
const store = require('./store');
const bookings = require('./bookings');
const money = require('./money');
const notices = require('./notices');

const HOUR = 60 * 60 * 1000;
// A visit the crew missed and nobody rearranged ends free after this.
const MISSED_KEPT_DAYS = 3;

async function read(query, where) {
  const { data, error } = await query;
  if (error) throw store.unavailable(where, error);
  return data || [];
}
const homes = () => supabaseAdmin.from('CrewDayBooking').select('*');

/** The evening before: from 5 PM local, once for each visit. */
async function runReminders({ now = new Date() } = {}) {
  const soon = DateTime.fromJSDate(now).plus({ days: 2 }).toISODate();
  const rows = await read(homes().eq('status', 'booked').is('reminder_sent_at', null).is('missed_at', null).lte('service_date', soon), 'reminders');
  const dayOf = await store.daysById(rows.map((b) => b.crew_day_id));
  let sent = 0;
  for (const b of rows) {
    const day = dayOf.get(String(b.crew_day_id));
    if (!day?.confirmed_at || !['open', 'in_progress'].includes(day.status)) continue;
    const from = DateTime.fromISO(b.service_date, { zone: day.timezone }).minus({ days: 1 }).set({ hour: 17, minute: 0 });
    const at = DateTime.fromJSDate(now);
    if (at < from || at >= rules.localInstant(b.service_date, b.window_start, day.timezone)) continue;
    // eslint-disable-next-line no-await-in-loop
    const claimed = await money.patch(b.id, { reminder_sent_at: now.toISOString() }, (q) => q.is('reminder_sent_at', null).eq('status', 'booked'));
    if (!claimed) continue;
    await notices.reminder(day, claimed).catch(() => {}); // eslint-disable-line no-await-in-loop
    sent += 1;
  }
  return { sent };
}

/** Everything with a time to answer by, and the days and visits that are over. */
async function runDeadlines({ now = new Date() } = {}) {
  const at = now.toISOString();
  const result = {};
  const step = async (name, rows, fn) => {
    result[name] = 0;
    const dayOf = await store.daysById(rows.map((b) => b.crew_day_id || b.id));
    for (const row of rows) {
      try {
        if (await fn(row, dayOf.get(String(row.crew_day_id || row.id)))) result[name] += 1; // eslint-disable-line no-await-in-loop
      } catch (err) {
        if (err.code !== 'CHANGED') logger.warn('crewDay.deadline_later', { step: name, id: row.id, error: err.message });
      }
    }
  };
  const endFor = (reason, guard) => async (b, day) => {
    const ended = await bookings.end(day, b, { by: 'system', reason, guard });
    await notices.ended(day, ended, reason).catch(() => {});
    return true;
  };

  // Conditional days whose deadline passed short of the minimum.
  const short = await read(supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').eq('status', 'open').eq('commitment', 'conditional').is('confirmed_at', null).lte('decide_by', at), 'short_days');
  await step('days_fell_through', short, (day) => require('./days').closeShort(day, now));
  // A day confirmed by its last reservation whose news never went out (the server stopped in between).
  const untold = await read(supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').eq('status', 'open').not('confirmed_at', 'is', null).is('confirm_notified_at', null)
    .lte('confirmed_at', new Date(now.getTime() - 5 * 60 * 1000).toISOString()), 'untold_days');
  await step('days_announced', untold, async (day) => { await require('./days').announceConfirmed(day); return true; });

  // The crew missed its own time to answer: the household hears, and can wait, ask another day or close it.
  await step('replies_late', await read(homes().eq('status', 'price_pending').is('reply_late_at', null).lte('reply_due_at', at), 'late_replies'), async (b, day) => {
    const late = await money.patch(b.id, { reply_late_at: at }, (q) => q.eq('status', 'price_pending').is('reply_late_at', null));
    if (!late) return false;
    await store.addEvent({ day, booking: late, actorRole: 'system', kind: 'reply_late', visibleTo: 'both' });
    await notices.replyLate(day, late).catch(() => {});
    return true;
  });
  await step('quotes_expired', await read(homes().eq('status', 'price_offered').lte('quote_expires_at', at), 'expired_quotes'), endFor('quote_expired', (q) => q.eq('status', 'price_offered').lte('quote_expires_at', at)));
  await step('dates_unanswered', (await read(homes().eq('status', 'new_dates'), 'open_dates')).filter((b) => Date.parse(b.proposal?.deadline_at) <= now.getTime()),
    (b, day) => endFor('no_new_date', (q) => q.eq('proposal->>id', b.proposal.id).eq('status', 'new_dates'))(b, day));
  await step('cards_not_fixed', await read(homes().in('status', rules.ON_ROUTE).eq('hold_state', 'failed').is('started_at', null).lte('hold_fix_by', at), 'unfixed_cards'),
    async (b, day) => {
      const after = await money.checkCard(b.id); // the bank may have said yes with nobody told
      if (after?.hold_state !== 'failed') return false;
      await endFor('card_not_fixed', (q) => q.eq('hold_state', 'failed').is('started_at', null))(after, day);
      await notices.homeReleasedForCard(day, after).catch(() => {});
      return true;
    });

  // A day called off whose homes weren't all told (the server stopped halfway): the rest end now.
  const calledOff = await read(supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').eq('status', 'cancelled')
    .gte('cancelled_at', new Date(now.getTime() - 30 * 24 * HOUR).toISOString()).lte('cancelled_at', new Date(now.getTime() - 5 * 60 * 1000).toISOString()), 'called_off');
  await step('called_off_finished', calledOff, async (day) => (await require('./changes').endAfterCallingOff(day)) > 0);

  // A request whose day was called off, or never opened, waits for a crew again.
  const tied = await read(supabaseAdmin.from('CrewDay').select('*').eq('kind', 'request').in('status', ['requested', 'offer_ready']).not('fulfilled_by', 'is', null), 'tied_requests');
  const tiedTo = await store.daysById(tied.map((r) => r.fulfilled_by));
  await step('requests_freed', tied, async (request) => {
    const day = tiedTo.get(String(request.fulfilled_by));
    const dead = !day || day.status === 'cancelled' || (['draft', 'declined'].includes(day.status) && day.service_date < rules.todayIn(day.timezone, now));
    if (!dead) return false;
    const { error } = await supabaseAdmin.from('CrewDay').update({ status: 'requested', fulfilled_by: null, reviewed_at: null, updated_at: at }).eq('id', request.id).eq('fulfilled_by', request.fulfilled_by);
    if (error) throw store.unavailable('request_freed', error);
    return true;
  });
  // The ones nobody answered in time end; and once a day (10 in the morning in the west) the ones still open are shown to crews that are new here, plus seasonal repeat reminders run.
  const requests = require('./requests');
  const waited = await requests.runWaiting({ now });
  result.requests_ended = waited.ended;
  result.crews_reminded = waited.reminded;
  result.expand_offered = waited.expand_offered;
  result.proposals_expired = waited.proposals_expired;
  result.proposals_reminded = waited.proposals_reminded;
  if (now.getUTCHours() === 18 && now.getUTCMinutes() < 15) {
    result.crews_told = (await requests.keepLooking({ now })).told;
    result.season_reminded = (await runSeasonReminders({ now })).sent;
  }

  // A spot that opened, or that the last home asked let go: the next in line hears.
  const lines = [...new Set((await read(supabaseAdmin.from('CrewDayBooking').select('crew_day_id').eq('status', 'waitlisted'), 'waitlists')).map((b) => String(b.crew_day_id)))];
  await step('spots_offered', lines.map((id) => ({ id })), async ({ id }) => (await bookings.offerSpots(id)) > 0);

  // Homes still asking when booking closes.
  const asking = await read(homes().in('status', ['waitlisted', 'price_pending']), 'still_asking');
  await step('asks_closed', asking, async (b, day) => (!bookings.isTaking(day, now) ? endFor(b.status === 'waitlisted' ? 'no_spot' : 'price_not_ready')(b, day) : false));

  // Visits the crew never reported done: gentle reminder 1h after window_end; auto-missed only after REPORT_GRACE_HOURS (12h) so crews aren't penalized for finishing late without tapping Start work.
  const past = await read(homes().in('status', ['booked', 'on_the_way']).lte('service_date', DateTime.fromJSDate(now).toISODate()), 'missed');
  await step('missed', past, async (b, day) => {
    const windowEnd = rules.localInstant(b.service_date, b.window_end, day.timezone);
    const remindAt = windowEnd.plus({ hours: 1 });
    const over = windowEnd.plus({ hours: rules.REPORT_GRACE_HOURS });
    const nowDt = DateTime.fromJSDate(now);
    if (!day.confirmed_at || nowDt < remindAt) return false;
    if (b.started_at) {
      if (now - Date.parse(b.started_at) > rules.REPORT_GRACE_HOURS * HOUR) await notices.reportWork(day, b).catch(() => {});
      return false;
    }
    if (nowDt < over) {
      if (!b.missed_at && !b.cant_get_in_at) await notices.reportWork(day, b).catch(() => {});
      return false;
    }
    if (!b.missed_at) {
      const missed = await money.patch(b.id, { missed_at: at, status: 'booked', eta_start: null, eta_end: null }, (q) => q.in('status', rules.ON_ROUTE).is('missed_at', null).is('started_at', null));
      if (!missed) return false;
      await money.letGo(missed);
      await store.addEvent({ day, booking: missed, actorRole: 'system', kind: 'visit_missed', data: { blocked: Boolean(b.cant_get_in_at) }, visibleTo: 'both' });
      await notices.missed(day, missed).catch(() => {});
      return true;
    }
    if (now - Date.parse(b.missed_at) < MISSED_KEPT_DAYS * 24 * HOUR) return false;
    return endFor('missed')(b, day);
  });

  // A day is over once its dates have passed and none of its homes waits for work, an answer or money.
  const live = await read(supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').in('status', ['open', 'in_progress']).lt('service_date', DateTime.fromJSDate(now).toISODate()), 'live_days');
  const rowsOf = await store.bookingsByDay(live.map((d) => d.id));
  await step('days_done', live, async (day) => {
    const rows = rowsOf.get(String(day.id));
    if (rows.some((b) => ['booked', 'new_dates', 'on_the_way', 'done'].includes(b.status))) return false;
    await require('./days').update(day, { status: 'done', completed_at: at, proposed_dates: null }, ['open', 'in_progress']);
    await store.addEvent({ day, actorRole: 'system', kind: 'day_done', visibleTo: 'crew' });
    return true;
  });

  // Access instructions never outlive their visit; a request nobody proved goes after a day.
  const yesterday = DateTime.fromJSDate(now).minus({ days: 1 }).toISODate();
  result.notes_cleared = (await read(supabaseAdmin.from('CrewDayBooking').update({ access_note: null }).lt('service_date', yesterday).neq('status', 'new_dates').not('access_note', 'is', null).select('id'), 'old_notes')).length;
  result.unproven_removed = (await read(supabaseAdmin.from('CrewDayBooking').delete().eq('status', 'unverified').lt('created_at', new Date(now.getTime() - 24 * HOUR).toISOString()).select('id'), 'unproven')).length;
  return result;
}

/** Daily seasonal retention job (D10): nudges opted-in households and crews after each service's seasonal interval. */
async function runSeasonReminders({ now = new Date(), limit = 100 } = {}) {
  const cutoff = DateTime.fromJSDate(now).minus({ days: 180 }).toISODate();
  const rows = await read(homes().eq('status', 'paid').eq('remind_next_season', true).is('remind_next_season_sent_at', null)
    .lte('service_date', cutoff).order('service_date').limit(limit), 'season_reminders');
  if (!rows.length) return { sent: 0 };
  const dayOf = await store.daysById(rows.map((b) => b.crew_day_id));
  const facts = await store.crewFacts([...dayOf.values()].map((d) => d.business_user_id));
  let sent = 0;
  for (const b of rows) {
    const day = dayOf.get(String(b.crew_day_id));
    if (!day) continue;
    const seasonDays = rules.SERVICES[day.service]?.season_days || 180;
    const dueDate = DateTime.fromISO(b.service_date).plus({ days: seasonDays }).toISODate();
    if (dueDate > rules.todayIn(day.timezone, now)) continue;
    // eslint-disable-next-line no-await-in-loop
    const claimed = await money.patch(b.id, { remind_next_season_sent_at: now.toISOString() }, (q) => q.is('remind_next_season_sent_at', null));
    if (!claimed) continue;
    // eslint-disable-next-line no-await-in-loop
    await notices.seasonReminder(day, claimed, facts.get(String(day.business_user_id))).catch(() => {});
    sent += 1;
  }
  return { sent };
}

module.exports = { runReminders, runDeadlines, runSeasonReminders };
