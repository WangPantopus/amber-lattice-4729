'use strict';

/**
 * Two homes that say yes to the same time in the same moment, on whatever servers (docs/product/crew-day/README.md): the crew's time goes to as many as fit, and to no more.
 *
 *  - Whoever moves writes first, on its own visit, that it is on its way to that time (`proposal.date_ask.state` 'moving', with `going`), and only then looks. So of two at least
 *    the later one sees the other. No bank is asked before the visit `has` the time.
 *  - `going` { mark, step, at }: `looks`, nothing is decided and others wait for it; `aside`, it lets somebody go first and nobody waits for it; `has`, the time is its own
 *    and counts like a visit that is there already. `at`: when the server that is at it last wrote; null once it has left it to the clock.
 *  - A time that is had, or a visit that stands there, refuses everybody else. Of two that both look, the home that asked its crew first goes first (`asked_at`, then the id: the
 *    same on every server). The other steps aside and looks again, so they never both leave, and the first goes on only once nobody it saw is still looking.
 *  - Every step is written only on the visit as the step before left it. A look whose server broke off is put aside by the next one that meets it, and what that server still
 *    writes then fails, however late it wakes up. The clock goes on with it (./askDate.js, finishMoves). Time alone decides nothing.
 */

const crypto = require('crypto');

const logger = require('../../utils/logger');
const supabaseAdmin = require('../../config/supabaseAdmin');
const busy = require('./busy');
const rules = require('./rules');
const store = require('./store');
const money = require('./money');

const askDate = () => require('./askDate');
const nowIso = () => new Date().toISOString();
// Only when somebody else looks after it.
const LEFT_ALONE_MS = 60 * 1000;
const LOOKS = 20;
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms + Math.random() * ms); });

const askOf = (b) => b?.proposal?.date_ask || null;
const goingOf = (b) => (askOf(b)?.state === 'moving' ? askOf(b).going || null : null);
const has = (b) => goingOf(b)?.step === 'has';
/** A server is at it this moment, as far as anybody can say. */
const atIt = (b) => Boolean(goingOf(b)?.at) && Date.now() - Date.parse(goingOf(b).at) < LEFT_ALONE_MS;
/** Left to the clock: it has the time, or nobody waits for it. */
const left = (step) => ({ mark: crypto.randomUUID(), step, at: null });
/** Who asked first goes first. */
const before = (a, b) => [askOf(a).asked_at || '', a.id].join(' ') < [askOf(b).asked_at || '', b.id].join(' ');

/** Writes the visit's question about another date, on the visit as it was read: the visit, or null when it changed. */
async function put(booking, ask) {
  try {
    return await require('./bookings').transition(booking, ['booked'], { proposal: { ...(booking.proposal || {}), date_ask: ask }, hold_attempts: (booking.hold_attempts || 0) + 1 }, (q) => money.asRead(booking)(q.is('started_at', null)));
  } catch (err) {
    if (err.code === 'CHANGED') return null;
    throw err;
  }
}

/** This crew's other visits that are on their way to a time that touches this one. */
async function coming(day, to, me) {
  const rows = await require('./clock').everyRow(() => supabaseAdmin.from('CrewDayBooking')
    .select('id, status, proposal, hold_attempts, updated_at, day:crew_day_id!inner(id, title, service_date, window_start, window_end, timezone, assigned_user_ids, business_user_id)')
    .eq('day.business_user_id', day.business_user_id).eq('status', 'booked').is('started_at', null).eq('proposal->date_ask->>state', 'moving').neq('id', me), 'moves_there');
  const spanOf = (at, zone) => busy.spanOf(at.date, rules.hhmm(at.window_start), rules.hhmm(at.window_end), zone);
  const mine = spanOf(to, day.timezone);
  return rows.filter((b) => { const span = spanOf(askOf(b).offer, b.day.timezone); return span.startMs < mine.endMs && mine.startMs < span.endMs; });
}
/** The same as visits that stand there, for the crew's calendar (./days.js, jobsFor). */
const standing = (rows) => rows.map((b) => { const { date, window_start: start, window_end: end } = askOf(b).offer; return { id: b.id, service_date: date, window_start: `${rules.hhmm(start)}:00`, window_end: `${rules.hhmm(end)}:00`, day: b.day }; });
/** Those that have that time already, or that both sides agreed to before this was written down. */
const there = async (day, to, me = null) => standing((await coming(day, to, me || crypto.randomUUID())).filter((b) => !goingOf(b) || has(b)));

/** Leaves the visit's question as it was before: the visit then, or null where this attempt doesn't stand any more and somebody else went on with it. */
async function giveBack(bookingId, mark, ask) {
  for (let tries = 5; tries > 0; tries -= 1) {
    /* eslint-disable no-await-in-loop -- the next try only when something else changed the visit */
    const now = await money.readBooking(bookingId);
    if (goingOf(now)?.mark !== mark || now.status !== 'booked') return null;
    const back = await put(now, ask);
    if (back) return back;
    /* eslint-enable no-await-in-loop */
  }
  return null;
}
/** A look that was left halfway: nobody waits for it any more, and whoever began it can't go on. */
async function putAside(booking) {
  if (await put(booking, { ...askOf(booking), going: left('aside') })) logger.info('crewDay.look_put_aside', { bookingId: booking.id });
}

/**
 * Takes that time for this visit: { booking } with `mark`, and it has the time; { taken } with what the crew has then; or { changed } when the visit is another by now, or others are at
 * that time for longer than a tap can wait. Without the time its question stands as before. `fields`: what both agreed to, for the clock if this server breaks off.
 */
async function take(booking, day, to, fields, { clock = false } = {}) {
  const mark = crypto.randomUUID();
  const was = askOf(booking);
  const back = clock ? { ...was, going: left('aside') } : was;
  const step = (row, name) => put(row, { ...askOf(row), ...fields, state: 'moving', offer: to, going: { mark, step: name, at: clock && name === 'has' ? null : nowIso() } });
  const { clash } = askDate();
  let row = await step(booking, 'looks');
  try {
    for (let more = LOOKS; row && more > 0; more -= 1) {
      /* eslint-disable no-await-in-loop -- again only while others are at the same time */
      // First who is on the way, then who is there: one that arrives in between is seen by the second.
      const others = await coming(day, to, booking.id);
      const sure = others.filter((b) => (goingOf(b) ? has(b) : !clock));
      const looking = others.filter((b) => goingOf(b)?.step === 'looks');
      const taken = await clash(day, to, standing(sure));
      if (taken) {
        // Its own visit may be what stands there: the clock went on with it meanwhile.
        const kept = await giveBack(booking.id, mark, back);
        return kept ? { taken, booking: kept } : { changed: true };
      }
      if (!looking.length || !await clash(day, to, standing([...sure, ...looking]))) {
        const mine = await step(row, 'has');
        if (mine) return { booking: mine, mark };
        break;
      }
      const broken = looking.filter((b) => !atIt(b));
      if (broken.length) for (const one of broken) await putAside(one);
      else if (looking.some((b) => before(b, row))) {
        row = await step(row, 'aside');
        await pause(150);
        row = row && await step(row, 'looks');
      } else await pause(50);
      /* eslint-enable no-await-in-loop */
    }
  } catch (err) {
    await giveBack(booking.id, mark, back).catch(() => {});
    throw err;
  }
  await giveBack(booking.id, mark, back);
  return { changed: true };
}

/** Whether its time isn't its own yet. */
const looks = (b) => Boolean(goingOf(b)) && !has(b);

module.exports = { take, giveBack, there, has, looks, atIt, left };
