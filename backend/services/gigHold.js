'use strict';

/**
 * The end of a task's card hold: in words, and what its poster can do about it. The bank keeps a hold about a week; when
 * it ends before the poster has confirmed the work, nothing can be charged from it any more. The poster then holds the
 * same amount again (services/legacyGigAuthorization.js), or renews a hold that ends within two days: the new one stands
 * before the old one is let go (services/gigHoldRenewal.js). Both sides read this on the task's payment, and the notices
 * (jobs/remindToConfirm.js, jobs/remindAboutHolds.js) name the same days.
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** A hold can be renewed this long before it ends (begin_gig_hold_renewal has the same two days). */
const RENEW_BEFORE_MS = 2 * DAY_MS;
/** How long before a planned start the amount can be held again: the hold then lasts until the work. */
const AGAIN_AHEAD_MS = 6 * DAY_MS;
/** The states of a payment in which no money is held (yet, or any more) and none was charged. */
const NOT_HELD = ['canceled', 'authorize_pending', 'authorization_failed', 'ready_to_authorize'];
// Pacific, like every date the server writes: in the rest of the mainland it is never later than the real one.
const DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', weekday: 'long', month: 'long', day: 'numeric' });
const dayOf = (at) => DAY.format(new Date(at));

/** When a payment's hold ends, in milliseconds; null when no money is held. */
function holdEnds(payment) {
  const at = payment?.payment_status === 'authorized' ? Date.parse(payment.authorization_expires_at || '') : NaN;
  return Number.isFinite(at) ? at : null;
}

// The last day somebody can count on: a hold that ends at one in the morning lasts until the day before.
const EVENING_MS = 18 * HOUR_MS;
/** The last day of a hold, in words ("Saturday, January 2"). */
const lastDay = (ends, now = Date.now()) => dayOf(Math.max(now, ends - EVENING_MS));

const isTaken = (gig) => Boolean(gig?.accepted_by) && !gig.owner_confirmed_at;
const isDone = (gig) => gig?.status === 'completed' && Boolean(gig.worker_completed_at) && !gig.owner_confirmed_at;
const start = (gig) => Date.parse(gig?.scheduled_start || '');

/** Whether a hold that still stands can be placed anew: the work isn't done, and it won't outlast the hold. */
function canRenew(gig, payment, now = Date.now()) {
  const ends = holdEnds(payment);
  if (!isTaken(gig) || !['assigned', 'in_progress'].includes(gig.status) || !ends || ends <= now || ends - now > RENEW_BEFORE_MS) return false;
  // Planned further ahead than the next hold would last: this one ends, and the amount is held again near the day.
  return !(gig.status === 'assigned' && start(gig) - now > AGAIN_AHEAD_MS);
}

/** Whether the money of work that somebody has taken isn't held any more. */
function holdGone(gig, payment, now = Date.now()) {
  if (!isTaken(gig) || !payment) return false;
  const ends = holdEnds(payment);
  if (ends) return ends <= now && ['assigned', 'in_progress', 'completed'].includes(gig.status);
  // Before the start an amount that was never held yet has its own words on the page.
  return gig.status === 'assigned' ? payment.payment_status === 'canceled'
    : (gig.status === 'in_progress' || isDone(gig)) && NOT_HELD.includes(payment.payment_status);
}

/** What the poster can do now: "renew" a hold that ends soon, hold the amount "again" once it is gone, or null. */
function holdAgain(gig, payment, now = Date.now()) {
  if (holdGone(gig, payment, now)) return 'again';
  return canRenew(gig, payment, now) ? 'renew' : null;
}

/** From when the amount can be held again for work planned further ahead; null when that is now. */
function opensAt(gig, now = Date.now()) {
  const at = gig?.status === 'assigned' ? start(gig) - AGAIN_AHEAD_MS : NaN;
  return at > now ? at : null;
}

/** From when a hold that ends before the planned start can be placed again, or renewed; null when it lasts, or when that is now. */
function againFrom(gig, payment, now = Date.now()) {
  const ends = holdEnds(payment);
  if (!ends || ends <= now || !isTaken(gig) || !(start(gig) > ends)) return null;
  const at = Math.max(start(gig) - AGAIN_AHEAD_MS, ends - RENEW_BEFORE_MS);
  return at > now ? at : null;
}

const dollars = (cents) => (cents % 100 ? `$${(cents / 100).toFixed(2)}` : `$${cents / 100}`);

/**
 * The line under a task's payment, for the poster or the helper; null when there is nothing to say.
 * @param {object} gig      status, accepted_by, scheduled_start, worker_completed_at, owner_confirmed_at, confirm_by, completion_problem_at
 * @param {object} payment  payment_status, authorization_expires_at, amount_total
 * @param {object} reader   { worker: is this the helper, other: the other side's name as the reader may read it }
 */
function holdNote(gig, payment, { worker, other }, now = Date.now()) {
  if (holdGone(gig, payment, now)) {
    const opens = opensAt(gig, now);
    // Somebody looks at a problem with the work: nobody is asked to pay before that is settled.
    if (isDone(gig) && gig.completion_problem_at) {
      return worker ? `The hold on ${other}’s card has ended, and nothing was charged. Support looks at the problem.`
        : `The hold on your card has ended, and nothing was charged. If the problem is settled and you want to pay, hold ${dollars(payment.amount_total)} again and confirm the work.`;
    }
    if (worker) {
      return `The money for this task isn’t held at the moment. We’ve asked ${other} to hold it again${opens ? ` from ${dayOf(opens)}` : ''}, and we tell you when it is.${gig.status === 'assigned' ? ' Please don’t start before that.' : ''}`;
    }
    const amount = dollars(payment.amount_total);
    if (opens) return `The work is planned for ${dayOf(start(gig))}, and a hold lasts about a week. You can hold ${amount} again from ${dayOf(opens)}.`;
    return isDone(gig) ? `The hold on your card has ended, and ${other} hasn’t been paid. Hold ${amount} again, then confirm the work.`
      : `The hold on your card has ended. Hold ${amount} again, so ${other} can be paid.`;
  }
  const ends = holdEnds(payment);
  if (!ends) return null;
  const day = lastDay(ends, now);
  // Work that counts as confirmed before the hold ends has its own line (services/gigConfirm.js).
  if (isDone(gig) && gig.confirm_by && !gig.completion_problem_at) return null;
  if (isDone(gig) && gig.completion_problem_at) return `The hold on ${worker ? `${other}’s` : 'your'} card lasts until ${day}.`;
  if (isDone(gig)) {
    return worker ? `Waiting for ${other} to confirm. The hold on their card lasts until ${day}, and we remind them before.`
      : `The hold on your card lasts until ${day}. Confirm by then, so ${other} gets paid.`;
  }
  if (gig?.status === 'in_progress') {
    if (worker) return `The hold on ${other}’s card lasts until ${day}. Mark the work done in time for them to confirm it.`;
    return `The hold on your card lasts until ${day}. ${canRenew(gig, payment, now) ? 'If the work takes longer, renew it.' : `Once ${other} marks the work done, confirm it by then.`}`;
  }
  // Before the start there is only something to say when the hold won't last.
  if (gig?.status !== 'assigned') return null;
  const again = againFrom(gig, payment, now);
  if (worker) {
    return start(gig) > ends ? `The hold on ${other}’s card lasts until ${day}, before the work starts. We ask ${other} to hold the money again${again ? ` from ${dayOf(again)}` : ''}, and we tell you if it isn’t held.` : null;
  }
  if (again) return `The hold on your card lasts until ${day}, and the work is planned for ${dayOf(start(gig))}. You can hold ${dollars(payment.amount_total)} again from ${dayOf(again)}.`;
  if (!canRenew(gig, payment, now) || ends - start(gig) >= DAY_MS) return null;
  return `The hold on your card lasts until ${day}, and the work hasn’t started. Renew it, so ${other} can be paid.`;
}

module.exports = { DAY_MS, RENEW_BEFORE_MS, AGAIN_AHEAD_MS, NOT_HELD, dayOf, dollars, holdEnds, lastDay, start, canRenew, holdGone, holdAgain, opensAt, againFrom, holdNote };
