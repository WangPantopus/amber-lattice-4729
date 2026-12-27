'use strict';

/**
 * The end of a task's card hold, in words. The bank keeps a hold about a week; when it ends before the poster has
 * confirmed the work, nothing can be charged from it any more. Both sides read the day on the task's payment, and the
 * reminders to confirm (jobs/remindToConfirm.js) name the same day.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
// Pacific, like every date the server writes: in the rest of the mainland it is never later than the real one.
const DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', weekday: 'long', month: 'long', day: 'numeric' });

/** When a payment's hold ends, in milliseconds; null when no money is held. */
function holdEnds(payment) {
  const at = payment?.payment_status === 'authorized' ? Date.parse(payment.authorization_expires_at || '') : NaN;
  return Number.isFinite(at) ? at : null;
}

// The last day somebody can count on: a hold that ends at one in the morning lasts until the day before.
const EVENING_MS = 18 * 60 * 60 * 1000;
/** The last day of a hold, in words ("Saturday, January 2"). */
const lastDay = (ends, now = Date.now()) => DAY.format(new Date(Math.max(now, ends - EVENING_MS)));

/**
 * The line under a task's payment, for the poster or the helper; null when there is nothing to say.
 * @param {object} gig      status, worker_completed_at, owner_confirmed_at
 * @param {object} payment  payment_status, authorization_expires_at
 * @param {object} reader   { worker: is this the helper, other: the other side's name as the reader may read it }
 */
function holdNote(gig, payment, { worker, other }, now = Date.now()) {
  const done = gig?.status === 'completed' && Boolean(gig.worker_completed_at) && !gig.owner_confirmed_at;
  if (!done && gig?.status !== 'in_progress') return null;
  const ends = holdEnds(payment);
  if (ends && ends > now) {
    const day = lastDay(ends, now);
    if (worker) {
      return done ? `Waiting for ${other} to confirm. The hold on their card lasts until ${day}, and we remind them before.`
        : `The hold on ${other}’s card lasts until ${day}. Mark the work done in time for them to confirm it.`;
    }
    return done ? `The hold on your card lasts until ${day}. Confirm by then, so ${other} gets paid.`
      : `The hold on your card lasts until ${day}. Once ${other} marks the work done, confirm it by then.`;
  }
  if (!ends && payment?.payment_status !== 'canceled') return null;
  const support = `Write to support: ${process.env.SUPPORT_EMAIL || 'support@pantopus.com'}.`;
  return worker ? `The hold on ${other}’s card ended before the work was confirmed, so you haven’t been paid. ${support}`
    : `The hold on your card ended before you confirmed the work, so ${other} hasn’t been paid. ${support}`;
}

module.exports = { DAY_MS, holdEnds, lastDay, holdNote };
