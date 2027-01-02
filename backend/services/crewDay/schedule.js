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
const again = require('./again');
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
    // While nobody knows whether its card holds, nobody tells it that the crew comes: once it does, this goes out.
    if (!day?.confirmed_at || !['open', 'in_progress'].includes(day.status) || rules.waitsForBank(b)) continue;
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

/** From 7 in the morning, where the visit is, on the day a trip is decided. */
function isMorningOf(day, now) {
  const [here, decided] = [DateTime.fromJSDate(now), DateTime.fromISO(day.decide_by)].map((at) => at.setZone(day.timezone));
  return here.hour >= 7 && here.toISODate() === decided.toISODate();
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
  const endFor = (reason, guard, note = null) => async (b, day) => {
    const ended = await bookings.end(day, b, { by: 'system', reason, note, guard });
    await notices.ended(day, ended, reason).catch(() => {});
    return true;
  };

  // Conditional days whose deadline passed short of the minimum.
  const short = await read(supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').eq('status', 'open').eq('commitment', 'conditional').is('confirmed_at', null).lte('decide_by', at), 'short_days');
  await step('days_fell_through', short.filter((day) => !rules.byHeldCards(day)), (day) => require('./days').closeShort(day, now));
  // Those whose minimum is counted in cards that hold: one decision, a day before. Asked a little early, so that no older server
  // closes one at the minute itself (it knows only saved cards).
  const forming = (await read(supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').eq('status', 'open').eq('commitment', 'conditional').eq('pilot->>minimum', 'held').is('confirmed_at', null)
    .lte('decide_by', new Date(now.getTime() + (rules.DECIDE_BEFORE_HOURS - rules.DECIDE_HELD_HOURS) * HOUR).toISOString()).order('decide_by'), 'forming_days'));
  // While nobody at Pantopus is on duty for that date no card is asked, so none can hold: the trip isn't short then, it isn't sure. It is decided once somebody
  // is there, or called off at noon of the day before (./duty.js).
  await step('days_decided', forming.filter((day) => Date.parse(day.decide_by) <= now.getTime() + 20 * 60 * 1000 && !require('./pilot').unsure(day, day.service_date)), (day) => require('./days').decide(day));
  // 48 hours before, the reservations are counted: the crew hears once if they are short.
  await step('days_short_so_far', forming.filter((day) => !day.pilot.counted_at && Date.parse(day.decide_by) > now.getTime() + 20 * 60 * 1000), async (day) => {
    const { data: mine, error } = await supabaseAdmin.from('CrewDay').update({ pilot: { ...day.pilot, counted_at: at }, updated_at: at }).eq('id', day.id).eq('updated_at', day.updated_at).is('confirmed_at', null).select('*').maybeSingle();
    if (error) throw store.unavailable('demand_counted', error);
    const homes = mine ? await bookings.committedCount(day.id) : day.min_homes;
    if (homes >= day.min_homes) return false;
    await notices.demandShort(mine, homes).catch(() => {});
    return true;
  });
  // The morning a trip is decided: a home whose card still can't is reminded, once and alone.
  const undecided = new Map(forming.filter((day) => Date.parse(day.decide_by) > now.getTime() + 30 * 60 * 1000 && isMorningOf(day, now)).map((day) => [String(day.id), day]));
  const unrepaired = undecided.size ? (await read(homes().in('crew_day_id', [...undecided.keys()]).in('status', rules.ON_ROUTE).eq('hold_state', 'failed').is('started_at', null), 'unrepaired_cards')).filter((b) => !rules.waitsForBank(b) && !require('./taxAdded').hasNoTotal(b)) : [];
  await step('cards_reminded', unrepaired, async (b) => {
    const { data: events, error } = await supabaseAdmin.from('CrewDayEvent').select('kind, created_at').eq('booking_id', b.id).in('kind', ['hold_failed', 'card_reminded']).order('created_at', { ascending: false });
    if (error) throw store.unavailable('card_events', error);
    // Told within the last two hours, or reminded already.
    if (events.some((e) => e.kind === 'card_reminded') || events.some((e) => Date.parse(e.created_at) > now.getTime() - 2 * HOUR)) return false;
    const mine = await money.patch(b.id, {}, (q) => q.eq('updated_at', b.updated_at).eq('hold_state', 'failed'));
    if (!mine) return false;
    const day = undecided.get(String(b.crew_day_id));
    await store.addEvent({ day, booking: mine, actorRole: 'system', kind: 'card_reminded', visibleTo: 'operator' });
    await notices.cardStill(day, mine).catch(() => {});
    return true;
  });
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
  // Prices before tax whose sales tax nobody could look up (./taxAdded.js): asked again every five minutes where the lookup didn't answer, once a day where its date has no rate yet, and over when their time is. Whatever else is missing is asked when its home taps.
  const untaxed = (q) => q.eq('status', 'price_pending').eq('line_items->0->>price_convention', 'tax_added');
  await step('totals_again', await read(untaxed(homes()).gt('quote_expires_at', at).lte('updated_at', new Date(now.getTime() - 5 * 60 * 1000).toISOString())
    .or(`line_items->0->tax_state.is.null,line_items->0->tax_state->>code.in.(UNAVAILABLE,CHANGED),and(line_items->0->tax_state->>code.eq.DATE_NOT_COVERED,line_items->0->tax_state->>at.lte.${new Date(now.getTime() - 24 * HOUR).toISOString()})`), 'totals_again'), async (b, day) => {
    const mine = {};
    const priced = await require('./taxAdded').price(day, b, mine);
    // Its home tapped this very moment, and that tap told it.
    if (!mine.offered) return false;
    await store.addEvent({ day, booking: priced, actorRole: 'system', kind: 'quote_sent', visibleTo: 'both', data: { quote_no: priced.quote_no, total_cents: priced.price_cents, tax_cents: priced.tax_cents, items: require('./lengths').forHome(priced.line_items), scope: null, expires_at: priced.quote_expires_at, listed: true } });
    await notices.priceReady(day, priced, { own: true }).catch(() => {});
    return true;
  });
  await step('totals_over', await read(untaxed(homes()).lte('quote_expires_at', at), 'totals_over'), endFor('total_not_known', (q) => q.eq('status', 'price_pending').lte('quote_expires_at', at)));
  await step('quotes_expired', await read(homes().eq('status', 'price_offered').lte('quote_expires_at', at), 'expired_quotes'), endFor('quote_expired', (q) => q.eq('status', 'price_offered').lte('quote_expires_at', at)));
  // Another day that a home asked for: nobody answered in time, and the visit stands.
  await step('date_asks_ended', (await read(homes().eq('status', 'booked').in('proposal->date_ask->>state', ['open', 'offered']), 'date_asks')).filter((b) => Date.parse(b.proposal.date_ask.due_at) <= now.getTime()), (b, day) => require('./askDate').endUnanswered(b, day));
  await step('late_asks_ended', (await read(homes().in('status', rules.ON_ROUTE).eq('proposal->late_ask->>state', 'offered'), 'late_asks')).filter((b) => Date.parse(b.proposal.late_ask.due_at) <= now.getTime()), (b, day) => require('./late').endUnanswered(b, day));
  await step('dates_unanswered', (await read(homes().eq('status', 'new_dates'), 'open_dates')).filter((b) => Date.parse(b.proposal?.deadline_at) <= now.getTime()),
    (b, day) => endFor(b.proposal.dates?.length ? 'no_new_date' : 'no_day_offered', (q) => q.eq('proposal->>id', b.proposal.id).eq('status', 'new_dates'))(b, day));
  // A higher total that had no room (money.newTotal): asked again once an hour, quietly.
  await step('totals_without_room', await read(homes().in('status', rules.ON_ROUTE).eq('hold_state', 'failed').eq('hold_failure', require('./again').ROOM).is('started_at', null).is('hold_claimed_at', null).gt('hold_fix_by', at)
    .lte('line_items->0->again->>room_at', new Date(now.getTime() - HOUR).toISOString()), 'without_room'), (b, day) => money.roomAgain(b, day));
  await step('cards_not_fixed', (await read(homes().in('status', rules.ON_ROUTE).eq('hold_state', 'failed').is('started_at', null).lte('hold_fix_by', at), 'unfixed_cards')).filter((b) => !rules.asking(b) && !rules.waitsForBank(b)),
    async (b, day) => {
      if (require('./days').waitsForDecision(b, day)) return false;
      // The bank may have said yes with nobody told.
      const after = await money.checkCard(b.id);
      if (!after || !rules.cardRefused(after) || rules.waitsForBank(after)) return false;
      // Not where another card is asked at this moment, or its time was set anew.
      const noRoom = require('./taxAdded').hasNoTotal(after);
      await endFor(noRoom ? 'no_room' : 'card_not_fixed', (q) => q.eq('hold_state', 'failed').is('started_at', null).is('hold_claimed_at', null).lte('hold_fix_by', at), require('./taxAdded').newTotalText(after) ? 'Your total had changed, and you didn\'t agree to the new one in time. Nothing was charged.' : null)(after, day);
      await notices.homeReleasedForCard(day, after).catch(() => {});
      if (noRoom) await notices.endedWithoutRoom(day, after).catch(() => {});
      return true;
    });
  // Its bank says nothing about a change of cards: it is asked at every run (money.runHolds, askDate.finishMoves), and the place waits until the crew's route is made.
  const silent = (await read(homes().eq('status', 'booked').is('started_at', null).or('and(hold_state.is.null,hold_fix_by.not.is.null),proposal->letting_go.not.is.null')
    .lte('service_date', DateTime.fromJSDate(now).plus({ days: 3 }).toISODate()), 'banks_silent')).filter((b) => !rules.asking(b) && rules.waitsForBank(b) && !money.claimLive(b.hold_claimed_at));
  await step('banks_silent', silent, async (b, day) => {
    // Its new card can't be held yet after all, for one that there are fewer homes again. Once nothing of it stands it waits for its own time like any other.
    if (rules.betweenCards(b) && !await money.holdsNow(b, day)) {
      if (await money.allKnown(b)) await money.patch(b.id, { hold_fix_by: null }, money.asRead(b));
      return false;
    }
    if (Date.parse(rules.bankUntil(b, day)) > now.getTime()) return false;
    // Asked a last time before its place goes.
    if (!rules.betweenCards(b) || b.proposal?.letting_go) await money.letGoForSure(b).catch(() => null);
    if (rules.betweenCards(b)) await money.readBooking(b.id).then((now) => (rules.betweenCards(now) ? money.placeHold(now, day) : null)).catch(() => null);
    const after = await money.readBooking(b.id);
    // One whose bank has taken the money isn't silent: its visit waits for somebody at Pantopus.
    if (!after || !rules.waitsForBank(after) || require('./again').bankTook(after) || money.claimLive(after.hold_claimed_at)) return false;
    await endFor('card_not_fixed', (q) => money.asRead(after)(q.is('started_at', null)), 'Your bank hadn\'t answered by then. If it still allows a hold, we let that go and never charge it.')(after, day);
    await notices.homeReleasedForCard(day, after).catch(() => {});
    // What the bank has by now goes at once, and what it allows later within about half an hour (money.releaseStrays).
    await money.allKnown(await money.readBooking(b.id)).catch(() => false);
    return true;
  });

  // An open case whose hold ends within a day, weekends too: support hears once, while there is time to answer.
  const cases = await read(homes().eq('problem_status', 'open').eq('hold_state', 'placed').gt('hold_expires_at', at).lte('hold_expires_at', new Date(now.getTime() + 24 * HOUR).toISOString()), 'cases_holds');
  await step('holds_ending', cases.filter((b) => b.proposal?.case?.hold_told !== b.hold_expires_at), async (b, day) => {
    const told = await money.patch(b.id, { proposal: { ...(b.proposal || {}), case: { ...(b.proposal?.case || {}), hold_told: b.hold_expires_at } } }, (q) => q.eq('updated_at', b.updated_at));
    if (!told) return false;
    await notices.holdEnding(day, told, b.hold_expires_at).catch(() => {});
    return true;
  });
  // A payment that waits: its household is reminded once, the morning after it was asked. Support hears after a day, and every day.
  const unpaid = (await read(homes().eq('status', 'payment_failed').in('charge_failure', Object.values(again.WHY)), 'payments_waiting')).filter((b) => b.problem_status !== 'open' && again.payOf(b)?.asked_at && again.dueNow(b).state === 'amount');
  const marked = async (b, fields) => money.patch(b.id, { proposal: again.withPay(b, fields) }, (q) => q.eq('updated_at', b.updated_at).eq('status', 'payment_failed'));
  const since = (iso) => now.getTime() - Date.parse(iso);
  await step('payments_reminded', unpaid.filter((b) => !again.payOf(b).reminded_at), async (b, day) => {
    const [here, asked] = [DateTime.fromJSDate(now), DateTime.fromISO(again.payOf(b).asked_at)].map((one) => one.setZone(day.timezone));
    if (here.hour < 9 || here.toISODate() <= asked.toISODate() || since(again.payOf(b).asked_at) < 12 * HOUR) return false;
    const mine = await marked(b, { reminded_at: at });
    if (!mine) return false;
    await notices.paymentStillWaits(day, mine).catch(() => {});
    return true;
  });
  await step('payments_unanswered', unpaid.filter((b) => since(again.payOf(b).asked_at) >= 24 * HOUR && !(since(again.payOf(b).support_at) < 24 * HOUR)), async (b, day) => {
    const mine = await marked(await money.readBooking(b.id), { support_at: at });
    if (!mine || !again.waits(mine)) return false;
    await notices.paymentUnanswered(day, mine).catch(() => {});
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
    const dead = !day || day.status === 'cancelled' || (rules.NOT_OPENED.includes(day.status) && day.service_date < rules.todayIn(day.timezone, now));
    if (!dead) return false;
    const { error } = await supabaseAdmin.from('CrewDay').update({ status: 'requested', fulfilled_by: null, reviewed_at: null, updated_at: at }).eq('id', request.id).eq('fulfilled_by', request.fulfilled_by);
    if (error) throw store.unavailable('request_freed', error);
    return true;
  });
  // The ones nobody answered in time end; and once a day (10 in the morning in the west) the ones still open are shown to crews that are new here.
  const requests = require('./requests');
  const waited = await requests.runWaiting({ now });
  result.requests_ended = waited.ended;
  result.crews_reminded = waited.reminded;
  result.households_asked = waited.asked_household;
  Object.assign(result, await require('./offers').run());
  Object.assign(result, await require('./matching').keepWord(now).catch((err) => { logger.warn('crewDay.words_later', { error: err.message }); return { homes_told: 0 }; }));
  Object.assign(result, await require('./pool').run(now.getTime()));
  Object.assign(result, await require('./reservations').run(now.getTime()).catch((err) => { logger.warn('crewDay.reservations_later', { error: err.message }); return { reservations_ended: 0 }; }));
  // First: a yes that is over opens nothing any more.
  Object.assign(result, await require('./yesAhead').run().catch((err) => { logger.warn('crewDay.yes_ahead_later', { error: err.message }); return { yes_ahead_ended: 0 }; }));
  Object.assign(result, await require('./tripGroups').run(now).catch((err) => { logger.warn('crewDay.groups_later', { error: err.message }); return { groups_sent: 0 }; }));
  if (now.getUTCHours() === 18 && now.getUTCMinutes() < 15) await require('./links').forgetUnproven();
  if (now.getUTCHours() === 18 && now.getUTCMinutes() < 15) result.people_forgotten = await require('./people').forget(now.getTime()).catch((err) => { logger.warn('crewDay.people_not_forgotten', { error: err.message }); return 0; });
  if (now.getUTCHours() === 18 && now.getUTCMinutes() < 15) result.crews_told = (await requests.keepLooking()).told;

  // Another job on the crew's calendar takes places away, and gives them back when it goes.
  const counted = await read(supabaseAdmin.from('CrewDay').select('*').eq('kind', 'offer').in('status', ['open', 'in_progress']).not('minutes_per_home', 'is', null).gte('service_date', at.slice(0, 10)).order('service_date').order('id').limit(200), 'counted_days');
  await step('places_kept', counted, async (day) => (await require('./places').keep(day)).capacity !== day.capacity);

  // A spot that opened, or that the last home asked let go: the next in line hears.
  const lines = [...new Set((await read(supabaseAdmin.from('CrewDayBooking').select('crew_day_id').eq('status', 'waitlisted'), 'waitlists')).map((b) => String(b.crew_day_id)))];
  await step('spots_offered', lines.map((id) => ({ id })), async ({ id }) => (await bookings.offerSpots(id)) > 0);

  // Homes still asking when booking closes.
  const asking = await read(homes().in('status', ['waitlisted', 'price_pending']), 'still_asking');
  await step('asks_closed', asking, async (b, day) => (!bookings.isTaking(day, now) ? endFor(b.status === 'waitlisted' ? 'no_spot' : require('./taxAdded').waits(b) ? 'total_not_known' : 'price_not_ready')(b, day) : false));

  // Visits the crew never made: the household hears once the day is over, and the visit ends free if nobody moves it.
  const past = await read(homes().in('status', ['booked', 'on_the_way']).lte('service_date', DateTime.fromJSDate(now).toISODate()), 'missed');
  await step('missed', past, async (b, day) => {
    const end = rules.localInstant(b.service_date, b.window_end, day.timezone);
    // Nobody tapped Start: the crew is asked once, an hour after. Only a day that is over makes it a missed visit.
    if (day.confirmed_at && !b.started_at && !b.missed_at && !b.cant_get_in_at && !rules.skipped(b) && !rules.stopped(b) && b.hold_state !== 'failed' && DateTime.fromJSDate(now) >= end.plus({ hours: 1 })) await notices.reportDue(day, b).catch(() => {});
    const over = b.cant_get_in_at ? end.plus({ hours: 4 }) : DateTime.max(end.plus({ hours: 4 }), DateTime.fromISO(b.service_date, { zone: day.timezone }).plus({ days: 1 }));
    if (DateTime.fromJSDate(now) < over || !day.confirmed_at) return false;
    if (b.started_at) {
      if (!rules.stopped(b) && now - Date.parse(b.started_at) > 12 * HOUR) await notices.reportWork(day, b).catch(() => {});
      return false;
    }
    if (!b.missed_at) {
      // As it is by now, and its hold goes with the same write: the crew may still report the work, or offer another date.
      const last = await money.readBooking(b.id);
      if (last?.service_date !== b.service_date || last.window_end !== b.window_end) return false;
      const missed = await money.patch(b.id, money.withoutHold(last, { missed_at: at, status: 'booked', eta_start: null, eta_end: null }), (q) => money.asRead(last)(q.in('status', rules.ON_ROUTE).is('missed_at', null).is('started_at', null)));
      if (!missed) return false;
      await money.finishRelease(last, missed);
      await store.addEvent({ day, booking: missed, actorRole: 'system', kind: 'visit_missed', data: { blocked: Boolean(b.cant_get_in_at) }, visibleTo: 'both' });
      // As it is after its hold was let go: whether the bank has answered.
      await notices.missed(day, await money.readBooking(missed.id).catch(() => null) || missed).catch(() => {});
      return true;
    }
    if (now - Date.parse(b.missed_at) < MISSED_KEPT_DAYS * 24 * HOUR) return false;
    // Its bank took the money of its hold: nobody tells it "You owe nothing" before somebody at Pantopus has settled that.
    if (require('./again').bankTook(b)) return false;
    return endFor('missed')(b, day);
  });

  // Days of the pilot nobody was on duty for by noon the day before.
  result.saturdays_off = await require('./duty').run(now).catch((err) => { logger.warn('crewDay.saturdays_later', { error: err.message }); return 0; });

  // Finished work whose household wasn't told: tried again. Its 24 hours haven't started.
  result.reviews_told = await require('./review').run(now).catch((err) => { logger.warn('crewDay.reviews_later', { error: err.message }); return 0; });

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
  result.notes_cleared = (await read(supabaseAdmin.from('CrewDayBooking').update({ access_note: null }).lt('service_date', yesterday).neq('status', 'new_dates').not('access_note', 'is', null)
    .or('problem_status.is.null,problem_status.neq.open,proposal->case->return->>status.is.null,proposal->case->return->>status.neq.booked').select('id'), 'old_notes')).length;
  result.unproven_removed = (await read(supabaseAdmin.from('CrewDayBooking').delete().eq('status', 'unverified').lt('created_at', new Date(now.getTime() - 24 * HOUR).toISOString()).select('id'), 'unproven')).length;
  return result;
}

module.exports = { runReminders, runDeadlines };
