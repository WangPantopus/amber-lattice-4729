'use strict';

/**
 * Finished work waits for its poster, and silence counts: three days after a helper marked it done it is confirmed and
 * charged (the founder's rule of December 27, 2026). The database writes the time down when the work is marked done
 * (`Gig.confirm_by`, never less than a day away, always before the card hold ends); jobs/confirmByTime.js acts on it.
 * Both sides read it on the task, and a problem that is reported stops it.
 */

const db = require('../config/supabaseAdmin');
const logger = require('../utils/logger');
const { dollars } = require('./gigHold');

const PARTS = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
/** "Wednesday, December 30, 2:39 PM PT", as public.gig_time_words writes it. */
function timeWords(at) {
  const part = Object.fromEntries(PARTS.formatToParts(new Date(at)).map(({ type, value }) => [type, value]));
  return `${part.weekday}, ${part.month} ${part.day}, ${part.hour}:${part.minute} ${part.dayPeriod} PT`;
}

const HOUR = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' });
/** Whether a reminder may go out now; one at night waits for the morning's run. answer_gig_ending has the same hours. */
const isDaytime = (now) => { const hour = Number(HOUR.format(new Date(now))); return hour >= 8 && hour < 20; };

const priceOf = (gig) => (gig?.payment_id && Number(gig.price) > 0 ? dollars(Math.round(Number(gig.price) * 100)) : null);
const isWaiting = (gig) => gig?.status === 'completed' && Boolean(gig.worker_completed_at) && !gig.owner_confirmed_at;

/**
 * Finished work that never counts by itself and is with support, because its hold ends within a day (services/gigEnding.js).
 * Over once the money is held again (then it counts after three days) or support has decided that the work stands.
 */
const isOnItsLastDay = (gig) => isWaiting(gig) && Boolean(gig.ending?.last_day) && !gig.confirm_by && !(gig.ending.state === 'goes_on' && gig.ending.done);

/** What happens without an answer, for the poster: "If you don’t answer or report a problem by …" */
function silenceWords(gig) {
  const price = priceOf(gig);
  // Support has decided about this finished work: a new report doesn't stop the time.
  if (gig.ending?.state === 'goes_on' && gig.ending.done) return `Support looked at it, and the work stands. It counts as confirmed on ${timeWords(gig.confirm_by)}${price ? `, and ${price} is charged to your card then` : ''}. You can confirm it before.`;
  return `If you don’t answer or report a problem by ${timeWords(gig.confirm_by)}, it counts as confirmed${price ? ` and ${price} is charged to your card` : ''}.`;
}

/**
 * The line both sides read between "done" and "confirmed"; null when nothing happens by itself.
 * @param {object} gig     the task's row
 * @param {object} reader  { worker: is this the helper, other: the other side's name as the reader may read it }
 */
function confirmNote(gig, { worker, other }, now = Date.now()) {
  if (!isWaiting(gig)) return null;
  const paid = priceOf(gig);
  if (gig.completion_problem_at) {
    return worker ? `${other} reported a problem with this work. Support looks at it${paid ? ', and nothing is charged until it’s settled' : ''}.`
      : `You reported a problem, so nothing is ${paid ? 'charged' : 'confirmed'} by itself. Support writes to you. If it’s settled, you can still confirm the work.`;
  }
  // The hold has ended: nothing can be charged by itself, and the payment's own line says what to do (services/gigHold.js).
  if (paid && gig.payment_status === 'canceled') return null;
  // A suggestion to end the task is open: it has its own line (services/gigEnding.js), and nothing is confirmed by itself.
  if (['asked', 'with_support', 'agreed'].includes(gig.ending?.state)) return null;
  if (isOnItsLastDay(gig) && Date.parse(gig.ending.last_day) > now) {
    const ends = timeWords(gig.ending.last_day);
    return worker ? `${other} hasn’t confirmed your work yet, and the hold on their card ends ${ends}. So support looks at it now. ${other} can still confirm it.`
      : `The hold on your card ends ${ends}, so support looks at this work now. You can still confirm it yourself, or report a problem. Nothing is charged by itself.`;
  }
  if (!gig.confirm_by) return null;
  return worker ? `Waiting for ${other} to confirm. If no answer comes by ${timeWords(gig.confirm_by)}, your work counts as confirmed${paid ? ' and your payment starts' : ''}.`
    : silenceWords(gig);
}

const fail = (code, message, statusCode = 409) => Object.assign(new Error(message), { code, statusCode });
const REFUSED = {
  NOT_FOUND: () => fail('NOT_FOUND', 'Gig not found', 404),
  FORBIDDEN: () => fail('FORBIDDEN', 'Only the poster can report a problem with this work.', 403),
  NOT_DONE: () => fail('NOT_DONE', 'This work isn’t marked done yet.'),
  CONFIRMED: () => fail('ALREADY_CONFIRMED', 'This work is confirmed already. If something was wrong, a refund goes through support.'),
};

/** Whether the clock stands still, for the sentence about a message that didn't go out. */
const stopped = (gig) => (gig?.completion_problem_at ? `Nothing is ${priceOf(gig) ? 'charged' : 'confirmed'} by itself any more, but your message` : 'Your message');
/** Many messages in an hour: the clock stands still all the same, and the page says what happened to each. */
const tooManyWords = (gig) => `${stopped(gig)} to support didn’t go out: you’ve sent several within the hour. Send it again later, or write to ${process.env.SUPPORT_EMAIL || 'support@pantopus.com'}.`;

/** Stops the clock: nothing is confirmed or charged by itself from then on. The helper is told once that it is looked at. `first`: it was running until now. */
async function stopForProblem({ gigId, actor, bySupport = false }) {
  const { data, error } = await db.rpc('report_gig_problem', { p_gig_id: gigId, p_actor_id: actor.id, p_by_support: bySupport });
  if (error || !data) throw fail('PROBLEM_NOT_SAVED', 'This couldn’t be saved. Please try again.', 503);
  if (data.error) throw (REFUSED[data.error] || REFUSED.NOT_DONE)();
  const { gig } = data;
  if (data.first) await tellHelper(gig).catch((err) => logger.warn('The helper was not told of a problem', { gigId, error: err.message }));
  return { gig, first: Boolean(data.first) };
}

/** Writes to support with the task in it. The clock was stopped before, so it stands still also when this fails. */
async function sendProblem({ gig, actor, message }) {
  if (!(await writeToSupport(gig, actor, message))) throw fail('PROBLEM_NOT_SENT', `${stopped(gig)} didn’t reach support. Please send it again.`, 503);
}

async function tellHelper(gig) {
  const poster = await require('../utils/listingCreatorIdentity').loadTaskPersonName(gig.user_id, 'The poster', gig.accepted_by);
  await require('./notificationService').createNotification({ userId: gig.accepted_by, type: 'gig_reminder', icon: '⚠️', link: `/gigs/${gig.id}`,
    title: `A problem was reported with “${gig.title || 'your task'}”`,
    body: `${poster} says something isn’t right with the work. Support looks at it and writes to you${priceOf(gig) ? '. Nothing is charged until it’s settled' : ''}.`,
    metadata: { gig_id: gig.id, reminder: 'problem' }, idempotencyKey: `gig-problem:${gig.id}:${Date.parse(gig.worker_completed_at)}` });
}

const escapeHtml = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
async function writeToSupport(gig, actor, message) {
  const { data: payment } = gig.payment_id
    ? await db.from('Payment').select('id, payment_status, amount_total, authorization_expires_at').eq('id', gig.payment_id).maybeSingle() : { data: null };
  const details = [
    ['Task', `${process.env.WEB_APP_URL || process.env.APP_URL || 'https://pantopus.com'}/app/gigs/${gig.id}`],
    ['Title', String(gig.title || '').replace(/\s+/g, ' ')], ['From (poster)', actor.email || 'no email on file'], ['Poster id', gig.user_id], ['Helper id', gig.accepted_by],
    ['Marked done', timeWords(gig.worker_completed_at)],
    ...(payment ? [['Payment', payment.id], ['Amount', `${dollars(payment.amount_total)}, ${payment.payment_status}`],
      ...(payment.authorization_expires_at ? [['The hold ends', timeWords(payment.authorization_expires_at)]] : [])] : [['Payment', 'none, a free task']]),
  ];
  const sent = await require('./emailService').sendEmail({ to: process.env.SUPPORT_EMAIL || 'support@pantopus.com',
    subject: `[Task problem] ${String(gig.title || 'A task').replace(/\s+/g, ' ')}`.slice(0, 120),
    text: `${details.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${message}\n\nNothing is charged by itself while this is open.`,
    html: `<p>${details.map(([k, v]) => `<strong>${escapeHtml(k)}:</strong> ${escapeHtml(v)}`).join('<br>')}</p><p style="white-space:pre-wrap">${escapeHtml(message)}</p><p>Nothing is charged by itself while this is open.</p>`,
    headers: actor.email ? { 'Reply-To': actor.email } : undefined });
  if (!sent?.success) logger.error('A problem with a task did not reach support', { gigId: gig.id, error: sent?.error });
  return Boolean(sent?.success);
}

module.exports = { timeWords, isDaytime, priceOf, isWaiting, isOnItsLastDay, silenceWords, confirmNote, stopForProblem, sendProblem, tooManyWords };
