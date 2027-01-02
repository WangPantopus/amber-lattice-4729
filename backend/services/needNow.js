'use strict';

/**
 * Until when a Need now task can be taken, and what happens when nobody did (docs/product/gigs-set-prices/README.md, "Need now has an end"). The server
 * sets the time as the task is posted, whatever the app sent, and keeps it in `Gig.deadline`, where every list, page and the accept itself already look.
 * A minute's round (jobs/needNowRound.js) closes the task and tells its poster once. It is never posted again by itself.
 */

const db = require('../config/supabaseAdmin');
const { priceStyle } = require('./gigPriceRules');
const logger = require('../utils/logger');

const MINUTE_MS = 60 * 1000;
const MINUTES_TO_ACCEPT = 30;
/** For so long a notice that a stopped server never sent is sent by a later round. */
const UNTOLD_MS = 5 * MINUTE_MS;

const isNeedNow = (gig) => priceStyle(gig) === 'need_now';

/**
 * When a task that is posted now closes. A time the poster gave stays, as does "respond within". A task planned for later isn't "now": nothing is set.
 * @param {object} gig   the row as it will be stored
 * @param {number} from  from when people can see it
 */
function closesAt(gig, from = Date.now()) {
  if (gig.deadline || !isNeedNow(gig)) return gig.deadline || null;
  const ends = from + (Number(gig.response_window_minutes) || MINUTES_TO_ACCEPT) * MINUTE_MS;
  const starts = Date.parse(gig.scheduled_start || gig.time_window_start || '');
  return starts > ends ? null : new Date(ends).toISOString();
}

/** Its time is over, also in the minute before the round has closed it. */
const isOver = (gig, now = Date.now()) => gig.status === 'open' && Boolean(gig.deadline) && isNeedNow(gig) && Date.parse(gig.deadline) <= now;

/** Nobody has it, and its time ran out: not called off by anybody. */
function endedUntaken(gig) {
  if (isOver(gig)) return true;
  return gig.status === 'cancelled' && isNeedNow(gig) && !gig.accepted_by && !gig.payment_id && !gig.cancelled_by && !gig.cancellation_reason
    && Boolean(gig.deadline) && Date.parse(gig.cancelled_at) >= Date.parse(gig.deadline);
}

/** What the poster reads about it, on the task and in the notice; null for any other task. */
async function endedView(gig) {
  if (!endedUntaken(gig)) return null;
  // Somebody had it and left: the money was held, and isn't any more.
  const { data, error } = await db.from('GigStopRequest').select('id').eq('gig_id', gig.id).eq('state', 'completed').in('action', ['worker_release', 'reopen_bidding']).limit(1);
  if (error) logger.warn('Whether somebody had this task before was not read', { gigId: gig.id, error: error.message });
  const hadSomebody = Boolean(error || data?.length);
  const paid = Number(gig.price) > 0;
  return {
    title: hadSomebody ? 'Nobody else took it in time' : 'Nobody accepted in time',
    body: `No one is on the way.${!paid ? '' : hadSomebody ? ' Nothing is held on your card.' : ' Nothing was held on your card.'}`,
    hint: 'With a few hours’ notice, more people can say yes.',
  };
}

const COLUMNS = 'id, user_id, title, price, status, deadline, engagement_mode, pay_type, accepted_by, payment_id, cancelled_by, cancelled_at, cancellation_reason';

/** Closes what nobody took in time, and tells each poster once. */
async function closeUntaken(now = Date.now()) {
  const at = new Date(now).toISOString();
  const { data: closed, error } = await db.from('Gig').update({ status: 'cancelled', cancelled_at: at, updated_at: at })
    .eq('status', 'open').eq('engagement_mode', 'instant_accept').is('accepted_by', null).lte('deadline', at).select('id');
  if (error) throw new Error(`Need now tasks could not be closed: ${error.message}`);
  // Read again with the minutes before: the key keeps it to one notice each.
  const { data: rows, error: unread } = await db.from('Gig').select(COLUMNS).eq('status', 'cancelled').eq('engagement_mode', 'instant_accept')
    .is('accepted_by', null).is('cancelled_by', null).is('cancellation_reason', null).gte('cancelled_at', new Date(now - UNTOLD_MS).toISOString());
  if (unread) throw new Error(`Closed Need now tasks could not be read: ${unread.message}`);
  for (const gig of rows || []) {
    const ended = await endedView(gig);
    if (!ended) continue;
    await require('./gigSides').tellPoster(gig, {
      type: 'gig_auto_cancelled', title: `${ended.title}: “${gig.title || 'your task'}”`,
      body: `${ended.body} You can schedule it for later, or leave it closed.`,
      icon: '⏱️', link: `/gigs/${gig.id}`, metadata: { gig_id: gig.id, reason: 'nobody_accepted' }, idempotencyKey: `need-now-over:${gig.id}`,
    }, { ringsAll: true });
  }
  return closed.length;
}

module.exports = { MINUTES_TO_ACCEPT, isNeedNow, closesAt, isOver, endedView, closeUntaken };
