'use strict';

/**
 * A task somebody has, and whose money couldn't be held: until when its poster can still hold it, and letting it go after that. One step for both rounds:
 * the hourly one (jobs/authorizeUpcomingGigs.js) for every task, and the one each minute (jobs/needNowRound.js) for Need now, where somebody waits
 * to set off. No card is tried here. What the pages and the notices name as the time is the time the rounds go by.
 */

const db = require('../config/supabaseAdmin');
const { recover } = require('./legacyGigAuthorization');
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
/** The round each minute gives up on one that can't be let go after so long. The hourly one goes on, and we have heard of it. */
const MINUTE_ROUND_MS = 30 * MINUTE_MS;
const COLUMNS = 'id, user_id, accepted_by, accepted_at, scheduled_start, status, payment_id, payment_status, title, engagement_mode, pay_type, price';

/**
 * When each of these tasks is let go, in milliseconds by its payment: a quarter of an hour after it was taken, or after the last time a card was asked or
 * refused, whichever is later; and never earlier than two hours before the start. Throws when the tries can't be read: nobody is called off on a guess.
 */
async function endsOf(gigs, now = Date.now()) {
  const waiting = gigs.filter((gig) => gig.status === 'assigned' && gig.payment_id && NOT_HELD.includes(gig.payment_status) && Number.isFinite(Date.parse(gig.scheduled_start)));
  if (!waiting.length) return new Map();
  // Only a try of the last quarter of an hour can move it.
  const since = new Date(now - QUARTER_MS).toISOString();
  const { data, error } = await db.from('GigLegacyAuthorization').select('payment_id, requested_at, provider_status, verified_at')
    .in('payment_id', waiting.map((gig) => gig.payment_id)).or(`requested_at.gt.${since},and(provider_status.eq.refused,verified_at.gt.${since})`);
  if (error) throw new Error(`The last tries of these holds could not be read: ${error.message}`);
  const lastTry = new Map();
  for (const one of data || []) {
    const at = Math.max(Date.parse(one.requested_at) || 0, one.provider_status === 'refused' ? Date.parse(one.verified_at) || 0 : 0);
    lastTry.set(one.payment_id, Math.max(at, lastTry.get(one.payment_id) || 0));
  }
  return new Map(waiting.map((gig) => [gig.payment_id,
    Math.max(Date.parse(gig.accepted_at) + QUARTER_MS, (lastTry.get(gig.payment_id) || 0) + QUARTER_MS, Date.parse(gig.scheduled_start) - BEFORE_START_MS)]));
}

/** Of a Need now task alone, whose round comes each minute: `{ at, over }`, or null while its money is held or being held. */
async function endOf(gig, now = Date.now()) {
  if (priceStyle(gig) !== 'need_now') return null;
  const at = (await endsOf([gig], now)).get(gig.payment_id);
  return at ? { at: new Date(at).toISOString(), over: at <= now } : null;
}

/** What the poster or the helper reads on the task's payment meanwhile. `time`: the end, by the reader's own clock. */
function endNote({ over }, { worker, other, time }) {
  if (over) return 'This is being called off. Nothing was charged.';
  return worker ? `The money isn’t held yet. We’ve asked ${other} to fix it by ${time}. Please stay where you are. If it isn’t fixed by then, this task ends and you’re free.`
    : `Your bank didn’t hold the money. If it isn’t fixed by ${time}, ${other} is let go and nobody comes. Nothing was charged.`;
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

/** What we have heard of already, so that a round each minute doesn't say it each minute. */
const reported = new Set();
/** A task that couldn't be let go. Somebody else may have settled it in this moment; if not, we hear of it once. */
async function notLetGo(gig, err) {
  const { data: still } = await db.from('Gig').select('id').eq('id', gig.id).eq('status', 'assigned').eq('payment_id', gig.payment_id).in('payment_status', NOT_HELD).maybeSingle();
  if (!still) return;
  const first = !reported.has(gig.payment_id);
  logger[first ? 'error' : 'warn']('A task without its money could not be let go', { error: err.message, gigId: gig.id });
  if (!first) return;
  reported.add(gig.payment_id);
  await alerting.sendAlert({ severity: alerting.SEVERITY.WARNING, title: 'A task without its money could not be let go',
    message: 'The card hold of a Need now task failed, and the task could not be called off. Somebody may be waiting. It is tried again each minute for half an hour, then each hour.',
    metadata: { gigId: gig.id, error: err.message }, dedup_key: `hold-not-let-go:${gig.payment_id}` })
    .catch((alertErr) => logger.error('A task that could not be let go was not reported', { gigId: gig.id, error: alertErr.message }));
}

/**
 * Calls off what wasn't held in time, and tells both people.
 * @param {object} [options]
 * @param {boolean} [options.needNow]  only Need now, for the round each minute
 * @param {Set<string>} [options.leave]  tasks whose card was refused in this very run
 */
async function letGoUnheld({ needNow = false, leave = new Set() } = {}, now = Date.now()) {
  let query = db.from('Gig').select(COLUMNS).eq('status', 'assigned').in('payment_status', NOT_HELD).not('payment_id', 'is', null)
    .lte('accepted_at', new Date(now - QUARTER_MS).toISOString()).lte('scheduled_start', new Date(now + BEFORE_START_MS).toISOString());
  if (needNow) query = query.eq('engagement_mode', 'instant_accept');
  const { data: gigs, error } = await query;
  if (error) throw new Error(`Tasks without their money could not be read: ${error.message}`);
  if (!gigs?.length) return 0;
  const ends = await endsOf(gigs, now);
  let letGo = 0;
  for (const gig of gigs) {
    const end = ends.get(gig.payment_id);
    if (leave.has(gig.id) || !(end <= now) || (needNow && now - end > MINUTE_ROUND_MS)) continue;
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
