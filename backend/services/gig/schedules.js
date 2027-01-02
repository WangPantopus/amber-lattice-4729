'use strict';

/**
 * A standing schedule: the same helper comes again on agreed dates, at one price, on one card. Both said yes once to all of it, and it never renews by itself.
 * It is a "GigSeries" (20261231130750_task_schedules.sql). Each visit becomes an ordinary task of the two five days before it, with its own payment; whatever
 * happens to that task (its hold, a new time, a stop, a refund) is the task's own.
 *
 * Here: what the two read of it, another card, and its end. What has begun can be read, mended and ended also while `task_schedules` is off.
 *
 * Nothing here has a street or how to get in. What only one of them may know stays with them: the card and what is wrong with it are the poster's, what the
 * helper's calendar has is the helper's, and each reads of the other's only that a visit can't be booked.
 *
 * Once one of the two has blocked the other, both still hear what ends or pauses it for good, so that nobody counts on visits that never come. They read no name, no reason
 * and not who did it (`apart` below), on the page neither.
 */

const { isDeepStrictEqual } = require('node:util');
const db = require('../../config/supabaseAdmin');
const logger = require('../../utils/logger');
const { isUuid } = require('../../utils/pagingValues');
const { DealError } = require('../deals/switches');
const gigPriceRules = require('../gigPriceRules');
const gigStop = require('../gigStopService');
const holds = require('../gigHold');
const { isBlocked } = require('../blockService');
const { loadTaskPersonName } = require('../../utils/listingCreatorIdentity');
const { rpc, unread, same, personOf, cardsOf, cardView, notHeld } = require('./bookAgain').shared;

const DAY_MS = 24 * 60 * 60 * 1000;
const LISTED_MS = 30 * DAY_MS;
// What jobs/authorizeUpcomingGigs.js writes on a task that it calls off. (It tells both, so nothing here does.)
const NOT_HELD = 'payment_authorization_failed';
const NEXT_ENDS = 'If the money for the next visit can’t be held either, the schedule ends.';
// An end is told once the visits that go with it are called off. If the server stopped in between, the round tells it after this long, as things stand by then.
const ENDING_MS = 10 * 60 * 1000;
// What both hear also across a block.
const FOR_GOOD = ['paused', 'ended', 'ended_unheld', 'finished'];
const NO_MORE = 'No more visits are booked from it.';
const CARD = ['CARD_REQUIRED', 'CARD_EXPIRED', 'CARD_ENDS_FIRST', 'CARD_CHANGED', 'CARD_REFUSED'];

const SAID = {
  NOT_FOUND: [404, 'This schedule could not be found.'],
  CHANGED: [409, 'This schedule changed meanwhile. Look at it again.'],
  OVER: [409, 'No visit is left to book.'],
  FREE: [409, 'These visits cost nothing, so no card is needed.'],
  CARD_REQUIRED: [400, 'Choose the card to hold the money on.'],
  CARD_EXPIRED: [400, 'That card has expired. Choose another one.'],
  CARD_ENDS_FIRST: [400, 'That card expires before the next visit is over and paid. Choose another card.'],
  CARD_REFUSED: [400, 'The bank doesn’t take that card any more. Choose another card.'],
  NEXT_NEEDED: [409, 'Say of each visit that is booked already whether it stays or is called off.'],
  TERMS_CHANGED: [409, 'What calling off the next visit costs has changed. Look at it again. Nothing has ended.'],
};
const fail = (code, more) => new DealError(SAID[code][0], code, SAID[code][1], more);

// ─── Words ─────────────────────────────────────────────────────────────────

const inZone = (value, timeZone, how) => new Date(value).toLocaleString('en-US', { timeZone, ...how }).replace(/\u202f/g, ' ');
/** "Sat, Jan 30", by the clock where the visit is. */
const dayOf = (value, zone) => inZone(value, zone, { weekday: 'short', month: 'short', day: 'numeric' });
const atOf = (value, zone) => inZone(value, zone, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(':00', '');
const shortDay = (value, zone) => inZone(value, zone, { month: 'short', day: 'numeric' });
const listed = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
const visits = (count) => `${count} ${count === 1 ? 'visit' : 'visits'}`;
const priceOf = (series) => gigPriceRules.money(Number(series.price));

/** Why a visit isn't booked (yet), as one of the two may know it. */
function whyNot(why, helper) {
  if (why === 'passed') return 'It wasn’t booked in time.';
  if (why === 'unsettled' && !helper) return 'The payment of the finished visit it started from has an open refund, dispute or problem.';
  if (why === 'busy') return helper ? 'Your calendar had something then.' : 'It couldn’t be booked at that time.';
  if (CARD.includes(why) && !helper) return 'The money couldn’t be held on your card.';
  return 'It couldn’t be booked.';
}
/** Why Pantopus paused it, or null for what nobody explains: a block, an account, or what is only the other one's. Those all read the same. */
function whyPaused(why, helper, apart) {
  if (apart) return null;
  if (why === 'clock') return 'A clock change makes the agreed hour unclear. Choose another time in a new schedule.';
  if (why === 'scope') return 'This work asks for a license or insurance now, so it can’t repeat by itself. Each visit can be asked for by itself.';
  if (!helper && why === 'home') return 'This home isn’t yours to book for any more. Start a new schedule from another finished visit.';
  if (!helper && why === 'source') return 'The finished visit it started from was refunded or is gone. Start a new schedule from another one.';
  return null;
}

// ─── What the two read ─────────────────────────────────────────────────────

async function load(id, userId) {
  if (!isUuid(id)) throw fail('NOT_FOUND');
  const { data, error } = await db.from('GigSeries').select('*').eq('id', id).neq('state', 'proposed').maybeSingle();
  if (error) throw unread('schedule', error);
  if (!data || (!same(data.poster_id, userId) && !same(data.helper_id, userId))) throw fail('NOT_FOUND');
  return data;
}
async function tasksOf(series) {
  const { data, error } = await db.from('Gig').select('*').eq('series_id', series.id).order('series_occurrence_index');
  if (error) throw unread('visits', error);
  return data || [];
}
/** What the payments of these visits say now. A hold that ran out is still `authorized` there, so the day it ends counts too (services/gigHold.js). */
async function paymentsOf(tasks) {
  const ids = tasks.map((task) => task.payment_id).filter(Boolean);
  if (!ids.length) return new Map();
  const { data, error } = await db.from('Payment').select('id, payment_status, authorization_expires_at, amount_total').in('id', ids);
  if (error) throw unread('payments', error);
  return new Map(data.map((payment) => [payment.id, payment]));
}
/** The visits that are tasks and haven't begun: what an end has to say something about. More than one when a visit was moved near the next, or nobody began it. */
const waiting = (tasks) => tasks.filter((task) => task.status === 'assigned' && !task.started_at);

/** One date as one of the two reads it. Its task, once there is one, says when it really is: it may have been moved. */
async function visitOf(series, date, task, { helper, otherName, now, unsure, payment = null }) {
  const start = task?.scheduled_start || date.starts_at;
  const shown = { n: date.n, start, end: task ? new Date(Date.parse(start) + Number(task.estimated_duration) * 60 * 60 * 1000).toISOString() : date.ends_at, task_id: task?.id || null };
  if (task) {
    if (task.status === 'cancelled') return { ...shown, state: 'canceled', line: task.cancellation_reason === NOT_HELD ? 'Called off: the money for it couldn’t be held.' : 'Called off.' };
    // Begun or done, and its hold has run out: the words of the task's own page.
    const gone = task.status !== 'assigned' && holds.holdGone(task, payment) ? holds.holdNote(task, payment, { worker: helper, other: otherName || 'the other person' }) : null;
    if (task.status === 'completed') return { ...shown, state: 'done', line: gone };
    if (task.status !== 'assigned' && (gone || payment?.payment_status !== 'authorized')) return { ...shown, state: 'booked', line: gone };
    const open = await notHeld(task, helper, otherName);
    if (!open && payment?.payment_status === 'authorized') return { ...shown, state: 'held', line: `${gigPriceRules.money(Number(task.price))} is held.` };
    return { ...shown, state: 'booked', line: unsure && helper ? 'Not certain until its money is held, the day before.' : open?.line || null };
  }
  const why = series.not_made?.[date.n];
  if (why) return { ...shown, state: 'not_made', line: whyNot(why, helper) };
  if ((series.skipped_dates || []).includes(date.day)) return { ...shown, state: 'skipped', line: 'Skipped. It isn’t added at the end.' };
  if (series.state === 'paused' && Date.parse(start) <= now) return { ...shown, state: 'not_made', line: 'It passed while the schedule was paused.' };
  if (series.state === 'paused') return { ...shown, state: 'planned', line: 'It isn’t booked while the schedule is paused.' };
  if (unsure && helper) return { ...shown, state: 'planned', line: 'Not certain until its money is held, the day before.' };
  return { ...shown, state: 'planned', line: Number(series.price) > 0 ? 'Booked five days before. Nothing is held yet.' : 'Booked five days before.' };
}
/** What is wrong with the card for the next visit that isn't made yet, and until when it can be mended. The poster's alone. */
async function cardNeeded(series, next, tasks, missed) {
  if (series.state !== 'active' || !(Number(series.price) > 0) || !next) return null;
  const why = (series.cards?.refused || []).includes(series.hold_payment_method_id) ? 'CARD_REFUSED' : await rpc('gig_request_card_error', { p_poster_id: series.poster_id, p_card_id: series.hold_payment_method_id, p_ends: next.end })
    || (await rpc('gig_request_permitted', { p_permission: series.permission, p_poster_id: series.poster_id, p_card_id: series.hold_payment_method_id,
      p_price: series.price, p_version: series.terms_version }) === true ? null : 'CARD_CHANGED');
  const by = new Date(Date.parse(next.start) - DAY_MS).toISOString();
  const choose = (mend) => `${missed.length === 1 ? `${NEXT_ENDS} ` : ''}Choose another card by ${atOf(by, series.timezone)}${mend}`;
  if (!why) {
    // Called off because it couldn't be held on this very card, which still looks good.
    const asked = tasks.find((task) => task.series_occurrence_index === missed[missed.length - 1]);
    if (!asked) return null;
    return { why: 'NOT_HELD', by, n: next.n, line: `The money for ${dayOf(asked.scheduled_start, series.timezone)} couldn’t be held on this card. ${choose(', or make sure this one works by then.')}` };
  }
  const wrong = { CARD_REQUIRED: 'The card for these visits is gone.', CARD_EXPIRED: 'The card for these visits has expired.',
    CARD_ENDS_FIRST: 'The card for these visits expires before the next one is paid.', CARD_CHANGED: 'The card for these visits has changed.',
    CARD_REFUSED: 'The bank doesn’t take the card for these visits any more.' }[why];
  return { why, by, n: next.n, line: `${wrong} ${choose(`, or ${dayOf(next.start, series.timezone)} can’t be booked.`)}` };
}

/** What is left of a schedule that has ended: ordinary tasks. With its money held it is booked; while the bank is asked it will be, or the task itself says that it isn't. */
function stays(tasks, zone) {
  const [held, asked] = [true, false].map((yes) => tasks.filter((task) => (!task.payment_id || task.payment_status === 'authorized') === yes).map((task) => atOf(task.scheduled_start, zone)));
  return `${held.length ? ` ${listed(held)} ${held.length === 1 ? 'is' : 'are'} still booked.` : ''}${asked.length ? ` ${listed(asked)} ${asked.length === 1 ? 'stays' : 'stay'} booked if the money for it can be held.` : ''}`;
}
async function view(series, readerId) {
  const helper = same(series.helper_id, readerId);
  const now = Date.now();
  const [apart, other, tasks, dates, cards] = await Promise.all([isBlocked(series.poster_id, series.helper_id), personOf(helper ? series.poster_id : series.helper_id, readerId), tasksOf(series),
    rpc('gig_series_dates', { p_series: series }), helper || !(Number(series.price) > 0) ? [] : cardsOf(readerId)]);
  // The last visit's money couldn't be held: the helper reads that the next one isn't certain either.
  const missed = series.state !== 'ended' && Number(series.price) > 0 ? await rpc('gig_series_unheld', { p_series_id: series.id }) : [];
  const taskOf = new Map(tasks.map((task) => [task.series_occurrence_index, task]));
  const payments = await paymentsOf(tasks);
  // After its end the dates that never became a task are gone.
  const standing = dates.filter((date) => series.state !== 'ended' || taskOf.has(date.n) || series.not_made?.[date.n] || (series.skipped_dates || []).includes(date.day));
  const list = await Promise.all(standing.map((date) => visitOf(series, date, taskOf.get(date.n), { helper, otherName: other?.name, now, unsure: missed.length > 0,
    payment: payments.get(taskOf.get(date.n)?.payment_id) })));
  const ahead = list.filter((visit) => visit.state === 'planned' || (['booked', 'held'].includes(visit.state) && !taskOf.get(visit.n).started_at));
  const unmade = list.find((visit) => visit.state === 'planned') || null;
  const last = dates[dates.length - 1]?.starts_at || null;
  const ended = series.state === 'ended';
  const left = ahead.length;
  const needed = helper ? null : await cardNeeded(series, unmade, tasks, missed);
  const card = cards.find((one) => one.id === series.hold_payment_method_id);
  const fee = series.fee;
  const endedOn = `ended on ${shortDay(series.updated_at, series.timezone)}`;
  const why = series.state === 'paused' && !series.paused_by ? whyPaused(series.pause_reason, helper, apart) : null;
  // Whether the page leads to the other one, by a message or by their name: always while it goes on, so that a block doesn't show here before the chat itself says no. Not in a
  // pause that nobody explains.
  const reachable = series.state === 'active' || Boolean(series.paused_by || why);
  return {
    id: series.id, version: series.terms_version, role: helper ? 'helper' : 'poster', state: series.state, title: series.service_title,
    every: series.cadence, minutes: series.duration_minutes, time_zone: series.timezone, each: Number(series.price),
    sums: fee ? { total: fee.amount / 100, fee: fee.platform / 100, helper_gets: (fee.amount - fee.platform) / 100, repeat: fee.basis === 'own' } : null,
    visits: dates.length, last,
    ends_line: !ended ? `The last visit is on ${shortDay(last, series.timezone)}. It doesn’t renew by itself.`
      : `${same(series.ended_by, readerId) ? `You ended it on ${shortDay(series.updated_at, series.timezone)}.` : !apart && series.notices?.['ended_unheld:0'] ? `It ${endedOn}: the money for two visits in a row couldn’t be held.`
        : `It ${endedOn}.`}${stays(waiting(tasks), series.timezone)}`,
    other, card: card ? cardView(card) : null, card_needed: needed,
    next: ended ? null : ahead.find((visit) => series.state === 'active' || visit.state !== 'planned') || null, list, left,
    can: ended ? [] : ['end', ...(!helper && Number(series.price) > 0 && unmade ? ['card'] : []), ...(reachable ? ['message'] : [])],
    paused: series.state !== 'paused' ? null : { by: !series.paused_by ? 'pantopus' : same(series.paused_by, readerId) ? 'you' : 'other',
      line: !series.paused_by && !why ? `It can’t go on, and no more visits are booked from it. You can end it.${stays(waiting(tasks), series.timezone)}`
        : `${why || (same(series.paused_by, readerId) ? 'You paused it.' : `${other?.name || 'The other person'} paused it.`)} `
          + `${visits(left)} ${left === 1 ? 'is' : 'are'} left, the last on ${shortDay(last, series.timezone)}. That date doesn’t move.` },
    change: null,
  };
}
const read = async (user, id) => view(await load(id, user.id), user.id);
/** What goes on, on both sides, and what ended in the last 30 days. */
async function list(user) {
  const { data, error } = await db.from('GigSeries').select('*').or(`poster_id.eq.${user.id},helper_id.eq.${user.id}`)
    .or(`state.in.(active,paused),and(state.eq.ended,updated_at.gt.${new Date(Date.now() - LISTED_MS).toISOString()})`).order('updated_at', { ascending: false }).limit(50);
  if (error) throw unread('schedules', error);
  return { schedules: await Promise.all((data || []).map((series) => view(series, user.id))) };
}

/**
 * For one visit's own page and the sheet that calls it off: that the others stay, and where all of it ends. { id, line, button }, or null for anybody but the two, for the
 * last visit, and where no more come anyway. `gig`: with its id.
 */
async function besideVisit(gig, readerId) {
  const { data: task, error } = await db.from('Gig').select('id, status, series_id').eq('id', gig.id).maybeSingle();
  if (error) throw unread('visit', error);
  if (!task?.series_id || !['assigned', 'cancelled'].includes(task.status)) return null;
  const { data: series, error: seriesError } = await db.from('GigSeries').select('*').eq('id', task.series_id).eq('state', 'active').maybeSingle();
  if (seriesError) throw unread('schedule', seriesError);
  if (!series || (!same(series.poster_id, readerId) && !same(series.helper_id, readerId))) return null;
  const now = Date.now();
  const [tasks, dates] = await Promise.all([tasksOf(series), rpc('gig_series_dates', { p_series: series })]);
  const booked = waiting(tasks).filter((one) => !same(one.id, task.id) && Date.parse(one.scheduled_start) > now).map((one) => ({ start: one.scheduled_start, booked: true }));
  const made = new Set(tasks.map((one) => one.series_occurrence_index));
  const planned = dates.filter((date) => !made.has(date.n) && !series.not_made?.[date.n] && !(series.skipped_dates || []).includes(date.day) && Date.parse(date.starts_at) > now).map((date) => ({ start: date.starts_at }));
  const [next] = [...booked, ...planned].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  if (!next) return null;
  const day = dayOf(next.start, series.timezone);
  return { id: series.id, button: 'See the schedule', line: `${task.status === 'cancelled' ? 'Only this visit was called off. The schedule goes on' : 'If you call this visit off, the schedule goes on'}: ${
    next.booked ? `${day} is booked already` : `the next visit is ${day}, booked five days before`}. If you want none of them, end the schedule.` };
}

// ─── Another card ──────────────────────────────────────────────────────────

/** The poster's own new yes: this card, the same sum for each visit that isn't made yet. Nothing is held or charged by it. */
async function allowCard(user, id, { card_id: cardId, version }) {
  const series = await load(id, user.id);
  if (!same(series.poster_id, user.id)) throw fail('NOT_FOUND');
  const done = await rpc('allow_gig_series_card', { p_series_id: id, p_poster_id: user.id, p_card_id: cardId, p_terms_version: version });
  if (done.error) throw fail(SAID[done.error] ? done.error : 'CHANGED', done.error === 'CHANGED' ? { schedule: await read(user, id) } : undefined);
  return { first: done.first, schedule: await read(user, id) };
}

// ─── The end ───────────────────────────────────────────────────────────────

/** What calling off the visit that is booked would be: the ordinary stop of that task, with its own rules and fee. */
async function stopOf(series, task, user) {
  const action = same(series.helper_id, user.id) ? 'worker_release' : 'cancel';
  const reason = action === 'cancel' ? 'changed_plans' : 'schedule_conflict';
  const seen = await gigStop.preview({ gigId: task.id, actorId: user.id, action, reason, user });
  const cents = seen.feeStatus === 'not_charged' ? 0 : seen.terms?.policyFeeCents || 0;
  const line = !seen.eligible ? 'It can’t be called off from here right now. Open the task to see why.'
    : cents > 0 ? `Calling it off costs ${gigPriceRules.money(cents / 100)}.` : 'Calling it off costs nothing.';
  return { action, reason, terms: seen.terms, view: { allowed: seen.eligible, fee: cents / 100, line, terms: seen.terms } };
}
/** What ending it does and costs, read before the yes. */
async function endPage(user, id) {
  const series = await load(id, user.id);
  const tasks = series.state === 'ended' ? [] : waiting(await tasksOf(series));
  const booked = [];
  for (const task of tasks) booked.push({ n: task.series_occurrence_index, start: task.scheduled_start, task_id: task.id, cancel: (await stopOf(series, task, user)).view });
  const which = booked.length ? ` ${listed(booked.map((one) => atOf(one.start, series.timezone)))} ${booked.length === 1 ? 'is booked already: it' : 'are booked already: each'} can stay, or be called off.` : '';
  return { version: series.terms_version, line: `Dates that aren’t booked yet are gone, and cost nothing. This can’t be undone.${which}`, booked };
}
// Android writes a time's +00:00 as Z; it is the same time.
const plain = (terms) => terms && { ...terms, acceptedAt: terms.acceptedAt ? Date.parse(terms.acceptedAt) : null };

/**
 * The schedule ends first, so that no round makes another visit; then each booked one is called off, if they said so, for exactly the terms they were shown.
 * While the bank hasn't answered, the schedule has ended all the same, and the task's own page (and gigStopService's round) goes on with the stop.
 */
async function end(user, id, { version, booked: said = [] }, sessionScope) {
  const series = await load(id, user.id);
  const over = series.state === 'ended';
  const tasks = waiting(await tasksOf(series));
  const saidOf = new Map(said.map((one) => [String(one.task_id), one]));
  if (!over && (tasks.length !== saidOf.size || tasks.some((task) => !saidOf.has(String(task.id))))) throw fail('NEXT_NEEDED', { end: await endPage(user, id) });
  const stops = [];
  for (const task of tasks) {
    const one = saidOf.get(String(task.id));
    if (one?.next !== 'cancel') continue;
    const stop = await stopOf(series, task, user);
    if (!over && (!stop.view.allowed || !isDeepStrictEqual(plain(stop.terms), plain(one.terms)))) throw fail('TERMS_CHANGED', { end: await endPage(user, id) });
    stops.push({ task, stop, one });
  }
  const done = await rpc('end_gig_series', { p_series_id: id, p_actor_id: user.id, p_terms_version: version, p_visit_ids: tasks.map((task) => task.id),
    p_kept: tasks.filter((task) => saidOf.get(String(task.id))?.next === 'keep').map((task) => task.id) });
  if (done.error === 'NEXT_CHANGED') throw fail('NEXT_NEEDED', { end: await endPage(user, id) });
  if (done.error) throw fail(SAID[done.error] ? done.error : 'CHANGED');
  // One after the other: each has its own hold, and its own answer from the bank.
  for (const { task, stop, one } of stops) {
    try {
      // The terms they agreed to, also when this is the same press once more: other terms now are refused there.
      const stopped = await gigStop.execute({ gigId: task.id, actorId: user.id, sessionScope, requestId: one.request_id, action: stop.action, expectedTerms: over ? one.terms : stop.terms, reason: stop.reason, user });
      if (stopped.status === 'completed') require('../liveCards').followTask(task.id, 'status-change');
    } catch (err) {
      logger.warn('schedules.visit_not_canceled', { scheduleId: id, gigId: task.id, code: err.code, error: err.message });
    }
  }
  await sayUntold(id, { settledBy: user.id });
  // What became of each visit they said something about, as it stands now: also for the same press once more.
  const now = new Map((await tasksOf(series)).map((task) => [String(task.id), task.status]));
  const became = said.filter((one) => now.has(String(one.task_id))).map((one) => ({ task_id: one.task_id,
    became: one.next === 'keep' ? 'kept' : now.get(String(one.task_id)) === 'cancelled' ? 'canceled' : 'not_canceled' }));
  return { first: done.first, schedule: await read(user, id), booked: became };
}

// ─── One notice for each thing that happens ────────────────────────────────

/** What is left once no more visits are made: called off with it, still being called off, and what stands. */
function standing(kept, off, ending, zone) {
  const say = (tasks, word) => (tasks.length ? `${listed(tasks.map((task) => atOf(task.scheduled_start, zone)))} ${tasks.length === 1 ? 'is' : 'are'} ${word} ` : '');
  return `${say(off, 'called off.')}${say(ending, 'being called off.')}${say(kept, 'still booked. Nothing else is.') || NO_MORE}`.trim();
}
/** What one of the two reads. `apart`: one has blocked the other. `date`: the visit it is about; `after`: the next one; `card`: until when a card can be mended. */
function noticeFor(series, side, event, name, { kept = [], date = null, after = null, why = null, left = 0, last = null, card = null, money = '', missed = [], off = [], ending = [], apart = false, lastDone = false } = {}) {
  const helper = side === 'helper';
  const zone = series.timezone;
  const title = `“${series.service_title}”`;
  const day = date && dayOf(date, zone);
  const then = after ? ` The next visit is ${dayOf(after, zone)}.` : '';
  const free = helper && why === 'busy' ? `Your calendar has something on ${date && atOf(date, zone)}. Free that time, and the visit is booked.`
    : !helper && why === 'unsettled' ? `${whyNot(why, false)} That has to be settled first. We keep trying until the day before.`
    : !helper && CARD.includes(why) ? `The card for it can’t be used. Choose another one by ${card && atOf(card, zone)}.` : 'We keep trying until the day before. You don’t have to do anything.';
  const end = last && shortDay(last, zone);
  const stands = standing(kept, off, ending, zone);
  const reason = event === 'paused' ? whyPaused(why, helper, apart) : null;
  const wasPaused = Boolean(series.pause_reason || series.paused_by);
  // Nobody reads that the other one ended it, here or on the page: then an end without a reason is an ordinary one, and says nothing of a block.
  const over = [`Your schedule has ended: ${title}`, stands];
  return {
    started: [`Your schedule with ${name} has started: ${title}`, `${visits(left)}, the first on ${date && atOf(date, zone)}, the last on ${end}. It doesn’t renew by itself.${money}`],
    not_booked: [`${day} can’t be booked yet: ${title}`, free],
    used_up: [`${day} wasn’t booked: ${title}`, `${whyNot(why, helper)}${then} Nothing is added at the end.${!helper && missed.length === 1 && CARD.includes(why) ? ` ${NEXT_ENDS} You can change the card in the schedule.` : ''}`],
    old_price: [`The price stays the same: ${title}`, `Nobody answered the new price in time, so ${day} is booked for ${priceOf(series)}.`],
    paused: reason ? [`Your schedule is paused: ${title}`, `${reason}${stays(kept, zone)}`] : [`Your schedule can’t go on: ${title}`, stands],
    two_left: [`Two visits left: ${title}`, `The last is on ${end}. It doesn’t renew by itself.`],
    ended: over,
    ended_unheld: apart ? over : [`Your schedule has ended: ${title}`, `${helper ? `Its money couldn’t be held for two visits in a row, ${listed(missed.map((one) => shortDay(one, zone)))}. Your days are free again.`
      : `The money for two visits in a row, ${listed(missed.map((one) => shortDay(one, zone)))}, couldn’t be held on your card. Nothing was charged for them.`}${
      off.length ? ` ${listed(off.map((task) => dayOf(task.scheduled_start, zone)))} ${off.length === 1 ? 'is' : 'are'} called off too, and ${off.length === 1 ? 'costs' : 'cost'} nothing.` : ''}${
      stays(kept, zone) || ` ${NO_MORE}`}`],
    not_held: [`Choose another card: ${title}`, `The money for ${day} couldn’t be held on your card. ${NEXT_ENDS} You can change the card in the schedule.`],
    finished: wasPaused ? [`Your schedule is over: ${title}`, 'Its dates have passed.']
      : [`Your schedule is finished: ${title}`, `${lastDone ? 'That was the last visit.' : 'Its dates have passed.'}`],
  }[event];
}
/** `about.n`: the visit it is about, so that the same thing is never said twice. Answers whether they know it. */
async function tell(series, side, event, about = {}) {
  try {
    const [userId, otherId] = side === 'helper' ? [series.helper_id, series.poster_id] : [series.poster_id, series.helper_id];
    const apart = await isBlocked(userId, otherId);
    if (apart && !FOR_GOOD.includes(event)) return true;
    const name = apart ? null : await loadTaskPersonName(otherId, side === 'helper' ? 'The poster' : 'Your helper', userId);
    const [title, body] = noticeFor(series, side, event, name, { ...about, apart });
    await require('../notificationService').createNotification({ userId, type: 'gig_schedule', icon: '🗓️', title, body, link: `/gigs/schedules/${series.id}`,
      metadata: { gig_schedule_id: series.id, event: apart && event === 'ended_unheld' ? 'ended' : event }, idempotencyKey: `gig-schedule:${series.id}:${event}:${about.n || 0}:${userId}`, orThrow: true });
    return true;
  } catch (err) {
    logger.warn('Somebody was not told about a schedule', { scheduleId: series.id, event, error: err.message });
    return false;
  }
}
/** Those of these visits whose stop has begun and waits for the bank. */
async function beingStopped(tasks) {
  if (!tasks.length) return [];
  const { data, error } = await db.from('GigStopRequest').select('gig_id').in('gig_id', tasks.map((task) => task.id)).neq('state', 'completed');
  if (error) throw unread('stops', error);
  return tasks.filter((task) => data.some((one) => same(one.gig_id, task.id)));
}
/** Whether what was to be said is still so: a visit that couldn't be booked may be booked by now. */
function stillSo(series, event, n, missed) {
  // Another card since, or money that was held.
  if (event === 'not_held') return series.state === 'active' && missed.length === 1 && missed[0] === n;
  if (event === 'not_booked') return series.state === 'active' && series.next_occurrence_index === n;
  if (event === 'paused') return series.state === 'paused';
  // The notice of the end names it.
  if (event === 'used_up' && series.notices['ended_unheld:0']?.missed?.includes(n)) return false;
  return event !== 'two_left' || series.state === 'active';
}
/**
 * Tells the two what the steps of the database wrote down for them (`notices`), and notes that they know. Who is stopped in between is followed by the next hourly
 * round (scheduleRounds.js), and the key of a notice keeps it to one. `settledBy`: who has called off what goes with it. Only whoever ended it can
 * say so: the other one may press End too while those visits are still being called off. Answers how many things they were told.
 */
async function sayUntold(id, { settledBy = null } = {}) {
  try {
    const { data: series, error } = await db.from('GigSeries').select('*').eq('id', id).maybeSingle();
    if (error) throw unread('schedule', error);
    const open = Object.entries(series?.notices || {}).filter(([, note]) => !note.told).map(([key, note]) => ({ key, event: key.split(':')[0], n: Number(key.split(':')[1]), note }))
      .filter(({ event }) => event !== 'ended' || (settledBy && same(series.ended_by, settledBy)) || Date.parse(series.updated_at) < Date.now() - ENDING_MS).sort((a, b) => a.n - b.n);
    if (!open.length) return 0;
    const dates = await rpc('gig_series_dates', { p_series: series });
    const tasks = await tasksOf(series);
    const missed = Number(series.price) > 0 ? await rpc('gig_series_unheld', { p_series_id: id }) : [];
    const booked = waiting(tasks);
    const ending = open.some((one) => one.event === 'ended') ? await beingStopped(booked) : [];
    const known = [];
    for (const { key, event, n, note } of open) {
      const date = dates.find((one) => one.n === n)?.starts_at || null;
      const about = { n, why: note.why || null, date, last: dates[dates.length - 1]?.starts_at || null, card: date && new Date(Date.parse(date) - DAY_MS).toISOString(),
        after: dates.find((one) => one.n > n && one.starts_at && !(series.skipped_dates || []).includes(one.day))?.starts_at || null,
        // As it stands now, which can be later than the step.
        kept: booked.filter((task) => !ending.includes(task)), ending, lastDone: tasks.some((task) => task.series_occurrence_index === dates.length && task.status === 'completed'),
        off: tasks.filter((task) => (event === 'ended' ? task.status === 'cancelled' && Date.parse(task.cancelled_at) >= Date.parse(series.updated_at) : note.off?.includes(task.id))),
        missed: (note.missed || missed).map((one) => tasks.find((task) => task.series_occurrence_index === one)?.scheduled_start || dates.find((day) => day.n === one)?.starts_at) };
      // Who ended it themselves knows.
      const sides = event === 'not_held' ? ['poster'] : event === 'ended' ? [same(series.ended_by, series.helper_id) ? 'poster' : 'helper'] : ['poster', 'helper'];
      const heard = !stillSo(series, event, n, missed) || (await Promise.all(sides.map((side) => tell(series, side, event, about)))).every(Boolean);
      if (heard) known.push(key);
    }
    if (known.length) await rpc('gig_series_told', { p_series_id: id, p_keys: known });
    return known.length;
  } catch (err) {
    logger.warn('schedules.untold_left', { scheduleId: id, error: err.message });
    return 0;
  }
}

/**
 * Somebody deletes their account, and their schedules go with it. Read before, while they are there; `finish` is for once the account is gone, as a deletion can be
 * refused until its very last step. The other person hears once of each that went on, or whose end they haven't heard of yet. Never that an account was closed, and with no page to open, as there is none. The words are the same across a block.
 */
async function ofLeaving(userId) {
  const { data, error } = await db.from('GigSeries').select('id, service_title, poster_id, helper_id, state, ended_by, notices').or(`poster_id.eq.${userId},helper_id.eq.${userId}`).neq('state', 'proposed');
  if (error) throw unread('schedules', error);
  // `key`: as the notice of its end has it (tell), so that they never hear it twice.
  const left = (data || []).map((series) => ({ series, other: same(series.poster_id, userId) ? series.helper_id : series.poster_id,
    key: series.state === 'ended' ? Object.keys(series.notices).find((one) => /^(ended|ended_unheld|finished):/.test(one) && !series.notices[one].told) : 'gone:0' }))
    .filter(({ series, other, key }) => key && !same(series.ended_by, other));
  return {
    finish: () => Promise.all(left.map(({ series, other, key }) => require('../notificationService').createNotification({ userId: other, type: 'gig_schedule', icon: '🗓️',
      title: `Your schedule has ended: “${series.service_title}”`, body: 'It can’t go on any more, so no more visits are booked from it.', link: null, metadata: { event: 'gone' },
      idempotencyKey: `gig-schedule:${series.id}:${key}:${other}`, orThrow: true })
      .catch((err) => logger.warn('Somebody was not told about a schedule', { scheduleId: series.id, event: 'gone', error: err.message })))),
  };
}

/** Whether a visit of a schedule is booked or under way, for either person: then the database refuses to delete their account (unlink_gig_series_visits). */
async function visitBooked(userId) {
  const { count, error } = await db.from('Gig').select('id', { count: 'exact', head: true }).not('series_id', 'is', null).in('status', ['assigned', 'in_progress'])
    .or(`user_id.eq.${userId},accepted_by.eq.${userId}`);
  if (error) throw unread('visits', error);
  return count > 0;
}

module.exports = { visitBooked, besideVisit, read, list, allowCard, endPage, end, tell, sayUntold, ofLeaving };
