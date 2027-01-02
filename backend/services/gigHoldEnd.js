'use strict';

/**
 * A task somebody has, and whose money couldn't be held: until when its poster can still hold it, and letting it go after that. One step for both rounds:
 * the hourly one (jobs/authorizeUpcomingGigs.js) for every task, and the one each minute (jobs/needNowRound.js) for Need now, where somebody waits
 * to set off. No card is tried here: when the answer about a hold was lost, the round each minute only asks Stripe what became of it. What the pages and the
 * notices name as the time is the time the rounds go by.
 */

const db = require('../config/supabaseAdmin');
const { recover, SILENCE_MS } = require('./legacyGigAuthorization');
const { PAYMENT_STATES } = require('../stripe/paymentStateMachine');
const { createNotification } = require('./notificationService');
const { tellPoster } = require('./gigSides');
const { priceStyle } = require('./gigPriceRules');
const alerting = require('./alertingService');
const logger = require('../utils/logger');

const MINUTE_MS = 60 * 1000;
const QUARTER_MS = 15 * MINUTE_MS;
const BEFORE_START_MS = 2 * 60 * MINUTE_MS;
const NOT_HELD = [PAYMENT_STATES.AUTHORIZATION_FAILED, PAYMENT_STATES.CANCELED];
/** With those whose first hold was asked for and never answered: the payment waits as if nothing had been tried. */
const WAITING = [PAYMENT_STATES.READY_TO_AUTHORIZE, ...NOT_HELD];
/** The round each minute gives up on one that can't be let go after so long. The hourly one goes on, and we have heard of it. */
const MINUTE_ROUND_MS = 30 * MINUTE_MS;
const STAY_MS = 60 * MINUTE_MS;
const COLUMNS = 'id, user_id, accepted_by, accepted_at, scheduled_start, status, payment_id, payment_status, title, engagement_mode, pay_type, price';

/** Stripe was asked for it, and nobody knows what became of that. */
const isUnanswered = (one) => Boolean(one.requested_at) && !one.intent_id && !one.provider_status;
/**
 * From when a try no longer keeps its task waiting: a quarter of an hour after a card was asked or refused, whichever is later.
 * Of a Need now it is always the 16 minutes after which no answer can come any more (SILENCE_MS), so the time both people were named while the bank hadn't
 * answered stays when it has. They count from when a card was first asked, not from when somebody noticed the silence: the database writes that down after a
 * quarter of an hour at the earliest (fail_legacy_gig_authorization), and a refusal within minutes.
 */
function overAt(one, needNow) {
  const asked = Date.parse(one.requested_at) || 0;
  const refused = one.provider_status === 'refused' ? Date.parse(one.verified_at) || 0 : 0;
  if (!needNow) return Math.max(asked, refused) + QUARTER_MS;
  const silent = asked && refused - asked >= QUARTER_MS;
  return Math.max(asked + SILENCE_MS, refused && !silent ? refused + QUARTER_MS : 0);
}

/**
 * When each of these tasks is let go, by its payment: `at` in milliseconds, a quarter of an hour after it was taken or when the last try is over, whichever
 * is later, and never earlier than two hours before the start; `unanswered` while the last try has no answer. A first hold that is being asked for in this
 * moment has no end yet. Throws when the tries can't be read: nobody is called off on a guess.
 */
async function endsOf(gigs, now = Date.now()) {
  const waiting = gigs.filter((gig) => gig.status === 'assigned' && gig.payment_id && WAITING.includes(gig.payment_status) && Number.isFinite(Date.parse(gig.scheduled_start)));
  if (!waiting.length) return new Map();
  const { data, error } = await db.from('GigLegacyAuthorization').select('payment_id, intent_id, requested_at, lease_until, superseded, provider_status, verified_at')
    .in('payment_id', waiting.map((gig) => gig.payment_id));
  if (error) throw new Error(`The last tries of these holds could not be read: ${error.message}`);
  const ends = new Map();
  for (const gig of waiting) {
    const needNow = priceStyle(gig) === 'need_now';
    const tries = (data || []).filter((one) => one.payment_id === gig.payment_id);
    // Whoever asks at this moment writes the answer down.
    const unanswered = tries.some((one) => !one.superseded && isUnanswered(one) && !(Date.parse(one.lease_until) > now));
    if (!unanswered && !NOT_HELD.includes(gig.payment_status)) continue;
    ends.set(gig.payment_id, { unanswered,
      at: Math.max(Date.parse(gig.accepted_at) + QUARTER_MS, Date.parse(gig.scheduled_start) - BEFORE_START_MS, ...tries.map((one) => overAt(one, needNow))) });
  }
  return ends;
}

/** Of a Need now task alone, whose round comes each minute: `{ at, over, unanswered }`, or null while its money is held or being held. */
async function endOf(gig, now = Date.now()) {
  if (priceStyle(gig) !== 'need_now') return null;
  const end = (await endsOf([gig], now)).get(gig.payment_id);
  return end ? { ...end, at: new Date(end.at).toISOString(), over: end.at <= now } : null;
}

/** "8:40 PM", or "8:00 AM on Saturday, January 2" when that isn't today. */
function timeOf(at, timeZone, now) {
  const words = (one, options) => new Date(one).toLocaleString('en-US', { timeZone, ...options });
  const day = { weekday: 'long', month: 'long', day: 'numeric' };
  const time = words(at, { hour: 'numeric', minute: '2-digit' });
  return words(at, day) === words(now, day) ? time : `${time} on ${words(at, day)}`;
}

/** What the poster or the helper reads on the task's payment meanwhile. `timeZone`: of the clock that the end is named by. */
function endNote({ at, over, unanswered }, { worker, other, timeZone }, now = Date.now()) {
  if (over) return unanswered ? 'We’re still waiting for the bank’s answer about the money. Nothing was charged.' : 'This is being called off. Nothing was charged.';
  const time = timeOf(at, timeZone, now);
  if (!worker) {
    return `${unanswered ? 'The bank hasn’t answered yet, and we keep asking it. If the money isn’t held' : 'Your bank didn’t hold the money. If it isn’t fixed'} by ${time}, ${other} is let go and nobody comes. Nothing was charged.`;
  }
  // Nobody is asked to stay where they are for half a day.
  const meanwhile = Date.parse(at) - now > STAY_MS ? 'Please don’t set off before it’s held.' : 'Please stay where you are.';
  return unanswered ? `The money isn’t held yet. The bank hasn’t answered, and we keep asking it. ${meanwhile} If it isn’t held by ${time}, this task ends and you’re free.`
    : `The money isn’t held yet. We’ve asked ${other} to fix it by ${time}. ${meanwhile} If it isn’t fixed by then, this task ends and you’re free.`;
}

async function tellCalledOff(gig) {
  const notice = { type: 'gig_auto_cancelled', icon: '🚫', link: `/gigs/${gig.id}`, metadata: { gig_id: gig.id, reason: 'payment_failed' } };
  await tellPoster(gig, { ...notice, title: `“${gig.title || 'Your task'}” was called off`,
    body: 'The money for it couldn’t be held on your card in time. Nothing was charged.' }, { ringsAll: true });
  if (gig.accepted_by) {
    createNotification({ ...notice, userId: gig.accepted_by, title: `“${gig.title || 'A task'}” was called off`,
      body: 'The money for it couldn’t be held on the poster’s card in time, so please don’t start. We’re sorry.' });
  }
}

/** How often each was tried in vain: a round each minute doesn't say it each minute. */
const inVain = new Map();
/** A task that couldn't be let go. Another round or the poster may be at it in this moment; if the next round can't either, we hear of it once. */
async function notLetGo(gig, err) {
  const { data: still } = await db.from('Gig').select('id').eq('id', gig.id).eq('status', 'assigned').eq('payment_id', gig.payment_id).in('payment_status', WAITING).maybeSingle();
  if (!still) return;
  const times = (inVain.get(gig.payment_id) || 0) + 1;
  inVain.set(gig.payment_id, times);
  logger[times === 2 ? 'error' : 'warn']('A task without its money could not be let go', { error: err.message, gigId: gig.id, times });
  if (times !== 2) return;
  await alerting.sendAlert({ severity: alerting.SEVERITY.WARNING, title: 'A task without its money could not be let go',
    message: 'The money of a Need now task isn’t held, and the task could not be called off. Somebody may be waiting. It is tried again each minute for half an hour, then each hour.',
    metadata: { gigId: gig.id, error: err.message }, dedup_key: `hold-not-let-go:${gig.payment_id}` })
    .catch((alertErr) => logger.error('A task that could not be let go was not reported', { gigId: gig.id, error: alertErr.message }));
}

/** What became of a hold whose answer was lost: Stripe is asked, no card is. One that stands is written down, and the helper hears of it. */
async function lookUp(gig) {
  try {
    const { recoveryState } = await recover({ gigId: gig.id, scheduler: true, mode: 'check', expectedPaymentId: gig.payment_id });
    logger.info('A hold without an answer was looked up', { gigId: gig.id, recoveryState });
  } catch (err) {
    logger.warn('A hold without an answer could not be looked up', { gigId: gig.id, code: err.code, error: err.message });
  }
}

/**
 * Calls off what wasn't held in time, and tells both people.
 * @param {object} [options]
 * @param {boolean} [options.needNow]  only Need now, for the round each minute, which also looks up the holds without an answer
 * @param {Set<string>} [options.leave]  tasks whose card was refused in this very run
 */
async function letGoUnheld({ needNow = false, leave = new Set() } = {}, now = Date.now()) {
  let query = db.from('Gig').select(COLUMNS).eq('status', 'assigned').in('payment_status', needNow ? WAITING : NOT_HELD).not('payment_id', 'is', null)
    .lte('accepted_at', new Date(now - (needNow ? MINUTE_MS : QUARTER_MS)).toISOString()).lte('scheduled_start', new Date(now + BEFORE_START_MS).toISOString());
  if (needNow) query = query.eq('engagement_mode', 'instant_accept');
  const { data: gigs, error } = await query;
  if (error) throw new Error(`Tasks without their money could not be read: ${error.message}`);
  if (!gigs?.length) return 0;
  const ends = await endsOf(gigs, now);
  let letGo = 0;
  for (const gig of gigs) {
    const end = ends.get(gig.payment_id);
    if (!end || leave.has(gig.id) || (needNow && now - end.at > MINUTE_ROUND_MS)) continue;
    if (!(end.at <= now)) {
      if (needNow && end.unanswered) await lookUp(gig);
      continue;
    }
    try {
      const result = await recover({ gigId: gig.id, scheduler: true, mode: 'cancel', expectedPaymentId: gig.payment_id });
      if (!result.cancelled) continue;
      require('./liveCards').followTask(gig.id, 'status-change');
      await tellCalledOff(gig);
      letGo += 1;
      logger.info('A task was called off: its money was not held in time', { gigId: gig.id });
    } catch (err) {
      if (needNow) await notLetGo(gig, err);
      else logger.error('authorizeUpcomingGigs: error auto-cancelling gig', { error: err.message, gigId: gig.id });
    }
  }
  return letGo;
}

module.exports = { endOf, endNote, letGoUnheld };
