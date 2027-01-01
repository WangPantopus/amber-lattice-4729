'use strict';

/**
 * What comes after a booking that Pantopus made by itself (docs/product/deal-agent/21-hiring-hold-contract.md, sections 7.3, 7.4, 9.2 and 11): whether its poster knows that somebody is coming, a block or a lost home
 * before the address opens, work that nobody marked, and who rests after a second late cancellation. Nothing here charges anybody.
 */

const crypto = require('crypto');
const supabaseAdmin = require('../../../config/supabaseAdmin');
const logger = require('../../../utils/logger');
const homes = require('../../dispatch/homes');
const standing = require('../../ai/rules');
const { createNotification } = require('../../notificationService');
const words = require('../words');
const hold = require('./taskHold');
const booking = require('./taskBooking');

const { did, note } = hold;
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const say = (userId, { gigId, key, title, body, type = 'gig_worker_reminder', icon = '📅' }) => createNotification({ userId, type, title, body, icon, link: `/gigs/${gigId}`, metadata: { gig_id: gigId }, idempotencyKey: key });

/** Ends a booking as one of the two would, without their tap: the hold goes, the task is open again, and the other one reads what they always read then. */
async function end(gig, actorId, action) {
  const stops = require('../../gigStopService');
  const seen = await stops.preview({ gigId: gig.id, actorId, action });
  if (!seen.eligible) { logger.warn('deals.booking_not_ended', { gigId: gig.id, why: seen.unavailableReason }); return false; }
  // `blocked`: nobody but us reads it (gigStopService, PRIVATE_REASONS), and it is never late.
  const done = await stops.execute({ gigId: gig.id, actorId, action, sessionScope: crypto.randomBytes(32).toString('hex'), requestId: crypto.randomUUID(), expectedTerms: seen.terms, reason: 'blocked' });
  require('../../notificationService').emitGigChanged(gig.id, 'status-change');
  return done.status === 'completed';
}

const GIG = 'id, user_id, accepted_by, payment_id, status, started_at, title, origin_home_id, task_format, scheduled_start, time_window_start, time_window_end, address_from, owner_confirmed_at, worker_completed_at';
/**
 * One of the two blocked the other while the address isn't open yet: the booking ends, whoever it was, and nothing tells that it was a block. After that it goes on as every task does (blockedTasks.js).
 * `between`: these two, or without it every one there is, for a block whose route failed right after it.
 */
async function endBlocked({ between = null } = {}) {
  let query = supabaseAdmin.from('Gig').select(GIG).eq('status', 'assigned').gt('address_from', new Date().toISOString());
  if (between) query = query.in('user_id', between).in('accepted_by', between);
  const { data, error } = await query.limit(200);
  if (error) throw new Error(`Booked tasks read failed: ${error.message}`);
  return hold.each(data, 'booking_after_block', async (gig) => {
    const { data: blocks, error: blockError } = await supabaseAdmin.from('UserBlock').select('blocker_user_id').or(`and(blocker_user_id.eq.${gig.user_id},blocked_user_id.eq.${gig.accepted_by}),and(blocker_user_id.eq.${gig.accepted_by},blocked_user_id.eq.${gig.user_id})`).limit(1);
    if (blockError) throw new Error(blockError.message);
    if (!blocks.length || !(await booking.attemptOf(gig))) return;
    const byPoster = blocks[0].blocker_user_id === gig.user_id;
    await end(gig, byPoster ? gig.user_id : gig.accepted_by, byPoster ? 'reopen_bidding' : 'worker_release');
  });
}

/** The poster doesn't live at the task's home any more. Before the address opens the booking ends, since nobody has read it; later it stands, as one by hand, and they are asked once. */
async function homeLost(attempt, gig, now) {
  if (gig.status !== 'assigned' || gig.started_at || gig.task_format === 'remote' || did(attempt, 'home_told')) return;
  if ((await homes.verifiedHomeIds(gig.user_id)).includes(gig.origin_home_id)) return;
  const { helper_name: name, title } = attempt.terms_snapshot;
  if (Date.parse(gig.address_from) > now) {
    if (!(await end(gig, gig.user_id, 'reopen_bidding'))) return;
    await say(gig.user_id, { gigId: gig.id, key: `task-hold:${attempt.id}:home`, title: `${name} isn’t booked any more: ${title}`, body: 'You aren’t listed at this home any more, so I ended the booking. Nothing is held on your card. Book somebody yourself if the work is still yours to arrange.' });
  } else {
    const at = await booking.hoursNow(gig, attempt);
    await say(gig.user_id, { gigId: gig.id, key: `task-hold:${attempt.id}:home`, title: `Still right? ${title}`, body: `You aren’t listed at this home any more. ${name} still comes on ${words.longDay(words.at(at.start, attempt.local_timezone), words.at(now, attempt.local_timezone))}. Cancel the booking if that isn’t right.` });
  }
  await note(attempt, 'home_told');
}

/** With a tap a poster always knows that somebody is coming. Here they may have missed the notice: they hear it once more, and then the helper hears that they haven't opened it. */
async function remind(attempt, gig, now) {
  if (gig.status !== 'assigned' || gig.started_at || gig.task_format === 'remote' || did(attempt, 'seen')) return;
  const { helper_name: name, poster_name: poster, title } = attempt.terms_snapshot;
  const { start } = await booking.hoursNow(gig, attempt);
  if (start <= now) return;
  const again = did(attempt, 'reminded');
  if (!again) {
    // Three hours before the work, or at the end of the first half hour when it was booked later than that.
    if (now < Math.max(start - 3 * HOUR, Date.parse(did(attempt, 'booked').at) + 30 * MINUTE)) return;
    await say(gig.user_id, { gigId: gig.id, key: `task-hold:${attempt.id}:comes`, title: `${name} comes at ${words.hour(words.at(start, attempt.local_timezone))}: ${title}`, body: `I booked ${name} for you, and ${words.dollars(attempt.reserved_cents)} is held on your card. Open it to see when, and what you agreed on.` });
    await note(attempt, 'reminded');
    return;
  }
  if (did(attempt, 'helper_told') || now < Math.max(start - 2 * HOUR, Date.parse(again.at) + 30 * MINUTE)) return;
  await say(gig.accepted_by, { gigId: gig.id, key: `task-hold:${attempt.id}:check`, title: `Check with ${poster} before you leave: ${title}`, body: `${poster} hasn’t opened this booking. If nobody answers, you can leave it for free.` });
  await note(attempt, 'helper_told');
}

/** Work that was done, and nobody pressed Start: its helper is asked twice, in time to be paid. At 9 AM on the day after the agreed time, and a day and a half before the bank ends the hold. */
async function neverStarted(attempt, gig, now) {
  if (gig.status !== 'assigned' || gig.started_at) return;
  const zone = attempt.local_timezone;
  const { start } = await booking.hoursNow(gig, attempt);
  const { data: payment, error } = await supabaseAdmin.from('Payment').select('payment_status, authorization_expires_at').eq('id', gig.payment_id).maybeSingle();
  if (error) throw new Error(`Payment read failed: ${error.message}`);
  const ends = payment?.payment_status === 'authorized' ? Date.parse(payment.authorization_expires_at) : NaN;
  if (!Number.isFinite(ends)) return;
  const first = words.at(start, zone).plus({ days: 1 }).set({ hour: 9, minute: 0, second: 0, millisecond: 0 }).toMillis();
  const last = Math.max(ends - 1.5 * DAY, start + 3 * HOUR);
  const { poster_name: poster, title } = attempt.terms_snapshot;
  const at = words.at(start, zone);
  for (const [which, when] of [['first', first], ['last', last]]) {
    // (Each has a key, so nobody hears one twice, and none is said long after its time.)
    if (now < when || now > when + 12 * HOUR || now >= ends) continue;
    await say(gig.accepted_by, { gigId: gig.id, key: `task-hold:${attempt.id}:done:${which}`, title: `Did you do ${title}?`, body: `It was planned for ${words.longWhen(at, words.at(now, zone))}, and it isn’t marked as started. If you did it, mark it started and done now. The hold on ${poster}’s card ends on ${words.longWhen(words.at(ends, zone), words.at(now, zone))}.` });
  }
}

/** The second late one in thirty days: whoever it was hears that they rest now. The other side is told nothing. */
async function tellRest(attempt) {
  const over = did(attempt, 'ended');
  if (!over?.late || did(attempt, 'rest_told')) return;
  const { helper_id: helper } = attempt.terms_snapshot;
  if (over.by === 'poster') {
    const { data: until } = await supabaseAdmin.rpc('item_rests_until', { p_user_id: attempt.user_id, p_side: 'buyer', p_at: new Date().toISOString() });
    if (until) await standing.notify(attempt.user_id, { title: 'Nobody is booked by itself for you for 30 days', body: 'That was the second late cancellation in 30 days. You can still book people and buy things yourself, and I go on comparing.', link: 'pantopus://gigs', key: `task-hold:${attempt.id}:rest`, kind: hold.REFUSED_RUN });
  } else if (over.by === 'helper') {
    const { data: until } = await supabaseAdmin.rpc('helper_rests_until', { p_user_id: helper, p_at: new Date().toISOString() });
    if (until) await say(helper, { gigId: attempt.terms_snapshot.gig_id, key: `task-hold:${attempt.id}:rest`, icon: '⏸️', title: 'Nobody books you automatically for 30 days', body: 'You left two tasks less than a day before they began. People can still pick you themselves.' });
  }
  await note(attempt, 'rest_told');
}

/** Every two minutes: each booking that stands, and those that ended today. */
async function sweep(now = Date.now()) {
  await endBlocked().catch((err) => logger.warn('deals.blocked_bookings_not_ended', { error: err.message }));
  const live = await hold.readAll(() => hold.attempts().eq('processor_payment_state', 'authorized').eq('dispatch_state', 'sent').contains('events', JSON.stringify([{ did: 'booked' }])), 'Bookings');
  for (let i = 0; i < live.length; i += 100) {
    const some = live.slice(i, i + 100);
    const { data: gigs, error } = await supabaseAdmin.from('Gig').select(GIG).in('id', some.map((one) => one.terms_snapshot.gig_id));
    if (error) throw new Error(`Booked tasks read failed: ${error.message}`);
    const of = new Map(gigs.map((gig) => [gig.id, gig]));
    await hold.each(some, 'booking_look', async (attempt) => {
      const gig = of.get(attempt.terms_snapshot.gig_id);
      if (!gig || gig.payment_id !== attempt.payment_id) return;
      await homeLost(attempt, gig, now);
      await remind(attempt, gig, now);
      await neverStarted(attempt, gig, now);
    });
  }
  const ended = await hold.readAll(() => hold.attempts().gte('updated_at', new Date(now - DAY).toISOString()).contains('events', JSON.stringify([{ did: 'ended', late: true }])).not('events', 'cs', JSON.stringify([{ did: 'rest_told' }])), 'Bookings');
  await hold.each(ended, 'booking_rest', tellRest);
}

module.exports = { endBlocked, sweep, end };
